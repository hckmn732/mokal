// Task pauses: the page is no longer the right one (target guard), or Mokal
// is waiting for your action (takeover, page dialog box, held-back site).

import * as act from '../act.js';
import { guard } from '../guards.js';
import { sensitivity } from '../gate.js';
import { originOf } from '../target.js';
import { sleep } from '../util.js';
import { state, run, dispatch, finishRun, ACTING } from './core.js';
import { guiding } from './guide.js';
import { followTab } from './navigation.js';
import { t } from '../i18n.js';
import { inScope } from '../scope.js';

const PAUSE_POLL_MS = 250;
// After a Mokal action, a site change during that time comes from it.
const NAV_FOLLOW_MS = 20000;

// A pause waits: either for the page to become the right one and visible again (target
// guard), or for your action (r.hold: "Reprendre", "Autoriser ce site").
export async function waitWhilePaused(r) {
  const t0 = performance.now();
  try {
    for (;;) {
      if (r.controller.signal.aborted) return false;
      // A hold that lifts itself (you came back to the task's tab).
      if (r.hold?.until && await r.hold.until()) r.hold = null;
      refreshHidden(r);
      const g = r.hold ?? await act.guard(r.target);
      if (g.ok) {
        dispatch({ type: 'task.resume' });
        return true;
      }
      if (g.code === 'target_closed') {
        finishRun(r, 'arretee', 'target_closed', g.message, 'onglet_ferme');
        return false;
      }
      if (state.task?.pause?.code !== g.code) {
        if (state.task?.status === 'en_pause') dispatch({ type: 'task.resume' });
        dispatch({ type: 'task.pause', code: g.code, message: g.message, origin: g.origin });
      }
      await sleep(PAUSE_POLL_MS, r.controller.signal);
    }
  } finally {
    r.waited += performance.now() - t0;
  }
}

// Guide waits for you on its tab; the other modes carry on in a hidden tab (lot 2).
function refreshHidden(r) {
  const ok = state.task?.mode !== 'guide';
  if (r.target.hiddenOk !== ok) r.target = { ...r.target, hiddenOk: ok };
}

// Shown: the task's tab is the one on screen, or Mokal's own page is (it shows the
// confirmation itself, e.g. the Discussion opened as a tab on the bench).
export async function tabShown(r) {
  const tab = await chrome.tabs.get(r.target.tabId).catch(() => null);
  if (!tab) return false;
  if (tab.active) return true;
  const [shown] = await chrome.tabs.query({ active: true, windowId: tab.windowId }).catch(() => []);
  return String(shown?.url ?? '').startsWith(chrome.runtime.getURL(''));
}

// Before what you are asked to confirm (B3), or what commits with the "hidden tab"
// guardrail on (R3): the task waits until its tab is shown, then resumes on its own.
// false if the task stopped during the wait.
export async function seenFirst(r, classe) {
  const need = guard('confirmations') || (guard('ongletCache') && classe === 'engagement');
  if (!need || await tabShown(r)) return true;
  holdOn(r, { code: 'hidden_engage', message: t('task.hiddenEngage'), until: () => tabShown(r) });
  return waitWhilePaused(r);
}

export function holdOn(r, hold) {
  r.hold = { ok: false, ...hold };
  if (state.task?.status === 'en_cours') dispatch({ type: 'task.pause', code: hold.code, message: hold.message, origin: hold.origin });
}

// Takeover: a real click or a real key in
// the page while Mokal is acting (Drive). Mokal's real clicks
// are announced to the page and don't count (page-escape.js). Guide
// doesn't act: nothing to suspend.
export function userTookOver() {
  const r = run;
  if (!r || r.hold || !ACTING.has(state.task?.mode)) return { ok: true, rien: true };
  // Step-by-step card: Mokal is precisely waiting for you to act in the page.
  if (guiding(r)) return { ok: true, rien: true };
  holdOn(r, {
    code: 'user_took_over',
    message: t('task.userTookOver'),
  });
  return { ok: true };
}

// Drive: the page shows a dialog box (alert, confirm…). Mokal never answers
// it: pause until you answer it, then the task resumes on its own.
export function pageDialog(tabId, dialog) {
  const r = run;
  if (!r || r.target.tabId !== tabId) return;
  if (dialog) {
    const kinds = { alert: 'task.dialogAlert', confirm: 'task.dialogConfirm', prompt: 'task.dialogPrompt', beforeunload: 'task.dialogBeforeunload' };
    holdOn(r, {
      code: 'page_dialog',
      message: t('task.pageDialog', { kind: t(kinds[dialog.type] ?? 'task.dialogOther'), text: dialog.message }),
    });
  } else if (r.hold?.code === 'page_dialog') {
    r.hold = null;
  }
}

// Group mode: the task's tab left Mokal's scope (taken out of the group, "Retirer"): the task
// waits, and goes on by itself when the tab is back. Nothing touches the page meanwhile.
export async function scopeChanged() {
  const r = run;
  if (!r) return;
  const ok = await inScope(r.target.tabId);
  if (run !== r) return;
  if (!ok && !r.hold) holdOn(r, { code: 'out_of_scope', message: t('task.outOfScope'), until: () => inScope(r.target.tabId) });
  else if (ok && r.hold?.code === 'out_of_scope') {
    r.hold = null;
    if (state.task?.status === 'en_pause') dispatch({ type: 'task.resume' });
  }
}

// Pauses you lift with the panel's "Resume" button.
const RESUMABLE = new Set(['user_took_over', 'provider_paused', 'spend_alert', 'attach_cost']);
export function resumeTask() {
  const r = run;
  if (!r || !RESUMABLE.has(r.hold?.code)) return { ok: false, code: 'nothing_to_resume', message: t('task.nothingToResume') };
  r.hold = null;
  return { ok: true };
}

// Held-back sites: nothing is sent or done until you allow it, for this task.
export function allowSensitive() {
  const r = run;
  if (!r || r.hold?.code !== 'sensitive_site') return { ok: false, code: 'nothing_to_allow', message: t('task.nothingToAllow') };
  r.allowedSensitive.add(r.hold.origin);
  r.hold = null;
  return { ok: true };
}

// false if the task stopped during the wait.
export async function sensitiveOk(r, origin, kinds) {
  if (r.allowedSensitive.has(origin)) return true;
  // Sites you listed always count (Dec 19 2026); the guardrail covers only what Mokal
  // detects by itself (secret fields, sensitive words).
  const s = sensitivity({ origin, kinds: guard('sitesSensibles') ? kinds : [], list: r.settings.blocked ?? [] });
  if (!s.sensible) return true;
  holdOn(r, { code: 'sensitive_site', origin, message: s.message });
  return waitWhilePaused(r);
}

export async function targetOk(r) {
  if (r.hold) {
    if (state.task?.status === 'en_cours') dispatch({ type: 'task.pause', code: r.hold.code, message: r.hold.message, origin: r.hold.origin });
    return waitWhilePaused(r);
  }
  if (r.follow) await followTab(r);
  refreshHidden(r);
  // R6: the tab you are looking at while the task works in a hidden one (a tab the
  // page opens is followed without taking its place on your screen).
  const tab = await chrome.tabs.get(r.target.tabId).catch(() => null);
  if (tab && !tab.active) {
    const [shown] = await chrome.tabs.query({ active: true, windowId: tab.windowId }).catch(() => []);
    r.userTab = shown?.id ?? null;
  } else {
    r.userTab = null;
  }
  const g = await act.guard(r.target);
  if (r.controller.signal.aborted) return false;
  if (g.ok) return true;
  // Mokal itself just changed page (link, back, open): the task follows the
  // site (phase 13, choice A). A change you make yourself pauses it.
  if (g.code === 'target_changed' && r.navAt && performance.now() - r.navAt < NAV_FOLLOW_MS) {
    const tab = await chrome.tabs.get(r.target.tabId).catch(() => null);
    const origin = originOf(tab?.url ?? '');
    if (origin) {
      r.target = { ...r.target, extra: [...new Set([...(r.target.extra ?? []), origin])] };
      const again = await act.guard(r.target);
      if (again.ok) return true;
    }
  }
  if (g.code === 'target_closed') { finishRun(r, 'arretee', 'target_closed', g.message, 'onglet_ferme'); return false; }
  dispatch({ type: 'task.pause', code: g.code, message: g.message });
  return waitWhilePaused(r);
}
