// Anthropic adapter: streaming Messages API (SSE), called with fetch from the
// worker, without SDK (no dependency). Sources: platform.claude.com/docs
// (streaming, API overview, authentication), read on 2026-12-15.
//
// - Headers: x-api-key: <key> when an API key is provided (an API key;
//   "Authorization: Bearer" is reserved for OAuth tokens and gets a 401
//   "Invalid bearer token": error seen on the first real attempt, 16 Dec 2026),
//   anthropic-version, content-type, and anthropic-dangerous-direct-browser-access:
//   true (required for a direct request carrying an Origin header, which Chrome
//   does for an extension).
// - No temperature/top_p/top_k (refused since version 2026-10-21).
// - Adaptive thinking (default on this model); depth set by
//   output_config.effort. Thinking blocks are sent back as is on the next turn
//   (the conversation only grows).
// - Automatic caching (cache_control at the request level).
// - Preserved thinking (Dec 19 2026): on the models that check that a thinking block still
//   belongs to its conversation, thinking.block_binding asks the API to drop a block whose
//   history changed (drop_block) instead of refusing the request with a 400. If a block is
//   refused anyway (signature damaged), the turn is sent once more without thinking blocks.
// - Model refusal: server-side fallback (fallbacks: "default") for the models
//   that accept it; if the whole chain refuses, the task stops and says so.

import { parseSSE } from './sse.js';
import { streamText, httpError } from './http.js';
import { MokalError } from '../errors.js';
import { t } from '../i18n.js';

export const ANTHROPIC_VERSION = '2026-10-21';
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-2', 'claude-fable-5-1', 'claude-sonnet-5-5']);
export const BINDING_BETA = 'thinking-binding-controls-2026-08-01';
const BINDING_MODELS = /^claude-(opus-5-5|sonnet-5-5|haiku-5-5|fable-5-[12]|mythos-5-[12])$/;
const MAX_TOKENS = 64000;
const noThinking = (b) => b.type !== 'thinking' && b.type !== 'redacted_thinking';

function toContent(m) {
  if (m.role === 'assistant') return m.anthropic ?? [{ type: 'text', text: m.text ?? '(rien)' }];
  return m.parts.map((p) => (p.image
    ? { type: 'image', source: { type: 'base64', media_type: p.image.mediaType, data: p.image.data } }
    : p.doc // lot 5B: a PDF joined by the person
      ? { type: 'document', source: { type: 'base64', media_type: p.doc.mediaType, data: p.doc.data } }
      : { type: 'text', text: p.text }));
}

export function buildRequest({ cfg, key, system, messages, stripThinking = false }) {
  const body = {
    model: cfg.model,
    max_tokens: MAX_TOKENS,
    stream: true,
    // The system prompt is its own cache entry (Dec 21 2026): a warm-up (warmCache) prepares it.
    system: [{ type: 'text', text: system, ...(cfg.minimal ? {} : { cache_control: { type: 'ephemeral' } }) }],
    messages: messages.map((m) => {
      let content = toContent(m);
      if (stripThinking && m.role === 'assistant') content = content.filter(noThinking).length ? content.filter(noThinking) : [{ type: 'text', text: '(rien)' }];
      return { role: m.role, content };
    }),
  };
  // Lot 2: an "Other" service in the Anthropic format gets a minimal request: no effort,
  // caching, thinking settings nor beta headers, which a gateway may not know.
  if (!cfg.minimal) {
    body.output_config = { effort: cfg.effort };
    body.cache_control = { type: 'ephemeral' };
  }
  const headers = {
    'content-type': 'application/json',
    'anthropic-version': ANTHROPIC_VERSION,
    'anthropic-dangerous-direct-browser-access': 'true',
  };
  if (key) headers['x-api-key'] = key;
  const betas = [];
  if (cfg.minimal) return { url: `${cfg.baseUrl}/v1/messages`, headers, body };
  if (FALLBACK_MODELS.has(cfg.model)) {
    body.fallbacks = 'default';
    betas.push(FALLBACK_BETA);
  }
  if (BINDING_MODELS.test(cfg.model)) {
    body.thinking = { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } };
    betas.push(BINDING_BETA);
  }
  if (betas.length) headers['anthropic-beta'] = betas.join(',');
  return { url: `${cfg.baseUrl}/v1/messages`, headers, body };
}

// Anticipation C (Dec 21 2026, opt-in): the system prompt written to the provider's cache before
// you submit, with a request that writes at most one token, without thinking. Drained, not read.
export async function warmCache({ cfg, key, system, signal, who }) {
  const req = buildRequest({ cfg, key, system, messages: [{ role: 'user', parts: [{ text: '…' }] }] });
  req.body.max_tokens = 1;
  req.body.thinking = { type: 'disabled' };
  delete req.body.output_config;
  for await (const ev of parseSSE(streamText({ ...req, signal, who }))) {
    if (ev.event === 'error') throw httpError(null, ev.data, who);
  }
}

// One turn: yields the text in chunks; out receives the model's full message.
export async function* turn(o) {
  try {
    yield* turnOnce(o, false);
  } catch (e) {
    // A thinking block refused (its signature is damaged, or from another conversation):
    // retried once without thinking blocks. Nothing was shown yet: the 400 comes first.
    if ((e?.details?.status ?? e?.status) !== 400 || !/signature/i.test(e.message ?? '') || o.out.assistant) throw e;
    yield* turnOnce(o, true);
  }
}

async function* turnOnce({ cfg, key, system, messages, signal, clock, out, who }, stripThinking) {
  const req = buildRequest({ cfg, key, system, messages, stripThinking });
  const blocks = [];
  for await (const ev of parseSSE(streamText({ ...req, signal, who, clock }))) {
    if (ev.event === 'ping') continue;
    let d;
    try { d = JSON.parse(ev.data); } catch { continue; }
    switch (d.type) {
      case 'message_start': {
        out.model = d.message?.model;
        const u = d.message?.usage ?? {};
        out.onUsage?.({ entree: u.input_tokens ?? 0, cacheLu: u.cache_read_input_tokens ?? 0, cacheEcrit: u.cache_creation_input_tokens ?? 0, sortie: 0, tour: 1 });
        break;
      }
      case 'content_block_start':
        blocks[d.index] = structuredClone(d.content_block);
        break;
      case 'content_block_delta': {
        const b = blocks[d.index];
        const x = d.delta ?? {};
        if (!b) break;
        if (x.type === 'text_delta') { b.text = (b.text ?? '') + x.text; yield x.text; }
        else if (x.type === 'thinking_delta') b.thinking = (b.thinking ?? '') + x.thinking;
        else if (x.type === 'signature_delta') b.signature = (b.signature ?? '') + x.signature;
        break;
      }
      case 'message_delta':
        if (d.usage?.output_tokens) out.onUsage?.({ sortie: d.usage.output_tokens });
        out.stopReason = d.delta?.stop_reason ?? out.stopReason;
        out.stopDetails = d.delta?.stop_details ?? d.stop_details ?? out.stopDetails;
        break;
      case 'error':
        throw httpError(null, d.error?.message, who, d.error?.type);
      default:
        break;
    }
  }
  // An empty text block is refused by the API on the next turn.
  const content = blocks.filter((b) => b && !(b.type === 'text' && !b.text));
  out.assistant = { role: 'assistant', anthropic: content.length ? content : [{ type: 'text', text: '(rien)' }] };
  out.text = content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  if (out.stopReason === 'refusal') {
    const why = out.stopDetails?.explanation ? ` (${out.stopDetails.explanation})` : '';
    throw new MokalError('model_refusal', t('voice.modelRefusal', { who: String(who), why }));
  }
}
