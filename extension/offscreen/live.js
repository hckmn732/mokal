// Live mode, in the offscreen document:
// continuous voice conversation with a realtime API speaking the OpenAI Realtime
// protocol (OpenAI Realtime, Fish realtime-1-mini). Gemini: live-gemini.js.
//
// Rules:
//  - This document never sees the key: only a temporary token, obtained by
//    the worker, carried in the WebSocket subprotocols (never in the URL).
//  - Silence: after silenceS seconds with nobody speaking and no task running,
//    the session ends (it is billed by the minute for some services).
//  - No sound goes out before the session is open (session.created); the
//    worker only starts Live after your consent.
//  - "Connected" is said only after session.created; "Listening" only if
//    microphone samples arrive; "Mokal parle" only while
//    the received sound is playing.
//  - You can cut Mokal's voice by speaking: the current sound stops immediately,
//    and the server learns where it stopped (conversation.item.truncate).
//  - The model's action requests (mokal_task tool) go through the worker:
//    same mode, same gate, same confirmations as a typed request.

import { t } from '../lib/i18n.js';

const RATE = 24000;
const SEND_EVERY_MS = 100;
const STALE_MS = 400;

let live = null;

const toWorker = (msg) => chrome.runtime.sendMessage({ target: 'worker', ...msg }).catch(() => null);
const report = (l, state, extra = {}) => toWorker({ cmd: 'live-state', sessionId: l.id, state, ...extra });

function b64(int16) {
  const bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function liveStart({ sessionId, wsUrl, protocols, token, session, silenceS = 0 }) {
  if (live) return { ok: false, code: 'live_running', message: t('voice.liveRunning') };
  const l = {
    id: sessionId, silenceMs: silenceS * 1000, lastActive: performance.now(), busy: false, ws: null, open: false, closed: false, frames: 0, lastFrameAt: 0, listening: false,
    pending: [], pendingLen: 0, srcRate: 0, carry: 0, sentBytes: 0,
    ctx: null, playAt: 0, sources: new Set(), playingItem: null, itemStartedAt: 0, itemPlayedMs: 0, speaking: false,
  };
  live = l;
  report(l, 'connexion');
  // The microphone first (without sending anything): a refusal is reported before any connection.
  try {
    l.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) {
    live = null;
    const message = e.name === 'NotAllowedError'
      ? t('voice.micDenied')
      : t('voice.micImpossibleName', { name: String(e.name) });
    report(l, 'fin', { code: e.name === 'NotAllowedError' ? 'mic_denied' : 'mic_failed', message });
    return { ok: false, code: 'mic_denied', message };
  }
  l.track = l.stream.getAudioTracks()[0];
  l.ctx = new AudioContext({ sampleRate: RATE });
  l.ctx.resume().catch(() => {});

  try {
    l.ws = new WebSocket(wsUrl, protocols ?? ['realtime', `openai-insecure-api-key.${token}`]);
  } catch (e) {
    return end(l, 'live_unreachable', t('voice.liveConnectImpossible', { message: String(e.message) }));
  }
  l.ws.onmessage = (ev) => onServer(l, ev.data);
  l.ws.onclose = (ev) => {
    if (l.closed) return;
    const why = ev.reason ? ` (${ev.reason})` : '';
    end(l, l.open ? 'live_server_ended' : 'live_refused', l.open
      ? t('voice.liveClosedByService', { why })
      : t('voice.liveConnRefused', { why }));
  };
  l.ws.onerror = () => {}; // followed by a close, which tells the outcome
  l.wsOpened = new Promise((r) => l.ws.addEventListener('open', r, { once: true }));
  l.ws.addEventListener('open', () => send(l, { type: 'session.update', session }), { once: true });
  return { ok: true };
}

function send(l, msg) {
  if (l.ws?.readyState === WebSocket.OPEN) l.ws.send(JSON.stringify(msg));
}

function startMic(l) {
  const reader = new MediaStreamTrackProcessor({ track: l.track }).readable.getReader();
  l.reader = reader;
  (async () => {
    while (!l.closed) {
      let r;
      try { r = await reader.read(); } catch { break; }
      if (r.done) break;
      onFrame(l, r.value);
      r.value.close();
    }
  })();
  l.timer = setInterval(() => tick(l), SEND_EVERY_MS);
}

// Microphone samples → 16-bit PCM at 24 kHz (linear resampling).
function onFrame(l, data) {
  const n = data.numberOfFrames;
  const src = new Float32Array(n);
  try { data.copyTo(src, { planeIndex: 0, format: 'f32-planar' }); } catch { return; }
  l.frames++;
  l.lastFrameAt = performance.now();
  const step = data.sampleRate / RATE;
  const out = [];
  let pos = l.carry;
  while (pos < n - 1) {
    const i = Math.floor(pos);
    const f = pos - i;
    out.push(src[i] * (1 - f) + src[i + 1] * f);
    pos += step;
  }
  l.carry = pos - n;
  const pcm = new Int16Array(out.length);
  for (let i = 0; i < out.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(out[i] * 32767)));
  l.pending.push(pcm);
  l.pendingLen += pcm.length;
}

function tick(l) {
  const now = performance.now();
  const listening = l.track.readyState === 'live' && !l.track.muted && l.frames > 0 && now - l.lastFrameAt < STALE_MS;
  if (listening !== l.listening) {
    l.listening = listening;
    report(l, listening ? 'ecoute' : 'sans_son', listening ? {} : { message: t('voice.micNoSound') });
  }
  if (l.track.readyState === 'ended') return end(l, 'mic_cut', t('voice.liveMicCut'));
  if (l.speaking && l.ctx.currentTime >= l.playAt) setSpeaking(l, false);
  if (l.speaking || l.busy || l.toolsInFlight) l.lastActive = now;
  if (l.open && l.silenceMs && now - l.lastActive > l.silenceMs) {
    return end(l, 'live_silence', t('voice.liveSilenceStop', { s: Math.round(l.silenceMs / 1000) }));
  }
  if (!l.pendingLen || !l.open) return;
  const all = new Int16Array(l.pendingLen);
  let o = 0;
  for (const p of l.pending) { all.set(p, o); o += p.length; }
  l.pending = [];
  l.pendingLen = 0;
  send(l, { type: 'input_audio_buffer.append', audio: b64(all) });
  l.sentBytes += all.byteLength;
}

function setSpeaking(l, on) {
  if (l.speaking === on) return;
  l.speaking = on;
  report(l, on ? 'parle' : 'ecoute_apres_parole');
}

function play(l, itemId, base64) {
  const bytes = unb64(base64);
  const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 1);
  if (!pcm.length) return;
  const buf = l.ctx.createBuffer(1, pcm.length, RATE);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
  const src = l.ctx.createBufferSource();
  src.buffer = buf;
  src.connect(l.ctx.destination);
  const start = Math.max(l.ctx.currentTime + 0.02, l.playAt);
  if (l.playingItem !== itemId) { l.playingItem = itemId; l.itemStartedAt = start; }
  src.start(start);
  l.playAt = start + buf.duration;
  l.sources.add(src);
  src.onended = () => {
    l.sources.delete(src);
    if (!l.sources.size && l.ctx.currentTime >= l.playAt - 0.01) setSpeaking(l, false);
  };
  setSpeaking(l, true);
}

// You speak while Mokal is speaking: the sound stops right away.
function cutPlayback(l, { quiet = false } = {}) {
  if (!l.sources.size) return false;
  const playedMs = Math.max(0, Math.round((l.ctx.currentTime - l.itemStartedAt) * 1000));
  for (const s of l.sources) { try { s.stop(); } catch { /* done */ } }
  l.sources.clear();
  l.playAt = l.ctx.currentTime;
  if (l.playingItem) send(l, { type: 'conversation.item.truncate', item_id: l.playingItem, content_index: 0, audio_end_ms: playedMs });
  l.playingItem = null;
  setSpeaking(l, false);
  if (!quiet) report(l, 'coupe', { playedMs });
  return true;
}

function onServer(l, raw) {
  let m;
  try { m = JSON.parse(raw); } catch { return; }
  switch (m.type) {
    case 'session.created':
      if (!l.open) {
        l.open = true;
        report(l, 'connecte', { model: m.session?.model ?? null, audio: l.ctx.state });
        startMic(l); // sound only goes out from here on
      }
      break;
    case 'input_audio_buffer.speech_started':
      l.lastActive = performance.now();
      l.askedSince = (l.toolsInFlight ?? 0) > 0;
      cutPlayback(l);
      report(l, 'tu_parles');
      break;
    case 'input_audio_buffer.speech_stopped':
      report(l, 'fin_parole');
      break;
    case 'response.output_audio.delta':
      play(l, m.item_id, m.delta);
      break;
    case 'response.output_audio_transcript.done':
      l.lastActive = performance.now();
      report(l, 'transcription_mokal', { text: String(m.transcript ?? '').slice(0, 2000) });
      break;
    case 'conversation.item.input_audio_transcription.completed':
      l.lastActive = performance.now();
      report(l, 'transcription_toi', { text: String(m.transcript ?? '').slice(0, 2000) });
      break;
    case 'response.function_call_arguments.done':
      onToolCall(l, m);
      break;
    case 'response.created':
      l.createSent = false;
      l.responding = true;
      l.respId = m.response?.id ?? null;
      // Begun while a tool runs: a waiting sentence, cut when the result comes (Dec 21 2026).
      // Not the answer to what the person said meanwhile: that one is heard to its end.
      l.waitResponse = (l.toolsInFlight ?? 0) > 0 && !l.askedSince;
      l.askedSince = false;
      break;
    case 'response.done':
      // The end of a response already cut and replaced is not the end of the current one.
      if (m.response?.id && l.respId && m.response.id !== l.respId) break;
      onResponseDone(l);
      break;
    case 'error':
      if (l.createSent) {
        l.createSent = false;
        if (m.error?.code === 'conversation_already_has_active_response') { l.wantResponse = true; break; }
      }
      report(l, 'erreur', { message: t('voice.liveServiceSays', { message: String(m.error?.message ?? t('voice.errorWord')) }) });
      break;
    default:
  }
}

async function onToolCall(l, m) {
  let args = {};
  try { args = JSON.parse(m.arguments || '{}'); } catch { /* unreadable arguments */ }
  l.toolsInFlight = (l.toolsInFlight ?? 0) + 1;
  let r;
  try {
    r = await toWorker({ cmd: 'live-tool', sessionId: l.id, name: m.name, args, callId: m.call_id });
  } finally {
    l.toolsInFlight--;
    l.lastActive = performance.now();
  }
  if (l.closed) return;
  // The voice is still saying a waiting sentence begun after the call: stop it, so the result
  // is said at once instead of after the sentence (Fish trial, Dec 21 2026).
  if (l.responding && l.waitResponse) {
    send(l, { type: 'response.cancel' });
    cutPlayback(l, { quiet: true });
    report(l, 'attente_coupee');
    l.responding = false;
    l.waitResponse = false;
    l.respId = null;
  }
  send(l, { type: 'conversation.item.create', item: { type: 'function_call_output', call_id: m.call_id, output: JSON.stringify(r ?? { ok: false, message: t('voice.mokalNoAnswer') }) } });
  askResponse(l);
}

// Phase 22 (F4): the service refuses a new response while a
// response is in progress ("conversation_already_has_active_response") and the follow-up
// was lost. A new response requested during a response waits for its end; several
// tool results arriving in the meantime only produce one.
function askResponse(l) {
  if (l.responding || l.createSent) { l.wantResponse = true; return; }
  l.createSent = true;
  send(l, { type: 'response.create' });
}
function onResponseDone(l) {
  l.responding = false;
  if (l.wantResponse && !l.closed) {
    l.wantResponse = false;
    askResponse(l);
  }
}

function end(l, code, message) {
  if (l.closed) return { ok: true };
  l.closed = true;
  if (live === l) live = null;
  clearInterval(l.timer);
  for (const s of l.sources) { try { s.stop(); } catch { /* done */ } }
  l.reader?.cancel().catch(() => {});
  l.stream?.getTracks().forEach((t) => t.stop());
  l.ctx?.close().catch(() => {});
  if (l.ws && l.ws.readyState <= WebSocket.OPEN) l.ws.close(1000, 'fin');
  report(l, 'fin', { code, message, sentBytes: l.sentBytes });
  return { ok: true };
}

export function liveStop({ sessionId, why = 'stopped' } = {}) {
  const l = live;
  if (!l || (sessionId && l.id !== sessionId)) return { ok: true, rien: true };
  const message = why === 'stopped' ? t('voice.liveStopped') : t('voice.liveEnded');
  return end(l, `live_${why}`, message);
}

// The worker: a task is running (no silence counted), or a result to say.
export function liveBusy({ sessionId, busy }) {
  if (live && live.id === sessionId) { live.busy = !!busy; live.lastActive = performance.now(); }
  return { ok: true };
}
export function livePush({ sessionId, role = 'system', text }) {
  const l = live;
  if (!l || l.id !== sessionId || !l.open) return { ok: false };
  send(l, { type: 'conversation.item.create', item: { type: 'message', role, content: [{ type: 'input_text', text: String(text).slice(0, 2000) }] } });
  askResponse(l);
  return { ok: true };
}
export const isRunning = () => !!live;

export const liveStatus = () => ({ ok: true, sessionId: live?.id ?? null, open: !!live?.open, sentBytes: live?.sentBytes ?? 0 });
