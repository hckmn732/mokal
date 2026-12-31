// Voice, worker side: speech takes,
// transcription, spoken replies. The microphone itself lives in the offscreen
// document (offscreen/mic.js), speech synthesis in tts.js.
//
// Rules enforced here:
//  - The displayed state comes from the offscreen document (samples received), never from an
//    intention: "Listening" is only set on its "ecoute" message.
//  - A take always has a visible outcome, also spoken aloud if a local
//    voice exists: the request launched, or the error in plain words.
//  - The transcription key only leaves the worker in the request header. With a service that
//    transcribes live, the offscreen document asks here for each connection's token.
//  - Nothing is said aloud while Live is open: its microphone would hear it.
//  - A take resent after a restart is only processed once (its id is
//    also the task's, which tasks.js never restarts twice).
//  - Changing mode does not affect the take: the task runs in the mode
//    current when it starts.
//  - The text heard so far (`partial`) is only shown (app/dictated-text.js): nothing runs before
//    the end of the take.

import { BRAIN_NOTES } from './lines.js';
import { getSettings, voiceRecipient } from './settings.js';
import { getKey } from './keys.js';
import { sttSlot } from './services.js';
import * as instant from './instant.js';
import { ensureOffscreen } from './capture.js';
import * as tts from './tts.js';
import { t, getLang } from './i18n.js';
import { sttReady, openConnection, langOf } from './stt-connect.js';
import { sttService, sttWay, fileModel, FILE_MODEL } from './stt.js';

const TRANSCRIBE_DEADLINE_MS = 30000;
const HANDLED_MAX = 50;
const STOP_VIAS = new Set(['live', 'barre', 'bouton', 'echap_panneau', 'echap_page', 'raccourci', 'pastille', 'bandeau_debogueur', 'onglet_ferme', 'accord_retire']);
// Step results we don't speak (they are displayed): not impossible actions.
const QUIET = new Set(['images_disabled', ...BRAIN_NOTES]);

let v = { status: 'eteint', geste: null, takeId: null, windowId: null, level: 0, heard: null, partial: null, message: null, error: false, speaking: false, at: 0 };
let startTask = async () => ({ ok: false, code: 'internal', message: t('voice.tasksNotWired') });
const listeners = new Set();

export const setTaskStarter = (fn) => { startTask = fn; };
let stopTask = () => {};
export const setTaskStopper = (fn) => { stopTask = fn; };
// { liveOpen(), mode(), held(tab) } (sw.js).
let around = { liveOpen: () => false };
export const setAround = (a) => { around = a; };
export const isDictating = () => !!v.takeId;
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const getVoiceState = () => ({ ...v });

function setV(patch) {
  v = { ...v, ...patch, at: Date.now() };
  for (const fn of listeners) { try { fn(getVoiceState()); } catch { /* panel closed */ } }
}

tts.onSpeaking((on) => setV({ speaking: on }));

// The take whose text is shown while you speak. A late piece of an older take writes nothing.
let textTake = null;
function openText(takeId, windowId) {
  textTake = takeId;
  return { windowId: windowId ?? null, partial: null };
}
function showText(takeId, text) {
  if (takeId === textTake && text && text !== v.partial) setV({ partial: text });
}
function closeText(takeId) {
  if (takeId !== textTake) return {};
  textTake = null;
  return { partial: null };
}

// --- takes in progress and processed takes (outlive the worker) ----------------
const META = 'voiceTakes';
async function getMeta() { return (await chrome.storage.session.get(META))[META] ?? { takes: {}, handled: [] }; }
async function putMeta(m) { await chrome.storage.session.set({ [META]: m }); }

// --- commands ----------------------------------------------------------------
export async function startTake({ windowId, geste = 'bascule', source = 'panneau' }) {
  if (v.takeId) return { ok: false, code: 'take_in_progress', message: t('voice.takeInProgress') };
  if (around.liveOpen()) return { ok: false, code: 'live_running', message: t('voice.micLiveOpen') };
  const s = await getSettings();
  const pre = await sttReady(s, voiceRecipient(s));
  if (!pre.ok) {
    outcome(pre.message, true, s);
    return pre;
  }
  hush(); // you are speaking: Mokal goes quiet
  const takeId = crypto.randomUUID();
  const meta = await getMeta();
  meta.takes[takeId] = { windowId, geste, source, at: Date.now() };
  await putMeta(meta);
  setV({ status: 'ouverture', geste, takeId, level: 0, heardSpeech: false, message: null, error: false, ...openText(takeId, windowId) });
  try {
    await ensureOffscreen();
    const r = await chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'mic-start', takeId, geste, way: sttWay(s), provider: sttService(s).provider, lang: langOf(s.voice), uiLang: getLang() });
    if (!r?.ok) {
      // The error was already reported by the offscreen document (voice-state); we make sure it is displayed.
      if (v.takeId === takeId) end(r?.message ?? t('voice.micNotOpened'), true, s);
      if (r?.code === 'mic_denied') openMicPage();
      return r ?? { ok: false, code: 'mic_failed', message: t('voice.micNotOpened') };
    }
    return { ok: true, takeId };
  } catch (e) {
    end(t('voice.micNotOpenedWhy', { message: String(e.message) }), true, s);
    return { ok: false, code: 'mic_failed', message: t('voice.micNotOpenedWhy', { message: String(e.message) }) };
  }
}

export async function stopTake({ cancel = false } = {}) {
  if (!v.takeId) return { ok: true, rien: true };
  const takeId = v.takeId;
  if (cancel) setV({ status: 'eteint', takeId: null, lastTakeId: takeId, level: 0, ...closeText(takeId) }); // the outcome comes from the offscreen document
  return chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'mic-stop', takeId, cancel }).catch(() => ({ ok: true }));
}

export async function toggle({ windowId, source = 'raccourci' }) {
  if (v.takeId && ['ouverture', 'ecoute', 'sans_son'].includes(v.status)) return stopTake();
  return startTake({ windowId, geste: 'bascule', source });
}

// Silence now: what is being read, what is queued, and what was about to be (a sentence still
// waiting for its voice belongs to an older round). taskId: nothing more is said for that task.
let round = 0;
let mutedTask = null;
export function hush(taskId = null) {
  round++;
  if (taskId) mutedTask = taskId;
  tts.stop();
}

// Mokal is closed or erased: the take is cancelled, the voice goes quiet.
export function stopAll(taskId = null) {
  hush(taskId);
  if (v.takeId) stopTake({ cancel: true }).catch(() => {});
}

function openMicPage() {
  chrome.tabs.create({ url: chrome.runtime.getURL('micro/micro.html') }).catch(() => {});
}

// --- messages from the offscreen document ------------------------------------------
export function fromOffscreen(m, reply) {
  if (m.cmd === 'voice-state') {
    onMicState(m);
    return false;
  }
  if (m.cmd === 'voice-open') { // a connection to the live transcription (offscreen/transcribers.js)
    getSettings().then((s) => openConnection(s, m.use)).then(reply, (e) => reply({ ok: false, code: 'internal', message: e.message }));
    return true;
  }
  if (m.cmd === 'voice-piece') { // Live, by file
    getSettings().then((s) => transcribe(s, m)).then(reply, (e) => reply({ ok: false, code: 'internal', message: e.message }));
    return true;
  }
  if (m.cmd === 'voice-segment') { // phase 22 (I10)
    onSegment(m);
    reply({ ok: true });
    return false;
  }
  if (m.cmd === 'voice-take') {
    handleTake(m).then(reply, (e) => reply({ ok: false, message: e.message }));
    return true;
  }
  return false;
}

async function onMicState(m) {
  // A restarted worker adopts the take the offscreen document is still running.
  if (!v.takeId && ['ouverture', 'ecoute', 'sans_son', 'niveau'].includes(m.state)) {
    const meta = await getMeta();
    const old = meta.takes[m.takeId];
    if (old && !meta.handled.includes(m.takeId)) setV({ takeId: m.takeId, geste: old.geste, ...openText(m.takeId, old.windowId) });
  }
  // The outcome of a take already dropped (cancelled by Stop) or over is displayed anyway, and so
  // are its last words.
  if (m.takeId !== v.takeId && !(m.state === 'erreur' && m.takeId === v.lastTakeId) && !(m.state === 'texte' && m.takeId === textTake)) return;
  switch (m.state) {
    case 'ouverture': setV({ status: 'ouverture' }); break;
    case 'ecoute': setV({ status: 'ecoute', level: m.level ?? 0 }); break;
    case 'niveau': if (v.status === 'ecoute') setV({ level: m.level, heardSpeech: m.heard }); break;
    case 'texte': showText(m.takeId, String(m.text ?? '').trim()); break;
    case 'sans_son': setV({ status: 'sans_son', level: 0, message: m.message, error: true }); break;
    case 'envoi': setV({ status: 'transcription', level: 0, takeId: null, lastTakeId: m.takeId, message: null, error: false }); break;
    case 'erreur': {
      segments.delete(m.takeId);
      // What was heard before the failure is not lost: it can be put back in the box.
      setV({ ...closeText(m.takeId), ...(m.kept ? { pending: { text: m.kept, code: m.code, recipient: null } } : {}) });
      const meta = await getMeta();
      delete meta.takes[m.takeId];
      await putMeta(meta);
      if (m.code === 'mic_denied') openMicPage();
      if (m.code === 'take_cancelled') setV({ status: 'eteint', takeId: null, level: 0, message: m.message, error: false }); // you stopped: silence
      else end(m.message, true);
      break;
    }
    default:
  }
}

function end(message, error, s) {
  setV({ status: 'eteint', takeId: null, level: 0 });
  outcome(message, error, s);
}

// Visible outcome, also spoken if a local voice exists ("spoken answers" setting).
async function outcome(message, error, s) {
  setV({ message, error });
  const settings = s ?? await getSettings();
  if (settings.voice.reply !== 'jamais') say(message, settings, true);
}

// Phase 22 (I10): chunks of a take, cut at each pause and transcribed while you speak.
// Lost if the worker restarts: the whole audio is then sent, as before.
const segments = new Map(); // takeId -> Map(index -> Promise<result>)
export const segmentStats = { sent: 0, joined: 0, fallback: 0 };
function onSegment(m) {
  // Stored right away (before any wait): the take may arrive just after.
  if (!segments.has(m.takeId)) segments.set(m.takeId, new Map());
  segmentStats.sent += 1;
  const parts = segments.get(m.takeId);
  parts.set(m.index, getSettings().then((s) => transcribe(s, m)).then((r) => {
    if (r.ok) { (parts.texts ??= [])[m.index] = String(r.text ?? '').trim(); showText(m.takeId, heardSoFar(parts.texts)); }
    return r;
  }));
}
// In order, up to the first piece still missing.
function heardSoFar(texts) {
  const until = texts.findIndex((x) => x === undefined);
  return (until < 0 ? texts : texts.slice(0, until)).filter(Boolean).join(' ');
}

async function transcribeTake(s, m) {
  const parts = segments.get(m.takeId);
  segments.delete(m.takeId);
  if (m.segCount && (m.tail || m.tailSilent) && parts?.size === m.segCount) {
    const done = await Promise.all([...Array(m.segCount).keys()].map((i) => parts.get(i)));
    if (done.every((r) => r?.ok)) {
      const last = m.tail ? await transcribe(s, { audio: m.tail, mime: m.mime }) : { ok: true, text: '' };
      if (last.ok) {
        segmentStats.joined += 1;
        return { ok: true, text: [...done, last].map((r) => String(r.text ?? '').trim()).filter(Boolean).join(' '), segments: m.segCount + (m.tail ? 1 : 0) };
      }
    }
  }
  if (m.segCount) segmentStats.fallback += 1;
  return transcribe(s, m);
}

async function handleTake(m) {
  const meta = await getMeta();
  if (meta.handled.includes(m.takeId)) return { ok: true, deja: true };
  const info = meta.takes[m.takeId] ?? {};
  if (v.takeId === m.takeId) setV({ takeId: null });
  setV({ status: 'transcription', level: 0, message: null, error: false });
  const s = await getSettings();
  let text = m.text ?? null;
  if (text === null) {
    const t0 = performance.now();
    const r = await transcribeTake(s, m);
    setV({ lastTranscribeMs: Math.round(performance.now() - t0) });
    if (!r.ok) {
      await markHandled(m.takeId);
      // What was already heard is not lost: it can be put back in the box.
      const kept = textTake === m.takeId ? v.partial : null;
      setV({ ...closeText(m.takeId), ...(kept ? { pending: { text: kept, code: r.code, recipient: null }, message: r.message, error: true } : {}) });
      end(r.message, true, s);
      return { ok: true, issue: r.code };
    }
    text = r.text;
  }
  text = String(text).trim();
  if (!text) {
    await markHandled(m.takeId);
    setV(closeText(m.takeId));
    end(t('voice.nothingUnderstood'), true, s);
    return { ok: true, issue: 'nothing_understood' };
  }
  setV({ status: 'eteint', heard: text });
  showText(m.takeId, text);
  // Phase 22 (I8): short sentence recognized in full → instant command, no model.
  const ins = instant.match(text);
  if (ins) {
    const ir = await instant.run(ins, { windowId: info.windowId, stopTask, mode: around.mode?.(), held: around.held });
    if (!ir.toModel) {
      await markHandled(m.takeId);
      setV({ message: t('voice.heardMessage', { text, message: String(ir.message) }), error: !ir.ok, pending: null, instant: ir.ok ? { kind: ir.kind, ms: ir.ms } : null, ...closeText(m.takeId) });
      return { ok: true, instant: ir };
    }
  }
  const r = await startTask({ id: m.takeId, request: text, windowId: info.windowId, source: 'voix' });
  await markHandled(m.takeId);
  const note = m.note ? ` ${m.note}` : '';
  if (r.ok) setV({ message: t('voice.heardNote', { text, note }), error: false, pending: null, ...closeText(m.takeId) });
  else {
    // Nothing is lost: the heard request stays displayed, ready to relaunch.
    const message = t('voice.heardMessage', { text, message: String(r.message) });
    setV({ pending: { text, code: r.code, recipient: r.recipient ?? null }, message, error: true, ...closeText(m.takeId) });
    outcome(message, true, s);
  }
  return { ok: true };
}

async function markHandled(takeId) {
  const meta = await getMeta();
  delete meta.takes[takeId];
  meta.handled = [takeId, ...meta.handled.filter((x) => x !== takeId)].slice(0, HANDLED_MAX);
  await putMeta(meta);
}

export const clearPending = () => setV({ pending: null });

// --- transcription of a sound file, OpenAI format ----------------------------
// Text keys (the text itself is resolved when used: the language may change).
const HTTP_ERRORS = {
  401: 'voice.errKeyRefused',
  403: 'voice.errAccessDenied',
  404: 'voice.errNotFound',
  413: 'voice.errTooLong',
  429: 'voice.errTooMany',
};

export async function transcribe(s, m) {
  const vs = s.voice;
  const model = fileModel(s);
  if (!model) return { ok: false, code: 'transcription_no_file', message: t('voice.sttNoFile') };
  const key = await getKey(sttSlot(s));
  if (!key) return { ok: false, code: 'transcription_no_key', message: t('voice.sttNoKey') };
  const bytes = Uint8Array.from(atob(m.audio), (c) => c.charCodeAt(0));
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: m.mime }), `voix.${/wav/.test(m.mime) ? 'wav' : 'webm'}`);
  form.append('model', model);
  const lang = langOf(vs).split('-')[0];
  if (model === FILE_MODEL) form.append('languages[]', lang);
  else {
    form.append('language', lang);
    form.append('response_format', 'json');
  }
  let res;
  try {
    res = await fetch(`${vs.baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}` },
      body: form,
      signal: AbortSignal.timeout(TRANSCRIBE_DEADLINE_MS),
      credentials: 'omit',
    });
  } catch (e) {
    const why = e.name === 'TimeoutError' ? t('voice.noAnswerIn', { s: TRANSCRIBE_DEADLINE_MS / 1000 }) : t('voice.serviceUnreachable');
    return { ok: false, code: 'transcription_unreachable', detail: `${e.name} : ${e.message}`, message: t('voice.sttImpossible', { why }) };
  }
  if (!res.ok) {
    const why = t(HTTP_ERRORS[res.status] ?? (res.status >= 500 ? 'voice.errServiceDown' : 'voice.errRefused'));
    return { ok: false, code: 'transcription_refused', status: res.status, message: t('voice.sttImpossibleStatus', { why, status: res.status }) };
  }
  let body;
  try { body = await res.json(); } catch {
    return { ok: false, code: 'transcription_unreadable', message: t('voice.sttUnreadable') };
  }
  if (typeof body?.text !== 'string') return { ok: false, code: 'transcription_unreadable', message: t('voice.sttNoText') };
  return { ok: true, text: body.text };
}

// --- spoken replies -----------------------------------------------------------
let noVoiceSaidFor = null;
async function say(text, s, force = false, taskId = null) {
  const mine = round;
  const vs = s.voice;
  if (around.liveOpen() || (vs.reply === 'jamais' && !force)) return;
  const voice = await tts.pickVoice({ ...vs, lang: langOf(vs) });
  if (mine !== round || around.liveOpen()) return;
  if (!voice) {
    // Once per task (or per take outcome): we say it on screen.
    if (noVoiceSaidFor !== (taskId ?? text)) {
      noVoiceSaidFor = taskId ?? text;
      setV({ noVoice: t('voice.noLocalVoice', { lang: langOf(vs) }) });
    }
    return;
  }
  setV({ noVoice: null });
  tts.speak(text, voice);
}

// "Listen" on a result card: speaks this text now, even if spoken
// replies are set to "jamais" (it is an explicit request).
export async function speakNow(text) {
  const said = String(text ?? '').trim();
  if (!said) return { ok: false, code: 'nothing_to_say', message: t('voice.nothingToSay') };
  if (around.liveOpen()) return { ok: false, code: 'live_running', message: t('voice.liveNoSpeech') };
  const s = await getSettings();
  await say(said.slice(0, 1000), s, true);
  return v.noVoice ? { ok: false, code: 'no_voice', message: v.noVoice } : { ok: true };
}

// Follows the task state: speaks the "say" lines, impossible actions, and the outcome.
let seen = { taskId: null, steps: 0, notes: 0, ended: false };
export async function onTaskState(state) {
  const task = state.task;
  if (!task) return;
  if (seen.taskId !== task.id) seen = { taskId: task.id, steps: 0, notes: 0, ended: false };
  const mine = round;
  const s = await getSettings();
  const policy = s.voice.reply;
  // A request spoken in Live is answered in writing, even if Live was closed since.
  const wants = mine === round && task.id !== mutedTask && task.source !== 'live' && (policy === 'toujours' || (policy === 'voix' && task.source === 'voix'));
  const lines = task.steps.filter((x) => x.kind === 'line' && x.endedAt);
  const fresh = lines.slice(seen.steps);
  seen.steps = lines.length;
  // A note that changes how the task works (Drive impossible → Guide) is said, like an impossible action.
  const notes = (task.notes ?? []).filter((n) => n.code === 'drive_fallback');
  const freshNotes = notes.slice(seen.notes ?? 0);
  seen.notes = notes.length;
  if (wants) for (const n of freshNotes) say(n.message, s, false, task.id);
  if (wants) {
    for (const st of fresh) {
      const r = st.result ?? {};
      if (r.say) say(r.message, s, false, task.id);
      else if (r.ok === false && r.code && !QUIET.has(r.code) && !STOP_VIAS.has(task.outcome?.via)) say(r.message, s, false, task.id);
    }
  }
  const active = task.status === 'en_cours' || task.status === 'en_pause';
  if (!active && !seen.ended) {
    seen.ended = true;
    if (STOP_VIAS.has(task.outcome?.via)) return hush(); // you stopped: silence, the queue included
    const lastSay = [...lines].reverse().find((x) => x.result?.say);
    if (wants && task.outcome?.message && !(task.status === 'terminee' && lastSay)) say(task.outcome.message, s, false, task.id);
  }
  if (task.status === 'en_pause' && wants && task.pause?.message && seen.pauseAt !== task.pause.at) {
    seen.pauseAt = task.pause.at;
    say(task.pause.message, s, false, task.id);
  }
}

// When the worker starts: the offscreen document resends whatever had no outcome.
export async function onBoot() {
  const open = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }).catch(() => []);
  if (open.length) chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'worker-boot' }).catch(() => {});
}

export async function voiceView() {
  return { state: getVoiceState(), voices: await tts.localVoices() };
}
