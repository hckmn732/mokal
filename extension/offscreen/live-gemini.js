// Live mode with Gemini Live Duplex 1, in the offscreen document (Dec 19 2026).
// Raw RTCPeerConnection, no SDK; the protocol was checked with real tests on
// Dec 19 (tools/gemini-probe, not published).
//
//  - POST {base}/interactions/{id}:webrtc?auth_token=… body {offer_sdp} → {answer_sdp}.
//    This document never sees the key: only the interaction id and its token.
//  - Audio both ways on RTP tracks; JSON events on the "events" data channel,
//    sent by Google as binary UTF-8 frames.
//  - The microphone track stays muted until interaction.connected: nothing
//    leaves before the session is confirmed.
//  - "Mokal parle" is measured on the received sound; "tu parles" comes from the
//    transcripts (Duplex sends no "interrupted" event).
//  - Tools: function_call → worker (same gate as a typed request) → function_result.
//  - Reconnection asked by Google: a new offer on the same interaction, same token.
//  - Silence: after silenceS seconds with nobody speaking and no task running,
//    the session ends (billed by the minute, silence included).
//  - Vision: JPEG frames from the worker, at most 1 per second (input.video.append).

import { t } from '../lib/i18n.js';

const ICE_WAIT_MS = 2500;
const OFFER_DEADLINE_MS = 15000;
const SPEAK_LEVEL = 0.02;
const SPEAK_HOLD_MS = 400;
const FRAME_MIN_MS = 1000;

let live = null;

const toWorker = (msg) => chrome.runtime.sendMessage({ target: 'worker', ...msg }).catch(() => null);
const report = (l, state, extra = {}) => toWorker({ cmd: 'live-state', sessionId: l.id, state, ...extra });

export async function geminiStart({ sessionId, base, id, token, silenceS = 0 }) {
  if (live) return { ok: false, code: 'live_running', message: t('voice.liveRunning') };
  const l = {
    id: sessionId, base, iid: id, token, silenceMs: silenceS * 1000, lastActive: performance.now(), busy: false,
    closed: false, open: false, speaking: false, quietSince: 0, listening: false, toolsInFlight: 0,
    transcripts: new Map(), lastFrameAt: 0, sentFrames: 0,
  };
  live = l;
  report(l, 'connexion');
  try {
    l.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) {
    live = null;
    const message = e.name === 'NotAllowedError' ? t('voice.micDenied') : t('voice.micImpossibleName', { name: String(e.name) });
    report(l, 'fin', { code: e.name === 'NotAllowedError' ? 'mic_denied' : 'mic_failed', message });
    return { ok: false, code: 'mic_denied', message };
  }
  l.track = l.stream.getAudioTracks()[0];
  l.track.enabled = false; // muted until the session is confirmed
  l.audio = new Audio();
  l.audio.autoplay = true;
  l.ctx = new AudioContext();
  l.ctx.resume().catch(() => {});
  try {
    await connect(l);
  } catch (e) {
    end(l, 'live_refused', t('voice.liveConnRefused', { why: ` (${String(e.message)})` }));
    return { ok: false, code: 'live_refused', message: t('voice.liveConnRefused', { why: ` (${String(e.message)})` }) };
  }
  l.timer = setInterval(() => tick(l), 100);
  return { ok: true };
}

function iceDone(pc) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { if (pc.iceGatheringState === 'complete') resolve(); };
    pc.addEventListener('icegatheringstatechange', done);
    setTimeout(resolve, ICE_WAIT_MS);
  });
}

async function connect(l) {
  const pc = new RTCPeerConnection();
  l.pc = pc;
  pc.addTrack(l.track, l.stream);
  pc.ontrack = (e) => {
    const stream = e.streams[0] ?? new MediaStream([e.track]);
    l.audio.srcObject = stream;
    l.audio.play().catch(() => {});
    try {
      l.analyser = l.ctx.createAnalyser();
      l.analyser.fftSize = 512;
      l.ctx.createMediaStreamSource(stream).connect(l.analyser); // measured, not played twice
    } catch { /* no level: "Mokal parle" comes from the transcripts */ }
  };
  pc.ondatachannel = (e) => bindChannel(l, e.channel);
  bindChannel(l, pc.createDataChannel('events'));
  pc.onconnectionstatechange = () => {
    if (pc !== l.pc || l.closed) return;
    if (pc.connectionState === 'failed') end(l, 'live_server_ended', t('voice.liveClosedByService', { why: '' }));
  };
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await iceDone(pc);
  const res = await fetch(`${l.base}/interactions/${l.iid}:webrtc?auth_token=${l.token}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ offer_sdp: pc.localDescription.sdp }),
    credentials: 'omit',
    signal: AbortSignal.timeout(OFFER_DEADLINE_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const answer = await res.json();
  if (typeof answer?.answer_sdp !== 'string') throw new Error('answer_sdp');
  await pc.setRemoteDescription({ type: 'answer', sdp: answer.answer_sdp });
}

function bindChannel(l, ch) {
  ch.binaryType = 'arraybuffer';
  if (ch.label === 'events' && (!l.dc || l.dc.readyState !== 'open')) l.dc = ch;
  ch.onopen = () => {
    if (ch.label === 'events') l.dc = ch;
    // If Google never sends interaction.connected, the open channel is the sign the session is attached.
    setTimeout(() => { if (!l.open && !l.closed) onConnected(l); }, 1000);
  };
  ch.onmessage = (e) => {
    const text = typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data);
    let ev;
    try { ev = JSON.parse(text); } catch { return; }
    onEvent(l, ev);
  };
}

function send(l, obj) {
  if (l.dc?.readyState === 'open') l.dc.send(JSON.stringify(obj));
}

function onConnected(l) {
  if (l.open) { l.track.enabled = true; return; } // after a reconnection
  l.open = true;
  l.track.enabled = true; // sound only goes out from here on
  report(l, 'connecte', { audio: l.ctx.state });
}

function onEvent(l, ev) {
  switch (ev.event_type) {
    case 'interaction.connected': onConnected(l); break;
    case 'output.transcript.start': onTranscript(l, ev, 'start'); break;
    case 'output.transcript.delta': onTranscript(l, ev, 'delta'); break;
    case 'output.transcript.stop': onTranscript(l, ev, 'stop'); break;
    case 'function_call': onToolCall(l, ev); break;
    case 'interaction.status_update': onStatus(l, ev); break;
    case 'interaction.requires_reconnection': reconnect(l); break;
    case 'interaction.completed':
    case 'interaction.cancelled':
      end(l, 'live_server_ended', t('voice.liveClosedByService', { why: '' }));
      break;
    case 'error':
      report(l, 'erreur', { message: t('voice.liveServiceSays', { message: String(ev.error?.message ?? ev.message ?? t('voice.errorWord')) }) });
      break;
    default:
      ignored(l, ev.event_type);
      describe(l, ev);
  }
}

// The service's own state (Dec 21 2026): "requires_action" means Google waits for a tool
// result, so a call that never reached Mokal shows in the journal. Noted when it changes.
function onStatus(l, ev) {
  if (ev.usage) report(l, 'usage', { usage: ev.usage });
  const st = [ev.status, ev.state, ev.interaction?.status, ev.interaction?.state].find((x) => typeof x === 'string');
  if (st == null) { describe(l, ev); return; }
  const state = ID.test(st) ? st : '?';
  if (state === l.lastStatus) return;
  l.lastStatus = state;
  report(l, 'service_state', { status: state });
}

// Structure of an event Mokal does not read, for the journal: field names and types, two levels
// deep; values only for type / name / status fields, and only when they are short identifiers.
// Never an argument, a text or any other value. One line per distinct structure, 12 at most.
const ID = /^[\w.:-]{1,40}$/;
const VALUE_KEYS = new Set(['type', 'name', 'step_type', 'status', 'state', 'event_type']);
function shapeOf(o, depth = 0) {
  if (o === null) return 'null';
  if (Array.isArray(o)) return depth >= 2 ? 'array' : `[${o.length ? shapeOf(o[0], depth + 1) : ''}]`;
  if (typeof o !== 'object') return typeof o;
  if (depth >= 2) return 'object';
  return `{${Object.keys(o).sort().slice(0, 20).map((k) => {
    const key = k.replace(/[^\w.:-]/g, '').slice(0, 40) || '?';
    const v = o[k];
    if (VALUE_KEYS.has(k) && typeof v === 'string') return `${key}=${ID.test(v) ? v : '?'}`;
    return `${key}:${shapeOf(v, depth + 1)}`;
  }).join(', ')}}`;
}
function describe(l, ev) {
  l.shapes ??= new Set();
  if (l.shapes.size >= 12) return;
  const shape = shapeOf(ev).slice(0, 600);
  if (l.shapes.has(shape)) return;
  l.shapes.add(shape);
  report(l, 'shape', { name: String(ev.event_type ?? '?').replace(/[^\w.:-]/g, '').slice(0, 60) || '?', shape });
}

// An event Mokal does not read: its name is counted for the Live journal (never its content),
// so a tool call that came in an unexpected shape shows there instead of vanishing.
function ignored(l, type) {
  const name = String(type ?? '?').replace(/[^\w.:-]/g, '').slice(0, 60) || '?';
  l.ignored ??= {};
  const n = (l.ignored[name] = (l.ignored[name] ?? 0) + 1);
  const now = performance.now();
  if (n <= 10 || now - (l.ignoredAt ?? 0) > 2000) {
    l.ignoredAt = now;
    report(l, 'ignore', { counts: { ...l.ignored } });
  }
}

// Final pieces add up; an interim piece is a guess that the next piece replaces.
function onTranscript(l, ev, phase) {
  l.lastActive = performance.now();
  const key = ev.transcript_id ?? 'x';
  const cur = l.transcripts.get(key) ?? { source: ev.source, done: '', guess: '' };
  if (ev.source) cur.source = ev.source;
  l.transcripts.set(key, cur);
  if (phase === 'start' && cur.source === 'user') report(l, 'tu_parles');
  if (phase === 'delta' && ev.text != null) {
    if (ev.transcription_type === 'interim') cur.guess = ev.text;
    else { cur.done += ev.text; cur.guess = ''; }
  }
  if (phase === 'stop') {
    l.transcripts.delete(key);
    const text = (cur.done + cur.guess).trim().slice(0, 2000);
    if (text) report(l, cur.source === 'user' ? 'transcription_toi' : 'transcription_mokal', { text });
  }
}

async function onToolCall(l, ev) {
  let args = ev.arguments ?? {};
  if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = {}; } }
  l.toolsInFlight++;
  let r;
  try {
    r = await toWorker({ cmd: 'live-tool', sessionId: l.id, name: ev.name, args, callId: ev.call_id });
  } finally {
    l.toolsInFlight--;
    l.lastActive = performance.now();
  }
  if (l.closed) return;
  const result = r ?? { ok: false, message: t('voice.mokalNoAnswer') };
  send(l, { event_type: 'function_result', call_id: ev.call_id, name: ev.name, is_error: result.ok === false && !result.status, result });
}

// Google drains connections (up to 60 min per leg): new offer, same interaction and token.
async function reconnect(l) {
  if (l.closed || l.reconnecting) return;
  l.reconnecting = true;
  const old = l.pc;
  try {
    send(l, { event_type: 'interaction.disconnect' });
    await new Promise((r) => setTimeout(r, 300));
    old?.close();
    l.dc = null;
    await connect(l);
  } catch (e) {
    end(l, 'live_server_ended', t('voice.liveReconnectFailed', { message: String(e.message) }));
  } finally {
    l.reconnecting = false;
  }
}

function level(analyser) {
  const buf = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(buf);
  let sum = 0;
  for (const v of buf) sum += v * v;
  return Math.sqrt(sum / buf.length);
}

function tick(l) {
  const now = performance.now();
  const listening = l.open && l.track.readyState === 'live' && !l.track.muted;
  if (listening !== l.listening) {
    l.listening = listening;
    report(l, listening ? 'ecoute' : 'sans_son', listening ? {} : { message: t('voice.micNoSound') });
  }
  if (l.track.readyState === 'ended') return end(l, 'mic_cut', t('voice.liveMicCut'));
  if (l.analyser) {
    const loud = level(l.analyser) > SPEAK_LEVEL;
    if (loud) { l.quietSince = 0; if (!l.speaking) { l.speaking = true; report(l, 'parle'); } }
    else if (l.speaking) {
      l.quietSince ||= now;
      if (now - l.quietSince > SPEAK_HOLD_MS) { l.speaking = false; report(l, 'ecoute_apres_parole'); }
    }
  }
  if (l.speaking || l.busy || l.toolsInFlight || l.reconnecting) l.lastActive = now;
  if (l.open && l.silenceMs && now - l.lastActive > l.silenceMs) {
    end(l, 'live_silence', t('voice.liveSilenceStop', { s: Math.round(l.silenceMs / 1000) }));
  }
}

function end(l, code, message) {
  if (l.closed) return { ok: true };
  l.closed = true;
  if (live === l) live = null;
  clearInterval(l.timer);
  try { send(l, { event_type: 'interaction.complete' }); } catch { /* channel gone */ }
  // Give the "complete" event a moment to leave before closing (billing stops there).
  setTimeout(() => {
    try { l.pc?.close(); } catch { /* closed */ }
    l.stream?.getTracks().forEach((tr) => tr.stop());
    if (l.audio) { l.audio.srcObject = null; }
    l.ctx?.close().catch(() => {});
  }, 300);
  report(l, 'fin', { code, message, sentFrames: l.sentFrames });
  return { ok: true };
}

export function geminiStop({ sessionId, why = 'stopped' } = {}) {
  const l = live;
  if (!l || (sessionId && l.id !== sessionId)) return { ok: true, rien: true };
  return end(l, `live_${why}`, why === 'stopped' ? t('voice.liveStopped') : t('voice.liveEnded'));
}

export function geminiBusy({ sessionId, busy }) {
  if (live && live.id === sessionId) { live.busy = !!busy; live.lastActive = performance.now(); }
  return { ok: true };
}

// Vision: one JPEG (base64, already masked by the worker), at most 1 per second.
export function geminiFrame({ sessionId, data }) {
  const l = live;
  if (!l || l.id !== sessionId || !l.open || typeof data !== 'string') return { ok: false };
  const now = performance.now();
  if (now - l.lastFrameAt < FRAME_MIN_MS) return { ok: false, code: 'too_soon' };
  l.lastFrameAt = now;
  send(l, { event_type: 'input.video.append', mime_type: 'image/jpeg', data });
  l.sentFrames++;
  return { ok: true };
}

export const geminiRunning = () => !!live;
export const geminiStatus = () => ({ ok: true, sessionId: live?.id ?? null, open: !!live?.open, sentFrames: live?.sentFrames ?? 0 });
