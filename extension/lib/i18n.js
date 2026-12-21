// Interface language. Texts live in lib/i18n/<lang>/<area>.js, one object per
// area, keys prefixed by the area ("panel.stop"). A value is either a string with
// {name} placeholders or a function (params) => string, for plurals.
// The language is "auto" (Chrome's), "fr" or "en"; the test build forces French
// through lib/i18n/forced.js so the bench keeps checking the French texts.

import fr from './i18n/fr.js';
import en from './i18n/en.js';
import { FORCED_LANG } from './i18n/forced.js';

export const DICTS = Object.freeze({ fr, en });
export const LANG_CHOICES = ['auto', 'fr', 'en'];

export function detectLang() {
  let ui = '';
  try { ui = globalThis.chrome?.i18n?.getUILanguage?.() ?? ''; } catch { /* offscreen: no chrome.i18n */ }
  if (!ui) ui = globalThis.navigator?.language ?? 'en';
  return /^fr\b/i.test(ui) ? 'fr' : 'en';
}

const resolve = (pref) => FORCED_LANG ?? (pref === 'fr' || pref === 'en' ? pref : detectLang());

let lang = resolve('auto');
const listeners = new Set();

// pref: a setting value ('auto', 'fr', 'en'). Listeners run when the language changes.
export function setLang(pref) {
  const next = resolve(pref);
  if (next === lang) return lang;
  lang = next;
  for (const fn of listeners) { try { fn(lang); } catch { /* one listener must not stop the others */ } }
  return lang;
}
export const getLang = () => lang;
export function onLangChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

// Locale of the voice for each interface language.
export const SPEECH_LOCALE = Object.freeze({ fr: 'fr-FR', en: 'en-US' });

export function format(s, params) {
  if (!params) return s;
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in params && params[k] != null ? String(params[k]) : m));
}

// Text for key in the current language (or in `inLang`). Falls back to English,
// then to the key itself, so a missing text shows up instead of breaking.
export function t(key, params, inLang = lang) {
  const v = DICTS[inLang]?.[key] ?? DICTS.en[key];
  if (v === undefined) return key;
  return typeof v === 'function' ? v(params ?? {}) : format(v, params);
}

// Every text of an area (prefix), already resolved, for code injected into a
// page or running where modules cannot be imported.
export function strings(prefix, inLang = lang) {
  const out = {};
  for (const [k, v] of Object.entries({ ...DICTS.en, ...DICTS[inLang] })) {
    if (k.startsWith(`${prefix}.`) && typeof v === 'string') out[k] = v;
  }
  return out;
}

// HTML: data-i18n="key" (text), data-i18n-html="key" (trusted markup from our own
// dictionaries only), data-i18n-title / -placeholder / -aria-label="key".
export function applyDom(root = globalThis.document) {
  if (!root?.querySelectorAll) return;
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-html]')) el.innerHTML = t(el.dataset.i18nHtml);
  for (const [attr, data] of [['title', 'i18nTitle'], ['placeholder', 'i18nPlaceholder'], ['aria-label', 'i18nAriaLabel']]) {
    for (const el of root.querySelectorAll(`[data-i18n-${attr}]`)) el.setAttribute(attr, t(el.dataset[data]));
  }
  if (root.documentElement) root.documentElement.lang = lang;
}
