// Anticipation (Dec 21 2026, Fable's study): the decisions, pure (tested in
// test/unit/anticipation.test.mjs). The work itself is in lib/anticipate-run.js.
//
// A. preRead: the page is read as soon as you focus the request box or start speaking. Local only:
//    nothing leaves the machine. On by default.
// C. warmCache: the provider's prompt cache is prepared with a short request (system prompt
//    only, at most one token written). Sends the system prompt and your notes before you submit,
//    and bills a small cache write even if no task follows: off by default.
// D. thinkAhead: after a pause in typing, the first turn is asked with the text so far; its lines
//    are held, never run, and kept only if you submit exactly that text on the same, unchanged
//    page. Sends your unsubmitted text and the page reading: off by default.

export const ANTICIPATE_DEFAULTS = Object.freeze({ preRead: true, warmCache: false, thinkAhead: false, maxAgeMs: 30000, minChars: 6, idleMs: 700, maxPerRequest: 3 });

// The three switches, from saved settings (missing: the defaults above).
export function anticipateSettings(s) {
  const a = s?.anticipate ?? {};
  const D = ANTICIPATE_DEFAULTS;
  return { preRead: typeof a.preRead === 'boolean' ? a.preRead : D.preRead, warmCache: typeof a.warmCache === 'boolean' ? a.warmCache : D.warmCache, thinkAhead: typeof a.thinkAhead === 'boolean' ? a.thinkAhead : D.thinkAhead };
}

// A reading made in advance is used only on the same tab, at the same address, still recent.
export function preReadUsable(pre, { tabId, url, now = Date.now() }) {
  return !!pre && pre.tabId === tabId && pre.url === url && now - pre.at <= ANTICIPATE_DEFAULTS.maxAgeMs;
}

const norm = (s) => String(s ?? '').trim();
// A prepared answer is kept only for exactly the same request, tab, mode, page reading and discussion.
export function specUsable(spec, { request, tabId, mode, readKey, conv, now = Date.now() }) {
  return !!spec && norm(spec.request) === norm(request) && spec.tabId === tabId && spec.mode === mode
    && spec.readKey === readKey && spec.conv === conv && now - spec.at <= ANTICIPATE_DEFAULTS.maxAgeMs;
}

// When to prepare an answer: the setting is on, the text is long enough, typing paused, no task
// running, none already being prepared, and not more than a few for one request.
export function speculateNow({ on, text, idleMs, taskActive, inFlight, count }) {
  return !!on && norm(text).length >= ANTICIPATE_DEFAULTS.minChars && idleMs >= ANTICIPATE_DEFAULTS.idleMs
    && !taskActive && !inFlight && count < ANTICIPATE_DEFAULTS.maxPerRequest;
}
