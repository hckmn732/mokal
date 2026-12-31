// Mokal's service worker: receives the panel's requests, runs the task, stops.
// Listeners are registered on the module's first pass (MV3 rule): a wake-up by
// a message or a shortcut finds them in place.

import * as senses from './lib/senses.js';
import * as tasks from './lib/tasks.js';
import * as settings from './lib/settings.js';
import * as catalog from './lib/models/catalog.js';
import * as connect from './lib/connect.js';
import * as keys from './lib/keys.js';
import { onDriveCanceledByUser, onDriveDialog, detachLeftovers } from './lib/drive.js';
import { redactDeep } from './lib/redact.js';
import * as voice from './lib/voice.js';
import * as live from './lib/live.js';
import * as mcp from './lib/mcp.js';
import * as access from './lib/access.js';
import { warm } from './lib/models/providers.js';
import { onGuardsChange } from './lib/guards.js';
import { startNotify, refreshBadge } from './lib/task/notify.js';
import { t } from './lib/i18n.js';
import * as services from './lib/services.js';
import { clearAttachments } from './lib/attach.js';
import { judgeService } from './lib/task/judging.js';
import { JUDGE_SLOTS } from './lib/judge.js';
import * as anticipate from './lib/anticipate-run.js';
import * as scope from './lib/scope.js';

// Interface language: applied as soon as the settings are read (lib/i18n.js).
settings.getSettings().catch(() => {});

const badProvider = () => ({ ok: false, code: 'unknown_provider', message: t('worker.unknownProvider') });
// Lot 2: one key per service, named by its slot (lib/services.js).
const slotOf = (m) => (services.isSlot(m.slot) ? m.slot : null);

// Settings commands: keys (never sent back), sending consents.
async function settingsCommand(m) {
  let result;
  switch (m.cmd) {
    case 'settings': return { ok: true, view: await settings.publicView() };
    case 'settings.set': {
      const r = await settings.setSettings(m.patch ?? {});
      if (r.ok) catalog.forgetLists(); // review M2: an address may have changed
      if (r.ok && m.patch?.mcp) mcp.sync(true).catch(() => {});
      return r;
    }
    case 'access.state': return access.accessState(m.windowId, m.tabId);
    // Lot 8: which service would judge, and what is missing (key, model, consent).
    case 'judge.state': {
      const s = await settings.getSettings();
      const st = await judgeService(s);
      const slots = (await keys.keySlots()).filter((x) => JUDGE_SLOTS.includes(x) || x.startsWith('custom:')).map((slot) => ({ slot, label: services.slotLabel(s, slot) }));
      return { ok: true, slots, error: st.error ?? null, pick: st.pick ?? null, label: st.pick ? services.slotLabel(s, st.pick.slot) : null, recipient: st.recipient ?? null };
    }
    case 'mcp.token.set': return mcp.setToken(m.token);
    case 'mcp.token.forget': return mcp.forgetToken();
    case 'mcp.state': return { ok: true, ...mcp.getMcpState(), hasToken: await mcp.hasToken() };
    case 'key.save': { catalog.forgetLists(); const slot = slotOf(m); result = slot ? await keys.saveKey(slot, m.key, { keep: m.keep !== false }) : badProvider(); break; }
    case 'key.forget': { catalog.forgetLists(); const slot = slotOf(m); result = slot ? await keys.forgetKey(slot) : badProvider(); break; }
    // Dec 19 2026: model lists read at each provider, and the service a key comes from.
    case 'models.list': return catalog.listModels(String(m.service ?? ''), { refresh: m.refresh === true });
    case 'key.detect': return { ok: true, service: catalog.detectService(m.key) };
    // Dec 20 2026: connect a provider (brain, dictation, Live): tested before it is saved.
    case 'connect.test': return connect.testConnection(String(m.choice ?? ''), { key: m.key, baseUrl: m.baseUrl, name: m.name, model: m.model });
    case 'connect.save': {
      const r = await connect.saveConnection(String(m.choice ?? ''), { key: m.key, baseUrl: m.baseUrl, name: m.name, model: m.model, keep: m.keep !== false });
      catalog.forgetLists();
      return r;
    }
    case 'settings.reset': {
      const r = await settings.resetSettings();
      catalog.forgetLists();
      mcp.sync(true).catch(() => {}); // review S9: the MCP connection follows the reset
      return r;
    }
    case 'data.eraseAll': {
      tasks.stopTask('bouton');
      await tasks.clearHistory().catch(() => {});
      await tasks.forgetThreads().catch(() => {});
      catalog.forgetLists();
      live.stopLive('stopped'); // even a session this worker has lost track of
      voice.stopAll();
      const r = await settings.eraseAll();
      await clearAttachments({ key: true }).catch(() => {}); // lot 5B: the key goes with them
      await tasks.resetThread().catch(() => {});
      mcp.sync(true).catch(() => {}); // review S9
      return r;
    }
    case 'consent': {
      if (m.kind !== 'juge') return settings.giveConsent(m.origin, m.whatId, m.kind);
      // Lot 8: recomputed here from the current settings, then compared with what was shown.
      const st = await judgeService(await settings.getSettings());
      if (!st.recipient || st.recipient.origin !== m.origin || st.recipient.whatId !== m.whatId) return { ok: false, code: 'consent_stale', message: t('settings.errConsentStale') };
      return settings.giveJudgeConsent(st.recipient);
    }
    case 'consent.revoke': return settings.revokeConsent(m.origin);
    case 'drive.consent': return settings.giveDriveConsent();
    case 'drive.decline': return settings.declineDrive();
    case 'drive.revoke': { const r = await settings.revokeDriveConsent(); await tasks.driveRevoked(); return r; }
    default: return null;
  }
  await settings.publish(); // the keys' state changed
  return result;
}

// Click on the icon: Mokal opens in the side panel only (the
// Discussion, app/app.html, in narrow layout). No more Discussion tab.
// The panel is no longer opened by Chrome itself: opened that way, the click does not count
// as an invocation of the extension, and tabCapture always refused
// ("Extension has not been invoked for the current page"), hence the slow capture
// and listening being impossible. Opened here, within the click gesture, the click grants activeTab
// for the displayed tab: image stream and audio of that tab allowed.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
// Group mode (Dec 21 2026): the click names this tab, so it joins Mokal's scope (panel open or not).
export function onIconClick(tab) {
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {}); // no await before: the gesture must remain valid
  tasks.retryStream(); // the click authorizes the stream on this tab: it can be requested again
  return scope.admit(tab).catch(() => ({ ok: false }));
}
chrome.action.onClicked.addListener(onIconClick);
// Icon badge: a dot while a task runs (lot 2: possibly in a tab you are not looking
// at), otherwise a red "OFF" when every guardrail is off. Pauses that wait for you in
// a tab you are not looking at go out as a notification (lib/task/notify.js).
onGuardsChange(refreshBadge);
settings.getSettings().then(refreshBadge, () => {});
startNotify();
tasks.startBars();

// No storage is readable by a content script.
for (const area of [chrome.storage.local, chrome.storage.session]) {
  area.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});
}

const PANEL_PAGES = new RegExp(`^${chrome.runtime.getURL('app/')}(app|settings)\\.html(\\?|#|$)`);

// Panel: one port per open panel. The state is pushed on every change.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'panel' || port.sender?.id !== chrome.runtime.id) return;
  // Only the two pages that are the panel get its powers: any other page of the
  // extension (doc.html, bar, offscreen) naming its port 'panel' is refused.
  if (!PANEL_PAGES.test(port.sender?.url ?? '')) { port.disconnect(); return; }
  const post = (msg) => { try { port.postMessage(msg); } catch { /* panel closed */ } };
  const unsubscribe = tasks.subscribe((state) => post({ type: 'state', state }));
  const unsubscribeSettings = settings.subscribe((view) => post({ type: 'settings', view }));
  const unsubscribeVoice = voice.subscribe((v) => post({ type: 'voice', voice: v }));
  const unsubscribeLive = live.subscribe((l) => post({ type: 'live', live: l }));
  const unsubscribeAccess = access.subscribe(() => post({ type: 'access-changed' }));
  const unsubscribeMcp = mcp.subscribe(async (x) => post({ type: 'mcp', mcp: { ...x, hasToken: await mcp.hasToken() } }));
  mcp.hasToken().then((h) => post({ type: 'mcp', mcp: { ...mcp.getMcpState(), hasToken: h } }));
  // The side panel (not a tab, not Settings) reports its window: while it is
  // open, confirmations for that window stay in the panel only.
  const sidePanel = !port.sender?.tab && /\/app\/app\.html(\?|#|$)/.test(port.sender?.url ?? '');
  const panelToken = {};
  port.onDisconnect.addListener(() => { if (sidePanel) tasks.panelClosed(panelToken); });
  port.onDisconnect.addListener(() => { unsubscribe(); unsubscribeSettings(); unsubscribeVoice(); unsubscribeLive(); unsubscribeMcp(); unsubscribeAccess(); });
  post({ type: 'live', live: live.getLiveState() });
  tasks.init().then(() => post({ type: 'state', state: tasks.getState() }));
  settings.publicView().then((view) => post({ type: 'settings', view }));
  voice.voiceView().then((vv) => post({ type: 'voices', ...vv }));

  port.onMessage.addListener(async (m) => {
    let result;
    try {
      switch (m.cmd) {
        case 'panel-window':
          if (sidePanel && Number.isInteger(m.windowId)) tasks.panelOpen(panelToken, m.windowId);
          settings.getSettings().then((s) => warm(s)).catch(() => {}); // phase 22 (I9)
          return;
        case 'run': result = await tasks.startTask(m); break;
        case 'anticipate': result = await anticipate.signal(m); break;
        // Group mode: the panel's "Ajouter au groupe Mokal" / "Retirer de Mokal", and the tabs it may offer.
        case 'scope.admit': result = Number.isInteger(m.tabId) ? await scope.admit(m.tabId) : { ok: false, code: 'no_page' }; break;
        case 'scope.release': result = Number.isInteger(m.tabId) ? await scope.release(m.tabId) : { ok: false, code: 'no_page' }; break;
        case 'scope.list': {
          const ours = await scope.scopeTest();
          result = { ok: true, tabIds: (await chrome.tabs.query({})).filter((x) => ours(x)).map((x) => x.id) };
          break;
        }
        case 'stop': result = tasks.stopTask(m.via === 'echap_panneau' ? 'echap_panneau' : 'bouton'); break;
        case 'mode': result = await tasks.setMode(m.mode); break;
        case 'continue': result = await tasks.continueHere(); break;
        case 'resume': result = tasks.resumeTask(); break;
        case 'sensitive.allow': result = tasks.allowSensitive(); break;
        case 'confirm': result = tasks.answerConfirm(m.confirmId, m.yes === true, m.via === 'echap' ? 'echap' : 'bouton'); break;
        case 'confirm.hold': result = tasks.holdConfirm(m.confirmId, m.held === true); break;
        case 'memo.answer': result = await tasks.answerMemo(String(m.memoId ?? ''), m.keep === true); break;
        case 'guide.step': result = await tasks.answerGuide(m.stepId, m.dir === 'prev' ? 'prev' : 'next'); break;
        case 'undo': result = await tasks.undoById(m.undoId); break;
        case 'cite.show': result = await tasks.showCite(Number(m.k)); break;
        case 'journal': result = await tasks.journal(m.taskId); break;
        case 'journal.chat': result = await tasks.chatJournal(m.conv); break;
        case 'history.clear': result = await tasks.clearHistory(); await tasks.forgetThreads(); await tasks.resetThread(); break;
        case 'thread.reset': result = await tasks.resetThread(Number.isInteger(m.tabId) ? m.tabId : null); break;
        case 'thread.resume': result = await tasks.resumeThread(String(m.conv ?? ''), Number.isInteger(m.tabId) ? m.tabId : null); break;
        case 'speak': result = await voice.speakNow(m.text); break;
        case 'replay': result = await tasks.replay({ historyId: m.historyId, id: m.id, windowId: m.windowId, tabId: Number.isInteger(m.tabId) ? m.tabId : null }); break;
        case 'routine.save': result = await tasks.saveRoutine({ historyId: String(m.historyId ?? ''), name: String(m.name ?? '') }); break;
        case 'routine.run': result = await tasks.runRoutine({ routineId: String(m.routineId ?? ''), id: m.id, windowId: m.windowId, tabId: Number.isInteger(m.tabId) ? m.tabId : null }); break;
        case 'mic.start': result = await voice.startTake({ windowId: m.windowId, geste: m.geste === 'maintien' ? 'maintien' : 'bascule', source: 'panneau' }); break;
        case 'mic.stop': result = await voice.stopTake({ cancel: m.cancel === true }); break;
        case 'mic.pending.clear': voice.clearPending(); result = { ok: true }; break;
        case 'voices': result = { ok: true, ...(await voice.voiceView()) }; break;
        case 'live.start': result = await live.startLive({ windowId: m.windowId }); break;
        case 'live.stop': result = live.stopLive('stopped'); break;
        case 'live.cut': result = await live.cutSentence(); break;
        case 'live.drop': result = await live.dropSentence(); break;
        case 'live.unwait': result = live.unwait(String(m.turnId ?? '')); break;
        case 'live.pending.clear': live.clearPending(); result = { ok: true }; break;
        case 'live.journal': result = { ok: true, text: await live.journalText() }; break;
        case 'attach.policy': case 'attach.list': case 'attach.add': case 'attach.remove':
          result = await tasks.attachCommand(m, Number.isInteger(m.tabId) ? m.tabId : null); break;
        default:
          result = await settingsCommand(m) ?? { ok: false, code: 'unknown_command', message: t('worker.unknownCommand', { cmd: m.cmd }) };
      }
    } catch (e) {
      result = { ok: false, code: 'internal_error', message: t('worker.unexpectedError', { message: e.message }) };
    }
    // Nothing leaves the worker without going through the secrets filter.
    post({ type: 'reply', id: m.id, result: redactDeep(result, keys.knownSecrets()) });
  });
});

// Offscreen document: microphone states and recordings to process (lib/voice.js).
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m?.target !== 'worker' || sender.id !== chrome.runtime.id || sender.tab) return;
  if (!sender.url?.endsWith('/offscreen/offscreen.html')) return;
  if (m.cmd?.startsWith('live-')) return live.fromOffscreen(m, reply);
  // Phase 26 (POC): log of senses and reflexes.
  if (m.cmd?.startsWith('senses-') || m.cmd?.startsWith('reflex-')) { senses.fromOffscreen(m).then(reply, () => reply({ ok: false })); return true; }
  return voice.fromOffscreen(m, reply);
});

// Lot 4: the floating bar and its bubbles (bar/bar.html, in frames of the page). Only our
// page, inside a frame of a tab (never top level), and it acts on that tab only.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'bar' || port.sender?.id !== chrome.runtime.id) return;
  const tab = port.sender.tab;
  if (!tab?.id || !port.sender.frameId || !/\/bar\/bar\.html(\?|$)/.test(port.sender.url ?? '')) { port.disconnect(); return; }
  const post = (msg) => { try { port.postMessage(msg); } catch { /* frame gone */ } };
  // watch, not subscribe: the bar is not a panel (no confirmation can be answered there).
  const unsubscribe = tasks.watch((state) => post({ type: 'state', state }));
  // Dictation and Live from the bar (Dec 19 2026): their true state, as in the panel.
  const unsubscribeVoice = voice.subscribe((v) => post({ type: 'voice', voice: v }));
  const unsubscribeLive = live.subscribe((l) => post({ type: 'live', live: l }));
  port.onDisconnect.addListener(() => { unsubscribe(); unsubscribeVoice(); unsubscribeLive(); });
  post({ type: 'voice', voice: voice.getVoiceState() });
  post({ type: 'live', live: live.getLiveState() });
  tasks.init().then(() => post({ type: 'state', state: tasks.getState() }));
  port.onMessage.addListener(async (m) => {
    let result;
    try {
      if (m.cmd === 'run') result = await tasks.startTask({ id: crypto.randomUUID(), request: String(m.request ?? '').slice(0, 4000), windowId: tab.windowId, tabId: tab.id, source: 'barre' });
      else if (m.cmd === 'stop') result = tasks.stopTask('barre');
      else if (m.cmd === 'mic') result = await voice.toggle({ windowId: tab.windowId, source: 'barre' });
      else if (m.cmd === 'mic.stop') result = await voice.stopTake({ cancel: m.cancel === true });
      else if (m.cmd === 'live') result = live.isLive() ? live.stopLive('stopped') : await live.startLive({ windowId: tab.windowId });
      else if (m.cmd === 'live.cut') result = await live.cutSentence();
      else if (m.cmd === 'live.drop') result = await live.dropSentence();
      else if (m.cmd === 'live.unwait') result = live.unwait(String(m.turnId ?? ''));
      else if (m.cmd === 'quit') result = await closeMokal(tab.id);
      else if (/^attach\.(policy|list|add|remove)$/.test(m.cmd)) result = await tasks.attachCommand(m, tab.id);
      else result = { ok: false, code: 'unknown_command', message: t('worker.unknownCommand', { cmd: String(m.cmd).slice(0, 40) }) };
    } catch (e) {
      result = { ok: false, code: 'internal_error', message: e.message };
    }
    post({ type: 'reply', id: m.id, result });
  });
});
// The × of the pill or of the bar: Mokal leaves every page; what runs on this tab stops,
// and Live and dictation too ("stop completely").
async function closeMokal(tabId) {
  // The sound and the microphone first, and Live even if this worker (woken by the click) does
  // not know of any session: the offscreen document may still hold one.
  live.stopLive('stopped');
  voice.stopAll(tasks.getState().task?.id);
  const r = await tasks.closeBars(tabId);
  if (r.stop) tasks.stopTask('barre');
  return { ok: true };
}

// Side panel closed (Dec 22 2026): what it was saying stops, and the Live session of its window
// with it. A panel that only reloads is back within the delay: nothing changes. A task goes on
// without a word (its pill stays in the page); the next request speaks again.
const PANEL_BACK_MS = 800;
tasks.onPanelsChange((closed) => {
  if (closed == null) return;
  const { sessionId } = live.getLiveState();
  setTimeout(() => {
    if (tasks.panelWindowIds().has(closed)) return;
    const task = tasks.getState().task;
    voice.hush(task?.target?.windowId === closed ? task.id : null);
    // Not the one you have started since, from the floating bar.
    if (live.getLiveState().sessionId === sessionId && (!sessionId || live.liveWindow() === closed)) live.stopLive('stopped');
  }, PANEL_BACK_MS);
});
// The pill's height, for its site, and its × (lib/page-bar.js, main frame of the tab only).
chrome.runtime.onMessage.addListener((m, sender) => {
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0) return;
  if (m?.type === 'bar.pos') tasks.savePosition(sender.tab.url, Number(m.y), m.x == null ? undefined : Number(m.x)).catch(() => {});
  if (m?.type === 'bar.close') closeMokal(sender.tab.id).catch(() => {});
});

// Escape×2, takeover (lib/page-escape.js) and pills (lib/page-overlay.js): only
// from the task's tab, and only from our script (isolated world): a
// page cannot send messages to the extension.
// Geist font for the in-page overlay: the bytes go through this message; no
// extension file is exposed to pages (no web_accessible_resources).
const fontCache = new Map();
async function fontBytes(name) {
  if (!fontCache.has(name)) {
    fontCache.set(name, fetch(chrome.runtime.getURL(`fonts/${name}`)).then((r) => r.arrayBuffer()).then((b) => {
      let s = '';
      const u = new Uint8Array(b);
      for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
      return btoa(s);
    }));
  }
  return fontCache.get(name);
}
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m?.type !== 'font.get' || sender.id !== chrome.runtime.id || !sender.tab) return;
  Promise.all([fontBytes('Geist-Variable.woff2'), fontBytes('GeistMono-Variable.woff2')])
    .then(([sans, mono]) => reply({ ok: true, sans, mono }), () => reply({ ok: false }));
  return true;
});

chrome.runtime.onMessage.addListener((m, sender) => {
  // "Annuler" (undo) bubble (phase 15): only for an input made in THIS tab.
  if (sender.id === chrome.runtime.id && sender.tab && sender.frameId === 0 && m?.type === 'undo') {
    tasks.undoById(String(m.undoId ?? ''), { fromTab: sender.tab.id });
    return;
  }
  // "Replacer" on Mokal's annotations (lib/page-annotations.js): a request of yours, in this tab. Their
  // texts are not in it: the brain reads them with the page, as data.
  if (sender.id === chrome.runtime.id && sender.tab && sender.frameId === 0 && m?.type === 'annotations.replace') {
    tasks.startTask({ id: crypto.randomUUID(), request: t('worker.annotationsReplace'), windowId: sender.tab.windowId, tabId: sender.tab.id, source: 'annotations' }).catch(() => {});
    return;
  }
  if (sender.id !== chrome.runtime.id || sender.tab?.id !== tasks.targetTabId()) return;
  if (m?.type === 'stop' && (m.via === 'echap_page' || m.via === 'pastille')) tasks.stopTask(m.via);
  if (m?.type === 'takeover') tasks.userTookOver();
  if (m?.type === 'escape') tasks.escapeInPage();
  // Guide: the person did the step on the highlighted element (any frame of the tab;
  // tasks.js checks the frame and the token of the current step).
  if (m?.type === 'guide.done') tasks.guideDone(String(m.token ?? ''), { frameId: sender.frameId, via: String(m.via ?? '') });
  // Confirmation pill (lib/page-overlay.js): only from the page itself.
  if (sender.frameId !== 0) return;
  if (m?.type === 'confirm') tasks.answerConfirm(m.confirmId, m.yes === true, 'pastille');
  if (m?.type === 'confirm.hold') tasks.holdConfirm(m.confirmId, m.held === true);
  if (m?.type === 'guide.step') tasks.answerGuide(m.stepId, m.dir === 'prev' ? 'prev' : 'next');
});

export function onCommand(name, tab) {
  if (name === 'stop') tasks.stopTask('raccourci');
  // Lot 4 (Q27): Alt+T opens the floating bar; it is also a call of Mokal on this tab (stream).
  if (name === 'bar') { tasks.retryStream(); tasks.toggleBar(tab).catch(() => {}); }
  // The dictation shortcut is a call of Mokal on this tab too: the stream can be requested again.
  if (name === 'micro') {
    tasks.retryStream();
    if (tab?.id != null) scope.admit(tab).catch(() => {}); // the shortcut names this tab: it joins Mokal's scope
    voice.toggle({ windowId: tab?.windowId, source: 'raccourci' });
  }
}
chrome.commands.onCommand.addListener(onCommand);

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === tasks.targetTabId()) tasks.stopTask('onglet_ferme');
  tasks.tabClosed(tabId);
});
chrome.tabs.onReplaced.addListener((added, removed) => { tasks.tabReplaced(added, removed); });
chrome.tabs.onCreated.addListener((tab) => { tasks.tabOpened(tab); });

onDriveCanceledByUser(() => tasks.stopTask('bandeau_debogueur'));
onDriveDialog((tabId, dialog) => tasks.pageDialog(tabId, dialog));
// No debugging session left over by a previous worker (killed mid-task).
detachLeftovers().catch(() => {});

voice.setTaskStarter(tasks.startTask);
voice.setTaskStopper((via) => tasks.stopTask(via));
const held = async (tab) => !(await tasks.pageHeld(tab.id, new URL(tab.url).origin).catch(() => null))?.ok;
voice.setAround({ liveOpen: () => live.isLive() || live.isStarting(), mode: () => tasks.getState().mode, held });
live.wire({
  startTask: tasks.startTask, stopTask: tasks.stopTask, getState: tasks.getState, subscribe: tasks.watch, held,
  dictating: voice.isDictating, hush: () => voice.hush(),
  preRead: async (windowId) => { const [tab] = await chrome.tabs.query({ active: true, windowId }); if (tab) anticipate.signal({ tabId: tab.id }); },
});
mcp.wire({ startTask: tasks.startTask, stopTask: tasks.stopTask, getState: tasks.getState, subscribe: tasks.watch });
chrome.alarms.onAlarm.addListener(mcp.onAlarm);
mcp.boot();
access.watch();
scope.watchScope();
scope.onScopeChange(() => { tasks.scopeChanged().catch(() => {}); });
scope.boot().catch(() => {});
tasks.watch((state) => { voice.onTaskState(state).catch(() => {}); });
voice.onBoot().catch(() => {});

tasks.init();
