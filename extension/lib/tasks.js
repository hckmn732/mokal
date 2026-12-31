// Running a task: start, turn loop, actions and stop.
//
// - Shared state (state, current task, pills) lives in task/core.js; it only
//   changes through dispatch(), setRun() and setPill().
// - During a task, a heartbeat every 20 s keeps the worker alive
//   (measured in phase 0: a stream alone is not enough).
// - Every stop path calls stopTask(via): it cuts first (signal),
//   then writes the state. No network or page wait before stopping.

import { isActive, MODES, MODE_LABELS } from './state.js';
import { addRoutine, getRoutines } from './routines.js';
import * as overlay from './overlay.js';
import { pinTarget, originOf, siteOf } from './target.js';
import { endDrive } from './drive.js';
import { stopAll as stopVoice } from './voice.js';
import { stopLive } from './live.js';
import { stopStream } from './capture.js';
import { getSettings, setSettings, recipient, providerLabel, driveDeclined } from './settings.js';
import { preflight } from './models/providers.js';
import { buildJournal, buildChatJournal } from './journal.js';
import { sensesStop } from './senses.js';
import { knownSecrets } from './keys.js';
import * as attach from './attach.js';
import { t } from './i18n.js';

// The task's pieces (lib/task/).
import { saveThread as saveThreadData, clearCurrentThread, keptThread, setCurrentThread, forgetAllThreads } from './task/thread.js';
import { cancelConfirmFor } from './task/confirm.js';
import { state, run, setRun, dispatch, setPill, init, written, bindFinish, convBefore } from './task/core.js';
import { armPage, setPageActive } from './task/page.js';
import { configureVision, visionOff } from './task/vision.js';
import { stopGuideFor } from './task/guide.js';
import { stopReflexFor } from './task/senses.js';
import { execute } from './task/loop.js';
import { driveRefusal } from './task/actions.js';
import { scopedExec, inScope, outOfScopeMessage } from './scope.js';

// What sw.js, the UI and the test bench call on tasks.
export { getLastImage, getObsLaps, resetObsLaps, retryStream, visionHooks, liveFrame, liveSensitive } from './task/vision.js';
export { MAX_TURNS, setRetryDelays } from './task/loop.js';
export { userTookOver, pageDialog, resumeTask, allowSensitive, scopeChanged } from './task/pause.js';
export { REACTION_MS, showCite, getLastExtractPayload } from './task/actions.js';
export { answerGuide, guideDone } from './task/guide.js';
export { undoLast, undoById, undoState } from './task/undo.js';
export { setConfirmDelay, confirmDelay, answerConfirm, escapeInPage, holdConfirm } from './task/confirm.js';
export { getState, subscribe, watch, init, panelOpen, panelClosed, onPanelsChange, panelWindowIds } from './task/core.js';
export { startBars, toggleBar, savePosition, closeBars } from './task/bar.js';
export { answerMemo } from './task/memo.js';

// Executable modes: Guide shows, Drive acts through Chrome's debugger after your consent.
export const AVAILABLE_MODES = new Set(['guide', 'drive']);
// Heartbeat that keeps the worker alive during a task.
const HEARTBEAT_MS = 20000;

export async function setMode(mode) {
  await init();
  if (!MODES.includes(mode)) return { ok: false, code: 'unknown_mode', message: t('task.unknownMode', { mode }) };
  if (!AVAILABLE_MODES.has(mode)) return { ok: false, code: 'mode_unavailable', message: t('task.modeUnavailable', { mode }) };
  if (mode === 'drive') {
    const no = await driveRefusal();
    if (no) return no;
  }
  dispatch({ type: 'mode.set', mode });
  await setSettings({ mode }); // kept when Chrome closes (review A6)
  // Leaving Drive mid-task: the debugger detaches immediately.
  if (mode !== 'drive' && run) endDrive(run.target.tabId).catch(() => {});
  return { ok: true, mode: MODE_LABELS[mode] };
}

// The page to help with: the tab shown in the panel's window.
async function findTarget(windowId) {
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  if (!tab) return null;
  if (tab.url?.startsWith(chrome.runtime.getURL(''))) return null; // our own pages
  return tab;
}

// Tab explicitly designated in Mokal's Discussion tab. The page can
// be the active tab of its window, or a tab in the same window when
// the Mokal tab (app/app.html) is the one displayed: the person
// chose it in the picker, and the target guard allows it in this case only.
async function selectedTarget(tabId) {
  const tab = await chrome.tabs.get(Number(tabId)).catch(() => null);
  if (!tab) return { error: { ok: false, code: 'no_page', message: t('task.targetTabClosed') } };
  if (tab.url?.startsWith(chrome.runtime.getURL(''))) {
    return { error: { ok: false, code: 'no_page', message: t('task.targetIsMokal') } };
  }
  if (!tab.active) {
    const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    if (!String(active?.url ?? '').startsWith(chrome.runtime.getURL('app/app.html'))) {
      return { error: { ok: false, code: 'target_not_visible', message: t('task.targetNotVisible') } };
    }
  }
  return { tab };
}

// mode: for a request coming from MCP (Guide by default there); otherwise, the chosen mode.
async function pageAccess(tab) {
  try {
    await scopedExec({ target: { tabId: tab.id }, func: () => true });
    return { ok: true };
  } catch (e) {
    const origin = originOf(tab.url ?? '');
    if (/Cannot access|permission|must request/i.test(e.message)) {
      return {
        ok: false,
        code: 'page_not_allowed',
        origin,
        message: origin
          ? t('task.noAccessSite', { site: siteOf(origin) ?? origin })
          : t('task.noAccessPage'),
      };
    }
    return { ok: false, code: 'page_forbidden', message: t('task.pageForbidden', { error: e.message }) };
  }
}

// Start in progress (lock taken without waiting): two near-simultaneous requests
// (double Enter, voice and panel, MCP) cannot start together.
let starting = null;

export async function startTask(args) {
  await init();
  // A request resent after a reconnection is never replayed: if it has
  // already started (even if interrupted since), we say so without restarting.
  if (state.task?.id === args.id || starting === args.id) return { ok: true, deja: true };
  if (isActive(state.task) || run || starting) {
    return { ok: false, code: 'task_running', message: t('task.alreadyRunning') };
  }
  starting = args.id;
  try {
    return await startLocked(args);
  } finally {
    if (starting === args.id) starting = null;
  }
}

async function startLocked({ id, request, windowId, source = 'panneau', mode = null, tabId = null, routine = null }) {
  const text = String(request ?? '').trim();
  if (!text) return { ok: false, code: 'empty_request', message: t('task.emptyRequest') };
  if (mode && !MODES.includes(mode)) return { ok: false, code: 'unknown_mode', message: t('task.unknownMode', { mode }) };
  let fallback = null;
  let runMode = mode;
  if ((mode ?? state.mode) === 'drive') {
    const no = await driveRefusal();
    // M1 (Dec 20 2026). Drive is asked once, in the panel: the panel shows the consent
    // and sends the request again. Declined once, or asked from elsewhere (bar, Live,
    // routine), or no debugger: the task starts in Guide and says why. Declined or missing:
    // Guide becomes the mode (the next tasks leave in Guide without asking again); asked
    // from elsewhere: only this task, the panel will still ask.
    if (no && mode) return no; // asked for explicitly (MCP): a clear refusal
    const declined = await driveDeclined();
    if (no?.code === 'drive_no_consent' && source === 'panneau' && !declined) return { ...no, ask: true };
    if (no) {
      fallback = no.code === 'drive_missing' ? 'task.driveFallbackMissing' : declined ? 'task.driveFallbackDeclined' : 'task.driveFallbackNoConsent';
      if (no.code === 'drive_missing' || declined) dispatch({ type: 'mode.set', mode: 'guide' });
      runMode = 'guide';
    }
  }
  let tab;
  if (tabId != null) {
    const chosen = await selectedTarget(tabId);
    if (chosen.error) return chosen.error;
    tab = chosen.tab;
  } else {
    tab = await findTarget(windowId);
  }
  if (!tab) return { ok: false, code: 'no_page', message: t('task.noPage') };
  // Group mode (Dec 21 2026): a page out of Mokal's scope is refused before anything touches it,
  // whoever asks (panel, bar, dictation, Live, MCP, "Rejouer", a routine).
  if (!(await inScope(tab))) return { ok: false, code: 'out_of_scope', message: outOfScopeMessage() };
  // Without access to the page, a task cannot read anything: we say so right away,
  // without sending anything to the model (first real trial, Dec 16 2026: two turns
  // paid for to learn there was no access).
  const reach = await pageAccess(tab);
  if (!reach.ok) return reach;
  // Settings frozen for the whole task. Nothing is sent without a key and consent.
  const settings = await getSettings();
  const pre = await preflight(settings);
  if (!pre.ok) return pre;
  const rec = recipient(settings);
  const brain = {
    provider: settings.provider,
    label: providerLabel(settings),
    model: rec?.model ?? null,
    origin: rec?.origin ?? null,
  };
  // Lot 2: the task carries on in its tab while you look elsewhere (not Guide).
  const target = { ...pinTarget(tab), hiddenOk: (mode ?? state.mode) !== 'guide' };
  // The discussion first: its event goes through syncPills, which forgets the pills'
  // page when no task is active. Set before, it was erased immediately
  // (no Guide card, no "Stop" pill, no confirmation in the page).
  // Lot 3: the discussion of the target tab (created on its first request).
  const convNew = !state.convs?.[target.tabId]; // anticipation D: prepared without a discussion
  const conv = state.convs?.[target.tabId] ?? crypto.randomUUID();
  if (convNew) dispatch({ type: 'conv.set', tabId: target.tabId, conv });
  setPill(target.tabId, tab.windowId ?? null);
  overlay.forget(target.tabId);
  dispatch({ type: 'task.start', id, request: text, brain, source, conv, mode: runMode ?? undefined, routine: routine ?? undefined, target: { ...target, title: tab.title ?? '' } });
  if (fallback) dispatch({ type: 'task.note', code: 'drive_fallback', message: t(fallback) });
  setRun({
    id, conv, convNew, startTabId: target.tabId, controller: new AbortController(), target, settings, images: rec ? rec.images : true, observed: false,
    hold: null, // pause waiting for your gesture (taking back control, restricted site)
    allowedSensitive: new Set(), // restricted sites you allowed for this task
    waited: 0, // time spent waiting for you (pause, confirmation), excluded from timers
    // Continuous view: an image from the first turn, then after each turn that touched the page.
    // Dec 20 2026: always, for a model that sees; the page text for one that does not.
    continuous: rec ? rec.images : true,
  });
  run.heartbeat = setInterval(() => chrome.runtime.getPlatformInfo(), HEARTBEAT_MS);
  keepTab(target.tabId, true);
  configureVision(settings);
  const r = run;
  await armPage(target.tabId, true);
  if (run !== r) return { ok: true }; // stopped in the meantime
  execute(r).catch((e) => finish(r, 'echec', 'internal_error', t('task.unexpectedError', { error: e.message })));
  return { ok: true };
}

bindFinish((...args) => finish(...args));

// A hidden tab may be discarded by Chrome to free memory: not while a task runs in it.
function keepTab(tabId, keep) {
  chrome.tabs.update(tabId, { autoDiscardable: !keep }).catch(() => {});
}

function finish(r, status, code, message, via) {
  if (!r || run !== r) return false;
  clearInterval(r.heartbeat);
  setRun(null);
  cancelConfirmFor(r);
  stopGuideFor(r);
  r.controller.abort();
  const changed = dispatch({ type: 'task.end', status, code, message, via });
  saveThread(r, status, message);
  visionOff(r, 'fin');
  sensesStop();
  stopReflexFor(r);
  stopStream().catch(() => {}); // Chrome's capture indicator disappears with the task
  setPageActive(r.target.tabId, false);
  for (const id of new Set([r.target.tabId, ...(r.openedTabs ?? [])])) keepTab(id, false);
  endDrive(r.target.tabId).catch(() => {}); // no debugging session outlives a task
  // Stop: everything shown disappears. Normal end: the last shapes
  // stay while they fade out (the Guide often shows the final step).
  if (status !== 'terminee') overlay.clear(r.target.tabId);
  return changed;
}

// --- Conversation kept across requests: lib/thread.js -----------------------
function saveThread(r, status, message) {
  saveThreadData({ conv: r.conv, convo: r.convo, turnLines: r.turnLines, turnPushed: r.turnPushed, forgotten: r.forgotten, status, message, request: state.task?.request ?? '',
    answer: status === 'terminee' && r.settings?.provider === 'anthropic' && r.settings.anthropic.threads && r.out?.whole && !r.turnMarkup ? r.out.assistant : null });
}

// New discussion in a tab: the brain starts from scratch there (the old one can still be
// resumed). A task running in another tab is not affected.
export async function resetThread(tabId) {
  await init();
  if (tabId == null) return { ok: false, code: 'no_page', message: t('task.noPage') };
  const conv = state.convs?.[tabId];
  if (isActive(state.task) && (state.task.target?.tabId === tabId || (conv && state.task.conv === conv))) return { ok: false, code: 'task_running', message: t('task.runningWait') };
  // Shared with other tabs of a task (lot 5): only this tab starts afresh.
  const shared = conv && Object.entries(state.convs ?? {}).some(([k, c]) => c === conv && k !== String(tabId));
  if (conv && !shared) await clearCurrentThread(conv);
  // Attachments of a discussion that never had a request (not in the history): erased.
  if (conv && !shared && !(await keptThread(conv))) await attach.removeConvAttachments(conv).catch(() => {});
  dispatch({ type: 'conv.set', tabId, conv: null });
  return { ok: true };
}

// Lot 5B: the discussion of a tab, created if needed (an attachment can come first).
export async function convFor(tabId) {
  await init();
  let conv = state.convs?.[tabId];
  if (!conv) {
    conv = crypto.randomUUID();
    dispatch({ type: 'conv.set', tabId, conv });
  }
  return conv;
}

// Attachment commands of the panel and the bar, for one tab.
export async function attachCommand(m, tabId) {
  if (!Number.isInteger(tabId)) return { ok: false, code: 'no_page', message: t('task.noPage') };
  const settings = await getSettings();
  const policy = attach.policyFor(recipient(settings));
  if (m.cmd === 'attach.policy') {
    const conv = state.convs?.[tabId];
    return { ok: true, policy, count: conv ? (await attach.listAttachments(conv)).length : 0 };
  }
  if (m.cmd === 'attach.list') {
    const conv = state.convs?.[tabId];
    return { ok: true, conv: conv ?? null, attachments: conv ? await attach.listAttachments(conv) : [] };
  }
  const conv = await convFor(tabId);
  if (isActive(state.task) && state.task.conv === conv) return { ok: false, code: 'task_running', message: t('attach.attach_running') };
  const r = m.cmd === 'attach.add' ? await attach.addAttachment(conv, m.item, policy)
    : m.cmd === 'attach.remove' ? await attach.removeAttachment(conv, m.attachId) : null;
  if (r?.ok) dispatch({ type: 'attach.rev' });
  return r;
}

// A tab closed: its discussion leaves it (its requests stay in the history).
export function tabClosed(tabId) {
  dispatch({ type: 'conv.set', tabId, conv: null });
}

// Chrome gave a tab another number (memory saver): its discussion follows it.
export async function tabReplaced(to, tabId) {
  await init();
  const kept = convBefore(tabId);
  dispatch({ type: 'conv.move', tabId, to, conv: kept.conv, from: kept.from });
}

// A tab opened from another one keeps a link to its discussion (Dec 22 2026): the brain can ask
// for the summary. From a tab that has none yet, the link goes on to the one before.
export async function tabOpened(tab) {
  if (tab.id == null || tab.openerTabId == null) return;
  await init();
  const conv = state.convs?.[tab.openerTabId] ?? state.from?.[tab.openerTabId];
  if (conv) dispatch({ type: 'conv.from', tabId: tab.id, conv });
}

// "Continuer" from the history: the discussion becomes the current one again.
// It goes to the tab shown; a tab that already follows it keeps it (Dec 22 2026: it used to
// lose it, and coming back to that tab showed an empty panel).
export async function resumeThread(conv, tabId) {
  await init();
  if (tabId == null) return { ok: false, code: 'no_page', message: t('task.noPage') };
  if (isActive(state.task) && (state.task.target?.tabId === tabId || state.task.conv === conv)) return { ok: false, code: 'task_running', message: t('task.runningResume') };
  // Already this tab's discussion: nothing to resume (the disk copy has no images, and is sometimes truncated).
  if (state.convs?.[tabId] === conv) return { ok: true, message: t('task.threadAlreadyCurrent') };
  const kept = await keptThread(conv);
  const inUse = Object.values(state.convs ?? {}).includes(conv); // the copy in memory is the fuller one
  if (!kept && !inUse) return { ok: false, code: 'thread_not_found', message: t('task.threadNotFound') };
  if (!inUse) await setCurrentThread({ ...kept, conv });
  dispatch({ type: 'conv.set', tabId, conv });
  const n = kept?.starts?.length ?? state.history.filter((h) => h.conv === conv).length;
  return { ok: true, message: t('task.threadResumed', { count: n }) };
}

export async function forgetThreads() {
  // Task in progress: the brain also forgets the earlier requests, right away, and
  // the end of the task will only save the current request.
  if (run) {
    run.forgotten = true;
    if (run.convo && run.first > 0) { run.convo.splice(0, run.first); run.first = 0; }
  }
  await forgetAllThreads();
  await attach.clearAttachments().catch(() => {});
  dispatch({ type: 'attach.rev' });
}

// The five stop paths end up here. Values are text keys (lib/i18n), resolved when stopping.
export const STOP_MESSAGES = {
  bouton: 'task.stopButton',
  echap_panneau: 'task.stopEscPanel',
  echap_page: 'task.stopEscPage',
  raccourci: 'task.stopShortcut',
  bandeau_debogueur: 'task.stopDebuggerBar',
  pastille: 'task.stopPill',
  live: 'task.stopLive',
  mcp: 'task.stopMcp',
  accord_retire: 'task.stopDriveRevoked',
  onglet_ferme: 'task.stopTabClosed',
  barre: 'task.stopBar',
};

export function stopTask(via) {
  const r = run;
  stopVoice(); // general stop: the current take is cancelled, the voice goes quiet
  // Stopped by you (not the model's tool): the Live session closes too.
  if (via !== 'live') stopLive(via === 'echap_panneau' || via === 'echap_page' ? 'echap' : 'stopped');
  if (!r) return { ok: true, rien: true };
  const t0 = performance.now();
  finish(r, 'arretee', 'stopped', t(STOP_MESSAGES[via] ?? 'task.stopped'), via);
  endDrive(r.target.tabId).catch(() => {});
  return { ok: true, ms: Math.round((performance.now() - t0) * 10) / 10 };
}

// Clears the history kept on disk (the current task is not touched).
export async function clearHistory() {
  await init();
  const n = state.history.length;
  dispatch({ type: 'history.clear' });
  await written();
  return { ok: true, effacees: n, message: n ? t('task.historyCleared', { count: n }) : t('task.historyAlreadyEmpty') };
}

export function targetTabId() {
  return run?.target.tabId ?? null;
}

// Drive consent withdrawn: a running Drive task stops, the debugger detaches.
export async function driveRevoked() {
  const driving = run && state.task?.mode === 'drive';
  if (driving) stopTask('accord_retire');
  // The next task asks for the consent again (Drive stays the mode).
}


// "Continuer ici" after a site change: the task is linked to the new site.
export async function continueHere() {
  const r = run;
  if (!r || state.task?.pause?.code !== 'target_changed') return { ok: false, code: 'nothing_to_resume', message: t('task.nothingWaitingConsent') };
  const tab = await chrome.tabs.get(r.target.tabId).catch(() => null);
  if (!tab) return { ok: false, code: 'target_closed', message: t('task.taskPageClosed') };
  r.target = { ...r.target, origin: pinTarget(tab).origin };
  return { ok: true };
}

// Read still unchanged after an action: at most this much more time for the new page.
// A tab opened by the task's tab within this delay after a Mokal action is followed.
const NEW_TAB_MS = 3000;
if (globalThis.chrome?.tabs?.onCreated) {
  chrome.tabs.onCreated.addListener((tab) => {
    const r = run;
    // Only during a Mokal click or key press, or just after: a tab
    // you open yourself remains leaving the page (pause).
    // From a hidden tab, Chrome names the tab you are looking at as the opener (measured,
    // Chrome 159): during a Mokal click or just after, that counts as the task's tab too.
    if (!r || (tab.openerTabId !== r.target.tabId && (r.userTab == null || tab.openerTabId !== r.userTab))) return;
    if (!r.inClick && !(r.clickAt && performance.now() - r.clickAt < NEW_TAB_MS)) return;
    r.follow = tab.id;
    // R6: you were looking at another tab; Chrome shows the new one anyway. Yours comes
    // back at once (checked twice: Chrome may activate the new tab just after this event).
    const yours = r.userTab;
    if (yours == null || yours === tab.id) return;
    for (const ms of [60, 300]) {
      setTimeout(async () => {
        if (run !== r) return;
        const [shown] = await chrome.tabs.query({ active: true, windowId: tab.windowId }).catch(() => []);
        if (shown?.id === tab.id) chrome.tabs.update(yours, { active: true }).catch(() => {});
      }, ms);
    }
  });
}

// "Copy the log": the current task (complete) or a task from the history.
export async function journal(id) {
  await init();
  const task = id && state.task?.id !== id ? state.history.find((h) => h.id === id) : state.task;
  if (!task) return { ok: false, code: 'log_not_found', message: t('task.nothingToCopy') };
  return { ok: true, text: buildJournal(task, knownSecrets()) };
}

// The logs of a whole chat, one after the other, in the order of its requests.
export async function chatJournal(conv) {
  await init();
  const tasks = state.history.filter((h) => conv && h.conv === conv).reverse();
  // The last task still has its full messages: its own version is the better one.
  const last = conv && state.task?.conv === conv ? state.task : null;
  const at = last ? tasks.findIndex((x) => x.id === last.id) : -1;
  if (last) tasks.splice(at < 0 ? tasks.length : at, at < 0 ? 0 : 1, last);
  if (!tasks.length) return { ok: false, code: 'log_not_found', message: t('task.nothingToCopy') };
  return { ok: true, text: buildChatJournal(tasks, knownSecrets()) };
}

// "Rejouer": same request, in the current mode, on the displayed page (the
// barrier applies as it did the first time).
export async function replay({ historyId, id, windowId, tabId = null }) {
  await init();
  const h = state.history.find((x) => x.id === historyId);
  if (!h) return { ok: false, code: 'history_not_found', message: t('task.historyNotFound') };
  if (isActive(state.task)) return { ok: false, code: 'task_running', message: t('task.alreadyRunningReplay') };
  return startTask({ id, request: h.request, windowId, tabId });
}

// Lot 9: a finished task becomes a routine; a routine runs its request again, with the
// actions that worked last time as a hint (lib/routines.js).
export async function saveRoutine({ historyId, name }) {
  await init();
  const h = state.history.find((x) => x.id === historyId);
  if (!h) return { ok: false, code: 'history_not_found', message: t('task.historyNotFound') };
  if (h.status !== 'terminee') return { ok: false, code: 'routine_not_finished', message: t('task.routineOnlyFinished') };
  const res = await addRoutine({ name, request: h.request, steps: h.steps, origin: h.page?.origin });
  return res.ok ? { ok: true, routine: res.routine, message: t('task.routineSaved', { name: res.routine.name }) } : res;
}
export async function runRoutine({ routineId, id, windowId, tabId = null }) {
  await init();
  const r = (await getRoutines()).find((x) => x.id === routineId);
  if (!r) return { ok: false, code: 'routine_not_found', message: t('task.routineNotFound') };
  if (isActive(state.task)) return { ok: false, code: 'task_running', message: t('task.alreadyRunningReplay') };
  return startTask({ id, request: r.request, windowId, tabId, routine: { name: r.name, steps: r.steps } });
}
