// Provider choice and guardrails before any send.
//
// - preflight: complete settings, key present, send consent
//   given. Nothing goes out while one is missing, and the reason is stated.
// - modelTurn: re-checks consent right before sending (defense in depth),
//   then hands over to the adapter. Every error message goes through the secrets
//   filter before leaving.

import * as anthropic from './anthropic.js';
import * as openai from './openai.js';
import { getKey, keyState, knownSecrets } from '../keys.js';
import { brainSlot } from '../services.js';
import { recipient, hasConsent, isLoopback, providerLabel } from '../settings.js';
import { MokalError } from '../errors.js';
import { redact } from '../redact.js';
import { t } from '../i18n.js';

const ADAPTERS = { anthropic, openai, chatgpt: openai, deepseek: openai };

const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };
export const needsKey = (s) => ['anthropic', 'deepseek', 'chatgpt'].includes(s.provider) || (s.provider === 'openai' && !isLoopback(hostOf(s.openai.baseUrl)));
const whoOf = (s) => `${providerLabel(s)}${s.provider === 'openai' && s.openai.name ? ` (${hostOf(s.openai.baseUrl)})` : ''}`;
// Phase 22 (I12): an error during a turn names the model and the host
// ("Claude (claude-opus-5-5, api.anthropic.com)").
const whoFull = (s) => {
  const cfg = s[s.provider] ?? {};
  const bits = [cfg.model, cfg.baseUrl ? hostOf(cfg.baseUrl) : null].filter(Boolean);
  return `${providerLabel(s)}${bits.length ? ` (${bits.join(', ')})` : ''}`;
};

export async function preflight(s) {
  if (s.provider === 'demo') return { ok: true };
  const cfg = s[s.provider];
  const who = whoOf(s);
  if (!cfg.baseUrl) return { ok: false, code: 'url_missing', message: t('voice.urlMissing', { label: providerLabel(s) }) };
  if (!cfg.model) return { ok: false, code: 'model_missing', message: t('voice.modelMissing', { who }) };
  if (needsKey(s)) {
    const st = await keyState(brainSlot(s));
    if (st === 'absente') return { ok: false, code: 'key_missing', message: t('voice.keyMissingAdd', { who }) };
  }
  const rec = recipient(s);
  if (!(await hasConsent(rec))) {
    return { ok: false, code: 'consent_required', message: t('voice.consentBeforeSend', { origin: rec.origin }), recipient: rec };
  }
  return { ok: true };
}

// Phase 22 (I9): connection prepared when the panel opens. A HEAD request with no
// key or content to the configured provider's address, only with your consent for
// that recipient: the first turn saves the network handshake (measured: about
// 0.1 s to api.anthropic.com). No billed request; at most once per minute.
let lastWarm = 0;
export const warmStats = { count: 0 };
export async function warm(s) {
  if (!['anthropic', 'chatgpt', 'openai', 'deepseek'].includes(s.provider) || Date.now() - lastWarm < 60000) return { ok: false };
  const cfg = s[s.provider];
  if (!cfg.baseUrl || !(await hasConsent(recipient(s)))) return { ok: false };
  lastWarm = Date.now();
  const anthropicPath = s.provider === 'anthropic' || (s.provider === 'openai' && s.openai.format === 'anthropic');
  const url = `${cfg.baseUrl.replace(/\/$/, '')}${anthropicPath ? '/v1/messages' : '/chat/completions'}`;
  warmStats.count += 1;
  await fetch(url, { method: 'HEAD', credentials: 'omit', cache: 'no-store' }).catch(() => {});
  return { ok: true };
}
export const resetWarm = () => { lastWarm = 0; };

// Anticipation C: the provider's prompt cache prepared before you submit (Anthropic only; same
// consent and key checks as a turn). Billed: a cache write, and at most one output token.
export async function warmPrompt(s, { system, signal }) {
  if (s.provider !== 'anthropic') return { ok: false };
  const rec = recipient(s);
  if (!(await hasConsent(rec))) throw new MokalError('consent_required', t('voice.noConsentNothingSent', { origin: rec.origin }));
  const key = await getKey(brainSlot(s));
  if (!key) throw new MokalError('key_missing', t('voice.keyMissing', { who: whoOf(s) }));
  try {
    await anthropic.warmCache({ cfg: s.anthropic, key, system, signal, who: whoFull(s) });
    return { ok: true };
  } catch (e) {
    throw new MokalError('provider_error', redact(String(e?.message ?? e), [key, ...knownSecrets()]));
  }
}

export async function* modelTurn(s, { system, messages, signal, clock, out }) {
  const anthropicFormat = s.provider === 'openai' && s.openai.format === 'anthropic';
  const adapter = anthropicFormat ? anthropic : ADAPTERS[s.provider];
  if (!adapter) throw new MokalError('unknown_provider', t('voice.unknownProvider', { provider: String(s.provider) }));
  const rec = recipient(s);
  if (!(await hasConsent(rec))) throw new MokalError('consent_required', t('voice.noConsentNothingSent', { origin: rec.origin }));
  const key = needsKey(s) || s.provider === 'openai' ? await getKey(brainSlot(s)) : null;
  if (needsKey(s) && !key) throw new MokalError('key_missing', t('voice.keyMissing', { who: whoOf(s) }));
  // DeepSeek returns the consumed tokens at the end of the stream (stream_options.include_usage).
  const cfg = s.provider === 'deepseek' ? { ...s.deepseek, includeUsage: true, reasoningEffort: s.deepseek.effort ?? 'high' }
    : anthropicFormat ? { ...s.openai, minimal: true } : s[s.provider];
  try {
    yield* adapter.turn({ cfg, key, system, messages, signal, clock, out, who: whoFull(s) });
  } catch (e) {
    const secrets = [key, ...knownSecrets()];
    if (e instanceof MokalError) { e.message = redact(e.message, secrets); throw e; }
    throw new MokalError('provider_error', redact(t('voice.unexpectedWith', { who: whoFull(s), message: String(e?.message ?? e) }), secrets));
  }
}
