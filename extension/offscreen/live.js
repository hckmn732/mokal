// Live, in the offscreen document (Dec 30 2026): the microphone stays open, each sentence is
// written while you speak and goes to the worker once it is over. Nothing here answers aloud.
//
// Rules:
//  - "Listening" is only said while samples of the microphone really arrive.
//  - A sentence goes to the worker until it is acknowledged, in order, with an id that is
//    processed once: a worker that restarts loses nothing and does nothing twice.
//  - Correcting the text while you speak drops the sentence; Enter ends it at once.
//  - After `silenceS` seconds without a sentence of yours, and with no task running, Live ends (some
//    services are paid by the minute).
//  - This document never sees the key (offscreen/transcribers.js).

import { t } from '../lib/i18n.js';
import { openTranscriber } from './transcribers.js';
import { resampler, readTrack, join, wav, toBase64 } from './pcm.js';
import { speechGate } from './speech-gate.js';
import { RECO_ERRORS } from './mic.js';

const LEVEL = 0.03; // loudness counted as speech (as for the microphone button)
const OPEN_MS = 120;
const SILENCE_MS = 1300; // end of a sentence
const BEFORE_MS = 500; // sound kept from before a sentence is noticed
const PAUSE_MS = 500; // by file: a pause sends the piece, whose words then show
const SENTENCE_MAX_MS = 55000;
const STALE_MS = 400;
const COUNT_EVERY_MS = 2000;
const RETRY_MS = 500;
const RETRY_MAX = 240;
const FILE_RATE = 16000;

let live = null;

const toWorker = (msg) => chrome.runtime.sendMessage({ target: 'worker', ...msg });
const report = (l, state, extra = {}) => toWorker({ cmd: 'live-state', sessionId: l.id, state, ...extra }).catch(() => null);

export async function liveStart({ sessionId, way, provider, lang, silenceS = 0 }) {
  if (live) return { ok: false, code: 'live_running', message: t('voice.liveRunning') };
  const l = { id: sessionId, lang, silenceMs: silenceS * 1000, lastActive: performance.now(), busy: false, open: false, closed: false, listening: false, lastFrameAt: 0, out: [], sending: false, shown: '', counted: 0, countedAt: 0 };
  live = l;
  report(l, 'connexion');
  // The microphone first: a refusal is said before any connection.
  try {
    l.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) {
    const denied = e.name === 'NotAllowedError';
    const code = denied ? 'mic_denied' : 'mic_failed';
    const message = denied ? t('voice.micDenied') : t('voice.micImpossibleName', { name: String(e.name) });
    end(l, code, message);
    return { ok: false, code, message };
  }
  if (l.closed) { l.stream.getTracks().forEach((x) => x.stop()); return { ok: true }; }
  l.track = l.stream.getAudioTracks()[0];
  l.engine = way === 'navigateur' ? byChrome(l) : way === 'fichier' ? byFile(l) : provider === 'fish' ? bySelf(l) : byTurns(l, provider);
  l.stopReading = readTrack(l.track, (samples, rate, loudness) => {
    if (l.closed) return;
    l.lastFrameAt = performance.now();
    l.engine.sound(samples, rate, loudness, (samples.length / rate) * 1000, l.lastFrameAt);
  });
  l.timer = setInterval(() => tick(l), 100);
  return { ok: true };
}

function connected(l) {
  if (l.closed) return;
  l.lastActive = performance.now();
  if (!l.open) { l.open = true; report(l, 'connecte'); } else report(l, 'reconnecte');
}
const again = (l) => { if (!l.closed) report(l, 'reconnexion'); };
const down = (l, r) => end(l, r.code, r.message);

// The words so far, shown in the request box.
function words(l, text) {
  if (l.closed || text === l.shown) return;
  if (!l.shown && text) report(l, 'tu_parles');
  l.shown = text;
  report(l, 'texte', { text });
}

// A finished sentence, to the worker.
function sentence(l, { text, user = true }) {
  if (l.closed) return;
  l.shown = '';
  if (!text && user) { report(l, 'texte', { text: '' }); return; }
  if (user) l.lastActive = performance.now();
  l.out.push({ turnId: crypto.randomUUID(), text, user, tries: 0 });
  deliver(l);
}
async function deliver(l) {
  if (l.sending) return;
  l.sending = true;
  while (l.out.length && !l.closed) {
    const { turnId, text, user } = l.out[0];
    let r = null;
    try { r = await toWorker({ cmd: 'live-turn', sessionId: l.id, turnId, text, user }); } catch { /* worker gone: it is woken up by the next try */ }
    if (r?.ok || ++l.out[0].tries > RETRY_MAX) l.out.shift();
    else await new Promise((res) => setTimeout(res, RETRY_MS));
  }
  l.sending = false;
}

// --- Where a sentence starts and ends ---------------------------------------------------

// Our own reading of the loudness cuts the sentences (Google, OpenAI, files). start() → a sentence
// { push, finish, drop, pause? }; its text comes back from finish().
function gated(l, { rate, start }) {
  const toRate = resampler(rate);
  const gate = speechGate({ level: LEVEL, openMs: OPEN_MS, silenceMs: SILENCE_MS });
  let before = [];
  let beforeMs = 0;
  let cur = null;
  let curMs = 0;
  let skipping = false; // dropped: the rest of that sentence is not listened to
  const ending = []; // over, their final text not there yet
  const finish = async () => {
    const x = cur;
    cur = null;
    if (!x) return;
    ending.push(x);
    const r = await x.finish();
    ending.splice(ending.indexOf(x), 1);
    if (r.ok) sentence(l, r);
    else if (!l.closed) { report(l, 'erreur', { message: r.message, kept: r.kept, trace: r.trace }); l.shown = ''; }
  };
  return {
    get hearing() { return !!cur || ending.length > 0; },
    sound(samples, from, loudness, ms, now) {
      const pcm = toRate(samples, from);
      const e = gate.push(loudness, ms, now);
      if (skipping) { if (e === 'end') skipping = false; return; }
      if (cur) {
        cur.push(pcm, loudness > LEVEL, now);
        curMs += ms;
      } else {
        before.push([pcm, ms]);
        beforeMs += ms;
        while (beforeMs - before[0][1] > BEFORE_MS) beforeMs -= before.shift()[1];
      }
      if (e === 'open') {
        cur = start();
        curMs = 0;
        for (const [x] of before) cur.push(x, true, now);
        before = [];
        beforeMs = 0;
      } else if (e === 'end') finish();
      else if (cur && curMs > SENTENCE_MAX_MS) { gate.close(); finish(); }
    },
    cut() { if (cur) { gate.close(); finish(); } },
    drop() {
      if (cur) { cur.drop(); cur = null; skipping = gate.open; } else ending.at(-1)?.drop();
      l.shown = '';
    },
  };
}

function byTurns(l, provider) {
  const T = openTranscriber({
    provider, ask: () => toWorker({ cmd: 'voice-open', use: 'live' }),
    onWords: (text) => words(l, text), onOpen: () => connected(l), onAgain: () => again(l), onDown: (r) => down(l, r),
  });
  const g = gated(l, { rate: T.rate, start: () => T.begin() });
  return { sound: g.sound, cut: g.cut, drop: g.drop, get hearing() { return g.hearing; }, get sentMs() { return T.sentMs; }, close: () => T.close() };
}

// Fish hears by itself where a sentence ends, and whether it is you who speak.
function bySelf(l) {
  const T = openTranscriber({
    provider: 'fish', auto: true, ask: () => toWorker({ cmd: 'voice-open', use: 'live' }),
    onWords: (text) => words(l, text), onSentence: (r) => sentence(l, r), onOpen: () => connected(l), onAgain: () => again(l), onDown: (r) => down(l, r),
  });
  const toRate = resampler(T.rate);
  return {
    sound: (samples, from) => T.push(toRate(samples, from)),
    cut: () => T.cut(), drop: () => { T.drop(); l.shown = ''; },
    get hearing() { return T.hearing; }, get sentMs() { return T.sentMs; }, close: () => T.close(),
  };
}

// By file: a piece leaves at each pause, so its words show before the sentence is over.
function byFile(l) {
  let sentMs = 0;
  const send = async (pcm) => {
    sentMs += (pcm.length / FILE_RATE) * 1000;
    return await toWorker({ cmd: 'voice-piece', audio: toBase64(wav(pcm, FILE_RATE)), mime: 'audio/wav' }).catch(() => null) ?? { ok: false, code: 'transcription_unreachable', message: t('voice.sttLost', { why: '' }) };
  };
  const start = () => {
    const all = [];
    let piece = [];
    let heard = false;
    let lastSpeech = 0;
    let dropped = false;
    const parts = []; // promises, in order
    const texts = [];
    const joined = () => { const n = texts.findIndex((x) => x === undefined); return (n < 0 ? texts : texts.slice(0, n)).filter(Boolean).join(' '); };
    const cutPiece = () => {
      const i = parts.length;
      texts[i] = undefined;
      parts.push(send(join(piece)).then((r) => { if (r.ok) { texts[i] = String(r.text ?? '').trim(); if (!dropped) words(l, joined()); } return r; }));
      piece = [];
      heard = false;
    };
    return {
      push(pcm, speech, now) {
        all.push(pcm);
        piece.push(pcm);
        if (speech) { heard = true; lastSpeech = now; } else if (heard && now - lastSpeech > PAUSE_MS) cutPiece();
      },
      async finish() {
        if (heard) cutPiece();
        const done = await Promise.all(parts);
        if (dropped) return { ok: true, text: '' };
        if (done.every((r) => r.ok)) return { ok: true, text: joined() };
        // A piece failed: the whole sentence once more.
        const r = await send(join(all));
        return r.ok ? { ok: true, text: String(r.text ?? '').trim() } : { ...r, kept: joined() };
      },
      drop() { dropped = true; },
    };
  };
  const g = gated(l, { rate: FILE_RATE, start });
  queueMicrotask(() => connected(l));
  return { sound: g.sound, cut: g.cut, drop: g.drop, get hearing() { return g.hearing; }, get sentMs() { return sentMs; }, close() {} };
}

// Chrome's recognition: it gives the words; the silence that ends the sentence is ours, or its own
// when a quiet voice stays under our level.
function byChrome(l) {
  const SR = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
  let reco = null;
  let texts = [];
  let interim = '';
  let last = 0; // last word or sound of speech
  let skipping = false;
  let finishing = false;
  const text = () => [...texts, interim].map((x) => x.trim()).filter(Boolean).join(' ');
  const clear = () => { texts = []; interim = ''; };
  function begin() {
    if (l.closed) return;
    const r = new SR();
    r.lang = l.lang;
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (e) => {
      if (r !== reco) return;
      const now = [];
      for (let i = e.resultIndex; i < e.results.length; i++) (e.results[i].isFinal ? texts : now).push(e.results[i][0].transcript);
      interim = now.join('');
      last = performance.now();
      if (!skipping) words(l, text());
    };
    r.onerror = (e) => {
      if (['aborted', 'no-speech'].includes(e.error)) return;
      end(l, `recognition_${e.error}`, t('voice.sttImpossible', { why: RECO_ERRORS[e.error] ? t(RECO_ERRORS[e.error]) : String(e.error) }));
    };
    // Chrome ends it by itself after a while: it starts again as long as Live is open.
    r.onend = () => { if (r === reco && !l.closed) { reco = null; if (finishing) over(); setTimeout(begin, 0); } };
    reco = r;
    try { r.start(); } catch (e) { end(l, 'recognition_failed', t('voice.sttImpossibleRaw', { message: String(e.message) })); }
  }
  function over() {
    finishing = false;
    const said = text();
    clear();
    if (skipping) { skipping = false; return; }
    if (said) sentence(l, { text: said });
  }
  // The last words are not final yet: stopping the recognition makes them so.
  function finish() {
    if (finishing || !text()) return;
    if (!interim || !reco) { over(); return; }
    finishing = true;
    const mine = reco;
    try { mine.stop(); } catch { /* already over */ }
    setTimeout(() => { if (finishing && reco === mine) { reco = null; over(); begin(); } }, 2000);
  }
  if (!SR) queueMicrotask(() => end(l, 'recognition_missing', t('voice.recoMissing')));
  else { begin(); queueMicrotask(() => connected(l)); }
  return {
    sound(samples, from, loudness, ms, now) {
      if (loudness > LEVEL) last = now;
      else if (text() && now - last > SILENCE_MS) finish();
    },
    cut: finish,
    drop() { if (text()) skipping = true; l.shown = ''; },
    get hearing() { return !!text(); },
    sentMs: 0,
    close() { const r = reco; reco = null; try { r?.abort?.(); r?.stop(); } catch { /* already over */ } },
  };
}

// --- The session ------------------------------------------------------------------------

function tick(l) {
  const now = performance.now();
  if (l.track.readyState === 'ended') { end(l, 'mic_cut', t('voice.liveMicCut')); return; }
  const listening = l.track.readyState === 'live' && !l.track.muted && now - l.lastFrameAt < STALE_MS;
  if (listening !== l.listening) {
    l.listening = listening;
    report(l, listening ? 'ecoute' : 'sans_son', listening ? {} : { message: t('voice.micNoSound') });
  }
  if (now - l.countedAt > COUNT_EVERY_MS) count(l, now);
  if (l.busy || l.out.length) l.lastActive = now;
  if (l.open && l.silenceMs && !l.engine.hearing && now - l.lastActive > l.silenceMs) end(l, 'live_silence', t('voice.liveSilenceStop', { s: Math.round(l.silenceMs / 1000) }));
}
function count(l, now) {
  l.countedAt = now;
  const ms = Math.round(l.engine?.sentMs ?? 0);
  if (ms > l.counted) { l.counted = ms; report(l, 'compte', { ms }); }
}

function end(l, code, message) {
  if (l.closed) return { ok: true };
  const ms = Math.round(l.engine?.sentMs ?? 0);
  l.closed = true;
  if (live === l) live = null;
  clearInterval(l.timer);
  l.stopReading?.();
  l.engine?.close();
  l.stream?.getTracks().forEach((x) => x.stop());
  report(l, 'fin', { code, message, ms });
  return { ok: true };
}

export function liveStop({ sessionId, why = 'stopped' } = {}) {
  const l = live;
  if (!l || (sessionId && l.id !== sessionId)) return { ok: true, rien: true };
  return end(l, `live_${why}`, t(why === 'stopped' ? 'voice.liveStopped' : 'voice.liveEnded'));
}
// A task runs: no silence is counted.
export function liveBusy({ sessionId, busy }) {
  if (live?.id === sessionId) { live.busy = !!busy; live.lastActive = performance.now(); }
  return { ok: true };
}
export const liveCut = () => { live?.engine?.cut(); return { ok: true }; };
export const liveDrop = () => { live?.engine?.drop(); return { ok: true }; };
export const liveStatus = () => ({ ok: true, sessionId: live?.id ?? null, open: !!live?.open, listening: !!live?.listening });
