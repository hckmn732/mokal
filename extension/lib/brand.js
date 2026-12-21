// The brain's short name, for what you read while it works ("Claude réfléchit…", Dec 21 2026):
// the product's name for the known services, Gemini through its compatible address, otherwise
// the model's own name, else the host. Demo: none (Mokal speaks for itself).
const BRANDS = { anthropic: 'Claude', chatgpt: 'ChatGPT', deepseek: 'DeepSeek' };

export function brainName(brain) {
  if (!brain || !brain.provider || brain.provider === 'demo') return null;
  if (BRANDS[brain.provider]) return BRANDS[brain.provider];
  const model = String(brain.model ?? '').trim();
  if (/^gemini/i.test(model) || /generativelanguage\.googleapis\.com/.test(brain.origin ?? '')) return 'Gemini';
  if (model) return model;
  try { return new URL(brain.origin).hostname || brain.label || null; } catch { return brain.label ?? null; }
}
