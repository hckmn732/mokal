// Old page images. Real trial on Dec. 20 2026: 13 turns of a game,
// 12 images resent with each request, 182,000 input tokens. When the conversation holds more than
// `max` images, only the last `keep` stay; the others become a short mention (their text stays).
// By steps, not one image at a time: the start of the conversation then stays the same for
// several turns, which keeps the provider's cache useful. Changes `messages` in place; true if
// something was removed.
// Dec 22 2026: 8 images whatever their size was too few. Removing six images of 200 tokens changed the
// start of the conversation, and the provider's cache (ten to twenty times cheaper to read) was
// written again for all of it. The images now weigh about 10,000 tokens before they are removed.
const MAX_BY_SIZE = { ultra: 50, econome: 30, standard: 12 };
const MAX_ELSEWHERE = 8; // other services: several refuse a request with more images
export const imagesMax = (size, provider) => (provider === 'anthropic' ? MAX_BY_SIZE[size] ?? MAX_BY_SIZE.standard : MAX_ELSEWHERE);

export function trimOldImages(messages, { max = 8, keep = 2, placeholder }) {
  const spots = [];
  messages.forEach((m, i) => {
    if (m.role === 'assistant' || !Array.isArray(m.parts)) return;
    m.parts.forEach((p, j) => { if (p?.image) spots.push([i, j]); });
  });
  if (spots.length <= max) return false;
  for (const [i, j] of spots.slice(0, spots.length - keep)) {
    const m = messages[i];
    m.parts = m.parts.map((p, k) => (k === j ? { text: placeholder } : p));
  }
  return true;
}
