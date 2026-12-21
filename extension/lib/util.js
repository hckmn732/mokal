// Wait cut short immediately by an AbortSignal (a stop must never wait).
export function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done, { once: true });
  });
}

// Short text for a message: 60 characters at most, with "…".
export const clip = (t) => { const s = String(t ?? ''); return s.length > 60 ? `${s.slice(0, 59)}…` : s; };

// Tokens, abbreviated (lot 5A): 950 · 1,5k · 12k · 9,25M (French) or 1.5k · 9.25M (English).
// loc: a BCP 47 locale ("fr-FR", "en-US"); the decimal mark follows it.
export function tk(x, loc = 'fr-FR') {
  const n = Math.max(0, Math.round(Number(x) || 0));
  const f = (v, d) => v.toLocaleString(loc, { maximumFractionDigits: d });
  if (n < 1000) return f(n, 0);
  if (n < 1e6) { const k = n / 1000; return `${f(k, k < 100 ? 1 : 0)}k`; }
  const m = n / 1e6; return `${f(m, m < 100 ? 2 : 1)}M`;
}
