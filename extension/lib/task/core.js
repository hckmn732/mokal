// Mokal state shared by the task modules: the state (reduced by state.js),
// its persistence and broadcast to the panels, the current task (run) and the
// pills in the page.
//
// - State is only modified through dispatch() → reduce(); each change is written
//   to storage.session (survives the worker's death) then pushed to the panels.
// - At startup, a task found active becomes "interrupted" (onBoot).
// - The other modules read state and run (live bindings) and change them
//   only through dispatch(), setRun() and setPill().

import { reduce, onBoot, initialState, isActive, MODES } from '../state.js';
import { historyForDisk, historyFromDisk } from '../chats.js';
import * as overlay from '../overlay.js';
import { pruneThreads } from './thread.js';
import { pruneAttachments } from '../attach.js';
import { getSettings, hasDriveConsent, driveDeclined } from '../settings.js';
import { available as driveAvailable } from '../drive.js';
import { bindConfirm, resumeHeldConfirm } from './confirm.js';
import { t } from '../i18n.js';

// Modes that act in the page (Guide only shows).
export const ACTING = new Set(['drive']);

export let state = initialState();
let ready = null;
// The discussions load() dropped with their tab: Chrome may wake the worker precisely to say that a
// tab has changed number. Only those: a discussion you left since then must not come back.
let gone = { convs: {}, from: {} };
export const convBefore = (tabId) => ({ conv: gone.convs[tabId] ?? null, from: gone.from[tabId] ?? null });
let writing = Promise.resolve();
// Wait for pending writes to finish (history clearing).
export const written = () => writing;
const listeners = new Set();
// The task currently running (null otherwise): working object of tasks.js.
export let run = null;
export const setRun = (r) => { run = r; };
// End of a task (provided by tasks.js): pauses use it when the tab closes.
let finisher = () => false;
export const bindFinish = (fn) => { finisher = fn; };
export const finishRun = (...args) => finisher(...args);

export const getState = () => state;
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
// Internal subscribers (voice, Live, MCP): they follow the state but are not a
// panel, so they do not count for confirmation.
const watchers = new Set();
export const watch = (fn) => { watchers.add(fn); return () => watchers.delete(fn); };
// Is a panel open? Without a visible interface, every confirmation is refused.
const hasPanel = () => listeners.size > 0;
bindConfirm({ dispatch: (e) => dispatch(e), hasPanel });

async function load() {
  const [{ mokal } = {}, { history } = {}] = await Promise.all([
    chrome.storage.session.get('mokal'),
    chrome.storage.local.get('history'),
  ]);
  state = { ...initialState(), ...(mokal ?? {}), history: historyFromDisk(history) };
  // Lot 3: the single discussion of an older state goes to the tab of the last task, if it
  // still exists (otherwise it stays in the history, where "Continuer" resumes it).
  const tabs = new Set((await chrome.tabs.query({}).catch(() => [])).map((x) => String(x.id)));
  if (state.conv && !mokal?.convs) {
    const tabId = state.task?.target?.tabId;
    state = { ...state, convs: tabId != null && tabs.has(String(tabId)) ? { [tabId]: state.conv } : {} };
  }
  delete state.conv;
  // Discussions of tabs closed meanwhile leave (P12: ids change when Chrome restarts).
  const pick = (map, open) => Object.fromEntries(Object.entries(map ?? {}).filter(([k]) => tabs.has(k) === open));
  gone = { convs: pick(state.convs, false), from: pick(state.from, false) };
  state = { ...state, convs: pick(state.convs, true), from: pick(state.from, true) };
  // After Chrome closes, the session is empty: the mode comes back from the settings (review A6).
  if (!mokal?.mode) state = { ...state, mode: (await getSettings()).mode };
  // An unknown mode is never restored: back to the default mode.
  if (!MODES.includes(state.mode)) state = { ...state, mode: initialState().mode };
  // Drive by default, unless it cannot run: no debugger, or Drive declined once (the
  // displayed mode must be true). Without a consent yet, Drive stays: it is asked once.
  if (state.mode === 'drive' && (!driveAvailable() || (await driveDeclined() && !(await hasDriveConsent())))) state = { ...state, mode: 'guide' };
  const booted = onBoot(state, Date.now());
  if (booted !== state) {
    state = booted;
    await persist();
  }
  publish();
  pruneThreads();
  pruneAttachments().catch(() => {}); // lot 5B: unused for 30 days
}

export function init() {
  ready ??= load();
  return ready;
}

function persist() {
  const { history, ...rest } = state;
  const snapshot = { mokal: rest };
  // History (up to 200 tasks) only changes at the end of a task or when cleared:
  // it is only rewritten then, no longer on every event (up to 3 times per second
  // during streaming).
  const writeHistory = history !== savedHistory;
  savedHistory = history;
  writing = writing.then(() => Promise.all([
    chrome.storage.session.set(snapshot),
    writeHistory ? chrome.storage.local.set({ history: historyForDisk(history) }) : null, // Q31: masked on disk only
  ])).then(() => { writeWarned = false; }, (e) => {
    if (writeWarned) return;
    writeWarned = true;
    queueMicrotask(() => dispatch({ type: 'task.note', code: 'write_failed', message: t('task.writeFailed', { error: e?.message ?? t('task.unknownError') }) }));
  });
  return writing;
}
let savedHistory = null;
let writeWarned = false;

function publish() {
  for (const fn of [...listeners, ...watchers]) {
    try { fn(state); } catch { /* panel closed */ }
  }
}

// Applies an event: state, write, broadcast. The broadcast goes out before the
// write finishes (immediate display); the write keeps events in order.
export function dispatch(e) {
  const next = reduce(state, { at: Date.now(), ...e });
  if (next === state) return false;
  state = next;
  publish();
  persist();
  syncPills();
  return true;
}

// Pills in the target page. The state and the confirmation live in one place only:
// in the panel if it is open in the target tab's window. Panel closed
// (voice, Live): a small "Mokal · Stop" pill with no text, and the confirmation
// if it was in progress when the panel closed (phases 20 and 21).
let pillTab = null;
let pillWin = null;
// Page (and window) where the task's pills are shown.
export function setPill(tabId, windowId) { pillTab = tabId; pillWin = windowId; }
const panelWins = new Map(); // port token → side panel window
// Lot 4: the floating bar goes away where the side panel is open (lib/task/bar.js).
const panelListeners = new Set();
export const onPanelsChange = (fn) => { panelListeners.add(fn); return () => panelListeners.delete(fn); };
export const panelWindowIds = () => new Set(panelWins.values());
// closed: the window whose panel has just been closed, if that is what changed.
const panelsChanged = (closed = null) => { for (const fn of panelListeners) { try { fn(closed); } catch { /* listener gone */ } } };
export function panelOpen(token, windowId) { panelWins.set(token, windowId); syncPills(); panelsChanged(); }
export function panelClosed(token) {
  const windowId = panelWins.get(token);
  if (!panelWins.delete(token)) return;
  panelsChanged(windowId);
  // Card hover interrupted by the closing: the countdown restarts (the
  // pill shows the confirmation), instead of waiting forever.
  if (!panelWins.size) resumeHeldConfirm();
  syncPills();
}
const panelShown = () => pillWin !== null && [...panelWins.values()].includes(pillWin);
export function syncPills() {
  if (pillTab === null) return;
  const t = state.task;
  const on = isActive(t);
  const inPanel = on && panelShown();
  const c = on && !inPanel ? t.confirm : null;
  overlay.pills(pillTab, {
    status: on && !inPanel ? { compact: true } : null,
    confirm: c ? { id: c.id, quoi: c.quoi, raison: c.raison, deadline: c.deadline, remainingMs: c.remainingMs, held: c.held, hold: !!c.hold, champs: c.champs ?? null } : null,
    step: on && t.guide ? t.guide : null,
  });
  if (!on) pillTab = null;
}
