// Estimated cost of a task (lot 7, spending alert). Prices in US dollars per
// million tokens, public list prices as of December 2026: change them here when
// they move. A model missing from the table has no estimate (tokens only).
//
// u: the task's usage, as in state.js ("entree" = input not read from cache).
export const PRICES_DATE = '2026-12';
const PRICES = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01 },
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2 },
};
const CACHE_WRITE = 1.25; // cache writes: 1.25 × the input price (5-minute cache)

export const priceOf = (model) => PRICES[String(model ?? '').trim()] ?? null;

// Tokens billed at full price: input not read from cache, cache writes, output.
// What is re-read from the cache is counted apart (R11): it costs far less.
export function fullPriceTokens(u) {
  if (!u) return 0;
  return (u.entree ?? 0) + (u.cacheEcrit ?? 0) + (u.sortie ?? 0);
}

// Dollars, or null when the model has no known price.
export function estimateCost(u, model) {
  const p = priceOf(model);
  if (!p || !u) return null;
  const usd = ((u.entree ?? 0) * p.input + (u.cacheEcrit ?? 0) * p.input * CACHE_WRITE
    + (u.cacheLu ?? 0) * p.cacheRead + (u.sortie ?? 0) * p.output) / 1e6;
  return Math.round(usd * 1000) / 1000;
}
