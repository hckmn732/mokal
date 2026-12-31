// Live, worker side (Dec 30 2026): Mokal listens and writes what you say; each sentence becomes a
// request, answered in writing. It never speaks: no voice model, no spoken conversation.
//
//  - The microphone and the sentences live in the offscreen document (offscreen/live.js); the
//    service is the dictation's (lib/stt.js).
//  - Same mode, same barrier, same confirmations as a typed request. A confirmation is never
//    answered by voice: an open microphone hears everyone.
//  - Short commands ("descends", "pause") run at once, without the brain (lib/instant.js). "Stop"
//    stops the task and empties the waiting list; with nothing running, it ends Live.
//  - A sentence said during a task waits its turn, in view, with its own ✕ (lib/waiting-list.js).
//  - The brain is told that the words come from an open microphone and may not be for it
//    (prompt.openMic). ASIDE_MAX sentences in a row left aside: Live ends.
//  - Every sentence is processed once, even if the worker restarts: what must survive is kept in
//    session memory.
//  - End: Stop, Esc×2, stop shortcut, Live button, "stop", silence, daily cap, or the service.

import { getSettings, liveRecipient, spentToday, addSpend } from './settings.js';
import { ensureOffscreen } from './capture.js';
import { t, getLang, SPEECH_LOCALE } from './i18n.js';
import { sttReady, langOf } from './stt-connect.js';
import { sttService, sttWay, sttName, pricePerMin } from './stt.js';
import { waitingList } from './waiting-list.js';
import { match, run as runInstant } from './instant.js';
import { BRAIN_NOTES } from './lines.js';
import { STATUS_LABELS } from './state.js';
import { journalStart, journalAdd, journalText, hasJournal } from './live-journal.js';

export { journalText };

const STORE = 'liveSession';
const WAITING_MAX = 5;
const ASIDE_MAX = 5;
const HANDLED_MAX = 100;
export const liveTimings = { silenceS: null }; // the bench shortens it; null: the setting

const OFF = { status: 'eteint', sessionId: null, windowId: null, listening: false, partial: null };
let L = { ...OFF, message: null, error: false, waiting: [], cost: 0, pending: null, at: 0 };
let wired = null; // { startTask, stopTask, getState, subscribe, held, preRead, dictating, hush } (sw.js)
// What outlives the worker: { sessionId, windowId, handled, waiting, ms, perMin, cost, cap, aside, taskId }.
let S = null;
let ended = null; // the session just closed: its last seconds of sound are still to be counted
let waiting = waitingList(WAITING_MAX);
const listeners = new Set();

export const wire = (w) => { wired = w; w.subscribe(onTasks); };
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const getLiveState = () => ({ ...L });
export const isLive = () => !!L.sessionId;
export const liveWindow = () => (L.sessionId ? L.windowId : null);
export const clearPending = () => setL({ pending: null });
function setL(patch) {
  L = { ...L, ...patch, at: Date.now() };
  for (const fn of listeners) { try { fn(getLiveState()); } catch { /* panel closed */ } }
}
const save = () => (S ? chrome.storage.session.set({ [STORE]: { ...S, waiting: waiting.list() } }).catch(() => {}) : null);
const toOffscreen = (msg) => chrome.runtime.sendMessage({ target: 'offscreen', ...msg }).catch(() => null);
const isRunning = (task) => !!task && ['en_cours', 'en_pause'].includes(task.status);
const taskNow = () => wired?.getState().task;

// --- Start and end -------------------------------------------------------------------

// A lock taken before the first await: two quick starts cannot both open a session.
let starting = false;
export async function startLive(args) {
  if (L.sessionId || starting) return { ok: false, code: 'live_running', message: t('voice.liveRunning') };
  if (wired.dictating()) return { ok: false, code: 'take_in_progress', message: t('voice.liveMicBusy') };
  starting = true;
  try {
    return await openLive(args);
  } finally {
    starting = false;
  }
}
export const isStarting = () => starting;

async function openLive({ windowId }) {
  const s = await getSettings();
  const svc = sttService(s);
  const perMin = pricePerMin(s);
  const cap = s.live.dailyCapUsd;
  let ready = await sttReady(s, liveRecipient(s));
  if (ready.ok && perMin > 0 && cap > 0 && (await spentToday()) >= cap) ready = { ok: false, code: 'live_cap_reached', message: t('voice.liveCapReached', { cap: cap.toFixed(2) }) };
  if (!ready.ok) { setL({ message: ready.message, error: true }); return ready; }
  wired.hush(); // you are going to speak: Mokal goes quiet
  const sessionId = crypto.randomUUID();
  S = { sessionId, windowId, handled: [], ms: 0, perMin, cost: 0, cap, aside: 0, taskId: null };
  waiting = waitingList(WAITING_MAX);
  setL({ status: 'connexion', sessionId, windowId, service: sttName(svc), listening: false, partial: null, message: null, error: false, waiting: [], cost: 0, pending: null, journal: true });
  journalStart({ service: sttName(svc), model: svc.model });
  await save();
  let r;
  try {
    await ensureOffscreen();
    const lang = langOf(s.voice);
    r = await chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'live-start', sessionId, way: sttWay(s), provider: svc.provider, lang: SPEECH_LOCALE[lang] ?? lang, silenceS: liveTimings.silenceS ?? s.live.silenceStopS, uiLang: getLang() });
  } catch (e) {
    r = { ok: false, message: e.message };
  }
  // A session this worker lost track of still runs there: it is stopped, so the microphone is
  // never left open behind an "off" state.
  if (r?.code === 'live_running') toOffscreen({ cmd: 'live-stop' });
  if (!r?.ok) {
    const bad = r ?? { ok: false, code: 'live_failed', message: t('voice.liveImpossible') };
    if (L.sessionId === sessionId) over(bad.code ?? 'live_failed', bad.message ?? t('voice.liveImpossible'), true);
    return bad;
  }
  sendBusy(true);
  return { ok: true, sessionId };
}

// Session over, whoever ended it.
function over(code, message, error) {
  journalAdd('end', { code, message });
  if (code === 'mic_denied') chrome.tabs.create({ url: chrome.runtime.getURL('micro/micro.html') }).catch(() => {});
  ended = S;
  S = null;
  waiting.clear();
  chrome.storage.session.remove(STORE).catch(() => {});
  setL({ ...OFF, waiting: [], message, error, endCode: code });
}

export function stopLive(why = 'stopped', message = null) {
  const sessionId = L.sessionId;
  toOffscreen({ cmd: 'live-stop', sessionId, why }); // even unknown here: the offscreen document may still hold one
  if (!sessionId) return { ok: true, rien: true };
  over(`live_${why}`, message ?? t('voice.liveStopped'), why !== 'stopped');
  return { ok: true };
}

// --- Messages from the offscreen document --------------------------------------------

export function fromOffscreen(m, reply) {
  if (m.cmd === 'live-state') { onState(m); return false; }
  if (m.cmd === 'live-turn') {
    onTurn(m).then(reply, (e) => reply({ ok: false, message: e.message }));
    return true;
  }
  return false;
}

async function onState(m) {
  await booted;
  if (m.sessionId !== L.sessionId) {
    if (m.state === 'fin' && m.sessionId === ended?.sessionId) countCost(m.ms, ended);
    return;
  }
  switch (m.state) {
    case 'connexion': setL({ status: 'connexion' }); break;
    case 'connecte': journalAdd('connected'); setL({ status: 'connecte', message: null, error: false }); break;
    case 'reconnexion': journalAdd('again'); setL({ status: 'connexion' }); break;
    case 'reconnecte': journalAdd('connected'); setL({ status: 'connecte' }); break;
    case 'ecoute': setL({ listening: true, message: null, error: false }); break;
    case 'sans_son': setL({ listening: false, message: m.message, error: true }); break;
    // You start speaking: the page is read in advance, on this computer.
    case 'tu_parles': if (!isRunning(taskNow())) wired.preRead(L.windowId); break;
    case 'texte': setL({ partial: m.text || null }); break;
    case 'compte': countCost(m.ms); break;
    // This sentence was lost by the service: what was heard of it can be put back.
    case 'erreur':
      journalAdd('error', { message: m.message, soundMs: m.trace?.soundMs, got: m.trace?.got });
      setL({ partial: null, message: m.message, error: true, ...(m.kept ? { pending: { text: m.kept } } : {}) });
      break;
    case 'fin':
      await countCost(m.ms);
      if (m.sessionId === L.sessionId) over(m.code, m.message, m.code !== 'live_stopped');
      break;
    default:
  }
}

// Sound sent so far, in milliseconds, times the price of a minute.
async function countCost(ms, c = S) {
  if (!c || !(ms > c.ms)) return;
  const usd = ((ms - c.ms) / 60000) * (c.perMin ?? 0);
  c.ms = ms;
  c.cost += usd;
  save();
  if (!(usd > 0)) return;
  const total = await addSpend(usd);
  if (S !== c) return;
  setL({ cost: c.cost });
  if (c.cap > 0 && total >= c.cap) stopLive('cap', t('voice.liveCapReached', { cap: c.cap.toFixed(2) }));
}

// --- Your sentences ------------------------------------------------------------------

const YES_NO = /^(oui|non|ok|okay|d accord|vas y|confirme|annule|yes|no|confirm|cancel)$/;
const bare = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();

async function onTurn({ sessionId, turnId, text, user }) {
  await booted;
  if (!S || sessionId !== S.sessionId || S.handled.includes(turnId)) return { ok: true };
  S.handled = [turnId, ...S.handled].slice(0, HANDLED_MAX);
  setL({ partial: null });
  // The service judged it is not you speaking (Fish).
  if (!user) { journalAdd('notYou', { text }); await save(); return { ok: true }; }
  journalAdd('heard', { text });
  const task = taskNow();
  const cmd = match(text);
  if (cmd?.kind === 'stop') {
    const busy = isRunning(task) || waiting.list().length > 0;
    journalAdd('instant', { message: t('worker.instantStop') });
    if (!busy) { stopLive('stopped'); return { ok: true }; }
    waiting.clear();
    publishWaiting();
    if (isRunning(task)) wired.stopTask('live');
    setL({ message: t('worker.instantStop'), error: false });
    return { ok: true };
  }
  // Meant for the confirmation on screen: neither taken as its answer, nor kept for later.
  if (task?.confirm && YES_NO.test(bare(text))) {
    journalAdd('confirm');
    setL({ message: t('voice.liveConfirmOnScreen'), error: true });
    await save();
    return { ok: true };
  }
  if (!waiting.add({ id: turnId, text })) {
    journalAdd('full');
    setL({ message: t('voice.liveFull', { max: WAITING_MAX }), error: true, pending: { text } });
    await save();
    return { ok: true };
  }
  await save(); // from here the sentence outlives the worker
  if (isRunning(task) || pumping) { journalAdd('waits'); publishWaiting(); } else pump();
  return { ok: true };
}
function publishWaiting() { save(); setL({ waiting: waiting.list() }); }

export function unwait(id) {
  if (waiting.remove(id)) { journalAdd('removed'); publishWaiting(); }
  return { ok: true };
}

// The next sentences, one after the other, as long as no task runs.
let pumping = false;
async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (S && !isRunning(taskNow())) {
      const turn = waiting.next();
      if (!turn) break;
      publishWaiting();
      if (!(await act(turn))) break;
    }
  } finally {
    pumping = false;
  }
}

// One sentence: a command run at once, or a request. false: it could not start.
async function act({ id, text }) {
  const { windowId } = S;
  const cmd = match(text);
  if (cmd && cmd.kind !== 'stop') {
    const r = await runInstant(cmd, { windowId, mode: wired.getState().mode, held: wired.held });
    if (!r.toModel) {
      journalAdd('instant', { message: r.message });
      if (S) setL({ message: r.message, error: !r.ok });
      return true;
    }
  }
  const taskId = `live-${id}`;
  if (S) S.taskId = taskId;
  const r = await wired.startTask({ id: taskId, request: text, windowId, source: 'live' });
  if (r.ok) { journalAdd('started'); setL({ message: null, error: false, pending: null }); save(); return true; }
  // Nothing is lost: the sentence can be put back in the box.
  journalAdd('notStarted', { message: r.message });
  setL({ pending: { text: [L.pending?.text, text].filter(Boolean).join('\n'), code: r.code, recipient: r.recipient ?? null }, message: r.message, error: true });
  return false;
}

// Your correction of the text (the sentence does not leave), or Enter (it leaves now).
export const dropSentence = () => { setL({ partial: null }); return toOffscreen({ cmd: 'live-drop' }); };
export const cutSentence = () => toOffscreen({ cmd: 'live-cut' });

// --- Tasks ---------------------------------------------------------------------------

let lastBusy = null;
function sendBusy(force = false) {
  const busy = isRunning(taskNow());
  if (!force && busy === lastBusy) return;
  lastBusy = busy;
  toOffscreen({ cmd: 'live-busy', sessionId: L.sessionId, busy });
}

// The brain only wrote "done": the words were not for it.
const leftAside = (task) => task.status === 'terminee' && task.steps.filter((x) => x.kind === 'line' && !BRAIN_NOTES.has(x.result?.code)).every((x) => /^(done|observe|look)\b/.test(x.line));

function onTasks({ task }) {
  if (!S) return;
  sendBusy();
  if (!task || isRunning(task)) return;
  if (task.id === S.taskId) {
    S.taskId = null;
    const aside = leftAside(task);
    S.aside = aside ? S.aside + 1 : 0;
    journalAdd(aside ? 'aside' : 'task', { status: STATUS_LABELS[task.status], message: task.outcome?.message });
    if (S.aside >= ASIDE_MAX) { stopLive('aside', t('voice.liveAside', { n: ASIDE_MAX })); return; }
    save();
  }
  pump();
}

// --- Worker woken up again (MV3): the session is found back --------------------------

const booted = (async () => {
  const { [STORE]: saved } = await chrome.storage.session.get(STORE).catch(() => ({}));
  if (!saved?.sessionId || S) return;
  const st = await toOffscreen({ cmd: 'live-status' });
  if (S) return;
  if (st?.sessionId !== saved.sessionId) { chrome.storage.session.remove(STORE).catch(() => {}); return; }
  const { waiting: kept, ...rest } = saved;
  S = rest;
  waiting = waitingList(WAITING_MAX, kept);
  const service = sttName(sttService(await getSettings()));
  setL({ status: st.open ? 'connecte' : 'connexion', sessionId: S.sessionId, windowId: S.windowId, service, listening: !!st.listening, waiting: waiting.list(), cost: S.cost, journal: await hasJournal() });
  if (wired && !isRunning(taskNow())) pump();
})();
