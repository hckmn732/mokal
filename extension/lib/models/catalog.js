// Model lists read at each provider (Dec 19 2026), for the grouped pickers of the Settings.
//
// Only the key goes out (GET …/models): no page, no request. The answer is kept 10 minutes;
// "refresh" reads it again. Google and Fish: their one dictation model, a fixed list. Tags and descriptions only for names Mokal knows; the others are shown as is.
//
// Also: the service a pasted key comes from, read from its form when that form is not
// ambiguous (detectService). Never a try at several services.

import { getKey } from '../keys.js';
import { getSettings } from '../settings.js';
import { brainSlot, slotForAddress } from '../services.js';
import { t } from '../i18n.js';
import { currentModel } from '../stt.js';

const TIMEOUT_MS = 8000;
const KEEP_MS = 10 * 60 * 1000;
const cache = new Map(); // service -> { at, models }

// Names Mokal knows: description key and tags (rec, top, fast, images, $ to $$$$).
const KNOWN = {
  'claude-sonnet-5-5': { desc: 'settings.catalog.balanced', tags: ['rec', 'images', '$$'] },
  'claude-opus-5-5': { desc: 'settings.catalog.capable', tags: ['top', 'images', '$$$'] },
  'claude-haiku-5-5': { desc: 'settings.catalog.fast', tags: ['fast', 'images', '$'] },
  'claude-fable-5-2': { desc: 'settings.catalog.strongest', tags: ['images', '$$$$'] },
  'deepseek-flash': { desc: 'settings.catalog.dsFlash', tags: ['rec', 'images', '$'] },
  'transcribe-stream-2': { desc: 'settings.catalog.sttFish', tags: ['rec'] },
  'gemini-transcribe-live-1': { desc: 'settings.catalog.sttLive', tags: [] },
  'gpt-live-transcribe': { desc: 'settings.catalog.sttLive', tags: [] },
  'gpt-transcribe': { desc: 'settings.catalog.sttFile', tags: [] },
  'whisper-1': { desc: 'settings.catalog.whisper', tags: [] },
};
const ORDER = Object.keys(KNOWN);

// Services and what they list. key: where the key comes from; filter: kept ids.
const NOT_CHAT = /realtime|audio|transcribe|tts|image|search|embed|moderation|whisper|dall-e|davinci|babbage|instruct|computer-use/;
const SERVICES = {
  anthropic: { list: 'anthropic', filter: (id) => id.startsWith('claude-') },
  chatgpt: { list: 'openai', filter: (id) => /^(gpt-|o\d|chatgpt-)/.test(id) && !NOT_CHAT.test(id) },
  deepseek: { list: 'openai', filter: () => true },
  openai: { list: 'openai', filter: () => true }, // the other compatible service: everything it gives
  'stt-openai': { list: 'openai', filter: (id) => /whisper|transcribe/.test(id) },
  'stt-gemini': { fixed: ['gemini-transcribe-live-1'] },
  'stt-fish': { fixed: ['transcribe-stream-2'] },
};
const describe = (id) => ({ id, desc: KNOWN[id] ? t(KNOWN[id].desc) : '', tags: KNOWN[id]?.tags ?? [] });
function sortModels(ids) {
  const known = ORDER.filter((id) => ids.includes(id));
  const rest = ids.filter((id) => !KNOWN[id]).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  return [...known, ...rest].map(describe);
}

// The ChatGPT model suggested when none is chosen (critique of Dec 19 2026): the general
// model of the current generation, neither small nor "pro", no dated snapshot.
export function suggestChatgpt(ids) {
  const ok = ids.filter((id) => /^gpt-\d/.test(id) && !/mini|nano|pro|realtime|audio|transcribe|tts|image|search|codex|\d{4}-\d{2}-\d{2}/.test(id));
  return ok.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0] ?? null;
}

async function where(service) {
  const s = await getSettings();
  switch (service) {
    case 'anthropic': return { base: s.anthropic.baseUrl, key: await getKey('anthropic') };
    case 'chatgpt': return { base: s.chatgpt.baseUrl, key: await getKey('openai') };
    case 'deepseek': return { base: s.deepseek.baseUrl, key: await getKey('deepseek') };
    case 'openai': return { base: s.openai.baseUrl, key: await getKey(brainSlot(s, 'openai')), keyOptional: true };
    case 'stt-openai': return { base: s.voice.baseUrl, key: await getKey(slotForAddress(s, s.voice.baseUrl)) };
    default: return {};
  }
}

async function fetchIds(kind, base, key) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const url = kind === 'anthropic' ? `${base}/v1/models?limit=100` : `${base.replace(/\/$/, '')}/models`;
    const headers = kind === 'anthropic'
      ? { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }
      : (key ? { authorization: `Bearer ${key}` } : {});
    const res = await fetch(url, { headers, signal: ctl.signal, credentials: 'omit', cache: 'no-store' });
    if (res.status === 401 || res.status === 403) return { ok: false, code: 'key_refused', message: t('settings.catalog.keyRefused') };
    if (res.status === 402 || res.status === 429) return { ok: false, code: 'no_credit', message: t('settings.catalog.noCredit') };
    if (!res.ok) return { ok: false, code: 'list_failed', message: t('settings.catalog.listFailed', { status: res.status }) };
    const json = await res.json().catch(() => null);
    const ids = (Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : [])
      .map((m) => (typeof m === 'string' ? m : m?.id ?? m?.name)).filter((x) => typeof x === 'string' && x.length < 200);
    return { ok: true, ids: [...new Set(ids)] };
  } catch {
    return { ok: false, code: 'unreachable', message: t('settings.catalog.unreachable') };
  } finally {
    clearTimeout(timer);
  }
}

// { ok, models: [{ id, desc, tags }], at, suggested? } or { ok: false, code, message }.
export async function listModels(service, { refresh = false } = {}) {
  const spec = SERVICES[service];
  if (!spec) return { ok: false, code: 'unknown_service', message: t('settings.catalog.unknownService') };
  if (spec.fixed) return { ok: true, models: sortModels(spec.fixed), at: Date.now() };
  const hit = cache.get(service);
  if (!refresh && hit && Date.now() - hit.at < KEEP_MS) return { ok: true, ...hit };
  const w = await where(service);
  if (!w.base) return { ok: false, code: 'url_missing', message: t('settings.catalog.noAddress') };
  if (!w.key && !w.keyOptional) return { ok: false, code: 'no_key', message: t('settings.catalog.noKey') };
  const r = await fetchIds(spec.list, w.base, w.key);
  if (!r.ok) return r;
  const ids = r.ids.filter((id) => spec.filter(id) && (service !== 'stt-openai' || currentModel(w.base, id) === id));
  const out = { at: Date.now(), models: sortModels(ids), suggested: service === 'chatgpt' ? suggestChatgpt(ids) : null };
  cache.set(service, out);
  return { ok: true, ...out };
}
export const forgetLists = () => cache.clear();

// The service a key comes from, when its form says it without doubt; null otherwise
// (the person then says where it comes from).
export function detectService(raw) {
  const k = String(raw ?? '').trim();
  if (/^sk-ant-/.test(k)) return 'anthropic';
  if (/^AIza[0-9A-Za-z_-]{20,}$/.test(k)) return 'gemini';
  if (/^sk-(proj|svcacct|admin)-/.test(k)) return 'chatgpt';
  return null;
}
