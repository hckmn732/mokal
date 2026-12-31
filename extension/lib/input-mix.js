// Where the input tokens of a turn go (Dec 22 2026): earlier requests, instructions, skills, your
// request and the page, actions and results, images, attachments. Pure, tested on its own.
//
// Providers report one total. The split is estimated from what was sent, then fitted to that total:
// its parts always add up to the figure of the log. Only numbers are kept, never a text.
import { PARTS } from './prompt-parts.js';

// Characters per token, measured on real logs (Dec 2026): the instructions, in English, and the rest
// (pages, coordinates, French).
const RULES_CHARS = 3.2;
const TEXT_CHARS = 2.7;

const partsChars = (m) => (m.given ?? []).reduce((n, k) => n + (PARTS[k]?.length ?? 0), 0);
const textChars = (m) => (m.role === 'assistant'
  ? (m.anthropic ? m.anthropic.reduce((n, b) => n + (b.type === 'text' ? b.text.length : 0), 0) : String(m.text ?? '').length)
  : (m.parts ?? []).reduce((n, p) => n + (p.text ? p.text.length : 0), 0) - partsChars(m) - (m.skillChars ?? 0));
const imagesIn = (m) => (m.parts ?? []).filter((p) => p.image).length;

// convo: the messages as sent; first: the index of the current request's message;
// imageTokens: weight of one image; attachTokens: weight of the attachments.
export function weighInput({ system, convo, first, imageTokens = 0, attachTokens = 0 }) {
  const w = { old: 0, rules: String(system ?? '').length / RULES_CHARS, skills: 0, page: 0, work: 0, images: 0, files: attachTokens };
  convo.forEach((m, i) => {
    const text = Math.max(0, textChars(m)) / TEXT_CHARS;
    const images = imagesIn(m) * imageTokens;
    w.rules += partsChars(m) / RULES_CHARS;
    w.skills += (m.skillChars ?? 0) / TEXT_CHARS;
    if (i < first) w.old += text + images;
    else {
      w[i === first ? 'page' : 'work'] += text;
      w.images += images;
    }
  });
  return w;
}

// Fitted to the reported total: the images keep their known weight, the rest shares what remains.
// No total: null, nothing is invented.
export function splitInput(w, total) {
  if (!(total > 0)) return null;
  const all = Object.values(w).reduce((a, b) => a + b, 0);
  if (!(all > 0)) return null;
  const images = total > w.images && all > w.images ? w.images : (w.images * total) / all;
  const k = all > w.images ? (total - images) / (all - w.images) : 0;
  return Object.fromEntries(Object.entries(w).map(([key, v]) => [key, key === 'images' ? images : v * k]));
}
