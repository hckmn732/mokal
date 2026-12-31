// Speech take, in the offscreen document.
//
// Rules:
//  - "Listening" is only announced if the track is open AND samples
//    actually arrive (read one by one, MediaStreamTrackProcessor). The Web
//    Audio graph, for its part, produces silence even without a microphone: it proves nothing.
//  - A take always has an outcome: sent (audio or recognized text), or an
//    error stated (microphone denied, no sound, nothing heard, cancelled).
//  - The audio stays here until the worker has acknowledged it: if it
//    restarts in the meantime, the take is resent to it (it only processes it once).
//  - This document sees no key: a recording is transcribed by the worker. The browser's
//    recognition runs here, and so does the connection to a service that transcribes while you
//    speak (transcribers.js), with a token from the worker.
//  - Texts: in the language the worker sent with the take (offscreen.js calls setLang).
//    `t` is a take everywhere in this file, so the i18n function is imported as `tr`.

import { t as tr } from '../lib/i18n.js';
import { openTranscriber } from './transcribers.js';
import { resampler } from './pcm.js';

const LIMITS = {
  maxMs: 60000, // maximum length of a take
  silenceMs: 1300, // toggle: end after this silence, once speech has been heard
  noSpeechMs: 8000, // toggle: nothing heard after this time
  noSoundMs: 2500, // no samples from the microphone: the take stops and says so
  minSpeechMs: 200, // minimum speech to send
  segmentPauseMs: 500, // phase 22 (I10): a pause cuts a chunk that is transcribed right away
  speechLevel: 0.03, // level (RMS) above which we count speech
};
const LEVEL_EVERY_MS = 120;
const STALE_MS = 400; // no samples for this long: no longer "listening"
const RETRY_MS = 1000;
const RETRY_MAX = 120;

let take = null;
const unacked = new Map(); // takeId -> payload to deliver to the worker

const toWorker = (msg) => chrome.runtime.sendMessage({ target: 'worker', ...msg });
const report = (t, state, extra = {}) => toWorker({ cmd: 'voice-state', takeId: t.id, state, ...extra }).catch(() => {});
const fail = (code, message) => ({ ok: false, code, message });

// Tests only: an open track that delivers no samples.
function silentStream() {
  const gen = new MediaStreamTrackGenerator({ kind: 'audio' });
  return new MediaStream([gen]);
}

// [code, text key]
const MIC_ERRORS = {
  NotAllowedError: ['mic_denied', 'voice.micDenied'],
  NotFoundError: ['mic_missing', 'voice.micMissing'],
  NotReadableError: ['mic_busy', 'voice.micBusy'],
};

// way: 'navigateur', 'fichier' or 'direct' (lib/stt.js sttWay); provider: the service, when direct.
export async function micStart({ takeId, geste, way, provider, lang }) {
  if (take) return fail('take_in_progress', tr('voice.takeInProgress'));
  const t = {
    id: takeId, geste, way, lang, L: { ...LIMITS },
    t0: performance.now(), frames: 0, lastFrameAt: 0, speechMs: 0, lastSpeechAt: 0, heard: false,
    level: 0, lastLevelAt: 0, chunks: [], state: 'ouverture', ended: false, texts: [], recoError: null,
  };
  take = t;
  report(t, 'ouverture');
  let stream;
  try {
    stream = globalThis.__mokalMicTest?.silentTrack
      ? silentStream()
      : await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: true } });
  } catch (e) {
    take = null;
    const known = MIC_ERRORS[e.name];
    const [code, message] = known ? [known[0], tr(known[1])] : ['mic_failed', tr('voice.micImpossible', { name: String(e.name), message: String(e.message) })];
    report(t, 'erreur', { code, message });
    return fail(code, message);
  }
  t.stream = stream;
  if (t.ended) { // cancelled while opening
    stream.getTracks().forEach((x) => x.stop());
    return { ok: true, annulee: true };
  }
  t.track = stream.getAudioTracks()[0];
  t.probe = t.track.clone();
  t.track.addEventListener('ended', () => finish(t, 'mic_cut'));

  if (way === 'navigateur') startRecognition(t);
  else if (way === 'direct') startDirect(t, provider);
  else {
    t.rec = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' });
    t.rec.ondataavailable = (e) => { if (e.data.size) t.chunks.push(e.data); };
    t.rec.start(250);
    // Phase 22 (I10): a second recorder restarts at each pause; each chunk goes to
    // transcription while you are still speaking, and its text shows in the request box
    // (Dec 22 2026: with the open microphone too). The whole audio is still recorded
    // alongside: if a chunk fails, that is what gets sent.
    if (!globalThis.__mokalMicTest?.noSegments) startSegment(t);
  }

  const reader = new MediaStreamTrackProcessor({ track: t.probe }).readable.getReader();
  t.reader = reader;
  (async () => {
    while (!t.ended) {
      let r;
      try { r = await reader.read(); } catch { break; }
      if (r.done) break;
      onFrame(t, r.value);
      r.value.close();
    }
  })();
  t.timer = setInterval(() => watch(t), 100);
  // Tests only: cut the track mid-take.
  const cut = globalThis.__mokalMicTest?.cutAfterMs;
  if (cut) setTimeout(() => { t.track.stop(); t.probe.stop(); }, cut);
  return { ok: true };
}

function onFrame(t, data) {
  const now = performance.now();
  const n = data.numberOfFrames;
  const buf = new Float32Array(n);
  try { data.copyTo(buf, { planeIndex: 0, format: 'f32-planar' }); } catch { return; }
  t.direct?.push(buf, data.sampleRate);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += buf[i] * buf[i];
  const rms = Math.sqrt(sum / n);
  t.frames++;
  t.lastFrameAt = now;
  t.level = Math.max(rms, t.level * 0.85);
  if (rms > t.L.speechLevel) {
    t.segSpeechMs = (t.segSpeechMs ?? 0) + (n / data.sampleRate) * 1000;
    t.speechMs += (n / data.sampleRate) * 1000;
    t.lastSpeechAt = now;
    if (t.speechMs >= t.L.minSpeechMs) t.heard = true;
  }
}

function watch(t) {
  if (t.ended) return;
  const now = performance.now();
  const age = now - t.t0;
  // A track stopped here does not always send "ended": we read its state.
  if (t.track.readyState === 'ended') return finish(t, 'mic_cut');
  const live = t.track.readyState === 'live' && !t.track.muted && t.frames > 0 && now - t.lastFrameAt < STALE_MS;
  if (live && t.state !== 'ecoute') {
    t.state = 'ecoute';
    report(t, 'ecoute', { level: t.level });
  } else if (!live && t.state === 'ecoute') {
    t.state = 'sans_son';
    report(t, 'sans_son', { message: tr('voice.micNoSound') });
  } else if (!live && t.state === 'ouverture' && age > 600) {
    t.state = 'sans_son';
    report(t, 'sans_son', { message: tr('voice.micNoSound') });
  }
  if (live && now - t.lastLevelAt >= LEVEL_EVERY_MS) {
    t.lastLevelAt = now;
    report(t, 'niveau', { level: Math.min(1, t.level * 5), heard: t.heard });
  }
  const silentFor = now - (t.lastFrameAt || t.t0);
  if (silentFor > t.L.noSoundMs) return finish(t, 'sans_son');
  if (age > t.L.maxMs) return finish(t, 'max_duration');
  if (t.seg && t.segSpeechMs >= t.L.minSpeechMs && now - t.lastSpeechAt > t.L.segmentPauseMs) cutSegment(t);
  if (t.geste !== 'bascule') return;
  if (t.heard && now - t.lastSpeechAt > t.L.silenceMs) return finish(t, 'silence');
  if (!t.heard && age > t.L.noSpeechMs) return finish(t, 'nothing_heard');
}

export async function micStop({ takeId, cancel = false }) {
  const t = take;
  if (!t || (takeId && t.id !== takeId)) return { ok: true, rien: true };
  await finish(t, cancel ? 'aborted' : 'envoi');
  return { ok: true };
}

// [code, text key]
const ENDINGS = {
  aborted: ['take_cancelled', 'voice.takeCancelled'],
  sans_son: ['mic_silent', 'voice.micSilent'],
  nothing_heard: ['nothing_heard', 'voice.nothingHeard'],
};

async function finish(t, why) {
  if (t.ended) return;
  t.ended = true;
  clearInterval(t.timer);
  if (take === t) take = null;
  const stopped = t.rec && t.rec.state !== 'inactive'
    ? new Promise((r) => { t.rec.onstop = r; t.rec.stop(); })
    : Promise.resolve();
  await stopped;
  const words = t.way === 'navigateur' ? await stopRecognition(t) : null;
  const tail = t.seg ? await stopSegment(t.seg) : null;
  await Promise.all(t.segSends ?? []); // the chunks are sent before the whole take
  t.stream?.getTracks().forEach((x) => x.stop());
  t.probe?.stop();
  t.reader?.cancel().catch(() => {});

  const durationMs = Math.round(performance.now() - t.t0);
  if (ENDINGS[why]) {
    const [code, key] = ENDINGS[why];
    t.direct?.close();
    return report(t, 'erreur', { code, message: tr(key), durationMs });
  }
  // End requested (release, second press) or microphone cut: without speech, nothing is sent.
  if (!t.heard) {
    t.direct?.close();
    if (t.down) return report(t, 'erreur', { ...t.down, durationMs });
    const [code, message] = why === 'mic_cut'
      ? ['mic_cut', tr('voice.micCutBefore')]
      : [ENDINGS.nothing_heard[0], tr(ENDINGS.nothing_heard[1])];
    return report(t, 'erreur', { code, message, durationMs });
  }
  const note = why === 'mic_cut' ? tr('voice.micCutDuring') : null;
  let payload;
  if (t.direct) {
    report(t, 'envoi', { durationMs });
    const r = await t.direct.finish();
    if (!r.ok) return report(t, 'erreur', { code: r.code, message: r.message, kept: r.kept, durationMs });
    payload = { takeId: t.id, text: r.text, durationMs, endedBy: why, note };
  } else if (t.way === 'navigateur') {
    if (words.error) return report(t, 'erreur', { ...words.error, durationMs });
    payload = { takeId: t.id, text: words.text, durationMs, endedBy: why, note };
  } else {
    const blob = new Blob(t.chunks, { type: 'audio/webm' });
    payload = { takeId: t.id, audio: await toBase64(blob), mime: 'audio/webm', bytes: blob.size, durationMs, endedBy: why, note };
    // End without speech since the last chunk: nothing more to transcribe (we don't send silence).
    const tailSpeech = (t.segSpeechMs ?? 0) >= t.L.minSpeechMs;
    if (t.segCount && tail) Object.assign(payload, { segCount: t.segCount, ...(tailSpeech ? { tail: await toBase64(tail) } : { tailSilent: true }) });
  }
  if (!t.direct) report(t, 'envoi', { durationMs });
  unacked.set(t.id, payload);
  deliver(t.id, 0);
}

// A service that transcribes while you speak: one connection, one sentence.
function startDirect(t, provider) {
  const T = openTranscriber({
    provider, ask: () => toWorker({ cmd: 'voice-open', use: 'micro' }),
    onWords: (text) => { if (text) report(t, 'texte', { text }); },
    // Out of reach while you speak: the take ends now, with what was heard, and the reason.
    onDown: (r) => { t.down = r; finish(t, 'envoi'); },
  });
  const sentence = T.begin();
  const toRate = resampler(T.rate);
  t.direct = {
    push: (samples, rate) => sentence.push(toRate(samples, rate)),
    finish: async () => { const r = await sentence.finish(); T.close(); return r; },
    close: () => T.close(),
  };
}

function startSegment(t) {
  const rec = new MediaRecorder(t.stream, { mimeType: 'audio/webm;codecs=opus' });
  const seg = { rec, chunks: [] };
  rec.ondataavailable = (e) => { if (e.data.size) seg.chunks.push(e.data); };
  rec.start(250);
  t.seg = seg;
  t.segSpeechMs = 0;
  t.segCount = t.segCount ?? 0;
}
function stopSegment(seg) {
  return new Promise((resolve) => {
    if (seg.rec.state === 'inactive') return resolve(new Blob(seg.chunks, { type: 'audio/webm' }));
    seg.rec.onstop = () => resolve(new Blob(seg.chunks, { type: 'audio/webm' }));
    seg.rec.stop();
  });
}
async function cutSegment(t) {
  const old = t.seg;
  const index = t.segCount;
  startSegment(t);
  t.segCount = index + 1;
  const send = (async () => {
    const blob = await stopSegment(old);
    await toWorker({ cmd: 'voice-segment', takeId: t.id, index, audio: await toBase64(blob), mime: 'audio/webm' }).catch(() => {});
  })();
  (t.segSends ??= []).push(send);
  await send;
}

async function toBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// Delivers the take until it is acknowledged (the worker produced an outcome).
async function deliver(id, attempt) {
  const payload = unacked.get(id);
  if (!payload || payload.sending) return;
  payload.sending = true;
  let r = null;
  try { r = await toWorker({ cmd: 'voice-take', ...payload, sending: undefined }); } catch { /* worker gone */ }
  payload.sending = false;
  if (r?.ok) { unacked.delete(id); return; }
  if (attempt < RETRY_MAX) setTimeout(() => deliver(id, attempt + 1), RETRY_MS);
}

// The worker has just (re)started: it receives everything that has no outcome.
export function workerBoot() {
  for (const id of unacked.keys()) deliver(id, 0);
  return { ok: true, enAttente: unacked.size, priseEnCours: take?.id ?? null };
}

export const micStatus = () => ({ ok: true, priseEnCours: take?.id ?? null, enAttente: [...unacked.keys()] });

// --- Browser recognition (option) ----------------------------------
// The audio goes to the service the browser chose. Our own reading
// of the microphone continues in parallel: it is what tells whether sound is really arriving.

// Text keys.
export const RECO_ERRORS = {
  'not-allowed': 'voice.recoNotAllowed',
  'service-not-allowed': 'voice.recoNotAllowed',
  network: 'voice.recoNetwork',
  'audio-capture': 'voice.recoAudioCapture',
  'language-not-supported': 'voice.recoLanguage',
  'no-speech': 'voice.recoNoSpeech',
};

// Final words, then the ones not final yet: what is shown, and what is sent if the last words
// are never made final.
const recognized = (t) => [...t.texts, t.interim ?? ''].map((x) => x.trim()).filter(Boolean).join(' ');

function startRecognition(t) {
  const SR = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
  if (!SR) {
    t.recoError = { code: 'recognition_missing', message: tr('voice.recoMissing') };
    return;
  }
  const r = new SR();
  r.lang = t.lang;
  r.continuous = true;
  r.interimResults = true; // the words show while you speak (Dec 22 2026)
  r.onresult = (e) => {
    const interim = [];
    for (let i = e.resultIndex; i < e.results.length; i++) (e.results[i].isFinal ? t.texts : interim).push(e.results[i][0].transcript);
    t.interim = interim.join('');
    const text = recognized(t);
    // A quiet voice our own level reading missed: recognized words count as speech, otherwise the
    // take would end on "nothing heard" with your words on screen.
    if (text && t.speechMs < t.L.minSpeechMs) { t.heard = true; t.lastSpeechAt = performance.now(); }
    report(t, 'texte', { text });
  };
  r.onerror = (e) => {
    if (e.error === 'aborted') return;
    t.recoError = { code: `recognition_${e.error}`, message: tr('voice.sttImpossible', { why: RECO_ERRORS[e.error] ? tr(RECO_ERRORS[e.error]) : String(e.error) }) };
  };
  t.recoEnded = new Promise((res) => { r.onend = res; });
  t.reco = r;
  try { r.start(); } catch (e) {
    t.recoError = { code: 'recognition_failed', message: tr('voice.sttImpossibleRaw', { message: String(e.message) }) };
  }
}

async function stopRecognition(t) {
  if (t.reco) {
    try { t.reco.stop(); } catch { /* already finished */ }
    await Promise.race([t.recoEnded, new Promise((r) => setTimeout(r, 3000))]);
  }
  const text = recognized(t);
  if (text) return { text };
  return { error: t.recoError ?? { code: 'nothing_understood', message: tr('voice.recoNothing') } };
}
