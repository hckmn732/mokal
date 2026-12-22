// Mokal's offscreen document: reads the chrome.tabCapture stream and keeps the
// last image; JPEG encoding happens in a worker (see lib/capture.js).
// It also holds the mic (mic.js) and, in Live mode, the real-time connection.

import { micStart, micStop, workerBoot, micStatus } from './mic.js';
import { liveStart, liveStop, liveStatus, liveBusy, livePush, isRunning as realtimeRunning } from './live.js';
import { geminiStart, geminiStop, geminiStatus, geminiBusy, geminiFrame, geminiRunning } from './live-gemini.js';
import { earStart, earStop, earStatus, gateTick, gateReset, reflexStart, reflexStop, reflexTick, reflexOn } from './senses.js';
import { t, setLang } from '../lib/i18n.js';
import { changeRegions, regionToPixels } from '../lib/vision.js';

const CLEAN_MS = 150;
let stream = null;
let latest = null; // { frame: VideoFrame, at }
let reading = false;
let worker = null;
let nextId = 0;
const waiters = new Map();

const fail = (code, message) => ({ ok: false, code, message });

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m?.target !== 'offscreen') return;
  // Only the worker (or an extension page) controls the capture: never a script
  // injected into a page, even though it shares the extension's ID (audit S-7).
  if (sender.id !== chrome.runtime.id || sender.tab) return;
  const handlers = {
    'capture-start': start, 'capture-snapshot': snap, 'capture-stop': stop,
    'capture-settle': settleFrames, 'capture-film': filmFrames, 'image-process': processImage, 'vision-reset': async () => work({ op: 'reset' }), 'warm-composer': async () => work({ op: 'warm-composer' }),
    'mic-start': micStart, 'mic-stop': micStop, 'mic-status': async () => micStatus(), 'worker-boot': async () => workerBoot(),
    // Live: OpenAI Realtime protocol (OpenAI, Fish) or Gemini Live Duplex (WebRTC).
    'live-start': async (m) => (realtimeRunning() || geminiRunning() ? { ok: false, code: 'live_running', message: t('voice.liveRunning') }
      : m.adapter === 'gemini' ? geminiStart(m) : liveStart(m)),
    'live-stop': async (m) => (geminiRunning() ? geminiStop(m) : liveStop(m)),
    'live-status': async () => (geminiRunning() ? geminiStatus() : liveStatus()),
    'live-busy': async (m) => (geminiRunning() ? geminiBusy(m) : liveBusy(m)),
    'live-push': async (m) => livePush(m),
    'live-frame': async (m) => geminiFrame(m),
    // Phase 26 (POC): senses (ear, screen gate) and reflexes.
    'senses-status': async () => ({ ok: true, ear: earStatus(), gate: senses, reflex: reflexOn() }),
    // Reflex: besides new images, the last image is re-examined every
    // 100 ms (still page: Chrome sends nothing, a missed target would otherwise wait).
    'reflex-start': async (m) => { const res = reflexStart(m); clearInterval(rescan); rescan = setInterval(() => { if (!reflexOn()) { clearInterval(rescan); return; } if (latest && Date.now() - latest.at > 100) { const c = latest.frame.clone(); reflexTick(c, latest.at).catch(() => {}).finally(() => c.close()); } }, 100); return res; }, 'reflex-stop': async () => ({ ok: true, ...reflexStop() }),
  };
  const h = handlers[m.cmd];
  if (!h) return;
  // No chrome.i18n nor settings here: the worker sends its interface language.
  if (m.uiLang) setLang(m.uiLang);
  h(m).then(reply, (e) => reply(fail('capture_failed', t('voice.errorNameMessage', { name: String(e.name), message: String(e.message) }))));
  return true;
});

// Stream frames per second ("fps" setting, 5 to 120): what Mokal receives from Chrome,
// not what goes to the brain (one image per turn at most).
let fps = 30;
// Phase 26: senses on (screen gate on every image, ear if audio).
let senses = false;
let rescan = 0;
async function start({ streamId, maxW = 1024, fps: want = 30, audio = false, ear = null }) {
  await stop();
  senses = !!ear;
  gateReset();
  fps = [5, 15, 30, 60, 120].includes(want) ? want : 30;
  // Phase 25: in "Economy" (maxW ≤ 640), Chrome delivers already reduced images:
  // fewer pixels to copy and reduce at each preparation.
  // Page proportions kept (no black bars): measured in phase 25, Chrome
  // keeps them only if the requested minimum is square (2 × 2) and the maximum is not;
  // otherwise it delivers a fixed size and adds bars (offset clicks, wasted tokens).
  // "Ultra thrifty" (maxW 2560) enlarges the small texts of the page: it needs all its pixels.
  const [maxWidth, maxHeight] = maxW <= 640 ? [640, 800] : maxW <= 1280 ? [1280, 800] : [2560, 1600];
  const box = { minWidth: 2, minHeight: 2, maxWidth, maxHeight };
  if (maxW > 1280) work({ op: 'warm-composer' });
  stream = await navigator.mediaDevices.getUserMedia({
    audio: audio ? { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } } : false,
    video: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId, ...box, maxFrameRate: fps } },
  });
  const track = stream.getVideoTracks()[0];
  const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
  reading = true;
  (async () => {
    while (reading) {
      const { value, done } = await reader.read();
      if (done) break;
      latest?.frame.close();
      latest = { frame: value, at: Date.now() };
      if (reflexOn()) { const c = value.clone(); reflexTick(c, latest.at).catch(() => {}).finally(() => c.close()); }
      if (senses) { const c = value.clone(); gateTick(c).finally(() => c.close()); }
    }
  })();
  const atrack = stream.getAudioTracks()[0];
  if (atrack && ear) await earStart(atrack, ear);
  // Phase 25 (measured): Chrome sometimes sends no image as long as the page doesn't
  // move, especially on the 2nd start of a session. We wait briefly (an image usually
  // arrives less than 0.1 s after opening), request an image by
  // re-applying the track settings, and otherwise the stream stays open without an image:
  // the fallback capture provides the current image, the stream takes over as soon as the
  // page moves (instead of 1.2 s of waiting and then a closed stream).
  const waitFrame = async (ms) => { const t0 = performance.now(); while (!latest && performance.now() - t0 < ms) await new Promise((r) => setTimeout(r, 5)); };
  await waitFrame(150);
  if (!latest) {
    await track.applyConstraints({ frameRate: { max: fps } }).catch(() => {});
    await waitFrame(150);
  }
  if (!latest) { warmWorker(maxW); return { ok: true, pending: true }; }
  await work({ op: 'prepare', frame: latest.frame.clone(), maxW }); // starts the worker: the first real image will be as fast as the following ones
  return { ok: true, width: latest.frame.displayWidth, height: latest.frame.displayHeight };
}

// Starts the worker without a stream image (small empty image): the first real image
// will be as fast as the following ones.
function warmWorker(maxW) {
  const c = new OffscreenCanvas(8, 8);
  c.convertToBlob({ type: 'image/png' }).then((blob) => work({ op: 'prepare', blob, maxW })).catch(() => {});
}

// The worker prepares the images (see encoder.js): reduction, secret fields
// blacked out, comparison with the last image sent (phase 22).
function work(msg) {
  if (!worker) {
    worker = new Worker('encoder.js', { type: 'module' });
    worker.onmessage = ({ data }) => {
      waiters.get(data.id)?.(data);
      waiters.delete(data.id);
    };
  }
  const id = ++nextId;
  return new Promise((resolve) => {
    waiters.set(id, resolve);
    worker.postMessage({ id, ...msg }, msg.frame ? [msg.frame] : msg.frames ?? []);
  });
}

async function snap({ freshAfter = 0, maxW = 1024, secrets = null, compare = null, zone = null, grid = false, crop = null, space = null, ultra = null, closeup = null } = {}) {
  const t0 = performance.now();
  // The stream lags ~30 to 100 ms behind the display: an image received just after
  // the overlay is hidden may still show it. We take the last image received
  // at least CLEAN_MS after (still page: the one from the hiding, arrived meanwhile).
  // At a low frame rate, images arrive less often: the wait covers at least one
  // interval between two images (otherwise the hidden overlay could still be seen).
  if (freshAfter) {
    const clean = Math.max(CLEAN_MS, 1000 / fps + 60);
    while (Date.now() < freshAfter + clean && performance.now() - t0 < clean + 250) await new Promise((r) => setTimeout(r, 5));
  }
  if (!latest) return fail('capture_no_image', t('voice.streamNoImage'));
  const { frame, at } = latest;
  const r = await work({ op: 'prepare', frame: frame.clone(), maxW, secrets, compare, zone, grid, crop, space, ultra, closeup });
  if (!r.ok) return fail('capture_failed', r.message);
  return { ...r, ok: true, ageMs: Date.now() - at, at, via: 'tabCapture' };
}

async function stop() {
  reading = false;
  earStop();
  reflexStop();
  senses = false;
  latest?.frame.close();
  latest = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  return { ok: true };
}

// Phase 22 (I7): wait for the page to settle after an action, on the stream
// already open: two identical successive images during quietMs, maxMs at most.
async function settleFrames({ quietMs = 150, maxMs = 1200 } = {}) {
  // A still stream may stop delivering images: with no different image during
  // quietMs, the page is settled.
  const t0 = performance.now();
  let lastDiff = t0;
  let seen = null;
  while (performance.now() - t0 < maxMs) {
    if (latest && latest !== seen) {
      seen = latest;
      const r = await work({ op: 'still', frame: latest.frame.clone() });
      if (!r.ok || !r.same) lastDiff = performance.now();
    }
    if (performance.now() - lastDiff >= quietMs) return { ok: true, posee: true, ms: Math.round(performance.now() - t0) };
    await new Promise((res) => setTimeout(res, 40));
  }
  return { ok: true, posee: false, ms: Math.round(performance.now() - t0) };
}

// "film" (Dec 19 2026): during ms, every new stream image is reduced to a small luminance
// grid and compared with the previous one; what lit up or went off is kept, in order, with
// its time. Up to maxShots frames where something lit up are kept for one contact sheet.
// The brain then knows the order of a sequence that blinks between two pictures.
async function filmFrames({ ms = 3000, maxShots = 8, maxW = 1024, secrets = null, freshAfter = 0 } = {}) {
  // Mokal's overlay and pill were just hidden: the reference is the first image without them.
  if (freshAfter) {
    const t1 = performance.now();
    const clean = Math.max(CLEAN_MS, 1000 / fps + 60);
    while (performance.now() - t1 < clean + 250 && !(latest && latest.at >= freshAfter + clean)) await new Promise((r) => setTimeout(r, 5));
  }
  if (!latest) return fail('capture_no_image', t('voice.streamNoImage'));
  const t0 = performance.now();
  const t0Wall = Date.now(); // the page's own changes are timed on the wall clock (filmShot)
  const first = await work({ op: 'grid', frame: latest.frame.clone() });
  if (!first.ok) return fail('capture_failed', first.message);
  let prev = first.grid;
  let seen = latest;
  const W = Math.min(maxW, first.w);
  const H = Math.round((first.h * W) / first.w);
  const events = [];
  const shots = [];
  let images = 1;
  try {
    while (performance.now() - t0 < ms) {
      if (latest && latest !== seen) {
        seen = latest;
        const at = performance.now() - t0;
        // Both copies now: the reading loop closes this frame as soon as a newer one comes.
        const forGrid = seen.frame.clone();
        let spare = shots.length < maxShots ? seen.frame.clone() : null;
        const g = await work({ op: 'grid', frame: forGrid });
        images++;
        if (g.ok) {
          const regions = changeRegions(prev, g.grid, 64, 40).map((r) => ({ ...regionToPixels(r, W, H, 64, 40), sign: r.sign, cells: r.cells }));
          prev = g.grid;
          if (regions.length) {
            events.push({ at: Math.round(at), regions });
            if (spare && regions.some((r) => r.sign > 0)) { shots.push({ frame: spare, at: Math.round(at), boxes: regions.filter((r) => r.sign > 0) }); spare = null; }
          }
        }
        spare?.close();
      }
      await new Promise((res) => setTimeout(res, Math.max(4, Math.round(500 / fps))));
    }
    let strip = null;
    if (shots.length) {
      const r = await work({ op: 'strip', frames: shots.map((x) => x.frame), boxes: shots.map((x) => x.boxes), labels: shots.map((x, i) => `${i + 1} · ${(x.at / 1000).toFixed(2)} s`), maxW, secrets });
      shots.length = 0; // frames transferred to the worker (it closes them)
      if (r.ok) strip = { dataUrl: r.dataUrl, width: r.width, height: r.height };
    }
    return { ok: true, ms: Math.round(performance.now() - t0), t0Wall, images, width: W, height: H, events, strip };
  } finally {
    for (const x of shots) x.frame.close();
  }
}

// Fallback (capture of the visible page): same preparation as stream images.
async function processImage({ dataUrl, maxW = 1024, secrets = null, compare = null, zone = null, grid = false, crop = null, space = null, ultra = null, closeup = null }) {
  const blob = await (await fetch(dataUrl)).blob();
  const r = await work({ op: 'prepare', blob, maxW, secrets, compare, zone, grid, crop, space, ultra, closeup });
  return r.ok ? r : fail('capture_failed', r.message);
}
