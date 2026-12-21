// Lot 4: Mokal in the page while the side panel is closed (worker side).
//
// Group mode (Dec 21 2026, the default): the pill is on the tabs in Mokal's scope only
// (lib/scope.js), and its × takes that tab out. "partout" (the old behaviour): on every web
// page (Dec 19 2026), or only on the tabs where you have already called Mokal if you unchecked
// it in the Settings, and its × hides Mokal everywhere until it is called again (Alt+T, the side
// panel). It goes away in the windows where the side panel is open. Its height is remembered
// per site (R12, the only per-site memory, by choice).
import { state, watch, panelWindowIds, onPanelsChange } from './core.js';
import { getSettings } from '../settings.js';
import { injectFiles } from '../page-text.js';
import { admit, release, scopeTest, onScopeChange } from '../scope.js';
import { originOf, siteOf } from '../target.js';
import { scopedExec } from '../scope.js';

const POS_KEY = 'barPos';
const POS_MAX = 300; // sites remembered at most (the oldest go)
const called = new Set(); // "partout" without the pill everywhere: tabs where Alt+T called Mokal
const placed = new Map(); // tabId -> url the pill was placed for
let everywhere = true;
let portee = 'groupe';
let dismissed = false; // closed with its ×: hidden everywhere until Mokal is called again
const DISMISS_KEY = 'barDismissed';
let lastKey = '';
let busyTab = null; // the running task's tab: its own pill (Stop, confirmations) has the corner

const webPage = (url) => /^https?:\/\//.test(url ?? '') && !/^https:\/\/chromewebstore\.google\.com\//.test(url) && !/^https:\/\/chrome\.google\.com\/webstore/.test(url);
const runningTab = (s) => (s.task?.target?.tabId != null && (s.task.status === 'en_cours' || s.task.status === 'en_pause') ? s.task.target.tabId : null);
function servedTabs(s = state) {
  const ids = new Set([...Object.keys(s.convs ?? {}).map(Number), ...called]);
  if (s.task?.target?.tabId != null && (s.task.status === 'en_cours' || s.task.status === 'en_pause')) ids.add(s.task.target.tabId);
  return ids;
}

// { y, x }: distance from the bottom and from the right (x since Dec 20 2026; a saved number
// is an older height only).
async function positionFor(url) {
  const site = siteOf(originOf(url));
  if (!site) return {};
  const all = (await chrome.storage.local.get(POS_KEY).catch(() => ({})))[POS_KEY] ?? {};
  const p = all[site];
  if (Number.isFinite(p)) return { y: p, x: null };
  return { y: Number.isFinite(p?.y) ? p.y : null, x: Number.isFinite(p?.x) ? p.x : null };
}
export async function savePosition(url, y, x) {
  const site = siteOf(originOf(url));
  if (!site || !Number.isFinite(y)) return;
  const all = (await chrome.storage.local.get(POS_KEY).catch(() => ({})))[POS_KEY] ?? {};
  delete all[site];
  const clamp = (v) => Math.max(0, Math.min(4000, Math.round(v)));
  all[site] = Number.isFinite(x) ? { y: clamp(y), x: clamp(x) } : clamp(y);
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - POS_MAX))) delete all[k];
  await chrome.storage.local.set({ [POS_KEY]: all }).catch(() => {});
}

async function place(tab) {
  try {
    await injectFiles({ tabId: tab.id, frameIds: [0] }, ['lib/page-bar.js']);
    const { y, x } = await positionFor(tab.url);
    await scopedExec({ target: { tabId: tab.id, frameIds: [0] }, func: (o) => globalThis.__mokalBar?.set(o), args: [{ show: true, busy: tab.id === busyTab, tab: tab.id, win: tab.windowId, y, x }] });
    placed.set(tab.id, tab.url);
  } catch { placed.delete(tab.id); /* page where Mokal cannot write (PDF, error page) */ }
}
async function unplace(tabId) {
  placed.delete(tabId);
  await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, func: () => globalThis.__mokalBar?.set({ show: false }) }).catch(() => {});
}

// Places or removes the pill wherever needed. force: the page of a tab was reloaded.
export async function syncBars({ force = null } = {}) {
  const wins = panelWindowIds();
  const served = servedTabs();
  const tabs = await chrome.tabs.query({}).catch(() => []);
  const ours = await scopeTest();
  for (const tab of tabs) {
    const want = webPage(tab.url) && !wins.has(tab.windowId) && (portee === 'groupe' ? ours(tab) : !dismissed && (everywhere || served.has(tab.id)));
    if (want && (placed.get(tab.id) !== tab.url || force === tab.id)) await place(tab);
    else if (!want && placed.has(tab.id)) await unplace(tab.id);
  }
}

// Alt+T: Mokal called on this tab; the bar opens (or folds back into the pill).
export async function toggleBar(tab) {
  if (!tab?.id || !webPage(tab.url)) return { ok: false };
  called.add(tab.id);
  await admit(tab); // Alt+T names this tab: it joins Mokal's scope (group mode)
  if (dismissed) { await setDismissed(false); await syncBars(); }
  if (panelWindowIds().has(tab.windowId)) return { ok: false, code: 'panel_open' };
  if (placed.get(tab.id) !== tab.url) await place(tab);
  const [res] = await scopedExec({ target: { tabId: tab.id, frameIds: [0] }, func: () => globalThis.__mokalBar?.toggle() }).catch(() => []);
  return res?.result ?? { ok: false };
}

async function setDismissed(on) {
  dismissed = !!on;
  await chrome.storage.session.set({ [DISMISS_KEY]: dismissed }).catch(() => {});
}
// The × of the pill or of the bar: Mokal leaves every page (and stops what runs on this tab).
export async function closeBars(fromTabId) {
  if (portee === 'groupe') await release(fromTabId); // this tab leaves; the others keep theirs
  else await setDismissed(true);
  await syncBars();
  return { ok: true, stop: runningTab(state) === fromTabId };
}

export function startBars() {
  busyTab = runningTab(state);
  Promise.all([getSettings(), chrome.storage.session.get(DISMISS_KEY).catch(() => ({}))]).then(([s, d]) => {
    everywhere = s.pillAll !== false;
    portee = s.portee;
    dismissed = d?.[DISMISS_KEY] === true;
    syncBars();
  }, () => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings) return;
    const e = changes.settings.newValue?.pillAll !== false;
    const p = changes.settings.newValue?.portee ?? portee;
    if (e !== everywhere || p !== portee) { everywhere = e; portee = p; syncBars(); }
  });
  onScopeChange(() => syncBars());
  // Opening the side panel is a call of Mokal: the pill comes back when it closes.
  let panels = panelWindowIds().size;
  onPanelsChange(() => {
    const n = panelWindowIds().size;
    if (n > panels && dismissed) setDismissed(false);
    panels = n;
    syncBars();
  });
  // Only what changes where the pill goes: the discussions and the task's tab.
  watch((s) => {
    const busy = runningTab(s);
    if (busy !== busyTab) {
      for (const id of [busyTab, busy]) {
        if (id != null && placed.has(id)) scopedExec({ target: { tabId: id, frameIds: [0] }, func: (b) => globalThis.__mokalBar?.set({ busy: b }), args: [id === busy] }).catch(() => {});
      }
      busyTab = busy;
    }
    const key = [...servedTabs(s)].sort().join(',');
    if (key !== lastKey) { lastKey = key; syncBars(); }
  });
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (info.status === 'complete') { placed.delete(tabId); syncBars({ force: tabId }); }
  });
  chrome.tabs.onRemoved.addListener((tabId) => { placed.delete(tabId); called.delete(tabId); });
}
