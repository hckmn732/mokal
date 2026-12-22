// Live voice services (Dec 19 2026): one entry per service, worker side.
//
//  - openai: OpenAI Realtime, WebSocket; 60 s token from /realtime/client_secrets.
//  - fish:   Fish realtime-1-mini, same WebSocket protocol as OpenAI Realtime;
//            single-use ek-fish- token from /auth/tokens (needs a "scoped" key
//            with tokens:mint and realtime:write: a classic key cannot mint).
//  - gemini: Gemini Live Duplex 1, WebRTC; the worker creates the interaction
//            and a token limited to it (30 min, reusable), revoked at the end.
//
// The key never leaves the worker: it is only used here, in the header of these
// requests. The offscreen document receives a token and the session settings.
//
// Capabilities: lateResult = the tool answer may wait for the end of a task
// (OpenAI: kept as before); otherwise the relay (mokal_wait) is used.
// push = Mokal can add a message to the conversation and ask for a reply (the
// relay's safety net). perMin = estimated price per minute, for the daily cap
// (OpenAI is billed by token: not estimated).

import { t, getLang } from './i18n.js';
import { getKey } from './keys.js';
import { liveSlot } from './services.js';

const DEADLINE_MS = 15000;

export const CAPS = {
  // hearsYou: false = the session does not ask for a transcription of the person (the journal says so).
  openai: { adapter: 'realtime', lateResult: true, push: 'system', perMin: 0, vision: false, hearsYou: false },
  fish: { adapter: 'realtime', lateResult: false, push: 'user', perMin: 1.2 / 60, vision: false },
  gemini: { adapter: 'gemini', lateResult: false, push: null, perMin: 0.09, perMinVision: 0.105, vision: true },
};

// The key of a voice service: the key of its service (lib/services.js).
export const liveKey = (s) => getKey(liveSlot(s));
const langTag = () => (getLang() === 'en' ? 'en-US' : 'fr-FR');

async function post(url, headers, body, method = 'POST') {
  try {
    const res = await fetch(url, {
      method,
      headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(DEADLINE_MS),
      credentials: 'omit',
    });
    const text = await res.text().catch(() => '');
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    return { res, json };
  } catch {
    return { res: null, json: null };
  }
}

function refused(res, json) {
  if (!res) return { ok: false, code: 'live_unreachable', message: t('voice.liveUnreachable') };
  const code = json?.code ?? json?.reason ?? json?.error?.status ?? '';
  if (code === 'classic_key_cannot_mint' || code === 'api_key_scope_forbidden') {
    return { ok: false, code: 'live_refused', message: t('voice.fishScopedKey') };
  }
  const why = t({ 401: 'voice.errKeyRefused', 403: 'voice.errAccessDenied', 404: 'voice.errNotFound', 429: 'voice.errTooMany' }[res.status] ?? 'voice.errRefused');
  return { ok: false, code: 'live_refused', message: t('voice.liveImpossibleStatus', { why, status: res.status }) };
}

const wsOf = (base) => base.replace(/^http/, 'ws').replace(/\/+$/, '');

// --- OpenAI Realtime ---------------------------------------------------------

function openaiSession(svc, instructions, tools) {
  return {
    type: 'realtime',
    model: svc.model,
    output_modalities: ['audio'],
    instructions,
    audio: {
      input: { format: { type: 'audio/pcm', rate: 24000 }, turn_detection: { type: 'server_vad', interrupt_response: true, create_response: true } },
      output: { format: { type: 'audio/pcm', rate: 24000 }, voice: svc.voice },
    },
    tools,
    tool_choice: 'auto',
  };
}

async function openOpenai(svc, key, { instructions, tools }) {
  const session = openaiSession(svc, instructions, tools);
  const { res, json } = await post(`${svc.baseUrl}/realtime/client_secrets`, { authorization: `Bearer ${key}` },
    { expires_after: { anchor: 'created_at', seconds: 60 }, session });
  if (!res?.ok) return refused(res, json);
  const value = json?.value ?? json?.client_secret?.value;
  if (typeof value !== 'string' || !value) return { ok: false, code: 'live_unreadable', message: t('voice.liveNoToken') };
  return {
    ok: true,
    start: { adapter: 'realtime', wsUrl: `${wsOf(svc.baseUrl)}/realtime?model=${encodeURIComponent(svc.model)}`, protocols: ['realtime', `openai-insecure-api-key.${value}`], session },
  };
}

// --- Fish realtime-1-mini ----------------------------------------------------

function fishSession(svc, instructions, tools) {
  const lang = langTag();
  return {
    type: 'realtime',
    instructions,
    tools,
    tool_choice: 'auto',
    output_modalities: ['audio'],
    audio: {
      input: {
        format: { type: 'audio/pcm', rate: 24000 },
        turn_detection: { type: 'semantic_vad', eagerness: 'auto', create_response: true, interrupt_response: true },
        transcription: { language: lang.slice(0, 2) },
      },
      output: { format: { type: 'audio/pcm', rate: 24000 }, ...(svc.voice ? { voice: svc.voice } : {}) },
    },
    fish: { language: lang },
  };
}

async function openFish(svc, key, { instructions, tools }) {
  const { res, json } = await post(`${svc.baseUrl}/auth/tokens`, { authorization: `Bearer ${key}` },
    { scopes: ['realtime:write'], ttl_seconds: 60, max_session_duration_seconds: 4 * 3600 });
  if (!res?.ok) return refused(res, json);
  const token = json?.token;
  if (typeof token !== 'string' || !token) return { ok: false, code: 'live_unreadable', message: t('voice.liveNoToken') };
  return {
    ok: true,
    start: { adapter: 'realtime', wsUrl: `${wsOf(svc.baseUrl)}/realtime?model=${encodeURIComponent(svc.model)}`, protocols: ['bearer', token], session: fishSession(svc, instructions, tools) },
  };
}

// --- Gemini Live Duplex 1 ----------------------------------------------------

async function openGemini(svc, key, { instructions, tools }) {
  const headers = { 'x-goog-api-key': key };
  const created = await post(`${svc.baseUrl}/interactions`, headers, {
    model: svc.model,
    store: false,
    system_instruction: instructions,
    tools: [...tools, ...(svc.search ? [{ type: 'google_search' }] : [])],
    generation_config: {
      thinking_level: svc.thinking,
      speech_config: [{ voice: svc.voice || 'Fola', language: langTag() }],
      audio_config: { input_stream: 'audio/pcm;rate=16000' },
    },
  });
  if (!created.res?.ok) return refused(created.res, created.json);
  const id = created.json?.id;
  if (typeof id !== 'string' || !id) return { ok: false, code: 'live_unreadable', message: t('voice.liveNoToken') };
  const tok = await post(`${svc.baseUrl}/interactions/${encodeURIComponent(id)}/auth_tokens`, headers, {});
  if (!tok.res?.ok) return refused(tok.res, tok.json);
  const token = tok.json?.auth_token;
  if (typeof token !== 'string' || !token) return { ok: false, code: 'live_unreadable', message: t('voice.liveNoToken') };
  return {
    ok: true,
    start: { adapter: 'gemini', base: svc.baseUrl, id, token },
    // At the end: the token is revoked (it would otherwise stay valid 30 min).
    close: geminiCloser(svc.baseUrl, id, token, key),
    revoke: { base: svc.baseUrl, id, token },
  };
}
export function geminiCloser(base, id, token, key) {
  return async () => {
    await post(`${base}/interactions/${encodeURIComponent(id)}/auth_tokens/${encodeURIComponent(String(token).split('/').pop())}`, { 'x-goog-api-key': key }, null, 'DELETE');
  };
}

export function openService(svc, key, opts) {
  if (svc.provider === 'gemini') return openGemini(svc, key, opts);
  if (svc.provider === 'fish') return openFish(svc, key, opts);
  return openOpenai(svc, key, opts);
}
