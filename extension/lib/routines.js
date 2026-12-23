// Lot 9 (Q33): routines by hand. A finished task can be saved as a routine; one click runs
// its request again, on the page you are on, with the actions that worked last time as a
// hint for the brain (the page may have changed: it adapts them). No automatic trigger.
// Kept on this computer; secrets masked like everything Mokal writes to disk (Q31).
import { maskForDisk } from './redact.js';
import { t } from './i18n.js';

const KEY = 'routines';
const MAX = 30;
const STEPS_MAX = 25;
export const NAME_MAX = 60;
// Reading, talking and drawing lines are not steps to redo.
const NOT_ACTIONS = /^(observe|look|zoom|say|cite|done|wait|remember|highlight|circle|point|arrow|note|ask|help|mark)\b/i;

export const cleanName = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
export function actionSteps(steps) {
  return (steps ?? [])
    .filter((s) => s && s.ok === true && typeof s.line === 'string' && !NOT_ACTIONS.test(s.line.trim()))
    .map((s) => maskForDisk(s.line.trim()).slice(0, 300))
    .slice(0, STEPS_MAX);
}

export async function getRoutines() {
  const v = (await chrome.storage.local.get(KEY).catch(() => ({})))[KEY];
  return Array.isArray(v) ? v.filter((r) => r && typeof r.request === 'string') : [];
}
const save = (list) => chrome.storage.local.set({ [KEY]: list.slice(0, MAX) });

export async function addRoutine({ name, request, steps, origin = '' }) {
  const n = cleanName(name) || cleanName(request);
  if (!n) return { ok: false, code: 'routine_empty', message: t('worker.routineEmpty') };
  const routine = { id: crypto.randomUUID(), name: n, request: maskForDisk(String(request)), steps: actionSteps(steps), origin: String(origin ?? ''), at: Date.now() };
  await save([routine, ...(await getRoutines())]);
  return { ok: true, routine };
}
export async function renameRoutine(id, name) {
  const n = cleanName(name);
  if (!n) return { ok: false, code: 'routine_empty', message: t('worker.routineEmpty') };
  await save((await getRoutines()).map((r) => (r.id === id ? { ...r, name: n } : r)));
  return { ok: true };
}
export async function deleteRoutine(id) {
  await save((await getRoutines()).filter((r) => r.id !== id));
  return { ok: true };
}
