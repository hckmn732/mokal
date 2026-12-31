// Live transcription, in the offscreen document (Dec 30 2026): your sound goes to the service you
// chose, your words come back while you speak. One interface for Fish, Google and OpenAI.
//
// Rules:
//  - This document never sees the key. The worker gives an address and a token that opens one
//    connection; a new connection asks for a new token.
//  - A sentence is kept here until its text is final: if the connection closes in the middle
//    (Google after 10 minutes, a restart at Fish), it is sent again on the next connection.
//  - After TRIES connections in a row that bring nothing, it says so and stops.
//  - Two ways to end a sentence. By turns (begin … finish): the caller says when, and gets one
//    text. By itself (Fish in Live): the service hears where your sentence ends, and whether it
//    is you speaking.

import { encode, decode } from '../lib/msgpack.js';
import { t } from '../lib/i18n.js';
import { join, bytesOf, toBase64 } from './pcm.js';

export const RATES = { fish: 16000, gemini: 16000, openai: 24000 };
const TRIES = 2; // connections opened again before giving up
const LASTED_MS = 60000; // a connection that held this long was a good one
const READY_MS = 10000;
const FINAL_MS = 8000; // sentence over: longest wait for its final text
const FLUSH_MS = 60;
const QUIET_KEEP_MS = 3000; // by itself: sound kept between two sentences, in case the connection closes
const KEEP_MS = 60000;
const KEEPALIVE_MS = 10000;
// Closings that a new connection would not repair (Fish: settings, spending limit).
const FATAL = new Set([4400, 4002]);

const json = (ws, m) => ws.send(JSON.stringify(m));
const pack = (ws, m) => ws.send(encode(m));

// Each service: what is sent, and what its messages mean. `T` is the transcriber below.
const SERVICES = {
  openai: {
    parallel: true, // a sentence may start before the text of the previous one is final
    read: (raw) => JSON.parse(raw),
    sound: (ws, pcm) => json(ws, { type: 'input_audio_buffer.append', audio: toBase64(bytesOf(pcm)) }),
    end: (ws) => json(ws, { type: 'input_audio_buffer.commit' }),
    on(T, m) {
      // Texts are matched by item: their order is not guaranteed.
      const of = (id) => T.turns.find((x) => x.item === id) ?? T.turns.find((x) => x.started && !x.item);
      switch (m.type) {
        case 'session.created': return T.opened();
        case 'input_audio_buffer.committed': { const x = of(m.item_id); if (x) x.item = m.item_id; return undefined; }
        case 'conversation.item.input_audio_transcription.delta': {
          const x = of(m.item_id);
          if (x) { x.item = m.item_id; x.text += m.delta ?? ''; T.draft(x); }
          return undefined;
        }
        case 'conversation.item.input_audio_transcription.completed': { const x = of(m.item_id); if (x) T.settle(x, { ok: true, text: m.transcript ?? x.text }); return undefined; }
        case 'conversation.item.input_audio_transcription.failed': { const x = of(m.item_id); if (x) T.settle(x, refusal(m.error?.message)); return undefined; }
        case 'error': {
          const x = T.turns.find((y) => y.ended);
          if (m.error?.code === 'input_audio_buffer_commit_empty' && x) return T.settle(x, { ok: true, text: '' });
          return T.said(m.error?.message);
        }
        default: return undefined;
      }
    },
  },
  gemini: {
    read: (raw) => JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw)), // Google sends JSON as bytes
    hello: json,
    begin: (ws) => json(ws, { realtimeInput: { activityStart: {} } }),
    sound: (ws, pcm) => json(ws, { realtimeInput: { audio: { data: toBase64(bytesOf(pcm)), mimeType: 'audio/pcm;rate=16000' } } }),
    end: (ws) => json(ws, { realtimeInput: { activityEnd: {} } }),
    names: (m) => Object.keys(m.serverContent ?? m),
    on(T, m) {
      if (m.setupComplete) return T.opened();
      if (m.goAway) return T.renew();
      const c = m.serverContent;
      if (!c) return undefined;
      // Both ends may come for one sentence, one after the other: the second is not the next one's.
      if (T.trailing && c.turnComplete && !c.generationComplete) { T.trailing = false; return undefined; }
      const x = T.turns.find((y) => y.started);
      if (!x) return undefined;
      if (c.inputTranscription) { x.final = `${x.final ?? ''}${c.inputTranscription.text ?? ''}`; x.text = x.final; T.draft(x); }
      else if (c.interimInputTranscription) { x.text = `${x.final ?? ''}${c.interimInputTranscription.text ?? ''}`; T.draft(x); }
      if ((c.turnComplete || c.generationComplete) && x.ended) { T.trailing = !c.turnComplete; T.settle(x, { ok: true, text: x.text }); }
      return undefined;
    },
  },
  fish: {
    read: (raw) => decode(new Uint8Array(raw)),
    hello: pack,
    sound: (ws, pcm) => pack(ws, { type: 'audio', data: bytesOf(pcm) }),
    // The button: "no more sound" always answers, even when nothing was heard (session_done).
    end: (ws) => pack(ws, { type: 'audio_done' }),
    alive: (ws) => pack(ws, { type: 'keepalive' }),
    cut: (ws) => pack(ws, { type: 'finalize' }),
    on(T, m) {
      const x = T.turns[0];
      switch (m.type) {
        case 'session_started': return T.opened();
        case 'speech_start': T.hearing = true; return undefined;
        // By itself: the words show once the service has judged that it is you speaking.
        case 'user_turn_taken': T.taken = true; return T.words();
        case 'draft':
          if (T.auto) { T.hearing = true; T.heard = String(m.text ?? ''); return T.words(); }
          if (x) { x.text = [x.final, m.text].filter(Boolean).join(' '); T.draft(x); }
          return undefined;
        case 'committed':
          // An end that nobody asked for: Fish restarts, and closes right after. The sentence goes on
          // with the next connection.
          if (T.auto) return m.reason === 'finalize' && !T.asked ? undefined : T.sentence(String(m.text ?? ''), m.user_turn !== false);
          if (x) { x.final = [x.final, m.text].filter(Boolean).join(' '); x.text = x.final; T.draft(x); }
          return undefined;
        case 'session_done': if (x) T.settle(x, { ok: true, text: x.final ?? '' }); return undefined;
        case 'error': return T.said(m.message);
        default: return undefined;
      }
    },
  },
};

const refusal = (message) => ({ ok: false, code: 'transcription_refused', message: t('voice.sttServiceSays', { message: String(message ?? t('voice.errorWord')).slice(0, 300) }) });
const lost = (why) => ({ ok: false, code: 'transcription_unreachable', message: t('voice.sttLost', { why: why ? ` (${why})` : '' }) });

// ask(): the worker's answer, { ok, provider, url, protocols, hello } or { ok: false, code, message }.
// auto: Fish ends the sentences by itself. onWords(text): words so far. onSentence({ text, user }).
// onOpen(), onAgain(): connected, connecting again. onDown({ code, message }): it has given up.
export function openTranscriber({ provider, auto = false, ask, onWords = () => {}, onSentence = () => {}, onOpen = () => {}, onAgain = () => {}, onDown = () => {} }) {
  const S = SERVICES[provider];
  const rate = RATES[provider];
  const ms = (pcm) => (pcm.length / rate) * 1000;
  // For the Live log, when a sentence gets no text: its sound, and the kinds of messages received.
  const trace = (x) => ({ soundMs: Math.round(x.sound.reduce((n, p) => n + ms(p), 0)), got: [...x.got].map(([n, k]) => `${String(n).slice(0, 60)} ×${k}`).slice(0, 8).join(', ') });
  let ws = null;
  let ready = false;
  let closed = false;
  let tries = 0;
  let round = 0; // the connection in use: messages of an older one are ignored
  let lastSaid = null;
  let sentMs = 0;
  let sentAt = 0;
  let readyTimer = null;
  let renewWanted = false;
  let openedAt = 0;
  // By itself: the sound since the last sentence ended, and how much of it this connection got.
  let ear = [];
  let earMs = 0;
  let earSent = 0;
  let skip = false; // the sentence being heard was dropped by you

  const T = {
    auto,
    turns: [], // sentences whose text is not final yet, in order
    hearing: false,
    trailing: false,
    heard: '',
    taken: false,
    asked: false, // you ended the sentence yourself (Enter)
    opened() {
      clearTimeout(readyTimer);
      ready = true;
      openedAt = performance.now();
      onOpen();
      pump();
    },
    said(message) { lastSaid = String(message ?? '').slice(0, 300) || null; },
    draft(x) { if (x.text.trim()) x.seen = x.text.trim(); if (!x.dropped) onWords(x.text.trim()); },
    settle(x, r) {
      clearTimeout(x.timer);
      T.turns = T.turns.filter((y) => y !== x);
      tries = 0;
      x.resolve(r.ok ? { ok: true, text: String(r.text ?? '').trim() } : { ...r, kept: x.seen, trace: trace(x) });
      if (renewWanted) T.renew(); else pump();
    },
    words() { if (T.taken && !skip) onWords(T.heard.trim()); },
    sentence(text, user) {
      T.hearing = false;
      T.taken = false;
      T.asked = false;
      T.heard = '';
      tries = 0;
      ear = [];
      earMs = 0;
      earSent = 0;
      const dropped = skip;
      skip = false;
      if (!dropped) onSentence({ text: text.trim(), user });
      if (renewWanted) T.renew();
    },
    // The service will close soon: change the connection between two sentences.
    renew() {
      renewWanted = true;
      if (closed || T.turns.length || T.hearing) return;
      connect();
    },
  };

  async function connect() {
    const mine = ++round;
    renewWanted = false;
    clearTimeout(readyTimer);
    const old = ws;
    ws = null;
    ready = false;
    if (old && old.readyState <= WebSocket.OPEN) old.close(1000);
    const c = await ask().catch((e) => ({ ok: false, code: 'transcription_unreachable', message: e.message }));
    if (closed || mine !== round) return;
    if (!c?.ok) { giveUp(c ?? lost()); return; }
    T.turns = T.turns.filter((x) => !x.dropped);
    Object.assign(T, { hearing: false, taken: false, asked: false, heard: '' });
    for (const x of T.turns) { clearTimeout(x.timer); Object.assign(x, { sent: 0, started: false, ended: false, item: null, final: '', text: '' }); }
    T.trailing = false;
    earSent = 0;
    try { ws = new WebSocket(c.url, c.protocols ?? []); } catch (e) { giveUp(lost(e.message)); return; }
    ws.binaryType = 'arraybuffer';
    const sock = ws;
    readyTimer = setTimeout(() => { if (mine === round && !ready) again(t('voice.noAnswerIn', { s: READY_MS / 1000 })); }, READY_MS);
    sock.onopen = () => { if (mine === round && c.hello) S.hello(sock, c.hello); };
    sock.onmessage = (ev) => {
      if (mine !== round || closed) return;
      let m;
      try { m = S.read(ev.data); } catch { return; }
      for (const x of T.turns) if (x.started) for (const n of S.names?.(m) ?? [m.type]) x.got.set(n, (x.got.get(n) ?? 0) + 1);
      S.on(T, m);
    };
    sock.onclose = (ev) => {
      if (mine !== round || closed) return;
      const why = lastSaid ?? ev.reason ?? '';
      if (FATAL.has(ev.code)) giveUp(refusal(why || ev.code));
      else again(why || (ev.code !== 1005 && ev.code !== 1006 ? String(ev.code) : ''));
    };
  }

  function again(why) {
    clearTimeout(readyTimer);
    ready = false;
    if (closed) return;
    if (openedAt && performance.now() - openedAt > LASTED_MS) tries = 0;
    if (++tries > TRIES) { giveUp(openedAt ? lost(why) : { ...lost(why), code: 'transcription_refused' }); return; }
    const mine = ++round;
    onAgain();
    setTimeout(() => { if (!closed && mine === round) connect(); }, tries === 1 ? 0 : 600);
  }

  function giveUp(r) {
    const waiting = T.turns;
    close();
    for (const x of waiting) { clearTimeout(x.timer); x.resolve({ ok: false, code: r.code, message: r.message, kept: x.seen, trace: trace(x) }); }
    onDown({ code: r.code ?? 'transcription_unreachable', message: r.message });
  }

  function send(pieces) {
    const pcm = pieces.length === 1 ? pieces[0] : join(pieces);
    if (!pcm.length) return;
    S.sound(ws, pcm);
    sentMs += ms(pcm);
    sentAt = performance.now();
  }

  function pump() {
    if (!ready || closed || ws?.readyState !== WebSocket.OPEN) return;
    if (auto) {
      if (earSent < ear.length) { send(ear.slice(earSent)); earSent = ear.length; }
      return;
    }
    for (const x of T.turns) {
      if (!x.started) { x.started = true; S.begin?.(ws); }
      if (x.sent < x.sound.length) { send(x.sound.slice(x.sent)); x.sent = x.sound.length; }
      if (x.over && !x.ended) {
        x.ended = true;
        S.end(ws);
        // No final text in time: this sentence is given back, and the next ones get a new connection
        // (a late text would otherwise be taken for theirs).
        x.timer = setTimeout(() => { renewWanted = true; T.settle(x, lost(t('voice.noAnswerIn', { s: FINAL_MS / 1000 }))); }, FINAL_MS);
      }
      if (!x.ended || !S.parallel) break;
    }
  }

  const timer = setInterval(() => {
    pump();
    if (ready && S.alive && performance.now() - sentAt > KEEPALIVE_MS) { S.alive(ws); sentAt = performance.now(); }
  }, FLUSH_MS);

  function close() {
    if (closed) return;
    closed = true;
    round++;
    clearInterval(timer);
    clearTimeout(readyTimer);
    for (const x of T.turns) clearTimeout(x.timer);
    T.turns = [];
    if (ws && ws.readyState <= WebSocket.OPEN) ws.close(1000);
  }

  connect();
  return {
    rate,
    get open() { return ready; },
    get sentMs() { return sentMs; },
    get hearing() { return T.hearing || T.turns.length > 0; },
    // One sentence: push its sound, then finish() → { ok, text } or { ok: false, code, message, kept }.
    begin() {
      const x = { sound: [], sent: 0, started: false, over: false, ended: false, item: null, text: '', seen: '', final: '', got: new Map(), timer: null, resolve: null, dropped: false };
      const done = new Promise((r) => { x.resolve = r; });
      T.turns.push(x);
      return {
        push(pcm) { if (!x.over) x.sound.push(pcm); },
        finish() { x.over = true; pump(); return done; },
        // You took the text back. What was already sent is ended normally: the texts stay in step.
        drop() {
          x.dropped = true;
          x.over = true;
          x.resolve({ ok: true, text: '' });
          if (x.started) pump(); else T.turns = T.turns.filter((y) => y !== x);
        },
      };
    },
    // By itself: all the sound of the microphone.
    push(pcm) {
      if (closed) return;
      ear.push(pcm);
      earMs += ms(pcm);
      while (ear.length > 1 && earMs - ms(ear[0]) > (T.hearing ? KEEP_MS : QUIET_KEEP_MS) && earSent > 0) { earMs -= ms(ear.shift()); earSent--; }
      while (ear.length > 1 && earMs > KEEP_MS) { earMs -= ms(ear.shift()); earSent = Math.max(0, earSent - 1); }
    },
    cut() { if (T.hearing && ready) { T.asked = true; S.cut(ws); } },
    drop() { if (T.hearing) skip = true; },
    close,
  };
}
