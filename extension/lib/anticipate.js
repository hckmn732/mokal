// Anticipation (Dec 21 2026, Fable's study): the decisions, pure (tested in
// test/unit/anticipation.test.mjs). The work itself is in lib/anticipate-run.js.
//
// A. preRead: the page is read as soon as you focus the request box or start speaking. Local only:
//    nothing leaves the machine. On by default.
// D. thinkAhead: after a pause in typing, the first turn is asked with the text so far; its lines
//    are held, never run, and kept only if you submit exactly that text on the same, unchanged
//    page. Sends your unsubmitted text and the page reading: off by default.

export const ANTICIPATE_DEFAULTS = Object.freeze({ preRead: true, thinkAhead: false, maxAgeMs: 30000, minChars: 6, idleMs: 700, maxPerRequest: 3 });

// The two switches, from saved settings (missing: the defaults above).
export function anticipateSettings(s) {
  const a = s?.anticipate ?? {};
  const D = ANTICIPATE_DEFAULTS;
  return { preRead: typeof a.preRead === 'boolean' ? a.preRead : D.preRead, thinkAhead: typeof a.thinkAhead === 'boolean' ? a.thinkAhead : D.thinkAhead };
}

// A reading made in advance is used only on the same tab, at the same address, still recent.
export function preReadUsable(pre, { tabId, url, now = Date.now() }) {
  return !!pre && pre.tabId === tabId && pre.url === url && now - pre.at <= ANTICIPATE_DEFAULTS.maxAgeMs;
}

const norm = (s) => String(s ?? '').trim();
// A prepared answer is kept only for exactly the same request, tab, mode, page reading and
// discussion, and never for words heard by Live (their first message says so).
const BAR_PX = 80; // Chrome's debugging bar takes 56 px
export function specUsable(spec, { request, tabId, mode, readKey, screenH = 0, conv, openMic = false, now = Date.now() }) {
  return !!spec && !openMic && norm(spec.request) === norm(request) && spec.tabId === tabId && spec.mode === mode
    && spec.readKey === readKey && Math.abs((spec.screenH ?? 0) - screenH) <= BAR_PX && spec.conv === conv && now - spec.at <= ANTICIPATE_DEFAULTS.maxAgeMs;
}

// When to prepare an answer: the setting is on, the text is long enough, typing paused, no task
// running, none already being prepared, and not more than a few for one request.
export function speculateNow({ on, text, idleMs, taskActive, inFlight, count }) {
  return !!on && norm(text).length >= ANTICIPATE_DEFAULTS.minChars && idleMs >= ANTICIPATE_DEFAULTS.idleMs
    && !taskActive && !inFlight && count < ANTICIPATE_DEFAULTS.maxPerRequest;
}
