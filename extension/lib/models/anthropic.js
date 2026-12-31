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
import { marksOf, newFrom, threadRequest, afterRefusal, take, keep, refuseThreads } from './server-thread.js';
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
    // The system prompt is its own cache entry: a new discussion reads it back at once.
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

// One turn: yields the text in chunks; out receives the model's full message.
export async function* turn(o) {
  try {
    yield* o.conv && o.cfg.threads && !o.cfg.minimal ? threadTurn(o) : turnOnce(o, buildRequest(o));
  } catch (e) {
    // A thinking block refused (its signature is damaged, or from another conversation):
    // retried once without thinking blocks. Nothing was shown yet: the 400 comes first.
    if ((e?.details?.status ?? e?.status) !== 400 || !/signature/i.test(e.message ?? '') || o.out.assistant) throw e;
    yield* turnOnce(o, buildRequest({ ...o, stripThinking: true }));
  }
}

// Trial of Dec 23 2026: only the new messages go out when Claude still has the others
// (server-thread.js). conv: the discussion. A refusal is made up for in the same turn.
async function* threadTurn(o) {
  const { conv, out } = o;
  const full = buildRequest(o);
  const rec = await take(conv);
  if (rec?.off) { yield* turnOnce(o, full); return; }
  const marks = await marksOf(full);
  let from = newFrom(rec, marks, full.body.messages);
  let replayed = false;
  for (;;) {
    const how = from < 0 ? 'create' : 'continue';
    const t0 = performance.now();
    try {
      yield* turnOnce(o, threadRequest(full, from, rec?.id), { onlyNew: from >= 0, again: replayed });
      // Kept only when the answer arrived whole, from the chosen model (the others are not stored).
      if (out.id && out.whole && !out.otherModel) await keep(conv, { id: out.id, marks, answer: { role: 'assistant', content: out.assistant.anthropic }, replayed });
      return;
    } catch (e) {
      const next = out.assistant ? null : afterRefusal({ how, replayed: rec?.replayed, code: e?.details?.apiCode, status: e?.details?.status, message: e?.message });
      if (!next) throw e;
      o.clock?.('envoyer', performance.now() - t0); // the refused attempt also made you wait
      if (next === 'off') {
        await refuseThreads(conv);
        yield* turnOnce(o, full, { again: true });
        return;
      }
      from = -1;
      replayed = true;
    }
  }
}

async function* turnOnce({ signal, clock, out, who }, req, sent = {}) {
  const blocks = [];
  // For the log: what went out (refused attempts included), and the wait for the first byte.
  out.net = { onlyNew: false, again: false, ...sent, bytes: out.net?.bytes ?? 0, t0: out.net?.t0 ?? performance.now(), ms: null };
  const onSent = (n) => { out.net.bytes += n; };
  const timed = (k, ms) => { if (k === 'envoyer') out.net.ms = Math.round(performance.now() - out.net.t0); clock?.(k, ms); };
  for await (const ev of parseSSE(streamText({ ...req, signal, who, clock: timed, onSent }))) {
    if (ev.event === 'ping') continue;
    let d;
    try { d = JSON.parse(ev.data); } catch { continue; }
    switch (d.type) {
      case 'message_start': {
        out.model = d.message?.model;
        out.id = d.message?.id;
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
        if (d.usage?.iterations?.some((i) => i.type === 'fallback_message')) out.otherModel = true;
        out.stopReason = d.delta?.stop_reason ?? out.stopReason;
        out.stopDetails = d.delta?.stop_details ?? d.stop_details ?? out.stopDetails;
        break;
      case 'message_stop':
        out.whole = true;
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
