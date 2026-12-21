// Observe the target page: injection into every accessible frame, reading,
// assembly, formatting. Keeps the last observation in memory only: nothing
// from the page content is written to storage.

import { compose, format, summarize } from './observation.js';
import { originOf } from './target.js';
import { injectFiles } from './page-text.js';
import { t } from './i18n.js';
import { scopedExec } from './scope.js';

let lastObservation = null; // { tabId, obs, payload }
export const getLastObservation = () => lastObservation;

async function hasHostAccess(origin) {
  if (!origin) return false;
  return chrome.permissions.contains({ origins: [`${origin}/*`] }).catch(() => false);
}

export function noAccess(origin) {
  return {
    ok: false,
    code: 'page_not_allowed',
    origin,
    message: t('worker.noAccess'),
  };
}

// force: read even if nothing changed since the last observation.
export async function observe(target, { force = false } = {}) {
  const t0 = performance.now();
  const { tabId } = target;
  try {
    await injectFiles({ tabId, allFrames: true }, ['lib/page-actions.js']);
  } catch (e) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    const origin = originOf(tab?.url ?? '') ?? target.origin;
    if (/Cannot access|permission/i.test(e.message)) return noAccess(origin);
    return { ok: false, code: 'page_forbidden', message: t('worker.observeForbidden', { message: e.message }) };
  }
  const known = lastObservation?.tabId === tabId;
  const frames = await scopedExec({
    target: { tabId, allFrames: true },
    func: (f) => globalThis.__mokal.observe({ force: f }),
    args: [force || !known],
  });
  if (known && frames.every((f) => !f.result || f.result.inchange)) {
    return { ok: true, inchange: true, ms: performance.now() - t0, message: t('worker.observeUnchanged') };
  }
  // A frame changed: full re-read, for consistent numbers everywhere.
  const full = frames.some((f) => f.result?.inchange)
    ? await scopedExec({ target: { tabId, allFrames: true }, func: () => globalThis.__mokal.observe({ force: true }) })
    : frames;
  const obs = compose(full);
  if (!obs) return { ok: false, code: 'observe_empty', message: t('worker.observeEmpty') };
  const payload = format(obs);
  const bytes = new TextEncoder().encode(payload).length;
  const ms = performance.now() - t0;
  lastObservation = { tabId, obs, payload };
  const frameOrigins = [...new Set(obs.nonLus.map((f) => f.origin).filter(Boolean))];
  const missing = [];
  for (const o of frameOrigins) if (!(await hasHostAccess(o))) missing.push(o);
  return {
    ok: true,
    elements: obs.items.length,
    octets: bytes,
    ms,
    cadresLus: obs.cadresLus,
    cadresNonLus: obs.nonLus.length,
    originesAAutoriser: missing,
    message: summarize(obs, bytes, ms),
  };
}

