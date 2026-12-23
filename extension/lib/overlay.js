// Worker side: the overlay in the target page (lib/page-overlay.js).
// - Guide shapes, in the element's frame (frameId of the last read).
// - Pills (status, confirmation) in the page itself (frame 0), kept up to
//   date on every state change, in order (queue).
// - Hidden while an image is captured.
// Nothing here makes a task fail: an impossible overlay (forbidden page) is
// reported in the shape's result; pills are a bonus, the panel is authoritative.

import { injectFiles } from './page-text.js';
import { t } from './i18n.js';
import { scopedExec } from './scope.js';

const FILES = ['lib/shapes.js', 'lib/page-actions.js', 'lib/page-overlay.js'];

async function inject(tabId, frameIds, files = FILES) {
  await injectFiles({ tabId, frameIds }, files);
}

async function call(tabId, frameId, func, args = []) {
  const [r] = await scopedExec({ target: { tabId, frameIds: [frameId] }, func, args });
  return r?.result;
}

// A shape on element n of frame frameId (local number from the last read).
export async function draw(tabId, frameId, n, kind, label, opts = {}) {
  try {
    await inject(tabId, [frameId]);
    const r = await call(tabId, frameId, (k, kd, lb, o, gone) => {
      const target = globalThis.__mokal.element(k);
      if (!target) return { ok: false, code: 'element_gone', message: gone.replace('{n}', k) };
      return globalThis.__mokalOverlay.draw(kd, target, lb, o);
    }, [n, kind, label, opts, t('worker.elementGone')]);
    return r ?? { ok: false, code: 'overlay_unavailable', message: t('worker.overlayNoResponse') };
  } catch (e) {
    return { ok: false, code: 'overlay_unavailable', message: t('worker.overlayCannotDraw', { message: e.message }) };
  }
}

// All accessible frames.
async function everywhereWith(tabId, func, args) {
  return scopedExec({ target: { tabId, allFrames: true }, func, args }).then((rs) => rs.map((x) => x.result), () => []);
}
async function everywhere(tabId, func) {
  return scopedExec({ target: { tabId, allFrames: true }, func }).then((rs) => rs.map((x) => x.result), () => []);
}

export async function clear(tabId) {
  await everywhere(tabId, () => globalThis.__mokalOverlay?.clear());
  return { ok: true };
}

// Before a capture. Returns 0 if no overlay was visible, otherwise the instant
// (Date.now) after which displayed images are overlay-free.
export async function hide(tabId, { bar = false, annotations = false } = {}) {
  const rs = await everywhereWith(tabId, (o) => globalThis.__mokalOverlay?.hide(o) ?? { had: false }, [{ bar, annotations }]);
  return Math.max(0, ...rs.filter((r) => r?.had).map((r) => r.at));
}
export async function show(tabId) {
  await everywhere(tabId, () => globalThis.__mokalOverlay?.show());
}

// --- Annotations (page-annotations.js), in the page itself (frame 0) ---------
// shape: { kind, points: shares of the width of the tab, text }.
export async function annotate(tabId, shape) {
  try {
    await inject(tabId, [0], [...FILES, 'lib/page-annotations.js']);
    const r = await call(tabId, 0, (s) => globalThis.__mokalAnnotations.add(s), [shape]);
    return r ?? { ok: false, code: 'overlay_unavailable', message: t('worker.overlayNoResponse') };
  } catch (e) {
    return { ok: false, code: 'overlay_unavailable', message: t('worker.overlayCannotDraw', { message: e.message }) };
  }
}
// n: one of them, null for all. { count: erased, left: numbers that remain }.
export async function clearAnnotations(tabId, n = null) {
  return await call(tabId, 0, (k) => globalThis.__mokalAnnotations?.clear(k) ?? null, [n]).catch(() => null) ?? { ok: true, count: 0, left: [] };
}

// --- Pills -----------------------------------------------------------

let queue = Promise.resolve();
const sent = new Map(); // tabId -> last model sent (JSON)

// model: { status: {mode, line} | null, confirm: {...} | null }. Only sends what changes.
export function pills(tabId, model) {
  const json = JSON.stringify(model);
  if (sent.get(tabId) === json) return queue;
  sent.set(tabId, json);
  queue = queue.then(async () => {
    try {
      if (model.status || model.confirm || model.step) await inject(tabId, [0]);
      await call(tabId, 0, (m) => {
        const o = globalThis.__mokalOverlay;
        if (!o) return;
        o.status(m.status);
        o.confirm(m.confirm);
        o.step(m.step ?? null);
      }, [model]);
    } catch { /* page without access: panel only */ }
  });
  return queue;
}

// A navigation wipes the overlay: the next send re-injects it.
export function forget(tabId) {
  sent.delete(tabId);
}

// --- Effects (phase 14) ------------------------------------------------------
// Decorative: capsule, sweep, markers, ghost cursor, "Mokal is typing",
// notifications, misleading link, hidden instruction, subtitles. A failure never
// changes the result of an action; each has a short timeout.

const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);

// op: name of a __mokalOverlay function; n: local number of an element in the
// frame (passed as first argument), or null.
export function effect(tabId, frameId, op, args = [], n = null, ms = 600) {
  const run = () => call(tabId, frameId, (o, a, k) => {
    const ov = globalThis.__mokalOverlay;
    if (!ov) return { missing: true };
    if (k === null) return ov[o](...a);
    const el = globalThis.__mokal?.element(k);
    return el ? ov[o](el, ...a) : { ok: false, code: 'element_gone' };
  }, [op, args, n]);
  return within((async () => {
    try {
      let r = await run();
      if (r?.missing) { await inject(tabId, [frameId]); r = await run(); }
      return r;
    } catch {
      return null;
    }
  })(), ms);
}

// #N markers for the elements read in a frame: pairs = [[local n, #N, secret]].
export function marks(tabId, frameId, pairs, ms = 2600) {
  return within((async () => {
    try {
      await inject(tabId, [frameId]);
      return await call(tabId, frameId, (list, d) => {
        const items = list.map(([k, n, secret, kind]) => ({ el: globalThis.__mokal?.element(k), n, secret, kind })).filter((x) => x.el);
        return globalThis.__mokalOverlay?.marks(items, d);
      }, [pairs, ms]);
    } catch {
      return null;
    }
  })(), 800);
}
