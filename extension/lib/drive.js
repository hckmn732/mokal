// Drive mode: trusted input through chrome.debugger, on the task's tab (shown, or
// hidden with the focus emulation, lot 2).
//
// Rules drawn from measurements:
//  - in a hidden page, Chrome drops clicks and keystrokes while still answering
//    "done": the session therefore refuses to open on a hidden page;
//  - every command has a timeout; past it, the debugger is detached so nothing is
//    left pending, and the error says so (except when a dialog is open: the page
//    is then blocked, which is expected);
//  - a click is sent in one go (press, release), without hover;
//  - "Annuler" on the debugger banner means immediate stop;
//  - a page dialog (alert, confirm, prompt, beforeunload) is reported, never
//    answered by Mokal: it is up to the person to answer it.
// A command's response proves nothing: verification happens in the page
// (page-actions.js, verifyDrive).
// The "debugger" permission is not in every build (decision 4): without it,
// available() is false and Drive is refused with a clear message.

import { keySpec } from './lines.js';
import { MokalError, withDeadline } from './errors.js';
import { t } from './i18n.js';
import { check } from './scope.js';

const COMMAND_DEADLINE_MS = 1000;
// A wait that a stopped task cuts short (the held key or press is then released at once).
// What is pressed is registered on the session until released, once only (by the gesture
// itself, or by the session closing first).
function pressed(s, send) {
  let done = false;
  const release = () => {
    if (done) return Promise.resolve();
    done = true;
    s.held.delete(release);
    return send();
  };
  s.held.add(release);
  return release;
}
const pause = (ms, signal) => new Promise((resolve) => {
  if (ms <= 0 || signal?.aborted) return resolve();
  const done = () => { clearTimeout(tm); signal?.removeEventListener('abort', done); resolve(); };
  const tm = setTimeout(done, ms);
  signal?.addEventListener('abort', done, { once: true });
});
const sessions = new Map(); // tabId -> session
let onUserCancel = () => {};
let onDialog = () => {};

export const available = () => !!globalThis.chrome?.debugger;

export function onDriveCanceledByUser(fn) {
  onUserCancel = fn;
}
// fn(tabId, dialog | null): dialog opened (type, message) or closed.
export function onDriveDialog(fn) {
  onDialog = fn;
}

// Exported for tests: "Annuler" on the banner cannot be clicked through DevTools.
export function handleDetach(source, reason) {
  const s = sessions.get(source.tabId);
  if (!s) return;
  sessions.delete(source.tabId);
  s.closed = true;
  if (s.dialog) onDialog(source.tabId, null);
  if (reason === 'canceled_by_user') onUserCancel(source.tabId);
}

if (available()) {
  chrome.debugger.onDetach.addListener(handleDetach);
  chrome.debugger.onEvent.addListener((source, method, params) => {
    const s = sessions.get(source.tabId);
    if (!s) return;
    if (method === 'Page.javascriptDialogOpening') {
      s.dialog = { type: params.type, message: String(params.message ?? '').slice(0, 300) };
      for (const w of s.dialogWaiters.splice(0)) w(s.dialog);
      onDialog(source.tabId, s.dialog);
    } else if (method === 'Page.javascriptDialogClosed') {
      s.dialog = null;
      onDialog(source.tabId, null);
    }
  });
}

// Chrome refuses the debugger on a tab where another extension has put a frame (measured
// Dec 22 2026: "Cannot access a chrome-extension:// URL of different extension"). It will not
// change by trying again: the task ends (task/loop.js) and the message names the extension.
const FOREIGN_FRAME = /different extension/i;
const FRAME_SCAN_MS = 1000;
// Runs in the page's frames: the ids of the extensions whose frames are there, shadow roots
// included (chrome.dom also opens the closed ones). Only ids come out, never an address.
function scanForeignFrames() {
  const ids = new Set();
  const walk = (root) => {
    for (const el of root.querySelectorAll('*')) {
      if (el.localName === 'iframe') {
        const id = /^chrome-extension:\/\/([a-p]{32})(?:\/|$)/.exec(el.src)?.[1];
        if (id && id !== chrome.runtime.id) ids.add(id);
      }
      const inner = el instanceof HTMLElement ? chrome.dom?.openOrClosedShadowRoot(el) : el.shadowRoot;
      if (inner) walk(inner);
    }
  };
  walk(document);
  return [...ids];
}
async function foreignExtensions(tabId) {
  let timer;
  const late = new Promise((r) => { timer = setTimeout(() => r([]), FRAME_SCAN_MS); });
  const scan = chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: scanForeignFrames }).catch(() => []);
  const frames = await Promise.race([scan, late]);
  clearTimeout(timer);
  return [...new Set(frames.flatMap((f) => f.result ?? []))].slice(0, 3);
}

async function open(tabId) {
  if (!available()) throw new MokalError('drive_missing', t('worker.driveMissing'));
  const target = { tabId };
  await check(tabId); // never on a tab out of Mokal's scope
  try {
    await chrome.debugger.attach(target, '1.3');
  } catch (e) {
    if (FOREIGN_FRAME.test(e.message)) {
      const ids = await foreignExtensions(tabId);
      throw new MokalError('drive_foreign_frame', ids.length
        ? t('worker.driveForeignFrame', { ids: ids.join(', ') })
        : t('worker.driveForeignFrameUnknown'));
    }
    throw new MokalError('drive_failed', t('worker.driveFailed', { message: e.message }));
  }
  // held: what is still pressed (a held key, a held press, a path being drawn), released
  // before the session closes: detaching the debugger does not release it (measured).
  const s = { tabId, target, closed: false, dialog: null, dialogWaiters: [], openedAt: performance.now(), held: new Set() };
  sessions.set(tabId, s);

  s.close = async () => {
    if (s.closed || s.closing) return;
    s.closing = true;
    for (const release of [...s.held]) await release().catch(() => {});
    s.held.clear();
    s.closed = true;
    sessions.delete(tabId);
    if (s.dialog) onDialog(tabId, null);
    await chrome.debugger.detach(target).catch(() => {});
  };

  s.send = (method, params = {}) => {
    if (s.closed) return Promise.reject(new MokalError('drive_closed', t('worker.driveClosed')));
    return withDeadline(
      chrome.debugger.sendCommand(target, method, params),
      COMMAND_DEADLINE_MS,
      'input_no_response',
      t('worker.driveNoResponse', { method, ms: COMMAND_DEADLINE_MS }),
      () => { if (!s.dialog) s.close(); },
    );
  };

  // Lot 2: the tab may be hidden (task carrying on in the background). With the focus
  // emulation, the page believes it is shown: Chrome delivers the clicks and keys
  // (measured, Chrome 159). Without it, they would be answered "done" and dropped.
  await s.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  // Defense in depth: the page must now say it is visible, otherwise nothing is sent.
  const { result } = await s.send('Runtime.evaluate', { expression: 'document.visibilityState', returnByValue: true });
  if (result.value !== 'visible') {
    await s.close();
    throw new MokalError('target_hidden', t('worker.drivePageHidden'));
  }
  await s.send('Page.enable'); // dialog events

  // A click that opens a dialog blocks the page: the command no longer responds.
  // We then return { dialog } instead of waiting.
  s.click = async ({ x, y }) => {
    let waiter;
    const opened = new Promise((r) => { waiter = r; s.dialogWaiters.push(r); });
    const sent = Promise.all(['mousePressed', 'mouseReleased'].map((type) =>
      s.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })));
    sent.catch(() => {});
    const r = await Promise.race([sent.then(() => ({})), opened.then((dialog) => ({ dialog }))]);
    s.dialogWaiters = s.dialogWaiters.filter((w) => w !== waiter);
    return r;
  };
  // Phase 24: double-click and drag (draw, move), real mouse.
  s.dblclick = async ({ x, y }) => {
    for (const clickCount of [1, 2]) {
      for (const type of ['mousePressed', 'mouseReleased']) await s.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount });
    }
  };
  s.drag = (a, b, { ms = 0, signal } = {}) => s.path([a, b], { ms, signal });
  // Dec 20 2026 (games): one press through several points, spread over ms (0: as fast
  // as the debugger goes). Released in any case, even when the task stops halfway.
  s.path = async (points, { ms = 0, signal } = {}) => {
    const [a] = points;
    const STEP = 14; // moves per segment, as the former drag
    const moves = (points.length - 1) * STEP;
    const t0 = performance.now();
    let last = a;
    await s.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a.x, y: a.y, button: 'none' });
    await s.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: a.x, y: a.y, button: 'left', buttons: 1, clickCount: 1 });
    const release = pressed(s, () => s.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...last, button: 'left', buttons: 0, clickCount: 1 }));
    try {
      for (let k = 1, i = 0; k < points.length; k++) {
        const p = points[k - 1];
        const q = points[k];
        for (let j = 1; j <= STEP; j++, i++) {
          if (signal?.aborted) return;
          last = { x: p.x + ((q.x - p.x) * j) / STEP, y: p.y + ((q.y - p.y) * j) / STEP };
          await s.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...last, button: 'left', buttons: 1 });
          if (ms) await pause(t0 + (ms * (i + 1)) / moves - performance.now(), signal);
        }
      }
    } finally {
      await release().catch(() => {});
    }
  };
  // A press kept ms at one point (long press), then released, even if the task stops.
  s.hold = async ({ x, y }, ms, { signal } = {}) => {
    await s.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
    await s.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    const release = pressed(s, () => s.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 }));
    try {
      await pause(ms, signal);
    } finally {
      await release().catch(() => {});
    }
  };
  // Phase 23: a real mouse that comes to rest (CSS :hover follows), without clicking.
  s.move = async ({ x, y }) => {
    await s.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x - 3, y, button: 'none' });
    await s.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
  };
  // Type like a person: one real keystroke per character (suggestion lists often
  // listen to the keyboard). Long text or text with line breaks: inserted in one
  // block.
  s.type = async (text, { keys = true } = {}) => {
    if (!keys || text.length > 80 || /[\n\r\t]/.test(text)) return s.send('Input.insertText', { text });
    for (const ch of text) {
      await s.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch });
      await s.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
    }
  };
  // One real keystroke, or a combination (press): see keySpec in lines.js.
  // holdMs (Dec 20 2026): the key stays down that long, then comes up, even if the task stops.
  s.key = async (name, { holdMs = 0, signal } = {}) => {
    const k = keySpec(name);
    if (!k) throw new MokalError('key_unknown', t('worker.keyUnknown', { key: String(name) }));
    const { key, code, keyCode: vk, text, bits: modifiers } = k;
    await s.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers, ...(text ? { text, unmodifiedText: text } : {}) });
    const release = pressed(s, () => s.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers }));
    try {
      if (holdMs) await pause(holdMs, signal);
    } finally {
      await release().catch((e) => { if (!holdMs) throw e; });
    }
  };
  // tap: keys and waits in order, on Mokal's own clock (not the model's writing speed).
  s.tap = async (steps, { signal } = {}) => {
    for (const st of steps) {
      if (signal?.aborted) return;
      if (st.key) await s.key(st.key);
      else await pause(st.wait, signal);
    }
  };
  return s;
}

export async function driveSession(tabId) {
  const s = sessions.get(tabId);
  if (s && !s.closed) return s;
  return open(tabId);
}

export async function endDrive(tabId) {
  await sessions.get(tabId)?.close();
}

export const isAttached = (tabId) => !!sessions.get(tabId) && !sessions.get(tabId).closed;

// On worker startup: no session left behind by a previous worker (killed
// mid-task). Only our own sessions detach; the others refuse.
export async function detachLeftovers() {
  if (!available()) return 0;
  const targets = await chrome.debugger.getTargets().catch(() => []);
  let n = 0;
  for (const t of targets) {
    if (!t.attached || t.tabId === undefined || sessions.has(t.tabId)) continue;
    try {
      await chrome.debugger.detach({ tabId: t.tabId });
      n++;
    } catch { /* not ours */ }
  }
  return n;
}
