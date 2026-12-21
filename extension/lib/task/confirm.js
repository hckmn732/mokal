// Countdown confirmation (split out of tasks.js, step 2 of the structure plan).
//
// In the panel. The end of the countdown declines; hovering the panel pauses it;
// Escape or Stop declines. With no panel open: immediate refusal. "confirmations"
// guardrail off (Settings > Guardrails): automatic "yes", logged as "auto".
//
// The module doesn't know the task state: tasks.js gives it, via bindConfirm,
// a way to publish an event (dispatch) and to know whether a panel is open.
import { guards as currentGuards } from '../guards.js';
import { t } from '../i18n.js';

let confirmation = null; // { id, r, resolve, timer, remainingMs, deadline, t0, info }
let confirmMs = 10000; // the end of the countdown declines
let dispatch = () => false;
let hasPanel = () => false;
let fixedGuards = null; // tests only
const guardsNow = () => fixedGuards ?? currentGuards();

// guards: for tests only (by default, the current Settings values).
export function bindConfirm(deps) {
  dispatch = deps.dispatch;
  hasPanel = deps.hasPanel;
  fixedGuards = deps.guards ?? null;
}

export const setConfirmDelay = (ms) => { confirmMs = ms; };
export const confirmDelay = () => confirmMs;

const CONFIRM_ENDS = {
  non: ['confirmation_declined', (q) => t('task.confirmDeclined', { what: q })],
  echap: ['confirmation_declined', (q) => t('task.confirmEscaped', { what: q })],
  expiree: ['confirmation_expired', (q) => t('task.confirmExpired', { what: q })],
  stopped: ['stopped', (q) => t('task.confirmStopped', { what: q })],
};

function armTimer(c) {
  c.deadline = Date.now() + c.remainingMs;
  c.timer = setTimeout(() => settle(c, 'expiree'), c.remainingMs);
}

function settle(c, how) {
  if (confirmation !== c) return false;
  clearTimeout(c.timer);
  confirmation = null;
  c.r.waited += performance.now() - c.t0;
  dispatch({ type: 'confirm.end', id: c.id });
  if (how === 'oui') c.resolve({ ok: true, via: c.via });
  else {
    const [code, msg] = CONFIRM_ENDS[how];
    c.resolve({ ok: false, code, classe: c.info.classe, quoi: c.info.quoi, message: msg(c.info.quoi) });
  }
  return true;
}

// Task r stops: its pending confirmation is declined ("arret").
export function cancelConfirmFor(r) {
  if (confirmation?.r === r) settle(confirmation, 'stopped');
}

export function askConfirm(r, info) {
  // force: asked by another guardrail (lot 10, files), even with "confirmations" off.
  if (!info.force && !guardsNow().confirmations) return Promise.resolve({ ok: true, via: 'auto' });
  if (!hasPanel()) {
    return Promise.resolve({ ok: false, code: 'confirmation_unavailable', classe: info.classe, quoi: info.quoi, message: t('task.confirmNoPanel', { what: info.quoi }) });
  }
  return new Promise((resolve) => {
    const c = { id: crypto.randomUUID(), r, resolve, remainingMs: confirmMs, t0: performance.now(), info };
    confirmation = c;
    armTimer(c);
    dispatch({ type: 'confirm.ask', confirm: { id: c.id, ...info, totalMs: confirmMs, deadline: c.deadline, remainingMs: c.remainingMs, held: false } });
  });
}

// Answer from the panel or the badge. via: 'bouton', 'echap' or 'pastille'.
export function answerConfirm(id, yes, via = 'bouton') {
  const c = confirmation;
  if (!c || c.id !== id) return { ok: false, code: 'confirmation_stale', message: t('task.confirmStale') };
  c.via = via;
  settle(c, yes ? 'oui' : via === 'echap' ? 'echap' : 'non');
  return { ok: true };
}

// An Escape in the page declines the pending confirmation.
export function escapeInPage() {
  const c = confirmation;
  return c ? answerConfirm(c.id, false, 'echap') : { ok: true, rien: true };
}

// Hovering the panel: the countdown is paused, then resumes where it was.
export function holdConfirm(id, held) {
  const c = confirmation;
  if (!c || c.id !== id) return { ok: false, code: 'confirmation_stale', message: t('task.confirmStale') };
  if (held && c.timer) {
    clearTimeout(c.timer);
    c.timer = null;
    c.remainingMs = Math.max(0, c.deadline - Date.now());
    dispatch({ type: 'confirm.hold', id, held: true, deadline: null, remainingMs: c.remainingMs });
  } else if (!held && !c.timer) {
    armTimer(c);
    dispatch({ type: 'confirm.hold', id, held: false, deadline: c.deadline, remainingMs: c.remainingMs });
  }
  return { ok: true };
}

// Last panel closed while hovering: the countdown resumes (the badge shows the
// confirmation), instead of waiting forever.
export function resumeHeldConfirm() {
  if (confirmation && !confirmation.timer) holdConfirm(confirmation.id, false);
}
