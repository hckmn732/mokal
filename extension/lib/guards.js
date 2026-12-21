// Current guardrail values (Settings > Guardrails).
//
// lib/settings.js loads them from storage and calls setGuards on every change.
// Until they are loaded (worker just woken up), every guardrail counts as ON:
// a reading made too early fails on the safe side (review A6, Dec 19 2026).
import { GUARDS } from './features.js';

export const GUARD_NAMES = Object.freeze(Object.keys(GUARDS));
const ALL_ON = Object.freeze(Object.fromEntries(GUARD_NAMES.map((k) => [k, true])));
let current = null;
const listeners = new Set();

// Keeps the known names only, as booleans; a missing name takes its starting value.
// An installation where every saved guardrail is off keeps a new one off too (lot 10).
export function normalizeGuards(g, base = GUARDS) {
  const saved = GUARD_NAMES.filter((k) => typeof g?.[k] === 'boolean');
  const allOff = saved.length > 0 && saved.every((k) => g[k] === false);
  return Object.fromEntries(GUARD_NAMES.map((k) => [k, typeof g?.[k] === 'boolean' ? g[k] : allOff ? false : !!base[k]]));
}

export const guard = (name) => (current ?? ALL_ON)[name] === true;
export const guards = () => ({ ...(current ?? ALL_ON) });
export const guardsLoaded = () => current !== null;
export const allGuardsOff = () => !!current && GUARD_NAMES.every((k) => !current[k]);

export function setGuards(g) {
  current = normalizeGuards(g);
  for (const fn of listeners) {
    try { fn(guards()); } catch { /* listener gone */ }
  }
}
export const onGuardsChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
