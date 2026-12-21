// One key per service (lot 2, Dec 20 2026).
//
// A key belongs to a service, not to a use: the OpenAI key pasted once serves the ChatGPT
// brain, the dictation and Live when they go to OpenAI. Slots:
//   anthropic · openai (OpenAI's own service) · deepseek · gemini · fish
//   custom:<host[:port]> for every other address ("compatible" services and "Other").
// A custom slot is named after the origin of its address: a key never follows an address
// that changes, it simply is not there for the new one.
//
// The address of the fixed services comes from the settings (their defaults are the real
// ones; the bench points them at its local server). Never typed by you.

import { t } from './i18n.js';

export const FIXED = ['anthropic', 'openai', 'deepseek', 'gemini', 'fish'];

export const FIXED_ADDR = {
  anthropic: (s) => s.anthropic?.baseUrl,
  openai: (s) => s.chatgpt?.baseUrl,
  deepseek: (s) => s.deepseek?.baseUrl,
  gemini: (s) => s.live?.gemini?.baseUrl,
  fish: (s) => s.live?.fish?.baseUrl,
};

export const originOf = (u) => { try { return new URL(u).origin; } catch { return ''; } };

// The slot of an address typed by you (custom services).
export function customSlot(url) {
  const o = originOf(url);
  return o ? `custom:${o.replace(/^[a-z]+:\/\//, '').toLowerCase()}` : null;
}

// An OpenAI-format address (dictation, Live with OpenAI Realtime): OpenAI's own key when it
// goes to OpenAI's own origin, otherwise the key of that address.
export function slotForAddress(s, url) {
  const o = originOf(url);
  if (!o) return null;
  return o === originOf(FIXED_ADDR.openai(s)) ? 'openai' : customSlot(url);
}

// Slot of each use.
export function brainSlot(s, provider = s.provider) {
  if (provider === 'demo') return null;
  if (provider === 'chatgpt') return 'openai';
  // Lot 8: Gemini in text (the judge) goes through its OpenAI-compatible address, with the Gemini key.
  if (provider === 'openai') return originOf(s.openai?.baseUrl) && originOf(s.openai?.baseUrl) === originOf(FIXED_ADDR.gemini(s)) ? 'gemini' : customSlot(s.openai?.baseUrl);
  return provider;
}
export const sttSlot = (s) => (s.voice?.stt === 'openai' ? slotForAddress(s, s.voice.baseUrl) : null);
export const liveSlot = (s) => (s.live?.provider === 'openai' || !s.live?.provider ? slotForAddress(s, s.live?.baseUrl) : s.live.provider);

export const isSlot = (slot) => FIXED.includes(slot) || /^custom:[a-z0-9.\-[\]:]+$/.test(String(slot ?? ''));

// What a slot is called in the lists: the service, or the custom service's name or host.
export function slotLabel(s, slot) {
  if (slot === 'anthropic') return 'Claude (Anthropic)';
  if (slot === 'openai') return 'OpenAI';
  if (slot === 'deepseek') return 'DeepSeek';
  if (slot === 'gemini') return 'Google Gemini';
  if (slot === 'fish') return 'Fish Audio';
  const named = (s.customs ?? []).find((c) => customSlot(c.baseUrl) === slot);
  return named?.name || String(slot ?? '').replace(/^custom:/, '') || t('settings.providerOpenai');
}

