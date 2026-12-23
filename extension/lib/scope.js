// Group mode (Dec 21 2026, PLAN_GROUPE.md): where Mokal may read, write, look or act.
//
// By default ("groupe"), only the tabs of the "Mokal" tab group of their window, and the tabs
// of the allowed list. Elsewhere nothing: no pill, no script, no image, no debugger, no task.
// A tab joins only by a gesture that names it (the icon, Alt+T, Alt+Shift+M, the panel's
// button) or because a task opened it; following the tab you look at never adds it.
// Chrome tells which group a tab is in; Mokal only keeps, in its session memory, the ids of its
// groups and the allowed list (nothing in the worker's memory: a restart changes nothing).
// In doubt, out of scope. "partout" is the old behaviour (every page).

import { getSettings } from './settings.js';
import { decide, entryPlan, adoptOnBoot, SCOPE_TITLE } from './scope-rule.js';
import { MokalError } from './errors.js';
import { sleep } from './util.js';
import { t } from './i18n.js';

const KEY = 'scope';
let S = null; // { groups: Set, allowed: Set, booted, supported } mirrored from storage.session
let loading = null;

async function load() {
  if (S) return S;
  loading ??= (async () => {
    const got = (await chrome.storage.session.get(KEY).catch(() => ({})))[KEY] ?? {};
    const next = { groups: new Set(got.groups ?? []), allowed: new Set(got.allowed ?? []), booted: got.booted === true, supported: got.supported ?? null };
    // A new browser session (ids changed): the groups titled "Mokal" are ours again.
    if (!next.booted && chrome.tabGroups) {
      for (const id of adoptOnBoot(await chrome.tabGroups.query({}).catch(() => []))) next.groups.add(id);
    }
    next.booted = true;
    S = next;
    await save();
    return S;
  })().finally(() => { loading = null; });
  return loading;
}
async function save() {
  await chrome.storage.session.set({ [KEY]: { groups: [...S.groups], allowed: [...S.allowed], booted: S.booted, supported: S.supported } }).catch(() => {});
}
// Worker start (and after Mokal's session memory was cleared): read again.
export async function boot() { S = null; await load(); }

const listeners = new Set();
export const onScopeChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
function notify() { for (const fn of listeners) { try { fn(); } catch { /* listener gone */ } } }

async function mode() { return (await getSettings().catch(() => null))?.portee; }

// The rule for many tabs at once (fresh tab objects, e.g. from tabs.query).
export async function scopeTest() {
  const m = await mode();
  if (m === 'partout') return (tab) => decide({ mode: m, tab, groups: new Set(), allowed: new Set() });
  await load();
  const groups = new Set(S.groups);
  const allowed = new Set(S.allowed);
  return (tab) => decide({ mode: m, tab, groups, allowed });
}

// Always read again from Chrome: a tab object kept somewhere may be stale.
export async function inScope(tabOrId) {
  const id = typeof tabOrId === 'object' ? tabOrId?.id : tabOrId;
  if (id == null) return false;
  const tab = await chrome.tabs.get(Number(id)).catch(() => null);
  return (await scopeTest())(tab);
}

export const outOfScopeMessage = () => t('worker.outOfScope');
export async function check(tabId) {
  if (!(await inScope(tabId))) throw new MokalError('out_of_scope', outOfScopeMessage());
}

// The only way Mokal writes into a page: refused out of scope.
export async function scopedExec(opts) {
  await check(opts?.target?.tabId);
  return chrome.scripting.executeScript(opts);
}

// tabs.group can fail for a moment (a tab being dragged): two short tries.
async function group(opts) {
  let last;
  for (let i = 0; i < 2; i++) {
    try { return await chrome.tabs.group(opts); } catch (e) {
      last = e;
      if (/not supported/i.test(e.message)) break; // the browser refuses groups to extensions
      await sleep(150);
    }
  }
  throw last;
}

async function allow(tab) {
  S.allowed.add(tab.id);
  await save();
  chrome.action.setTitle({ tabId: tab.id, title: t('worker.scopeAllowedTitle') }).catch(() => {});
  notify();
  return { ok: true, kind: 'liste' };
}

// A gesture that names the tab (or a task that opened it). task: in "partout", the tabs a task
// opens still go into a Mokal group, as before.
export async function admit(tabOrId, { task = false } = {}) {
  const tab = await chrome.tabs.get(Number(typeof tabOrId === 'object' ? tabOrId?.id : tabOrId)).catch(() => null);
  if (!tab || tab.incognito) return { ok: false, code: 'no_page' };
  const m = await mode();
  if (m !== 'groupe' && !task) return { ok: true, kind: 'partout' };
  await load();
  const supported = !!chrome.tabGroups && S.supported !== false;
  const windowGroups = supported ? await chrome.tabGroups.query({ windowId: tab.windowId }).catch(() => []) : [];
  const plan = entryPlan({ tab, groups: S.groups, allowed: S.allowed, supported, windowGroups });
  if (plan.kind === 'deja') return { ok: true, kind: 'deja' };
  if (plan.kind === 'liste') return m === 'groupe' ? allow(tab) : { ok: true, kind: 'partout' };
  try {
    if (plan.kind === 'groupe') {
      if (plan.unfold) await chrome.tabGroups.update(plan.groupId, { collapsed: false }).catch(() => {});
      await group({ groupId: plan.groupId, tabIds: [tab.id] });
    } else {
      const id = await group({ tabIds: [tab.id], createProperties: { windowId: tab.windowId } });
      S.groups.add(id);
      await save();
      await chrome.tabGroups.update(id, { title: SCOPE_TITLE, color: 'blue' }).catch(() => {});
    }
    notify();
    return { ok: true, kind: plan.kind };
  } catch (e) {
    if (/not supported/i.test(e.message)) { S.supported = false; await save(); }
    return m === 'groupe' ? allow(tab) : { ok: true, kind: 'partout' };
  }
}

// "Retirer de Mokal", the pill's ×: this tab leaves (it stays in your own group if it is there).
export async function release(tabId) {
  await load();
  const tab = await chrome.tabs.get(Number(tabId)).catch(() => null);
  if (S.allowed.delete(Number(tabId))) {
    await save();
    chrome.action.setTitle({ tabId: Number(tabId), title: chrome.i18n.getMessage('extName') }).catch(() => {});
  }
  if (tab && S.groups.has(tab.groupId)) await chrome.tabs.ungroup(tab.id).catch(() => {});
  notify();
  return { ok: true };
}

// Tabs that leave a group, closed tabs, removed groups, the setting changed.
export function watchScope() {
  chrome.tabs.onUpdated.addListener((_id, info) => { if ('groupId' in info) notify(); });
  chrome.tabs.onAttached.addListener(() => notify());
  chrome.tabs.onRemoved.addListener(async (id) => {
    await load();
    if (S.allowed.delete(id)) await save();
  });
  chrome.tabs.onReplaced.addListener(async (added, removed) => {
    await load();
    if (S.allowed.delete(removed)) { S.allowed.add(added); await save(); }
  });
  // A group moved whole to another window is "removed" then shown there with the same id
  // (measured, G19): forgotten only if it is really gone.
  chrome.tabGroups?.onRemoved.addListener(async (g) => {
    await load();
    if (!S.groups.has(g.id)) return;
    await sleep(400);
    if (await chrome.tabGroups.get(g.id).then(() => true, () => false)) return;
    if (S.groups.delete(g.id)) await save();
    notify();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings && changes.settings.newValue?.portee !== changes.settings.oldValue?.portee) notify();
  });
}
