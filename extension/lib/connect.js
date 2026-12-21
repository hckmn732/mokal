// Connecting a service (Dec 20 2026): the brain and the voice are set the same way in
// Settings. You give a key, choose the provider (a known one, a known "OpenAI-compatible"
// service, or "Other" with its address), Mokal tests the connection, and only a connection that
// answered is saved. The test is read-only: the model list (GET …/models), or for Fish the
// short-lived token Live itself asks for. Never a page, never a request to the model, except
// for "Other" when the service has no list: then one word ("ping", 1 token) to the chosen model.
//
// Lot 2: one key per service (lib/services.js). The OpenAI key given for the brain also
// serves the dictation and Live at OpenAI; each use still asks its own sending consent.

import { saveKey, forgetKey, getKey } from './keys.js';
import { FIXED_ADDR, customSlot } from './services.js';
import { getSettings, setSettings } from './settings.js';
import { t } from './i18n.js';
import { suggestChatgpt } from './models/catalog.js';

const TIMEOUT_MS = 10000;

// Known "OpenAI-compatible" services: their address is filled in, only the key is asked.
export const COMPAT = {
  mistral: { name: 'Mistral', baseUrl: 'https://api.mistral.ai/v1' },
  openrouter: { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
  groq: { name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1' },
  xai: { name: 'xAI (Grok)', baseUrl: 'https://api.x.ai/v1' },
  together: { name: 'Together AI', baseUrl: 'https://api.together.xyz/v1' },
  fireworks: { name: 'Fireworks', baseUrl: 'https://api.fireworks.ai/inference/v1' },
  ollama: { name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', local: true },
  lmstudio: { name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1', local: true },
};

// What each choice is: its service (slot; none = the key of the address you type), how it is
// tested (kind), its fixed address.   use: brain | stt | live
const NOT_CHAT = /realtime|audio|transcribe|tts|image|search|embed|moderation|whisper|dall-e|davinci|babbage|instruct|computer-use/;
export const CHOICES = {
  // Brain
  anthropic: { use: 'brain', slot: 'anthropic', kind: 'anthropic', baseUrl: 'https://api.anthropic.com', filter: (id) => id.startsWith('claude-') },
  chatgpt: { use: 'brain', slot: 'openai', kind: 'openai', baseUrl: 'https://api.openai.com/v1', filter: (id) => /^(gpt-|o\d|chatgpt-)/.test(id) && !NOT_CHAT.test(id) },
  deepseek: { use: 'brain', slot: 'deepseek', kind: 'openai', baseUrl: 'https://api.deepseek.com', filter: () => true },
  ...Object.fromEntries(Object.entries(COMPAT).map(([id, c]) => [`compat:${id}`, { use: 'brain', slot: null, kind: 'openai', baseUrl: c.baseUrl, name: c.name, keyOptional: !!c.local, filter: () => true }])),
  other: { use: 'brain', slot: null, kind: 'openai', baseUrl: null, keyOptional: true, filter: () => true },
  // "Other" speaking the Anthropic format (a gateway, a proxy): minimal requests (lot 2).
  'other-anthropic': { use: 'brain', slot: null, kind: 'anthropic', format: 'anthropic', baseUrl: null, keyOptional: true, filter: () => true },
  // Dictation
  'stt-openai': { use: 'stt', slot: 'openai', kind: 'openai', baseUrl: 'https://api.openai.com/v1', filter: (id) => /whisper|transcribe/.test(id) },
  'stt-other': { use: 'stt', slot: null, kind: 'openai', baseUrl: null, filter: (id) => /whisper|transcribe/.test(id), keepAll: true },
  'stt-chrome': { use: 'stt', slot: null, kind: 'none' },
  // Live
  'live-openai': { use: 'live', slot: 'openai', kind: 'openai', baseUrl: 'https://api.openai.com/v1', filter: (id) => /realtime/.test(id) },
  'live-gemini': { use: 'live', slot: 'gemini', kind: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', fixed: ['gemini-live-duplex-1'] },
  'live-fish': { use: 'live', slot: 'fish', kind: 'fish', baseUrl: 'https://api.fish.audio/v1', fixed: ['realtime-1-mini'] },
};

const fail = (code, key, vars) => ({ ok: false, code, message: t(key, vars) });

// An address typed by you: https, or http only on this computer (a local model).
export function checkAddress(raw) {
  let u;
  try { u = new URL(String(raw ?? '').trim()); } catch { return null; }
  const local = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return null;
  if (u.username || u.password) return null;
  return u.href.replace(/\/+$/, '');
}

async function request(url, init) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: ctl.signal, credentials: 'omit', cache: 'no-store' });
  } finally {
    clearTimeout(timer);
  }
}
function statusFail(status) {
  if (status === 401 || status === 403) return fail('key_refused', 'settings.connect.keyRefused');
  if (status === 402 || status === 429) return fail('no_credit', 'settings.connect.noCredit');
  return fail('test_failed', 'settings.connect.failed', { status });
}

// The ids a service lists, or { ok: false }.
async function listIds(kind, base, key) {
  const url = kind === 'anthropic' ? `${base}/v1/models?limit=100` : kind === 'gemini' ? `${base}/models` : `${base}/models`;
  const headers = kind === 'anthropic'
    ? { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }
    : kind === 'gemini' ? { 'x-goog-api-key': key } : (key ? { authorization: `Bearer ${key}` } : {});
  const res = await request(url, { headers });
  if (!res.ok) return { ...statusFail(res.status), status: res.status };
  const json = await res.json().catch(() => null);
  const raw = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : null;
  if (!raw) return fail('test_unreadable', 'settings.connect.unreadable');
  const ids = raw.map((m) => (typeof m === 'string' ? m : m?.id ?? m?.name)).filter((x) => typeof x === 'string' && x.length < 200);
  return { ok: true, ids: [...new Set(ids)] };
}

// "Other" without a list: one word to the model you named (minimal request in both formats).
async function pingModel(kind, base, key, model) {
  const anthropic = kind === 'anthropic';
  const res = await request(anthropic ? `${base}/v1/messages` : `${base}/chat/completions`, {
    method: 'POST',
    headers: anthropic
      ? { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true', ...(key ? { 'x-api-key': key } : {}) }
      : { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: 'ping' }], max_tokens: 1 }),
  });
  return res.ok ? { ok: true } : statusFail(res.status);
}

// Fish lists nothing for Live: the short-lived token Live asks for proves the key and its scope.
async function fishToken(base, key) {
  const res = await request(`${base}/auth/tokens`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ scopes: ['realtime:write'], ttl_seconds: 60 }),
  });
  if (res.ok) return { ok: true };
  const json = await res.json().catch(() => null);
  if (json?.code === 'classic_key_cannot_mint' || json?.reason === 'classic_key_cannot_mint') return fail('key_scope', 'settings.connect.fishScope');
  return statusFail(res.status);
}

// The fixed services' address comes from the settings (lib/services.js FIXED_ADDR).
const FIXED_OF = { anthropic: 'anthropic', chatgpt: 'openai', deepseek: 'deepseek', 'stt-openai': 'openai', 'live-openai': 'openai', 'live-gemini': 'gemini', 'live-fish': 'fish' };

// What a choice resolves to with your input: address, slot, key, name. An empty key field
// reuses the key the service already has (to change only the model).
async function resolve(choiceId, { baseUrl, key, name } = {}) {
  const c = CHOICES[choiceId];
  if (!c) return { error: fail('unknown_choice', 'settings.connect.unknown') };
  const s0 = await getSettings();
  let base = FIXED_OF[choiceId] ? (checkAddress(FIXED_ADDR[FIXED_OF[choiceId]](s0)) ?? c.baseUrl) : c.baseUrl;
  if (!base && c.kind !== 'none') {
    base = checkAddress(baseUrl);
    if (!base) return { error: fail('url_invalid', 'settings.connect.badAddress') };
  }
  const slot = c.kind === 'none' ? null : (c.slot ?? customSlot(base));
  let k = String(key ?? '').trim();
  let stored = false;
  if (!k && slot) {
    const saved = await getKey(slot);
    if (saved) { k = saved; stored = true; }
  }
  if (!k && !c.keyOptional && c.kind !== 'none') return { error: fail('no_key', 'settings.connect.noKey') };
  return { c, base, slot, key: k, stored, name: String(name ?? c.name ?? '').trim().slice(0, 60) };
}

// { ok, models: [ids], suggested? } or { ok: false, code, message }. Nothing is saved.
export async function testConnection(choiceId, input = {}) {
  const r = await resolve(choiceId, input);
  if (r.error) return r.error;
  const { c, base, key } = r;
  try {
    if (c.kind === 'none') return { ok: true, models: [] };
    if (c.kind === 'fish') {
      const f = await fishToken(base, key);
      return f.ok ? { ok: true, models: c.fixed } : f;
    }
    const l = await listIds(c.kind, base, key);
    if (l.ok) {
      const ids = c.fixed ?? l.ids.filter(c.filter);
      return { ok: true, models: ids.length || !c.keepAll ? ids : l.ids };
    }
    // "Other" without a list (404): one word to the model named, if there is one.
    const model = String(input.model ?? '').trim();
    if ((choiceId === 'other' || choiceId === 'other-anthropic') && (l.status === 404 || l.code === 'test_unreadable')) {
      if (!model) return fail('model_needed', 'settings.connect.modelNeeded');
      const p = await pingModel(c.kind, base, key, model);
      return p.ok ? { ok: true, models: [model] } : p;
    }
    return l;
  } catch (e) {
    return fail('unreachable', 'settings.connect.unreachable', { error: e?.name === 'AbortError' ? 'timeout' : (e?.message ?? '') });
  }
}

// Tests again, then saves: the key in its service's slot, then the choice and the model.
// A failed test saves nothing.
export async function saveConnection(choiceId, input = {}) {
  const test = await testConnection(choiceId, input);
  if (!test.ok) return test;
  const { c, base, slot, key, stored, name } = await resolve(choiceId, input);
  const s = await getSettings();
  // No model chosen: keep the current one if the service has it, else a sensible first one.
  const current = { anthropic: s.anthropic.model, chatgpt: s.chatgpt.model, deepseek: s.deepseek.model, 'live-gemini': s.live.gemini.model, 'live-fish': s.live.fish.model }[choiceId];
  const model = String(input.model ?? '').trim()
    || (current && test.models.includes(current) ? current : '')
    || (choiceId === 'chatgpt' ? suggestChatgpt(test.models) : '')
    || test.models[0] || '';
  let patch;
  if (c.use === 'brain') {
    if (c.slot) patch = { provider: c.slot === 'openai' ? 'chatgpt' : c.slot, [c.slot === 'openai' ? 'chatgpt' : c.slot]: { model } };
    else {
      // A compatible or "Other" service: chosen for the brain and kept in the list of services.
      const label = name || new URL(base).host;
      const format = c.format ?? 'openai';
      const customs = [...s.customs.filter((x) => customSlot(x.baseUrl) !== slot), { name: label, baseUrl: base, format }];
      patch = { provider: 'openai', openai: { name: label, baseUrl: base, model, format }, customs };
    }
  } else if (c.use === 'stt') {
    patch = c.kind === 'none' ? { voice: { stt: 'navigateur' } } : { voice: { stt: 'openai', baseUrl: base, model } };
  } else {
    const prov = choiceId.slice('live-'.length);
    patch = prov === 'openai' ? { live: { provider: 'openai', baseUrl: base, model } } : { live: { provider: prov, [prov]: { model } } };
  }
  if (slot && key && !stored) {
    const k = await saveKey(slot, key, { keep: input.keep !== false });
    if (!k.ok) return k;
  } else if (slot && !key && c.keyOptional && !stored) {
    await forgetKey(slot);
  }
  const r = await setSettings(patch);
  if (!r.ok) return r;
  return { ok: true, model, models: test.models, slot };
}
