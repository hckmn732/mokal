// Undo of Mokal's typed input (undo command, "Annuler la saisie" button).

import * as overlay from '../overlay.js';
import * as act from '../act.js';
import { isActive } from '../state.js';
import { clip } from '../util.js';
import { state, dispatch } from './core.js';
import { t } from '../i18n.js';

// Undo an input typed by Mokal. The page keeps the previous value (weak reference
// to the field); undoing never overwrites a change made since.
const undoables = []; // { id, tabId, frameId, pageId, label, before, after, done }
const UNDO_MAX = 40;

export async function remember(r, where, mark, label) {
  if (!mark?.id) return null;
  const sealed = await act.undoSeal(r.target, mark.id, { frameId: where.frameId });
  if (!sealed?.ok) return null;
  const u = { id: crypto.randomUUID(), tabId: r.target.tabId, frameId: where.frameId, pageId: mark.id, label, before: mark.before, after: sealed.after, done: false };
  undoables.push(u);
  while (undoables.length > UNDO_MAX) undoables.shift();
  if (where.frameId === 0) overlay.effect(r.target.tabId, 0, 'undoBubble', [u.id, label, clip(sealed.after)], where.n);
  return u.id;
}

async function undoOne(u, via) {
  const res = await act.undoRestore({ tabId: u.tabId }, u.pageId, { frameId: u.frameId });
  if (!res?.ok) return res ?? { ok: false, code: 'undo_failed', message: t('task.undoFailed', { label: u.label }) };
  u.done = true;
  overlay.effect(u.tabId, u.frameId, 'toast', [{ title: t('task.undoToastTitle'), text: t('task.undoToastText', { label: u.label, after: clip(u.after), before: clip(u.before) }) }]);
  return { ok: true, annule: u.id, via, message: t('task.undone', { label: u.label, after: clip(u.after), before: clip(u.before) }) };
}

export async function undoLast(tabId, via = 'modele') {
  const u = [...undoables].reverse().find((x) => !x.done && x.tabId === tabId);
  if (!u) return { ok: false, code: 'nothing_to_undo', message: t('task.nothingToUndo') };
  return undoOne(u, via);
}

// "Annuler la saisie" button (Discussion, or bubble in this tab's page).
export async function undoById(id, { fromTab = null } = {}) {
  const u = undoables.find((x) => x.id === id);
  if (!u || (fromTab !== null && u.tabId !== fromTab)) return { ok: false, code: 'nothing_to_undo', message: t('task.undoUnavailable') };
  if (u.done) return { ok: false, code: 'already_undone', message: t('task.alreadyUndone') };
  const res = await undoOne(u, 'bouton');
  if (isActive(state.task) && state.task.target?.tabId === u.tabId) dispatch({ type: 'task.note', code: res.ok ? 'typing_undone' : 'undo_refused', message: res.message });
  return res;
}
export const undoState = (id) => undoables.find((x) => x.id === id)?.done ?? null;
