// Runs an action on the target page, in order:
//   1. target guard (the starting page, visible);
//   2. in-page checks (visible, not covered, enabled, not a secret field);
//   3. the action, according to the mode;
//   4. in-page verification (the action reached the element, the value is right).
// Every outcome is an object { ok, ... }; a failure always carries code and message.
// frameId: the element's frame (0 = the page itself), from the last read.

import { checkTarget } from './target.js';
import { MokalError, withDeadline } from './errors.js';
import { driveSession } from './drive.js';
import { guard as guardOn } from './guards.js';
import { injectFiles } from './page-text.js';
import { t } from './i18n.js';
import { scopedExec } from './scope.js';
import { pagePoint } from './view-map.js';

// In the page: visible? human verification shown (CAPTCHA)? Detected
// to hand over, never to solve it.
function detectPage() {
  const visible = document.visibilityState === 'visible';
  const shown = (el) => { const b = el.getBoundingClientRect(); return b.width > 30 && b.height > 30 && el.checkVisibility({ visibilityProperty: true }); };
  const KINDS = [
    [/google\.com\/recaptcha\/|recaptcha\.net\/recaptcha\//, 'reCAPTCHA'],
    [/hcaptcha\.com/, 'hCaptcha'],
    [/challenges\.cloudflare\.com/, 'Cloudflare'],
    [/geo\.captcha-delivery\.com|datadome/, 'DataDome'],
    [/arkoselabs\.com|funcaptcha/, 'Arkose'],
  ];
  for (const f of document.querySelectorAll('iframe[src]')) {
    const k = KINDS.find(([re]) => re.test(f.src));
    // The invisible reCAPTCHA v3 token (small badge) is not a challenge.
    if (k && shown(f) && !/recaptcha\/(api2|enterprise)\/anchor.*size=invisible/.test(f.src)) return { visible, verification: k[1] };
  }
  if (document.querySelector('#challenge-form, #cf-challenge-running, .cf-turnstile, #challenge-stage')
    || /^(just a moment|un instant)/i.test(document.title)) return { visible, verification: 'Cloudflare' };
  return { visible, verification: null };
}

async function inPage(tabId, func, args = [], frameId = 0) {
  const [r] = await scopedExec({ target: { tabId, frameIds: [frameId] }, func, args });
  return r?.result;
}

export async function ensurePageActions(tabId, frameId = 0) {
  await injectFiles({ tabId, frameIds: [frameId] }, ['lib/page-actions.js']);
}

export async function guard(pinned) {
  let tab = null;
  try {
    tab = await chrome.tabs.get(pinned.tabId);
  } catch {
    tab = null;
  }
  let page = null;
  // Guide: Mokal's own page in front in that window (the Discussion opened as a tab, as
  // on the bench) shows the task; the page chosen there counts as shown.
  if (tab && !tab.active && !pinned.hiddenOk) {
    const [shown] = await chrome.tabs.query({ active: true, windowId: tab.windowId }).catch(() => []);
    if (String(shown?.url ?? '').startsWith(chrome.runtime.getURL('app/app.html'))) pinned = { ...pinned, hiddenOk: true };
  }
  // The page check (CAPTCHA) also runs on a hidden tab when the task carries on there.
  if (tab && (tab.active || pinned.hiddenOk)) {
    try {
      page = await inPage(tab.id, detectPage);
    } catch {
      page = null; // forbidden or loading page: the next steps will say so
    }
  }
  return checkTarget(pinned, tab, page);
}

const asResult = (e) => (e instanceof MokalError
  ? e.toJSON()
  : { ok: false, code: 'internal_error', message: t('worker.unexpectedError', { message: e.message }) });

async function prepared(pinned, frameId = 0) {
  const g = await guard(pinned);
  if (!g.ok) return g;
  try {
    await ensurePageActions(pinned.tabId, frameId);
  } catch (e) {
    return { ok: false, code: 'page_forbidden', message: t('worker.cannotActOnPage', { message: e.message }) };
  }
  return { ok: true };
}

export async function readTable(pinned) {
  const p = await prepared(pinned);
  if (!p.ok) return p;
  return { ok: true, ...(await inPage(pinned.tabId, () => globalThis.__mokal.table())) };
}

// What the page says about the element now (for the barrier).
export async function inspect(pinned, n, { frameId = 0 } = {}) {
  const p = await prepared(pinned, frameId);
  if (!p.ok) return p;
  try {
    return await inPage(pinned.tabId, (k) => globalThis.__mokal.inspect(k), [n], frameId);
  } catch (e) {
    return { ok: false, code: 'element_gone', message: t('worker.elementLost', { n, message: e.message }) };
  }
}

// The element that has focus (press with no #N), as inspect gives it; facts null if none.
export async function inspectFocused(pinned, { frameId = 0 } = {}) {
  const p = await prepared(pinned, frameId);
  if (!p.ok) return p;
  try {
    return await inPage(pinned.tabId, () => globalThis.__mokal.inspectFocused(), [], frameId);
  } catch (e) {
    return { ok: false, code: 'element_gone', message: e.message };
  }
}

// Did the page react to the last click? Leaving the page (navigation)
// interrupts the script: that is a reaction.
export async function reaction(pinned, ms, { frameId = 0 } = {}) {
  try {
    const r = await withDeadline(
      inPage(pinned.tabId, (t) => globalThis.__mokal.reaction(t), [ms], frameId),
      ms + 1000, 'reaction_no_response', t('worker.pageNoResponse'),
    );
    return r ?? { reagi: true, comment: 'navigation' };
  } catch {
    return { reagi: true, comment: 'navigation' };
  }
}

// Drive in a frame: the target point, mapped to the page's coordinates (the debugger
// targets the whole page; Chrome routes the click to the right frame, even in another
// process). We walk up frame by frame: each parent shows the iframe and
// checks that nothing covers it at that spot.
async function toPagePoint(tabId, frameId, x, y) {
  let fid = frameId;
  for (let depth = 0; fid !== 0; depth++) {
    if (depth > 8) return { ok: false, code: 'frame_too_deep', message: t('worker.frameTooDeep') };
    const tok = await inPage(tabId, () => globalThis.__mokal.token(), [], fid);
    const rs = await scopedExec({
      target: { tabId, allFrames: true },
      func: (k, px, py) => globalThis.__mokal?.childRect(k, px, py) ?? null,
      args: [tok, x, y],
    });
    const hit = rs.find((r) => r.result);
    if (!hit) return { ok: false, code: 'frame_not_found', message: t('worker.frameNotFound') };
    if (!hit.result.ok) return hit.result;
    x += hit.result.x;
    y += hit.result.y;
    fid = hit.frameId;
  }
  return { ok: true, x, y };
}

// Chrome's debugging bar shifts the page when a Drive session opens: a short wait then,
// and none for a session already open (speed, step 3).
const barShift = (s) => (performance.now() - (s.openedAt ?? 0) < 400 ? new Promise((r) => setTimeout(r, 120)) : null);

// The overlay badges must not intercept a real click aimed beneath them. ms: how long; 0: right away back.
const letThrough = (tabId, ms = 800) => inPage(tabId, (d) => globalThis.__mokalOverlay?.letThrough(d), [ms]).catch(() => {});

async function driveClick(pinned, n, frameId) {
  const prep = await inPage(pinned.tabId, (k) => globalThis.__mokal.prepareDrive(k), [n], frameId);
  if (!prep.ok) return prep;
  const pt = await toPagePoint(pinned.tabId, frameId, prep.x, prep.y);
  if (!pt.ok) return pt;
  const s = await driveSession(pinned.tabId);
  await letThrough(pinned.tabId);
  const r = await s.click(pt);
  // The click opened a dialog: the page is blocked until you answer,
  // the click can't be verified there; the dialog itself is the reaction.
  if (r.dialog) return { ok: true, via: 'debugger', deConfiance: true, dialogue: r.dialog };
  try {
    // No answer at all: the new page replaced the old one before the check could run in it
    // (link followed, seen on the bench on Dec 21 2026): the click happened, the page reacted.
    return (await inPage(pinned.tabId, (k) => globalThis.__mokal.verifyDrive(k, 'click'), [n], frameId))
      ?? { ok: true, via: 'debugger', deConfiance: true, navigation: true };
  } catch {
    // The page is gone (link followed): the click happened, the page reacted.
    return { ok: true, via: 'debugger', deConfiance: true, navigation: true };
  }
}

async function driveType(pinned, n, text, frameId) {
  const prep = await inPage(pinned.tabId, (k, o) => globalThis.__mokal.prepareDrive(k, { forTyping: true, ...o }), [n, { allowSecret: !guardOn('champsSecrets') }], frameId);
  if (!prep.ok) return prep;
  // Dropdown list: chosen by script (no text input possible).
  if (prep.select) return inPage(pinned.tabId, (k, tx, o) => globalThis.__mokal.typeScript(k, tx, o), [n, text, { allowSecret: !guardOn('champsSecrets') }], frameId);
  const s = await driveSession(pinned.tabId);
  // Proxy field (custom editor): a real click in its area activates it.
  if (prep.proxy) {
    await s.click({ x: prep.x, y: prep.y });
    await inPage(pinned.tabId, (k, o) => globalThis.__mokal.prepareDrive(k, { forTyping: true, ...o }), [n, { allowSecret: !guardOn('champsSecrets') }], frameId);
  }
  await ownKeys(pinned.tabId, frameId, true);
  await s.type(text, { keys: prep.keys }).finally(() => ownKeys(pinned.tabId, frameId, false));
  const res = await inPage(pinned.tabId, (k, tx) => globalThis.__mokal.verifyDrive(k, 'type', tx), [n, text], frameId);
  return res?.ok && prep.remplace ? { ...res, remplace: true } : res;
}

const NO_ACTION = {
  guide: 'worker.guideNoAction',
};

export async function click(pinned, n, mode, { frameId = 0 } = {}) {
  if (NO_ACTION[mode]) return { ok: false, code: 'mode_no_action', message: t(NO_ACTION[mode]) };
  const p = await prepared(pinned, frameId);
  if (!p.ok) return p;
  try {
    if (mode === 'drive') return await driveClick(pinned, n, frameId);
    return { ok: false, code: 'unknown_mode', message: t('worker.unknownMode', { mode }) };
  } catch (e) {
    return asResult(e);
  }
}

// The real keys Mokal sends in Drive are not you taking back control, nor
// your double Escape (page-escape.js): the page is told so, for
// the duration of the typing only.
// Dec 20 2026 (real trial on a game portal): the takeover listener runs in every frame of
// the page (task/page.js), so "these are Mokal's" is said in every frame too. Said in one frame
// only, a key or a press that reaches a game in another frame paused the task as if it were you.
const ownKeys = (tabId, frameId, on, extraMs = 0) => markOurs(tabId, '__mokalKeysUntil', on ? 5000 + extraMs : 0);
function markOurs(tabId, name, ms) {
  return scopedExec({
    target: { tabId, allFrames: true },
    func: (k, t) => { globalThis[k] = t ? performance.now() + t : 0; },
    args: [name, ms],
  }).catch(() => {});
}

// Key (phase 11). n may be missing: the key goes to whatever has focus.
// holdMs (Dec 20 2026): the key stays down that long; signal releases it early.
export async function press(pinned, n, key, mode, { frameId = 0, holdMs = 0, signal } = {}) {
  if (NO_ACTION[mode]) return { ok: false, code: 'mode_no_action', message: t(NO_ACTION[mode]) };
  const p = await prepared(pinned, frameId);
  if (!p.ok) return p;
  try {
    if (mode === 'drive') {
      if (n) {
        const prep = await inPage(pinned.tabId, (k) => globalThis.__mokal.prepareDrive(k, { forKey: true }), [n], frameId);
        if (!prep.ok) return prep;
      }
      const s = await driveSession(pinned.tabId);
      await ownKeys(pinned.tabId, frameId, true, holdMs);
      await s.key(key, { holdMs, signal }).finally(() => ownKeys(pinned.tabId, frameId, false));
      if (!n) return { ok: true, via: 'debugger', deConfiance: true };
      try {
        return await inPage(pinned.tabId, (k) => globalThis.__mokal.verifyDrive(k, 'key'), [n], frameId);
      } catch {
        return { ok: true, via: 'debugger', deConfiance: true, navigation: true };
      }
    }
    return { ok: false, code: 'unknown_mode', message: t('worker.unknownMode', { mode }) };
  } catch (e) {
    return asResult(e);
  }
}

// Scrolling (phase 11): by script in all modes (nothing is committed).
export async function scroll(pinned, target, { frameId = 0 } = {}) {
  const p = await prepared(pinned, frameId);
  if (!p.ok) return p;
  try {
    if (typeof target === 'number') return await inPage(pinned.tabId, (k) => globalThis.__mokal.scrollToItem(k), [target], frameId);
    return await inPage(pinned.tabId, (d) => globalThis.__mokal.scrollPage(d), [target], 0);
  } catch (e) {
    return asResult(e);
  }
}

// Phase 23. media: on the video itself (refused in Guide, which does not act).
export async function media(pinned, n, op, arg, mode, { frameId = 0 } = {}) {
  if (NO_ACTION[mode]) return { ok: false, code: 'mode_no_action', message: t(NO_ACTION[mode]) };
  const p = await prepared(pinned, frameId);
  if (!p.ok) return p;
  try {
    return await inPage(pinned.tabId, (k, o, a) => globalThis.__mokal.mediaAct(k, o, a), [n, op, arg ?? null], frameId);
  } catch (e) {
    return asResult(e);
  }
}

// Phase 23. hover: hover to see what appears. No click: allowed in Guide.
// Drive: a real mouse (CSS :hover follows); otherwise, script events.
export async function hover(pinned, n, mode, { frameId = 0 } = {}) {
  const p = await prepared(pinned, frameId);
  if (!p.ok) return p;
  try {
    if (mode === 'drive') {
      // The debugger first: its warning bar, when it opens, shifts the
      // page. The point is measured afterwards, in the page as it will be hovered.
      const s = await driveSession(pinned.tabId);
      await barShift(s);
      const prep = await inPage(pinned.tabId, (k) => globalThis.__mokal.hoverPrep(k), [n], frameId);
      if (!prep.ok) return prep;
      const pt = await toPagePoint(pinned.tabId, frameId, prep.x, prep.y);
      if (!pt.ok) return pt;
      await s.move(pt);
    } else {
      const prep = await inPage(pinned.tabId, (k) => globalThis.__mokal.hoverScript(k), [n], frameId);
      if (!prep.ok) return prep;
    }
    return await inPage(pinned.tabId, () => globalThis.__mokal.hoverAfter(), [], frameId);
  } catch (e) {
    return asResult(e);
  }
}

// Phase 24: click, double-click, drag by coordinates on the last
// page image (aim: on the last close-up), and keyboard where the focus is. space: that image
// (lib/view-map.js). The point is converted to window CSS pixels
// (the image spans the full window width; the Drive bar, when it opens,
// reduces the height without shifting the top of the page).
export async function pointer(pinned, cmd, mode, space, { signal } = {}) {
  if (NO_ACTION[mode]) return { ok: false, code: 'mode_no_action', message: t(NO_ACTION[mode]) };
  const g = await guard(pinned);
  if (!g.ok) return g;
  try {
    const s = await driveSession(pinned.tabId);
    await barShift(s);
    const vw = await inPage(pinned.tabId, () => innerWidth);
    const at = (x, y) => {
      const p = space?.w ? pagePoint(space, x, y, vw) : { x, y };
      return { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 };
    };
    const a = at(cmd.x ?? 0, cmd.y ?? 0);
    const b = at(cmd.x2 ?? 0, cmd.y2 ?? 0);
    {
      // These real presses and real keys are Mokal's: not a takeover by the user.
      const keyboard = cmd.verb === 'keys' || cmd.verb === 'tap';
      const waits = (cmd.steps ?? []).reduce((sum, st) => sum + (st.wait ?? 0), 0);
      const ms = cmd.verb === 'keys' ? 1500 + 60 * cmd.text.length : cmd.verb === 'tap' ? 1500 + 60 * cmd.steps.length + waits : 3000 + (cmd.ms ?? 0);
      await markOurs(pinned.tabId, keyboard ? '__mokalKeysUntil' : '__mokalPointerUntil', ms);
      // Dec 22 2026: gestures by coordinates too (a stroke started under a badge was lost, and could
      // have pressed its button). For the whole gesture: it may pass under one.
      if (!keyboard) await letThrough(pinned.tabId, ms);
      if (cmd.verb === 'clickxy' || cmd.verb === 'aim') {
        const r = await s.click(a);
        if (r.dialog) return { ok: true, dialog: r.dialog, message: t('worker.clickedXyDialog', { x: cmd.x, y: cmd.y }) };
      } else if (cmd.verb === 'dblclickxy') await s.dblclick(a);
      else if (cmd.verb === 'drag') await s.drag(a, b, { ms: cmd.ms ?? 0, signal });
      else if (cmd.verb === 'hold') await s.hold(a, cmd.ms, { signal });
      else if (cmd.verb === 'path') await s.path(cmd.points.map((p) => at(p.x, p.y)), { signal });
      else if (cmd.verb === 'tap') await s.tap(cmd.steps, { signal });
      else await s.type(cmd.text);
      if (!keyboard) letThrough(pinned.tabId, 0);
    }
    const how = 'Drive';
    const msg = {
      clickxy: t('worker.clickedXy', { x: cmd.x, y: cmd.y, how }),
      aim: t('worker.aimedXy', { x: cmd.x, y: cmd.y, how }),
      dblclickxy: t('worker.dblclickedXy', { x: cmd.x, y: cmd.y, how }),
      drag: t(cmd.ms ? 'worker.draggedXyMs' : 'worker.draggedXy', { x: cmd.x, y: cmd.y, x2: cmd.x2, y2: cmd.y2, ms: cmd.ms, how }),
      hold: t('worker.heldXy', { x: cmd.x, y: cmd.y, ms: cmd.ms }),
      path: t('worker.pathXy', { n: cmd.points?.length ?? 0, x: cmd.points?.[0]?.x, y: cmd.points?.[0]?.y, x2: cmd.points?.at(-1)?.x, y2: cmd.points?.at(-1)?.y }),
      tap: t('worker.tapped', { keys: (cmd.steps ?? []).map((st) => st.key ?? `${st.wait} ms`).join(', ') }),
      keys: t('worker.typedKeys', { text: cmd.text, how }),
    }[cmd.verb];
    // No prompt to stop after each gesture: the model chains the ones it is
    // sure of, and the next turn's image shows the result of the whole set.
    return { ok: true, message: msg };
  } catch (e) {
    return asResult(e);
  }
}


export async function type(pinned, n, text, mode, { frameId = 0 } = {}) {
  if (NO_ACTION[mode]) return { ok: false, code: 'mode_no_action', message: t(NO_ACTION[mode]) };
  const p = await prepared(pinned, frameId);
  if (!p.ok) return p;
  try {
    if (mode === 'drive') return await driveType(pinned, n, text, frameId);
    return { ok: false, code: 'unknown_mode', message: t('worker.unknownMode', { mode }) };
  } catch (e) {
    return asResult(e);
  }
}

// --- Phase 15 -----------------------------------------------------------------

// Undo: the page keeps the previous value; these calls never make an input fail.
export async function undoMark(pinned, n, { frameId = 0 } = {}) {
  try {
    await ensurePageActions(pinned.tabId, frameId);
    return await inPage(pinned.tabId, (k) => globalThis.__mokal.undoMark(k), [n], frameId);
  } catch { return null; }
}
export async function undoSeal(pinned, id, { frameId = 0 } = {}) {
  try { return await inPage(pinned.tabId, (k) => globalThis.__mokal.undoSeal(k), [id], frameId); } catch { return null; }
}
export async function undoRestore(pinned, id, { frameId = 0 } = {}) {
  try {
    return await inPage(pinned.tabId, (k, msg) => globalThis.__mokal?.undoRestore(k) ?? { ok: false, code: 'page_reloaded', message: msg }, [id, t('worker.pageReloadedNothingToUndo')], frameId);
  } catch (e) {
    return { ok: false, code: 'undo_failed', message: t('worker.cannotActAnymore', { message: e.message }) };
  }
}

// Table or repeated list, read as is from the page.
export async function extract(pinned, n, { frameId = 0 } = {}) {
  const p = await prepared(pinned, frameId);
  if (!p.ok) return p;
  try {
    return await inPage(pinned.tabId, (k) => globalThis.__mokal.extractTable(k), [n], frameId);
  } catch (e) {
    return asResult(e);
  }
}

// Lot 10: puts a file (bytes in base64) into the file field n, as if you had chosen it.
export async function attach(pinned, n, payload, { frameId = 0 } = {}) {
  const p = await prepared(pinned, frameId);
  if (!p.ok) return p;
  try {
    return await inPage(pinned.tabId, (k, f) => {
      const el = globalThis.__mokal.element(k);
      if (!el || el.tagName !== 'INPUT' || el.type !== 'file') return { ok: false, code: 'not_file_input' };
      const bin = atob(f.b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const dt = new DataTransfer();
      if (el.multiple) for (const old of el.files) dt.items.add(old);
      dt.items.add(new File([bytes], f.name, { type: f.type || 'application/octet-stream', lastModified: f.lastModified }));
      try { el.files = dt.files; } catch (e) { return { ok: false, code: 'upload_failed', message: String(e?.message ?? e) }; }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, count: el.files.length };
    }, [n, payload], frameId);
  } catch (e) {
    return { ok: false, code: 'element_gone', message: t('worker.elementLost', { n, message: e.message }) };
  }
}
