// Capture of the visible page, without the debugger.
//
// Main path: chrome.tabCapture. The stream is read in the offscreen document,
// the latest frame is always kept, and JPEG encoding happens in a worker
// (in the offscreen document itself, Chrome throttles it to about 1 s).
// Measured: 19 ms per frame, a visible change 26 ms later; ~0.5 s at startup.
// Requirement: the extension has been invoked on the tab (icon or shortcut).
//
// Fallback: captureVisibleTab (about 400 ms, at most 2 calls per second, activeTab).
// Everything has a timeout: a capture never blocks the task.

import { MokalError, withDeadline } from './errors.js';
import { t, getLang } from './i18n.js';
import { check, inScope } from './scope.js';

const START_DEADLINE_MS = 3000;
const SNAPSHOT_DEADLINE_MS = 1000;
const ULTRA_DEADLINE_MS = 4000;
const VISIBLE_DEADLINE_MS = 2000;
const VISIBLE_MIN_INTERVAL_MS = 520; // Chrome limit: 2 per second
// Phase 22: frames scaled down to 1024 px wide (tokens: about 870 instead of 1,370).
export const MAX_W = 1024;

const toOffscreen = (cmd, extra = {}) => chrome.runtime.sendMessage({ target: 'offscreen', cmd, ...extra });

export async function ensureOffscreen() {
  const open = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (open.length) return;
  await chrome.offscreen.createDocument({
    url: 'offscreen/offscreen.html',
    // AUDIO_PLAYBACK: a tab that is listened to is still heard by you (offscreen/senses.js).
    // Measured in phase 0: with USER_MEDIA, the document is not closed after 30 s.
    reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
    justification: 'Read the image of the current page, and the microphone while you dictate or while Live listens.',
  });
}

// "Ultra thrifty": the image composer made ready while you write, on made-up pages (no image taken).
export async function warmComposer() {
  await ensureOffscreen();
  await toOffscreen('warm-composer');
}

let streamTab = null;
let streamEar = null; // phase 26: audio of the captured tab (ear) or not
let streamFps = null; // frames per second requested from the stream ("fps" setting)
let streamMax = null; // phase 25: size requested from the stream (Economy: already scaled down by Chrome)

// The tab whose stream is open, or null.
export const streamTabId = () => streamTab;

export async function startStream(tabId, { maxW = MAX_W, fps = 30, ear = null } = {}) {
  if (testHooks.noStream) throw new MokalError('capture_not_allowed', t('worker.captureTestUnavailable'));
  if (streamTab === tabId && streamMax === maxW && streamFps === fps && !!streamEar === !!ear) return { ok: true, deja: true };
  await check(tabId); // never a stream of a tab out of Mokal's scope
  await stopStream();
  let streamId;
  try {
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
  } catch (e) {
    throw new MokalError('capture_not_allowed', t('worker.captureNotAllowed', { message: e.message }));
  }
  await ensureOffscreen();
  let r;
  try {
    r = await withDeadline(toOffscreen('capture-start', { streamId, maxW, fps, audio: !!ear, ear, uiLang: getLang() }), START_DEADLINE_MS,
      'capture_no_response', t('worker.captureNoImageS', { s: START_DEADLINE_MS / 1000 }));
  } catch (e) {
    await toOffscreen('capture-stop').catch(() => {});
    throw e;
  }
  if (!r?.ok) {
    await toOffscreen('capture-stop').catch(() => {}); // never an orphan stream
    throw new MokalError(r?.code ?? 'capture_failed', r?.message ?? t('worker.captureFailed'));
  }
  streamTab = tabId;
  streamMax = maxW;
  streamFps = fps;
  streamEar = ear;
  return r;
}

// freshAfter: moment the overlay was hidden; the returned frame is the last one
// received at least 150 ms later (the stream lags behind the display).
// Phase 22: maxW (downscaling), secrets (blacked-out rectangles), compare ('reset': new
// reference; 'sent': compare with the last frame sent; null: frame only).
// Dec 22 2026: ultra ({ w: tab width }: "Ultra thrifty" image), closeup (area of the page at its
// real size). Composing takes longer than a reduction, above all on a slow computer.
export async function snapshot({ freshAfter = 0, maxW = MAX_W, secrets = null, compare = null, zone = null, grid = false, crop = null, space = null, ultra = null, closeup = null } = {}) {
  if (streamTab === null) throw new MokalError('capture_inactive', t('worker.captureInactive'));
  const r = await withDeadline(toOffscreen('capture-snapshot', { freshAfter, maxW, secrets, compare, zone, grid, crop, space, ultra, closeup, uiLang: getLang() }), ultra ? ULTRA_DEADLINE_MS : SNAPSHOT_DEADLINE_MS,
    'capture_no_response', t('worker.captureNoImageMs', { ms: ultra ? ULTRA_DEADLINE_MS : SNAPSHOT_DEADLINE_MS }));
  if (!r?.ok) throw new MokalError(r?.code ?? 'capture_failed', r?.message ?? t('worker.captureFailed'));
  return r; // { ok, kind, dataUrl?, box?, width, height, ageMs, via: 'tabCapture' }
}

// Phase 22 (I7): wait for the page to settle (stream open), 1.2 s at most.
export async function settleStream({ quietMs = 150, maxMs = 1200 } = {}) {
  if (streamTab === null) return { ok: false, posee: false };
  return withDeadline(toOffscreen('capture-settle', { quietMs, maxMs }), maxMs + 800, 'capture_no_response', t('worker.captureNotSettled')).catch(() => ({ ok: false, posee: false }));
}

// "film": what changed on the stream during ms, in order (offscreen.js, filmFrames).
export async function filmStream({ ms = 3000, maxShots = 8, maxW = MAX_W, secrets = null, freshAfter = 0 } = {}) {
  if (streamTab === null) throw new MokalError('capture_no_stream', t('worker.captureNotSettled'));
  await ensureOffscreen();
  const r = await withDeadline(toOffscreen('capture-film', { ms, maxShots, maxW, secrets, freshAfter }), ms + 4000, 'capture_no_response', t('worker.captureNotSettled'));
  if (!r?.ok) throw new MokalError(r?.code ?? 'capture_failed', r?.message ?? t('worker.capturePrepareFailed'));
  return r;
}

// Fallback: capturing the visible page goes through the same preparation.
export async function processVisible(shot, { maxW = MAX_W, secrets = null, compare = null, zone = null, grid = false, crop = null, space = null, ultra = null, closeup = null } = {}) {
  await ensureOffscreen();
  const r = await withDeadline(toOffscreen('image-process', { dataUrl: shot.dataUrl, maxW, secrets, compare, zone, grid, crop, space, ultra, closeup }), ultra ? ULTRA_DEADLINE_MS : SNAPSHOT_DEADLINE_MS * 2,
    'capture_no_response', t('worker.captureNotPrepared'));
  if (!r?.ok) throw new MokalError(r?.code ?? 'capture_failed', r?.message ?? t('worker.capturePrepareFailed'));
  return { ...r, via: shot.via };
}

// New view: the next frame is a full reference.
export const resetVision = () => toOffscreen('vision-reset').catch(() => {});

// Tests (phase 22): force the fallback, as on a tab where Mokal was not invoked.
export const testHooks = { noStream: false };
// Tab currently being captured (null: no capture, Chrome's indicator off).
export const streamingTab = () => streamTab;

export async function stopStream() {
  if (streamTab === null) return;
  streamTab = null;
  await toOffscreen('capture-stop').catch(() => {});
}

// Fallback without a stream: a queue enforces the minimum interval between two calls.
let lastVisible = 0;
let queue = Promise.resolve();
export function captureVisible(windowId, { quality = 70 } = {}) {
  const run = async () => {
    const wait = lastVisible + VISIBLE_MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastVisible = Date.now();
    try {
      // The tab on screen in that window, which the picture shows: in Mokal's scope only.
      const [shown] = await chrome.tabs.query(windowId == null ? { active: true, lastFocusedWindow: true } : { active: true, windowId }).catch(() => []);
      if (!shown || !(await inScope(shown.id))) return { ok: false, code: 'out_of_scope', message: t('worker.outOfScope') };
      const dataUrl = await withDeadline(
        chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality }),
        VISIBLE_DEADLINE_MS, 'capture_no_response', t('worker.captureVisibleNoResponse', { s: VISIBLE_DEADLINE_MS / 1000 }));
      return { ok: true, dataUrl, via: 'captureVisibleTab' };
    } catch (e) {
      if (e instanceof MokalError) throw e;
      throw new MokalError('capture_not_allowed', t('worker.captureVisibleNotAllowed', { message: e.message }));
    }
  };
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}
