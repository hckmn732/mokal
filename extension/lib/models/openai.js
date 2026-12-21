// "OpenAI-compatible" adapter: streaming /chat/completions. Covers OpenAI,
// Mistral, OpenRouter, and a local model (Ollama, LM Studio) on this computer.
// The given address is the API base (e.g. https://…/v1); we append
// /chat/completions. The key is optional towards this computer (local model).
//
// Stream format: "data: {json}" lines whose choices[0].delta.content carries
// the text, then "data: [DONE]". An error can arrive in the stream in the form
// { "error": { "message": … } }.

import { parseSSE } from './sse.js';
import { streamText, httpError } from './http.js';

function toMessage(m, images) {
  if (m.role === 'assistant') return { role: 'assistant', content: m.text ?? (m.anthropic ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('\n') ?? '(rien)' };
  const text = m.parts.filter((p) => p.text !== undefined).map((p) => p.text).join('\n');
  const imgs = images ? m.parts.filter((p) => p.image) : [];
  if (!imgs.length) return { role: 'user', content: text };
  return {
    role: 'user',
    content: [
      { type: 'text', text },
      ...imgs.map((p) => ({ type: 'image_url', image_url: { url: `data:${p.image.mediaType};base64,${p.image.data}` } })),
    ],
  };
}

export function buildRequest({ cfg, key, system, messages }) {
  const headers = { 'content-type': 'application/json' };
  if (key) headers.authorization = `Bearer ${key}`;
  return {
    url: `${cfg.baseUrl}/chat/completions`,
    headers,
    body: {
      model: cfg.model,
      stream: true,
      messages: [{ role: 'system', content: system }, ...messages.map((m) => toMessage(m, cfg.images))],
      ...(cfg.includeUsage ? { stream_options: { include_usage: true } } : {}),
      // DeepSeek: explicit reasoning effort (none, low, high, max).
      ...(cfg.reasoningEffort ? { reasoning_effort: cfg.reasoningEffort } : {}),
    },
  };
}

export async function* turn({ cfg, key, system, messages, signal, clock, out, who }) {
  const req = buildRequest({ cfg, key, system, messages });
  let text = '';
  for await (const ev of parseSSE(streamText({ ...req, signal, who, clock }))) {
    if (ev.data === '[DONE]') break;
    let d;
    try { d = JSON.parse(ev.data); } catch { continue; }
    if (d.error) throw httpError(d.error.code === 529 ? 529 : null, d.error.message ?? JSON.stringify(d.error), who, d.error.type);
    const choice = d.choices?.[0];
    // Reasoning (DeepSeek: reasoning_content): never executed nor sent back, only
    // counted for the live gauge.
    const thought = choice?.delta?.reasoning_content;
    if (typeof thought === 'string' && thought) out.onThinking?.(thought.length);
    const piece = choice?.delta?.content;
    if (typeof piece === 'string' && piece) { text += piece; yield piece; }
    if (choice?.finish_reason) out.stopReason = choice.finish_reason;
    if (d.model) out.model = d.model;
    // Tokens of the turn (last chunk, when the provider gives them). DeepSeek:
    // prompt_cache_hit_tokens = read from cache.
    if (d.usage) {
      const hit = d.usage.prompt_cache_hit_tokens ?? d.usage.prompt_tokens_details?.cached_tokens ?? 0;
      out.onUsage?.({ entree: Math.max(0, (d.usage.prompt_tokens ?? 0) - hit), cacheLu: hit, cacheEcrit: 0, sortie: d.usage.completion_tokens ?? 0, tour: 1 });
    }
  }
  out.text = text;
  out.assistant = { role: 'assistant', text: text || '(rien)' };
}
