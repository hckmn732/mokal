// Mokal's access to the displayed page.
//
// Clicking the icon grants temporary access (activeTab), which Chrome withdraws
// as soon as the tab navigates to another page: in the first real trial (Dec 16, 2026),
// you had to click again on every page. Mokal therefore offers permanent access per
// SITE (all its pages and subdomains), granted once, in one click in
// the panel. The "tabs" permission is only used to know the address of
// the displayed tab, to name the site to authorize.

import { originOf, siteOf } from './target.js';
import { t } from './i18n.js';
import { scopedExec, inScope, outOfScopeMessage, onScopeChange } from './scope.js';
import { getSettings } from './settings.js';

const scopeMode = async () => (await getSettings().catch(() => null))?.portee ?? null;

// Permission patterns covering the whole site (the port is not part of a pattern).
// Chrome only accepts patterns contained in ONE pattern of the manifest
// ("https://*/*" or "http://*/*"): no "*://" (rejected in the first real
// trial: "Only permissions specified in the manifest may be requested").
// https page: https only. http page: http, plus https for the upgrade.
export function sitePatterns(origin) {
  const site = siteOf(origin);
  if (!site) return null;
  let u;
  try { u = new URL(origin); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = site === u.hostname && (/^[\d.]+$/.test(site) || !site.includes('.')) ? u.hostname : `*.${site}`;
  const schemes = u.protocol === 'https:' ? ['https:'] : ['http:', 'https:'];
  return schemes.map((s) => `${s}//${host}/*`);
}

async function activeTab(windowId, tabId = null) {
  // The Discussion tab may designate a specific target (including an inactive one
  // when the Mokal tab is the one displayed in the same window).
  if (tabId != null) return await chrome.tabs.get(Number(tabId)).catch(() => null);
  const query = windowId ? { active: true, windowId } : { active: true, lastFocusedWindow: true };
  const [tab] = await chrome.tabs.query(query).catch(() => []);
  return tab ?? null;
}

// { origin, site, pattern, persistent, readable, message } for the displayed page.
export async function accessState(windowId, tabId = null) {
  const tab = await activeTab(windowId, tabId);
  if (!tab) return { ok: false, page: false, message: t('worker.noPageInWindow') };
  const url = tab.url ?? '';
  if (url.startsWith(chrome.runtime.getURL(''))) return { ok: false, page: false, message: null };
  const origin = originOf(url);
  const patterns = origin ? sitePatterns(origin) : null;
  if (!patterns) {
    return { ok: false, page: true, interdite: true, origin, message: t('worker.pageForbiddenByChrome') };
  }
  const site = siteOf(origin);
  // Group mode: a page out of Mokal's scope is not even tried (no script); the panel offers to add it.
  const mode = await scopeMode();
  if (!(await inScope(tab))) return { ok: false, page: true, outOfScope: true, scope: mode, tabId: tab.id, origin, site, message: outOfScopeMessage() };
  // At least the page's scheme (for an http page, https may be missing).
  const persistent = await chrome.permissions.contains({ origins: [patterns[0]] }).catch(() => false);
  let readable = persistent;
  if (!readable) {
    readable = await scopedExec({ target: { tabId: tab.id }, func: () => true })
      .then(() => true, () => false);
  }
  return { ok: true, page: true, tabId: tab.id, origin, site, patterns, persistent, readable, scope: mode };
}

// Notifies the panels when the displayed page or the access grants change.
const listeners = new Set();
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const notify = () => { for (const fn of listeners) { try { fn(); } catch { /* panel closed */ } } };

export function watch() {
  chrome.tabs.onActivated.addListener(notify);
  chrome.tabs.onUpdated.addListener((_, info) => { if (info.url || info.status === 'complete') notify(); });
  chrome.windows.onFocusChanged.addListener(notify);
  chrome.permissions.onAdded.addListener(notify);
  chrome.permissions.onRemoved.addListener(notify);
  onScopeChange(notify);
}
