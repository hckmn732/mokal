// Navigation during a task: open, back, forward, and the tab that a Mokal click
// opened (followed, then closed on the way back).

import * as overlay from '../overlay.js';
import { MODE_LABELS } from '../state.js';
import { openAllowedFor } from '../open-policy.js';
import { getLastObservation } from '../observe.js';
import { stopStream } from '../capture.js';
import { endDrive } from '../drive.js';
import { state, run, dispatch, setPill, ACTING } from './core.js';
import { askConfirm } from './confirm.js';
import { seenFirst, tabShown } from './pause.js';
import { judged } from './judging.js';
import { setPageActive } from './page.js';
import { t } from '../i18n.js';
import { guard } from '../guards.js';
import { admit } from '../scope.js';

// A Mokal click opened a new tab (link that opens alongside): the task continues in
// that tab; the old one stays open. You were watching the task: the new tab is shown.
// You were elsewhere (R6): Chrome shows the new tab anyway; your tab comes back at once.
export async function followTab(r) {
  const id = r.follow;
  r.follow = null;
  const tab = await chrome.tabs.get(id).catch(() => null);
  if (!tab || run !== r) return;
  const yours = r.userTab != null && r.userTab !== id ? await chrome.tabs.get(r.userTab).catch(() => null) : null;
  if (yours) await chrome.tabs.update(yours.id, { active: true }).catch(() => {});
  else if (!tab.active) await chrome.tabs.update(id, { active: true }).catch(() => {});
  const old = r.target.tabId;
  (r.tabsBack ??= []).push(old); // back from this tab returns here
  r.openedTabs = new Set([...(r.openedTabs ?? []), id]);
  numberTab(r, id);
  await admit(tab, { task: true }); // a tab the task opened joins Mokal's scope, as with "tab open"
  moveTarget(r, tab);
  dispatch({ type: 'step.start', line: 'onglet' });
  dispatch({ type: 'step.end', result: { ok: true, message: t(yours ? 'task.newTabFollowedHidden' : 'task.newTabFollowed') } });
  overlay.effect(id, 0, 'toast', [{ title: t('task.newTabToastTitle'), text: tab.title ? t('task.continueIn', { title: tab.title.slice(0, 80) }) : t('task.continueInThisTab'), ms: 3500 }], null, 1500);
}

// The task now works in this tab (lot 5: one place for followTab, tab open, tab switch).
function moveTarget(r, tab) {
  const old = r.target.tabId;
  if (old === tab.id) return;
  chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {});
  stopStream().catch(() => {});
  setPageActive(old, false);
  endDrive(old).catch(() => {});
  overlay.clear(old);
  r.target = { ...r.target, tabId: tab.id, windowId: tab.windowId };
  setPill(tab.id, tab.windowId ?? null);
  r.navAt = performance.now();
  r.acted = true;
  dispatch({ type: 'task.retarget', tabId: tab.id, windowId: tab.windowId, title: tab.title ?? '' });
}

// Lot 5: the task's tabs have stable numbers (1 = where it started, never reused).
// Only these tabs can be used by the task; your other tabs stay out of its reach.
function numberTab(r, id) {
  if (!r.tabNums) { r.tabNums = new Map([[1, r.startTabId ?? r.target.tabId]]); r.tabNext = 2; }
  for (const [n, x] of r.tabNums) if (x === id) return n;
  const n = r.tabNext++;
  r.tabNums.set(n, id);
  if (state.task?.conv) dispatch({ type: 'conv.share', tabId: id, conv: state.task.conv });
  return n;
}


const hostOf = (url) => { try { return new URL(url).host; } catch { return ''; } };
const shortTitle = (tab) => String(tab.title || hostOf(tab.url) || '').replace(/\s+/g, ' ').slice(0, 60);

// The task's tabs, for the brain (with each result once there are several).
export async function tabsLine(r) {
  if (!r.tabNums || r.tabNums.size < 2) return '';
  const items = [];
  for (const [n, id] of [...r.tabNums]) {
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (!tab) { r.tabNums.delete(n); continue; }
    items.push(`[${n}] ${shortTitle(tab)} (${hostOf(tab.url)})${id === r.target.tabId ? ` ${t('prompt.tabsHere')}` : ''}`);
  }
  return items.length > 1 ? t('prompt.tabs', { list: items.join(' · ') }) : '';
}

// An address the request, the page or the task's site does not give waits for you, unless the
// "adresses" guardrail is off: it then goes the way of the others (the judge, if there is one).
// Returns null (held until you see the tab), a refusal, or { ok: true }.
async function openGate(r, dest, quoi, url, verb = 'open') {
  if (openAllowed(r, dest) || !guard('adresses')) return judgeOpen(r, dest, quoi, url, verb);
  if (!(await seenFirst(r, 'navigation'))) return null;
  const c = await askConfirm(r, { quoi, classe: 'navigation', raison: t('task.openModelChose', { url: url.length > 160 ? `${url.slice(0, 159)}…` : url }), nom: '' });
  if (!c.ok) return c;
  if (!ACTING.has(state.task?.mode)) return { ok: true, sansEffet: true, message: t('task.confirmedModeChanged', { mode: MODE_LABELS[state.task?.mode] ?? '?' }) };
  return { ok: true };
}

// Lot 8: an address the rules let through goes to the security judge (first passage to another site).
async function judgeOpen(r, dest, quoi, url, verb) {
  const v = await judged(r, { decision: 'libre', classe: 'navigation' }, { verb, line: `${verb === 'tab' ? 'tab open' : 'open'} "${url}"`, destOrigin: dest.origin, element: null });
  if (r.controller.signal.aborted) return null;
  if (v.decision === 'refuser') return { ok: false, code: v.code, classe: 'navigation', message: t('task.judgeRefused', { reason: v.raison }) };
  if (v.decision !== 'confirmer') return { ok: true };
  if (!(await seenFirst(r, 'navigation'))) return null;
  const c = await askConfirm(r, { quoi, classe: 'navigation', raison: t('task.judgeReason', { reason: v.juge?.raison || t('task.judgeNoReason') }), nom: '', hold: true, force: true });
  if (!c.ok) return c;
  if (!ACTING.has(state.task?.mode)) return { ok: true, sansEffet: true, message: t('task.confirmedModeChanged', { mode: MODE_LABELS[state.task?.mode] ?? '?' }) };
  return { ok: true };
}

export async function doTab(r, cmd) {
  if (state.task.mode === 'guide') return { ok: false, code: 'guide_no_action', message: t('task.guideNoTab') };
  if (cmd.op === 'open') {
    const dest = new URL(cmd.url);
    const g = await openGate(r, dest, t('task.tabOpenWhat', { url: cmd.url }), cmd.url, 'tab');
    if (!g?.ok || g.sansEffet) return g;
    const here = await chrome.tabs.get(r.target.tabId).catch(() => null);
    const watching = await tabShown(r);
    let tab;
    try {
      tab = await chrome.tabs.create({ url: cmd.url, windowId: r.target.windowId, active: watching, ...(here ? { index: here.index + 1 } : {}) });
    } catch (e) {
      return { ok: false, code: 'open_failed', message: t('task.openFailed', { host: dest.host, error: e.message }) };
    }
    r.openedTabs = new Set([...(r.openedTabs ?? []), tab.id]);
    const n = numberTab(r, tab.id);
    await admit(tab, { task: true }); // the window's Mokal group, shared by every task (lib/scope.js)
    r.target = { ...r.target, extra: [...new Set([...(r.target.extra ?? []), dest.origin])] };
    moveTarget(r, tab);
    return { ok: true, classe: 'navigation', navigation: true, message: t('task.tabOpened', { n, address: `${dest.host}${dest.pathname === '/' ? '' : dest.pathname}` }) };
  }
  const id = r.tabNums?.get(cmd.n);
  const tab = id == null ? null : await chrome.tabs.get(id).catch(() => null);
  if (!tab) {
    if (id != null) r.tabNums.delete(cmd.n);
    return { ok: false, code: 'tab_unknown', message: t('task.tabUnknown', { n: cmd.n }) };
  }
  if (cmd.op === 'switch') {
    if (tab.id === r.target.tabId) return { ok: true, sansEffet: true, message: t('task.tabAlreadyHere', { n: cmd.n }) };
    const watching = await tabShown(r);
    moveTarget(r, tab);
    if (watching) await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
    return { ok: true, classe: 'navigation', navigation: true, message: t('task.tabSwitched', { n: cmd.n, title: shortTitle(tab) }) };
  }
  // tab close N: never the tab where the task started.
  if (tab.id === r.startTabId) return { ok: false, code: 'tab_not_closable', message: t('task.tabNotClosable') };
  let moved = false;
  if (tab.id === r.target.tabId) {
    const back = await chrome.tabs.get(r.startTabId).catch(() => null);
    if (!back) return { ok: false, code: 'tab_not_closable', message: t('task.tabNotClosable') };
    const watching = await tabShown(r);
    moveTarget(r, back);
    if (watching) await chrome.tabs.update(back.id, { active: true }).catch(() => {});
    moved = true;
  }
  r.tabNums.delete(cmd.n);
  r.openedTabs?.delete(tab.id);
  await chrome.tabs.remove(tab.id).catch(() => {});
  return { ok: true, classe: 'navigation', navigation: moved, sansEffet: !moved, message: t(moved ? 'task.tabClosedBack' : 'task.tabClosed', { n: cmd.n }) };
}

// Opening an address is free if it comes from you (site named in your request),
// from the page (link from the last reading) or from the task's site; otherwise it is
// the model that chose it (or a page whispering it to the model): confirmation.
function openAllowed(r, dest) {
  return openAllowedFor(dest, {
    origins: [r.target.origin, ...(r.target.extra ?? [])],
    request: state.task?.request ?? '',
    page: (() => { const lo = getLastObservation(); return lo?.tabId === r.target.tabId ? lo.obs : null; })(),
  });
}

// Text keys (lib/i18n) of what back and forward do.
const NAV_SAID = { back: 'task.navBack', forward: 'task.navForward' };

async function backToOpener(r) {
  const here = r.target.tabId;
  let prev = null;
  while (r.tabsBack.length && !prev) prev = await chrome.tabs.get(r.tabsBack.pop()).catch(() => null);
  if (!prev) return { ok: false, code: 'no_previous_page', message: t('task.noPreviousOpenerClosed') };
  // Shown only if you were watching the task (R6: never a switch of your screen).
  const watching = (await chrome.tabs.get(here).catch(() => null))?.active;
  if (watching) await chrome.tabs.update(prev.id, { active: true }).catch(() => {});
  stopStream().catch(() => {});
  setPageActive(here, false);
  endDrive(here).catch(() => {});
  overlay.clear(here);
  r.target = { ...r.target, tabId: prev.id, windowId: prev.windowId };
  setPill(prev.id, prev.windowId ?? null);
  // The tab that the Mokal click had opened is closed (Ctrl+Shift+T reopens it).
  let closed = false;
  if (r.openedTabs?.has(here)) {
    r.openedTabs.delete(here);
    closed = await chrome.tabs.remove(here).then(() => true, () => false);
  }
  overlay.effect(prev.id, 0, 'toast', [{ title: t('task.backToastTitle'), text: prev.title ? t('task.quoted', { text: prev.title.slice(0, 80) }) : '', ms: 3500 }], null, 1500);
  return { ok: true, classe: 'navigation', navigation: true, message: t('task.backToOpener', { title: prev.title ? prev.title.slice(0, 80) : '', closed }) };
}

export async function doNavigate(r, cmd) {
  const mode = state.task.mode;
  const quoi = cmd.verb === 'open' ? t('task.openWhat', { url: cmd.url }) : t(NAV_SAID[cmd.verb]);
  if (mode === 'guide') {
    return { ok: false, code: 'guide_no_action', message: t('task.guideNoNav', { what: quoi }) };
  }
  const { tabId } = r.target;
  if (cmd.verb === 'open') {
    const dest = new URL(cmd.url);
    const g = await openGate(r, dest, quoi, cmd.url);
    if (!g?.ok || g.sansEffet) return g;
    try {
      await chrome.tabs.update(tabId, { url: cmd.url });
    } catch (e) {
      return { ok: false, code: 'open_failed', message: t('task.openFailed', { host: dest.host, error: e.message }) };
    }
    r.target = { ...r.target, extra: [...new Set([...(r.target.extra ?? []), dest.origin])] };
    return { ok: true, classe: 'navigation', navigation: true, message: t('task.opening', { address: `${dest.host}${dest.pathname === '/' ? '' : dest.pathname}` }) };
  }
  try {
    await (cmd.verb === 'back' ? chrome.tabs.goBack(tabId) : chrome.tabs.goForward(tabId));
  } catch {
    // Tab opened by a Mokal click, with no previous page: back returns to
    // the tab the link came from (the results), and closes this one.
    if (cmd.verb === 'back' && r.tabsBack?.length) return backToOpener(r);
    return cmd.verb === 'back'
      ? { ok: false, code: 'no_previous_page', message: t('task.noPreviousPage') }
      : { ok: false, code: 'no_next_page', message: t('task.noNextPage') };
  }
  return { ok: true, classe: 'navigation', navigation: true, message: cmd.verb === 'back' ? t('task.wentBack') : t('task.wentForward') };
}
