// Secret filter: applied to all text leaving the worker (replies to the
// panel, provider error messages, copied log). Pure, tested alone.
//
// Two nets: known keys (exact values, in memory) and common key
// shapes, for a key the worker doesn't (or no longer) know.

import { t, onLangChange } from './i18n.js';

const PATTERNS = [
  /\bsk-ant-[A-Za-z0-9_-]{8,}/g, // Anthropic
  /\bsk-(?:proj-|or-v1-)?[A-Za-z0-9_-]{16,}/g, // OpenAI, OpenRouter
  /\b(?:Bearer|x-api-key:?)\s+[A-Za-z0-9._~+/=-]{12,}/gi, // copied headers
];

// Masks in the interface language (live bindings, updated when it changes).
export let MASK = '';
export let TOKEN_MASK = '';
export let DISK_MASK = '';
const setMasks = () => { MASK = t('worker.keyMask'); TOKEN_MASK = t('worker.tokenMask'); DISK_MASK = t('worker.diskMask'); };
setMasks();
onLangChange(setMasks);

export function redact(text, secrets = []) {
  let s = String(text ?? '');
  for (const k of secrets) {
    if (typeof k === 'string' && k.length >= 6) s = s.split(k).join(MASK);
  }
  for (const re of PATTERNS) s = s.replace(re, (m) => (/^(Bearer|x-api-key)/i.test(m) ? `${m.split(/\s+/)[0]} ${MASK}` : MASK));
  return s;
}

// Phase 22 (I13): copied log. On top of keys, the values of address parameters
// of the signature, token, key or code kind, and long strings that
// mix letters and digits (32 characters or more). An ordinary word is
// never erased: it takes letters AND digits, and the length.
const SIGNED_PARAM = /([?&](?:x-amz-[a-z-]+|signature|sig|token|access_token|id_token|refresh_token|api_key|apikey|key|code|auth|session|jwt)=)[^&#\s"'<>]+/gi;
const LONG_TOKEN = /(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*[A-Za-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_-])/g;
export function redactJournal(text, secrets = []) {
  return redact(text, secrets).replace(SIGNED_PARAM, `$1${TOKEN_MASK}`).replace(LONG_TOKEN, TOKEN_MASK);
}

// Same filter on all strings of an object (JSON reply to the panel).
export function redactDeep(value, secrets = []) {
  if (typeof value === 'string') return redact(value, secrets);
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, secrets));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = redactDeep(v, secrets);
    return out;
  }
  return value;
}

// Q31: what is written to disk (kept discussions, history). On top of the log filter:
// card numbers (13 to 19 digits that pass the Luhn check) and what Mokal typed into a
// secret field (password, card, one-time code) during this session, known in memory only.
// The conversation in memory stays whole for the task.
const typedSecrets = new Set();
export function noteTypedSecret(value) {
  const v = String(value ?? '');
  if (v.length < 4) return;
  typedSecrets.add(v);
  if (typedSecrets.size > 200) typedSecrets.delete(typedSecrets.values().next().value);
}
const CARD = /(?<![\d-])\d(?:[ -]?\d){12,18}(?![\d-])/g;
const luhn = (d) => {
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let x = Number(d[d.length - 1 - i]);
    if (i % 2) { x *= 2; if (x > 9) x -= 9; }
    sum += x;
  }
  return sum % 10 === 0;
};
export function maskForDisk(text, secrets = []) {
  let s = redactJournal(text, secrets);
  for (const v of typedSecrets) s = s.split(v).join(DISK_MASK);
  return s.replace(CARD, (m) => { const d = m.replace(/\D/g, ''); return luhn(d) ? DISK_MASK : m; });
}
export function maskDeepForDisk(value, secrets = []) {
  if (typeof value === 'string') return maskForDisk(value, secrets);
  // A thinking block is kept exactly: its signature looks like a token, and a single
  // masked character makes the API refuse the whole conversation (400, Dec 19 2026).
  if (value && typeof value === 'object' && (value.type === 'thinking' || value.type === 'redacted_thinking')) return value;
  if (Array.isArray(value)) return value.map((v) => maskDeepForDisk(v, secrets));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = maskDeepForDisk(v, secrets);
    return out;
  }
  return value;
}
