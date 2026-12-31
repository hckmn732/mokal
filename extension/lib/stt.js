// The dictation service (Dec 30 2026): one choice for the microphone button and for Live. Pure.
//
//  - navigateur: Chrome's own recognition, free, no key; the sound goes to Google.
//  - openai, gemini, fish: your key. "direct": the words come while you speak; "fichier": the
//    recording is sent in pieces, at each pause (OpenAI's file models, and any other address).

const OPENAI = 'https://api.openai.com';
export const FILE_MODEL = 'gpt-transcribe';

// Models OpenAI closes on Feb 26 2027, and what takes their place at OpenAI's own address.
const CLOSING = { 'whisper-1': 'gpt-live-transcribe', 'gpt-4o-transcribe': FILE_MODEL, 'gpt-4o-mini-transcribe': FILE_MODEL };
const originOf = (u) => { try { return new URL(u).origin; } catch { return ''; } };
export const currentModel = (baseUrl, model) => (originOf(baseUrl) === OPENAI && CLOSING[model]) || model;

export function sttService(s) {
  const v = s.voice;
  if (v.stt === 'navigateur') return { provider: 'navigateur', baseUrl: null, model: null };
  if (v.stt === 'fish' || v.stt === 'gemini') return { provider: v.stt, ...v[v.stt] };
  return { provider: 'openai', baseUrl: v.baseUrl, model: v.model };
}

export function sttWay(s) {
  const svc = sttService(s);
  if (svc.provider === 'navigateur') return 'navigateur';
  return svc.provider !== 'openai' || /live/.test(svc.model) ? 'direct' : 'fichier';
}

const NAMES = { navigateur: 'Chrome', gemini: 'Google', fish: 'Fish' };
export const sttName = (svc) => NAMES[svc.provider] ?? (originOf(svc.baseUrl) === OPENAI ? 'OpenAI' : originOf(svc.baseUrl).replace(/^https?:\/\//, '') || 'OpenAI');

// The model that takes a sound file with this setting (the tab's sound, lib/senses.js); null: none.
export function fileModel(s) {
  const svc = sttService(s);
  if (svc.provider !== 'openai' || !svc.model) return null;
  if (sttWay(s) === 'fichier') return svc.model;
  return originOf(svc.baseUrl) === OPENAI ? FILE_MODEL : null;
}

// Dollars per minute of sound sent, from the services' price lists (Dec 30 2026); null: unknown.
const FISH_RISES = Date.UTC(2027, 0, 1);
const OPENAI_PER_MIN = { 'gpt-live-transcribe': 0.017, [FILE_MODEL]: 0.0045 };
export function pricePerMin(s, now = Date.now()) {
  const svc = sttService(s);
  if (svc.provider === 'navigateur') return 0;
  if (svc.provider === 'fish') return (now < FISH_RISES ? 0.12 : 0.26) / 60;
  if (svc.provider === 'gemini') return 0.0064;
  return originOf(svc.baseUrl) === OPENAI ? OPENAI_PER_MIN[svc.model] ?? null : null;
}
