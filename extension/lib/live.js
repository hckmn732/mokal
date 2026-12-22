// Live mode, worker side (phase 8, three voice services since Dec 19 2026):
// temporary token, opening the session in the offscreen document, voice tools,
// true state, cost, end.
//
//  - The key stays here: it is only used to obtain a temporary token (and, for
//    Gemini, to create the interaction). The offscreen document only receives
//    that token. Services: lib/live-services.js.
//  - Nothing is sent before your consent for this recipient (continuous voice).
//  - The voice only acts by asking Mokal for a task (mokal_task tool): same
//    mode, same barrier, same confirmations as a typed request.
//  - Simple gestures (mokal_quick, Dec 22 2026: scroll, play, pause, sound) run without the
//    brain, from a closed list (lib/instant.js); any doubt becomes a task with the person's words.
//  - Long tasks (Gemini, Fish): mokal_task answers "in progress" after 10 s and
//    asks for mokal_wait, which waits at most 12 s, in a loop (the "relay",
//    tested on Dec 19). If the task ends while nobody waits for it, Mokal pushes
//    the result itself when the service allows it (OpenAI, Fish).
//  - End: Stop, Esc×2, stop shortcut, Live button, silence, daily cap, or the service.
//  - Journal (Dec 21 2026, lib/live-journal.js): what was said, each tool call and its answer;
//    a turn where the person spoke and the voice answered without any tool is noted, and the
//    panel offers to ask Mokal with the person's own words (never sent by itself).

import { getSettings, liveRecipient, hasConsent, liveService, spentToday, addSpend } from './settings.js';
import { ensureOffscreen } from './capture.js';
import { t, getLang } from './i18n.js';
import { CAPS, liveKey, openService, geminiCloser } from './live-services.js';
import { scopedExec, inScope, outOfScopeMessage } from './scope.js';
import { gesture, GESTURES } from './instant.js';
import { BRAIN_NOTES } from './lines.js';
import { journalStart, journalAdd, journalIgnored, journalText, hasJournal } from './live-journal.js';

export { journalText };

const TOOL_TASK_MAX_MS = 180000; // OpenAI: the answer may wait for the end of the task
// Timings; the bench shortens them (test/voices.mjs), nothing else changes them.
export const liveTimings = {
  relayFirstMs: 10000, // mokal_task answers "in progress" after this
  relayWaitMs: 12000, // mokal_wait waits at most this
  pushGraceMs: 1500, // a mokal_wait may still come before Mokal pushes the result
  costEveryMs: 15000,
  noActionMs: 2500, // the voice answered and asked Mokal nothing for this long: noted
  silenceS: null, // null: the setting (30 s at least)
};
const STORE = 'liveSession';

let L = { status: 'eteint', sessionId: null, listening: false, speaking: false, message: null, error: false, you: null, mokal: null, at: 0 };
let tasks = null; // { startTask, stopTask, getState, subscribe } (wired by sw.js)
let windowId = null;
let current = null; // { provider, caps, close, vision, startedAt, lastCostAt, cost, cap }
let relay = null; // { taskId, delivered, waiters }
const listeners = new Set();

export const wire = (tk) => {
  tasks = tk;
  tasks.subscribe(onTasks);
};
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const getLiveState = () => ({ ...L });
export const isLive = () => !!L.sessionId;
export const liveWindow = () => (L.sessionId ? windowId : null);
function setL(patch) {
  L = { ...L, ...patch, at: Date.now() };
  for (const fn of listeners) { try { fn(getLiveState()); } catch { /* panel closed */ } }
}

// Built when used, in the interface language (the voice answers in it). With the page's images
// (Gemini), the voice is told it sees them but still cannot act: only mokal_task acts.
export const instructions = (caps = CAPS.openai, { vision = false } = {}) => [
  'voice.liveInstrWho',
  'voice.liveInstrLang',
  vision ? 'voice.liveInstrToolVision' : 'voice.liveInstrTool',
  'voice.liveInstrOnlyTool',
  'voice.liveInstrGesture',
  vision ? 'voice.liveInstrSeesVision' : 'voice.liveInstrSees',
  'voice.liveInstrNoRead',
  ...(caps.lateResult ? [] : ['voice.liveInstrRelay', 'voice.liveInstrNext']),
  'voice.liveInstrWait',
  'voice.liveInstrQuick',
  'voice.liveInstrShort',
  'voice.liveInstrCant',
  'voice.liveInstrPageText',
  'voice.liveInstrStop',
].map((k) => t(k)).join(' ');

const noArgs = { type: 'object', properties: {} };
export const tools = (caps = CAPS.openai) => [
  {
    type: 'function',
    name: 'mokal_task',
    description: `${t('voice.liveToolOnly')} ${t(caps.lateResult ? 'voice.liveToolTask' : 'voice.liveToolTaskRelay')}`,
    parameters: { type: 'object', properties: { request: { type: 'string', description: t('voice.toolParamRequest') } }, required: ['request'] },
  },
  {
    type: 'function',
    name: 'mokal_quick',
    description: t('voice.toolQuick'),
    parameters: { type: 'object', properties: { action: { type: 'string', enum: [...GESTURES], description: t('voice.toolParamAction') }, request: { type: 'string', description: t('voice.toolParamWords') } }, required: ['action', 'request'] },
  },
  ...(caps.lateResult ? [] : [{ type: 'function', name: 'mokal_wait', description: t('voice.toolWait'), parameters: noArgs }]),
  { type: 'function', name: 'mokal_follow', description: t('voice.toolFollow'), parameters: noArgs },
  { type: 'function', name: 'mokal_read', description: t('voice.toolRead'), parameters: noArgs },
  { type: 'function', name: 'mokal_stop', description: t('voice.toolStop'), parameters: noArgs },
];

async function preflight(s, svc) {
  if (!svc.baseUrl || !svc.model) return { ok: false, code: 'live_not_configured', message: t('voice.liveNotConfigured') };
  const key = await liveKey(s, svc);
  if (!key) return { ok: false, code: 'live_no_key', message: t(svc.provider === 'openai' ? 'voice.liveNoKey' : 'voice.liveNoKeyService', { service: svc.provider === 'gemini' ? 'Gemini' : 'Fish' }) };
  const rec = liveRecipient(s);
  if (!(await hasConsent(rec))) return { ok: false, code: 'live_consent_required', recipient: rec, message: t('voice.liveConsentAsk') };
  if (!(await chrome.permissions.contains({ origins: [`${rec.origin}/*`] }))) {
    return { ok: false, code: 'live_consent_required', recipient: rec, message: t('voice.chromeNotAllowed', { origin: rec.origin }) };
  }
  const caps = CAPS[svc.provider];
  const cap = s.live.dailyCapUsd;
  if (caps.perMin > 0 && cap > 0 && (await spentToday()) >= cap) {
    return { ok: false, code: 'live_cap_reached', message: t('voice.liveCapReached', { cap: cap.toFixed(2) }) };
  }
  return { ok: true, key };
}

// Review S1: a lock taken before the first await, so two quick starts (double click on the
// bar's button) cannot both open a session; the second is told Live is already starting.
let starting = false;
export async function startLive(args) {
  if (L.sessionId || starting) return { ok: false, code: 'live_running', message: t('voice.liveRunning') };
  starting = true;
  try {
    return await openLive(args);
  } finally {
    starting = false;
  }
}

async function openLive({ windowId: w }) {
  const s = await getSettings();
  const svc = liveService(s);
  const caps = CAPS[svc.provider];
  const pre = await preflight(s, svc);
  if (!pre.ok) { setL({ message: pre.message, error: true }); return pre; }
  const sessionId = crypto.randomUUID();
  windowId = w;
  relay = null;
  setL({ status: 'connexion', sessionId, provider: svc.provider, listening: false, speaking: false, message: null, error: false, you: null, mokal: null, task: null, warn: null, noAction: null, cost: 0, startedAt: Date.now(), journal: true });
  turn = null;
  lastTurn = null;
  const vision = svc.provider === 'gemini' && !!svc.vision;
  journalStart({ provider: svc.provider, model: svc.model, vision, hearsYou: caps.hearsYou !== false });
  const o = await openService(svc, pre.key, { instructions: instructions(caps, { vision }), tools: tools(caps) });
  if (!o.ok) { journalAdd('end', { code: o.code ?? 'live_failed', message: o.message }); setL({ status: 'eteint', sessionId: null, message: o.message, error: true }); return o; }
  current = { provider: svc.provider, caps, close: o.close ?? null, vision, startedAt: Date.now(), lastCostAt: null, cost: 0, cap: s.live.dailyCapUsd };
  // Session memory only (cleared with Chrome): a woken worker can still revoke the token.
  await chrome.storage.session.set({ [STORE]: { sessionId, provider: svc.provider, windowId: w, vision, revoke: o.revoke ?? null } }).catch(() => {});
  // Review I3: if the offscreen document cannot open, the session is still undone (token
  // revoked, state cleared) instead of staying "connecting" for good.
  let r;
  try {
    await ensureOffscreen();
    r = await chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'live-start', sessionId, ...o.start, silenceS: liveTimings.silenceS ?? s.live.silenceStopS, uiLang: getLang() })
      .catch((e) => ({ ok: false, message: e.message }));
  } catch (e) {
    r = { ok: false, message: e.message };
  }
  // A session the worker lost track of (worker restarted) still runs there: stop it, so the
  // mic is never left open behind an "off" state.
  if (r?.code === 'live_running') chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'live-stop', why: 'stopped' }).catch(() => {});
  if (!r?.ok) {
    journalAdd('end', { code: r?.code ?? 'live_failed', message: r?.message ?? null });
    if (L.sessionId === sessionId) setL({ status: 'eteint', sessionId: null, message: r?.message ?? t('voice.liveImpossible'), error: true });
    if (r?.code === 'mic_denied') chrome.tabs.create({ url: chrome.runtime.getURL('micro/micro.html') }).catch(() => {});
    await finish();
    return r ?? { ok: false, code: 'live_failed', message: t('voice.liveImpossible') };
  }
  return { ok: true, sessionId };
}

// Session over (whoever ended it): token revoked, cost counted, state cleared.
async function finish() {
  const c = current;
  current = null;
  relay = null;
  clearTimeout(turnTimer);
  turn = null;
  lastTurn = null;
  clearInterval(costTimer);
  costTimer = null;
  clearInterval(visionTimer);
  visionTimer = null;
  chrome.storage.session.remove(STORE).catch(() => {});
  if (!c) return;
  await countCost(c);
  if (c.close) await c.close().catch(() => {});
}

export function stopLive(why = 'stopped', message = null) {
  if (!L.sessionId) {
    // Nothing known here, but the offscreen document may still hold a session (review S1):
    // Stop always reaches it.
    chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'live-stop', why }).catch(() => {});
    return { ok: true, rien: true };
  }
  const sessionId = L.sessionId;
  closeTurn();
  journalAdd('end', { code: `live_${why}`, message: message ?? null });
  setL({ status: 'eteint', sessionId: null, listening: false, speaking: false, noAction: null, message: message ?? t('voice.liveStopped'), error: why !== 'stopped' });
  chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'live-stop', sessionId, why }).catch(() => {});
  finish();
  return { ok: true };
}

// --- Cost and daily cap ------------------------------------------------------

let costTimer = null;
async function countCost(c = current) {
  if (!c?.lastCostAt) return;
  const now = Date.now();
  const perMin = c.vision ? (c.caps.perMinVision ?? c.caps.perMin) : c.caps.perMin;
  const usd = ((now - c.lastCostAt) / 60000) * perMin;
  c.lastCostAt = now;
  saveCostMark(now);
  if (!(usd > 0)) return;
  c.cost += usd;
  const total = await addSpend(usd);
  if (current === c) setL({ cost: c.cost });
  if (current === c && c.cap > 0 && total >= c.cap) stopLive('cap', t('voice.liveCapReached', { cap: c.cap.toFixed(2) }));
}
// Review I1: Chrome puts the worker to sleep after 30 s without messages, and its timer
// with it. The last counted instant is kept in session memory, so the minutes slept are
// counted when it wakes up.
function saveCostMark(at) {
  chrome.storage.session.get(STORE).then(({ [STORE]: saved }) => {
    if (saved?.sessionId && saved.sessionId === L.sessionId) return chrome.storage.session.set({ [STORE]: { ...saved, lastCostAt: at } });
    return null;
  }).catch(() => {});
}
function startCost() {
  if (!current || current.lastCostAt) return;
  current.lastCostAt = Date.now();
  saveCostMark(current.lastCostAt);
  if (current.caps.perMin > 0) costTimer = setInterval(() => countCost(), liveTimings.costEveryMs);
  startVision();
}

// --- Vision (Gemini, L2): one masked image a second of the tab shown -----------------
const VISION_EVERY_MS = 1000;
let visionTimer = null;
function startVision() {
  if (!current?.vision || visionTimer || !tasks?.liveFrame) return;
  let busy = false;
  // The first image goes at once (not a second later): Gemini sees the page from the start.
  const tick = async () => {
    if (busy || !L.sessionId || !current?.vision) return;
    busy = true;
    const sid = L.sessionId;
    try {
      const [tab] = await chrome.tabs.query({ active: true, windowId: windowId ?? undefined, lastFocusedWindow: windowId == null ? true : undefined }).catch(() => []);
      const f = tab ? await tasks.liveFrame(tab.id).catch(() => null) : null;
      // Never a picture taken for an earlier session (stopped, or vision off since).
      if (f?.ok && L.sessionId === sid && current?.vision) await chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'live-frame', sessionId: sid, data: f.data }).catch(() => {});
      if (current) current.frames = (current.frames ?? 0) + (f?.ok ? 1 : 0);
    } finally { busy = false; }
  };
  visionTimer = setInterval(tick, VISION_EVERY_MS);
  tick();
}

// --- Messages from the offscreen document ------------------------------------

export function fromOffscreen(m, reply) {
  if (m.cmd === 'live-state') {
    onState(m);
    return false;
  }
  if (m.cmd === 'live-tool') {
    onTool(m).then(reply, (e) => reply({ ok: false, message: e.message }));
    return true;
  }
  return false;
}

// A figure said by the voice while the result is not there yet: the panel warns.
const SAYS_FIGURE = /\d/;

// --- Turns: did the voice answer the person without asking Mokal anything? -----
// A turn opens when the person speaks (or their words come in) and lasts until they speak
// again. A turn where the voice answered with no tool call is noted in the journal; after
// noActionMs the panel says so and offers the person's words as a request (never sent by
// itself: small talk is not a task). Not counted: while a relayed task runs, after a result
// Mokal pushed, or a voice that speaks before the person said anything.
// Nor the answer to the voice's own question after a tool call ("is it playing?" "Yes." "Good."):
// a follow-up, not a request (Dec 21 2026).
// The first sound of the voice after your sentence or after a tool's answer has its line.
let soundDue = false;
let turn = null; // { you, voice, tool, pushed, noted, followUp, lastVoice }
let turnTimer = null;
let lastTurn = null; // { tool, asked }
const ASKS = /[?？]\s*$/;
function closeTurn() {
  clearTimeout(turnTimer);
  turnTimer = null;
  if (turn && turn.voice && !turn.tool && !turn.pushed && !turn.noted && !turn.followUp) { turn.noted = true; journalAdd('noAction'); }
  lastTurn = turn ? { tool: turn.tool || turn.pushed, asked: ASKS.test(turn.lastVoice ?? '') } : null;
  turn = null;
}
function openTurn() {
  closeTurn();
  turn = { you: null, voice: false, tool: false, pushed: false, noted: false, followUp: !!(lastTurn?.tool && lastTurn.asked), lastVoice: '' };
  if (L.noAction) setL({ noAction: null });
}
function voiceSpoke(text) {
  if (turn) turn.lastVoice = String(text ?? '');
  if (!turn || turn.tool || turn.pushed || turn.noted || turn.followUp) return;
  if (relay && !relay.delivered) return;
  turn.voice = true;
  if (turnTimer) return;
  const tu = turn;
  turnTimer = setTimeout(() => {
    turnTimer = null;
    if (turn !== tu || tu.tool || tu.pushed || tu.noted || tu.followUp || !L.sessionId) return;
    tu.noted = true;
    journalAdd('noAction');
    setL({ noAction: { you: tu.you } });
  }, liveTimings.noActionMs);
}

function onState(m) {
  if (m.sessionId !== L.sessionId) return;
  switch (m.state) {
    case 'connexion': setL({ status: 'connexion' }); break;
    case 'connecte': journalAdd('connected'); setL({ status: 'connecte', message: null, error: false, audio: m.audio }); startCost(); sendBusy(); break;
    case 'ecoute': setL({ listening: true }); break;
    case 'sans_son': setL({ listening: false, message: m.message, error: true }); break;
    case 'parle':
      if (soundDue) { soundDue = false; journalAdd('sound'); }
      setL({ speaking: true });
      break;
    case 'ecoute_apres_parole': setL({ speaking: false }); break;
    case 'coupe': setL({ speaking: false, cuts: (L.cuts ?? 0) + 1 }); break;
    case 'fin_parole': soundDue = true; journalAdd('speechEnd'); break;
    case 'tu_parles':
      soundDue = true;
      openTurn();
      if (current?.caps.hearsYou === false) journalAdd('youUnheard');
      setL({ youSpeaking: Date.now() });
      break;
    case 'transcription_toi':
      // Realtime services send the words after "speech started", sometimes after the answer began.
      if (!turn || turn.you != null) openTurn();
      turn.you = String(m.text ?? '');
      journalAdd('you', { text: m.text });
      setL({ you: m.text });
      break;
    case 'transcription_mokal': {
      const early = relay && !relay.delivered && SAYS_FIGURE.test(m.text ?? '');
      journalAdd('voice', { text: m.text });
      voiceSpoke(m.text);
      setL({ mokal: m.text, ...(early ? { warn: t('voice.liveSpokeEarly') } : {}) });
      break;
    }
    case 'ignore': journalIgnored(m.counts); break;
    case 'attente_coupee': journalAdd('cutWait'); break;
    case 'service_state': journalAdd('state', { state: String(m.status ?? '?').slice(0, 40) }); break;
    case 'shape': journalAdd('shape', { name: String(m.name ?? '?').slice(0, 60), shape: String(m.shape ?? '').slice(0, 600) }); break;
    case 'erreur': journalAdd('error', { message: m.message }); setL({ message: m.message, error: true }); break;
    case 'fin':
      closeTurn();
      journalAdd('end', { code: m.code ?? null, message: m.message ?? null });
      if (m.code === 'mic_denied') chrome.tabs.create({ url: chrome.runtime.getURL('micro/micro.html') }).catch(() => {});
      setL({ status: 'eteint', sessionId: null, listening: false, speaking: false, noAction: null, message: m.message, error: !['live_stopped'].includes(m.code), endCode: m.code });
      finish();
      break;
    default:
  }
}

// --- Tools -----------------------------------------------------------------

const isRunning = (task) => !!task && ['en_cours', 'en_pause'].includes(task.status);
// Task statuses as the voice model sees them (the extension's own names stay inside).
const STATUS_OUT = { en_cours: 'running', en_pause: 'paused', terminee: 'done', arretee: 'stopped', echec: 'failed', interrompue: 'interrupted' };
const statusOut = (st) => STATUS_OUT[st] ?? st;

function resultOf(ended) {
  const lines = ended.steps.filter((x) => x.kind === 'line' && x.result);
  return {
    ok: ended.status === 'terminee',
    status: statusOut(ended.status),
    mode: ended.mode,
    message: ended.outcome?.message ?? '',
    said: lines.filter((x) => x.result.say).map((x) => x.result.message),
    refusals: lines.filter((x) => x.result.ok === false && !BRAIN_NOTES.has(x.result.code)).map((x) => x.result.message).slice(0, 5),
  };
}

const pending = (task) => ({
  ok: true,
  status: statusOut(task?.status === 'en_pause' ? 'en_pause' : 'en_cours'),
  result: t(task?.status === 'en_pause' ? 'voice.livePausedResult' : 'voice.livePendingResult'),
  next_action: t('voice.liveNextWait'),
});

// Waits for the end of task `id`, at most `ms`; null if still running.
function waitEnd(id, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { off(); resolve(null); }, ms);
    const check = (st) => {
      const tk = st.task;
      if (tk?.id === id && !isRunning(tk)) { clearTimeout(timer); off(); resolve(tk); }
    };
    const off = tasks.subscribe(check);
    check(tasks.getState());
  });
}

function delivered(ended) {
  if (relay && relay.taskId === ended.id) relay.delivered = true;
  setL({ warn: null });
  return resultOf(ended);
}

// Every tool call and its answer go to the journal (page text read for the voice does not).
async function onTool(m) {
  const name = String(m.name ?? '?').slice(0, 60);
  if (turn) turn.tool = true;
  if (L.noAction) setL({ noAction: null });
  const asked = String(m.args?.request ?? '');
  journalAdd('tool', { name, request: name === 'mokal_task' ? asked : name === 'mokal_quick' ? `${String(m.args?.action ?? '?').slice(0, 40)} — ${asked}` : null });
  const r = await runTool(m);
  soundDue = true;
  if (r?.ok === false) journalAdd('refused', { name, message: String(r.message ?? r.code ?? '').slice(0, 300) });
  else {
    const said = Array.isArray(r?.said) ? r.said.join(' ') : '';
    journalAdd('result', { name, status: String(r?.status ?? 'ok'), message: String(r?.message || said || r?.title || r?.result || '').slice(0, 300) });
  }
  return r;
}

async function runTool(m) {
  if (m.sessionId !== L.sessionId || !tasks) return { ok: false, message: t('voice.liveSessionOver') };
  const caps = current?.caps ?? CAPS.openai;
  const task = tasks.getState().task;
  switch (m.name) {
    case 'mokal_stop':
      tasks.stopTask('live');
      if (relay) relay.delivered = true;
      return { ok: true, status: 'stopped', message: t('voice.taskStopped') };
    case 'mokal_follow': {
      if (!task || (relay && task.id !== relay.taskId && !isRunning(task))) return { ok: true, status: 'no_task' };
      if (!isRunning(task)) return delivered(task);
      const done = task.steps.filter((x) => x.kind === 'line' && x.result).slice(-4).map((x) => x.result.message);
      return { ...pending(task), done_steps: done };
    }
    case 'mokal_wait': {
      if (!relay) return { ok: true, status: 'no_task' };
      relay.waiters++;
      try {
        const ended = await waitEnd(relay.taskId, liveTimings.relayWaitMs);
        if (m.sessionId !== L.sessionId) return { ok: false, message: t('voice.liveSessionOver') };
        return ended ? delivered(ended) : pending(tasks.getState().task);
      } finally {
        if (relay) relay.waiters--;
      }
    }
    case 'mokal_read':
      return readPage();
    case 'mokal_quick': {
      if (isRunning(task)) return busyRefusal();
      const r = await runGesture(String(m.args?.action ?? ''));
      if (m.sessionId !== L.sessionId) return { ok: false, message: t('voice.liveSessionOver') };
      if (r.ok) return { ok: true, status: 'done', message: r.message };
      if (!r.toModel) return { ok: false, status: 'refused', code: r.code, message: r.message };
      if (!String(m.args?.request ?? '').trim() || r.unknown) return { ok: false, status: 'refused', message: t('voice.liveQuickNoWords') };
      return askTask(m, caps);
    }
    case 'mokal_task':
      return askTask(m, caps);
    default:
      return { ok: false, message: t('voice.unknownTool', { name: String(m.name) }) };
  }
}

const busyRefusal = () => ({ ok: false, status: 'refused', message: t('voice.liveTaskBusy'), next_action: t('voice.liveNextBusy') });

// A simple gesture on the tab shown. Held back like the voice's page reading: a sensitive or
// unreadable page goes to the task, which asks the person.
function runGesture(action) {
  if (!GESTURES.includes(action)) return { ok: false, toModel: true, unknown: true };
  const held = async (tab) => !(await tasks.liveSensitive?.(tab.id, new URL(tab.url).origin).catch(() => null))?.ok;
  return gesture(action, { windowId, mode: tasks.getState().mode, held });
}

async function askTask(m, caps) {
  const request = String(m.args?.request ?? '').trim().slice(0, 2000);
  if (!request) return { ok: false, message: t('voice.emptyRequest') };
  if (isRunning(tasks.getState().task)) return busyRefusal();
  const id = `live-${m.callId ?? crypto.randomUUID()}`;
  setL({ task: request, warn: null });
  const r = await tasks.startTask({ id, request, windowId, source: 'live' });
  if (!r.ok) return { ok: false, code: r.code, message: r.message };
  if (caps.lateResult) {
    const ended = await waitEnd(id, TOOL_TASK_MAX_MS);
    return ended ? resultOf(ended) : { ok: false, message: t('voice.liveTaskTooLong') };
  }
  relay = { taskId: id, delivered: false, waiters: 1 };
  try {
    const ended = await waitEnd(id, liveTimings.relayFirstMs);
    return ended ? delivered(ended) : pending(tasks.getState().task);
  } finally {
    if (relay?.taskId === id) relay.waiters--;
  }
}

// mokal_read: title, site and a few lines of the visible page (never field values).
export async function readPage() {
  const [tab] = await chrome.tabs.query({ active: true, windowId: windowId ?? undefined }).catch(() => []);
  if (!tab?.url || !/^https?:/.test(tab.url)) return { ok: false, message: t('voice.liveReadNone') };
  if (!(await inScope(tab))) return { ok: false, code: 'out_of_scope', message: outOfScopeMessage() };
  // Review S4: same restraint as the Live image (site held back, secret field shown).
  const chk = tasks?.liveSensitive ? await tasks.liveSensitive(tab.id, new URL(tab.url).origin).catch(() => ({ ok: false })) : { ok: false };
  if (!chk.ok) return { ok: false, message: t(chk.code === 'sensitive_site' ? 'voice.liveReadSensitive' : 'voice.liveReadNone') };
  let lines = '';
  try {
    const [res] = await scopedExec({
      target: { tabId: tab.id },
      func: () => (document.body?.innerText ?? '').split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 12).join('\n').slice(0, 800),
    });
    lines = String(res?.result ?? '');
  } catch { /* page closed to scripts */ }
  return { ok: true, title: tab.title ?? '', site: new URL(tab.url).hostname, excerpt: lines, reminder: t('voice.liveReadReminder') };
}

// Task changes: the offscreen document must not count silence while a task runs
// (or waits for you), and a relay result nobody waited for is pushed.
let lastBusy = null;
function sendBusy() {
  if (!L.sessionId || !tasks) return;
  const busy = isRunning(tasks.getState().task);
  if (busy === lastBusy) return;
  lastBusy = busy;
  chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'live-busy', sessionId: L.sessionId, busy }).catch(() => {});
}
function onTasks(st) {
  if (!L.sessionId) return;
  sendBusy();
  const tk = st.task;
  if (L.noAction && isRunning(tk)) setL({ noAction: null });
  if (!relay || relay.delivered || tk?.id !== relay.taskId || isRunning(tk)) return;
  const r = relay;
  setTimeout(() => {
    if (relay !== r || r.delivered || r.waiters > 0 || !L.sessionId) return;
    r.delivered = true;
    if (turn) turn.pushed = true;
    if (!current?.caps.push) return; // Gemini: no text during a session; the panel shows the result
    const res = resultOf(tk);
    const text = t('voice.livePushResult', { result: ([res.message, ...res.said].filter(Boolean).join(' ').slice(0, 1500) || res.status).replace(/[\s.]+$/, '') });
    chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'live-push', sessionId: L.sessionId, role: current.caps.push, text }).catch(() => {});
  }, liveTimings.pushGraceMs);
}

// --- Worker woken up again (MV3): find the session back ------------------------

(async () => {
  const { [STORE]: saved } = await chrome.storage.session.get(STORE).catch(() => ({}));
  if (!saved?.sessionId || L.sessionId) return;
  const st = await chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'live-status' }).catch(() => null);
  if (st?.sessionId !== saved.sessionId) { chrome.storage.session.remove(STORE).catch(() => {}); return; }
  windowId = saved.windowId ?? null;
  const s = await getSettings();
  let close = null;
  if (saved.revoke) {
    const key = await liveKey(s, liveService(s)).catch(() => null);
    if (key) close = geminiCloser(saved.revoke.base, saved.revoke.id, saved.revoke.token, key);
  }
  current = { provider: saved.provider, caps: CAPS[saved.provider] ?? CAPS.openai, close, vision: !!saved.vision, startedAt: Date.now(), lastCostAt: saved.lastCostAt ?? Date.now(), cost: 0, cap: s.live.dailyCapUsd };
  setL({ status: st.open ? 'connecte' : 'connexion', sessionId: saved.sessionId, provider: saved.provider, journal: await hasJournal() });
  if (current.caps.perMin > 0) { costTimer = setInterval(() => countCost(), liveTimings.costEveryMs); countCost(); }
  startVision();
})();
