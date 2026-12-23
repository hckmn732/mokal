// Task vision: the page image (look, zoom), the vision-on mode that attaches an
// automatic image to every turn, the Capture mode list, and what Mokal shows of
// its reading in the page.

import * as overlay from '../overlay.js';
import { guard } from '../guards.js';
import { sleep } from '../util.js';
import { settlePage } from '../settle.js';
import { observe, getLastObservation } from '../observe.js';
import { formatCompact } from '../observation.js';
import { startStream, streamTabId, snapshot, stopStream, captureVisible, settleStream, processVisible, resetVision, filmStream } from '../capture.js';
import { originOf } from '../target.js';
import { sensitivity } from '../gate.js';
import { getSettings } from '../settings.js';
import { sensesOn } from '../senses.js';
import { STOPS_REST } from '../lines.js';
import { isAttached, driveSession } from '../drive.js';
import { run, dispatch, state } from './core.js';
import { injectFiles } from '../page-text.js';
import { t } from '../i18n.js';
import { scopedExec, inScope } from '../scope.js';
import { pagePoint, pageRect, viewPoint, viewRect, pageHeight } from '../view-map.js';

// Settings of the task being started (image size, markers, grid, fps, listening).
export function configureVision(settings) {
  imageSpace = null; // coordinates are valid for an image of this task
  closeup = null;
  touched = false;
  litAreas = null;
  drawnOn = null;
  annotatedTab = null;
  streamRefused = null;
  imageMode = IMAGE_MODES[settings.image] ?? IMAGE_MODES.standard;
  // Coordinate grid on the images the brain receives (never shown to you). None on the small ones:
  // it would cover their texts.
  showGrid = !imageMode.ultra;
  streamFps = settings.fps ?? 30;
  // Listening: its own setting, off by default (A3); the view no longer turns it on.
  streamEarCfg = settings.ecoute ? { lang: settings.voice?.lang?.split('-')[0] ?? 'fr', transcribe: true } : null;
}

// Options of the tab stream for the current task.
export const streamOptions = () => ({ maxW: imageMode.maxW, fps: streamFps, ear: streamEarCfg });

// `watch` without listening in the settings: the ear turns on for this task.
export function ensureEar(settings) {
  streamEarCfg ??= { lang: settings.voice?.lang?.split('-')[0] ?? 'fr', transcribe: true };
}

// Coordinate frame (clickxy, drag): the size of the last whole image, with its map in
// "Ultra thrifty" (lib/view-map.js turns its points into points of the page).
export const getImageSpace = () => imageSpace;
// An image taken in advance (lib/anticipate-run.js) becomes the task's: its coordinates count.
export function restoreImageSpace(space) { if (space) imageSpace = { ...space }; }

// Who keeps the stream open when vision turns off (reflex in progress).
const holders = new Set();
export const holdStream = (who) => { holders.add(who); };
export const releaseStream = (who) => { holders.delete(who); };

// Image ready for the brain ({ image: { mediaType, data } }), or null.
export const imagePart = (img) => {
  const m = /^data:([^;]+);base64,(.*)$/.exec(img?.dataUrl ?? '');
  return m ? { image: { mediaType: m[1], data: m[2] } } : null;
};

// Kinds of secret fields in the last reading (password, card, code).
export const secretKinds = (lo) => (lo?.obs.items ?? []).map((i) => i.secretKind).filter(Boolean);

// Mokal drew an annotation on this tab in this task: its images show them, so that the brain checks
// their place. Otherwise an image is the page alone.
let annotatedTab = null;
export const noteAnnotated = (tabId) => { annotatedTab = tabId; };
const hideOverlay = (tabId) => overlay.hide(tabId, { annotations: annotatedTab === tabId });

let lastImage = null;
export const getLastImage = () => lastImage;
// Size of the page's whole image (coordinate frame).
let imageSpace = null;
// Phase 25: size of the current task's images ("Image size" setting).
//   standard: 1024 px, area alone under 30% (12 px margin);
//   econome:  640 px, area alone under 50% (6 px margin);
//   ultra (Dec 22 2026): 200 tokens at most, small texts drawn larger than their surroundings,
//     never an area alone; captured at the page's full resolution (quality 92).
const IMAGE_MODES = {
  standard: { id: 'standard', maxW: 1024, zone: { zoneMax: 0.3, pad: 12 }, quality: 70 },
  econome: { id: 'econome', maxW: 640, zone: { zoneMax: 0.5, pad: 6 }, quality: 70 },
  ultra: { id: 'ultra', maxW: 2560, zone: { zoneMax: 0, pad: 0 }, quality: 92, ultra: true },
};
let imageMode = IMAGE_MODES.standard;
// #N markers in the page during reading ("reperes" setting); when off, only
// personal fields stay flagged.
let showGrid = false; // coordinate grid on the images
// Frames per second of the tab stream ("fps" setting).
let streamFps = 30;
// Phase 26: listening (ear + screen gate + page reading).
let streamEarCfg = null;
// The latest close-up of the page (zoom, or the check of a click) in "Ultra thrifty": aim takes
// its coordinates in it. asked: the point of the whole image it was made for.
let closeup = null;
export const getCloseup = () => closeup;
export const dropCloseup = () => { closeup = null; };
// Something was done on the page since its last image: a close-up made before no longer shows it,
// and the places of the reading may have moved.
let touched = false;
export const pageTouched = () => { closeup = null; touched = true; };
// Wide places that lit up in the last film ({ tabId, rects }, in page widths): a click in one of
// them is right wherever it lands.
let litAreas = null;
const LIT_PX = 60;
// Tokens of an image at Claude: estimate for the report (width × height ÷ 750); exact count of
// its 28-pixel squares in "Ultra thrifty", which is built on them.
const imageTokens = (w, h) => (!w || !h ? 0 : imageMode.ultra ? Math.ceil(w / 28) * Math.ceil(h / 28) : Math.ceil((w * h) / 750));
// An image sent to the brain: counted in the gauge and recorded for the log.
export function noteImage(res) {
  const zone = res.kind === 'zone';
  const w = zone ? res.box?.w : res.width;
  const h = zone ? res.box?.h : res.height;
  const tokens = imageTokens(w, h);
  dispatch({ type: 'usage.add', images: tokens });
  dispatch({ type: 'image.add', kind: res.kind ?? 'full', w, h, page: `${res.width}×${res.height}`, tokens, prepMs: res.prepMs ?? null, via: res.via, taille: imageMode.id, ms: res.ms != null ? Math.round(res.ms) : null, repli: res.repli ?? null });
}
// Mokal's overlay is never in the image: hidden during the capture.
// Measured (phase 5): right after it starts, the tabCapture stream does not deliver
// the image with the overlay hidden; so we hide it BEFORE starting the stream (its first
// images are then free of the overlay). Stream already open: we wait for an image received
// long enough after hiding (offscreen.js).
// Time of each wait for a look (task log, and test bench via getObsLaps).
let obsLaps = null;
export const getObsLaps = () => obsLaps;
export const resetObsLaps = () => { obsLaps = []; };
// Each wait is also counted in the task log ("Attentes de l'horloge Observer"),
// except the totals (already broken down). Values are text keys (lib/i18n).
const WAIT_LABELS = {
  'look.calque_masque': 'task.waitHideOverlay', 'look.flux_ouverture': 'task.waitOpenStream', 'look.flux_pose': 'task.waitStreamSettled', 'look.page_calme': 'task.waitPageCalm',
  'look.flux_image': 'task.waitStreamImage', 'look.lente_attente300': 'task.waitSlowPause', 'look.lente_capture': 'task.waitSlowCapture', 'look.debug_capture': 'task.waitDebuggerShot',
  'look.lente_preparation': 'task.waitSlowPrepare', 'look.calque_remis': 'task.waitRestoreOverlay', 'observe.page_posee': 'task.waitPageSettled',
  'observe.lecture': 'task.waitReadPage', 'observe.relectures': 'task.waitRereadPage', 'liste.lecture': 'task.waitElementList',
};
export const lap = (what, since) => {
  const ms = Math.round(performance.now() - since);
  obsLaps?.push([what, ms]);
  if (WAIT_LABELS[what]) dispatch({ type: 'wait.add', what: t(WAIT_LABELS[what]), ms });
  return performance.now();
};
// Stream refused by Chrome on this tab (no click on the icon): we no longer request it
// during the task (retried on an icon click, or on the next task).
let streamRefused = null;
// A tab whose screen never settled at the last image (animation, game): the next images
// wait 300 ms at most, or they would keep missing what blinks.
let movingTab = null;
export const keepsMoving = (tabId) => movingTab === tabId;
// After an action whose effect Mokal already saw in the page (navigation, page changed), the
// image only waits for the end of an animation: 400 ms at most instead of 1.2 s.
export const REACTED_SETTLE_MS = 400;
// For the bench: whether the page was calm at the last short wait (calme | agitee | delai).
let lastPageCalm = null;
export const pageCalmAtLastLook = () => lastPageCalm;
export const resetPageCalm = () => { lastPageCalm = null; };
export const retryStream = () => { streamRefused = null; };

// The page a shape was drawn on by hand in this task: its images keep one scale both ways.
let drawnOn = null;
const pageKey = (tabId) => `${tabId} ${getLastObservation()?.obs.origin ?? ''}`;
// What a capture needs for an "Ultra thrifty" image: the width of the tab, whatever the density of
// the screen. fail: the bench makes the composer fail.
const ultraOptions = (tab) => (imageMode.ultra ? { ultra: { w: tab?.width ?? 0, even: !!tab && drawnOn === pageKey(tab.id), fail: globalThis.__mokalUltraFails === true } } : {});

export async function look(target, { compare = 'reset', settle = false, whole = false } = {}) {
  const t0 = performance.now();
  let tl = t0;
  let shot;
  let firstError;
  let moving = false;
  // Phase 22 (I5): visible secret fields are blacked out on the image before
  // it is sent. If their positions are unreadable: no image (we say so).
  // "secrets blacked out" guardrail off: nothing is blacked out.
  const sec = guard('noircirSecrets') ? await secretRects(target.tabId) : { ok: true, data: null };
  if (!sec.ok) return { ok: false, code: sec.code, message: sec.message };
  // The map of the last image is lost (another tab, a film before any image): a whole one.
  if (imageMode.ultra && imageSpace?.tabId !== target.tabId) compare = 'reset';
  if (compare === 'reset') await resetVision();
  const tab = await chrome.tabs.get(target.tabId).catch(() => null);
  // whole: never a "changed area" alone (Capture mode), the model keeps the overall view.
  const prep = { secrets: sec.data, compare, maxW: imageMode.maxW, zone: whole ? { ...imageMode.zone, zoneMax: 0 } : imageMode.zone, grid: showGrid, ...ultraOptions(tab) };
  const quality = imageMode.quality;
  const nMasked = sec.data?.rects.length ?? 0;
  const cleanAfter = await hideOverlay(target.tabId);
  tl = lap('look.calque_masque', tl);
  // Lot 2: the task's tab may be hidden; your screen is never switched for a picture.
  const shown = tab?.active === true;
  try {
    let fresh = false;
    if (streamRefused === target.tabId) firstError = { code: 'capture_not_allowed', message: t('task.streamRefused') };
    // Opening Chrome's tab stream brings that tab to the front (measured, Dec 20 2026): on a
    // hidden tab, the stream is only used if it is already open; otherwise the photo below.
    else if (!shown && streamTabId() !== target.tabId) firstError = { code: 'image_hidden_tab', message: t('task.noImageHiddenTab') };
    else if (!shown) fresh = false;
    else {
      try {
        fresh = !(await startStream(target.tabId, { maxW: imageMode.maxW, fps: streamFps, ear: streamEarCfg })).deja;
      } catch (e) {
        firstError = e;
        if (e.code === 'capture_not_allowed') streamRefused = target.tabId;
      }
    }
    tl = lap('look.flux_ouverture', tl);
    if (!firstError) {
      try {
        // Phase 22 (I7): after an action, the image waits for the page to settle.
        if (settle && !fresh) {
          // settle: true waits up to 1.2 s; a number caps it (the action's change was already
          // seen in the page, only its animation is left); a page that never settles: 300 ms.
          // The short cap only holds once the page has stopped changing (200 ms without a DOM
          // change, checked for 400 ms at most): content still arriving (slow server, list being
          // filled) keeps the full 1.2 s, so the image shows the result, not the loading state.
          let cap = typeof settle === 'number' ? settle : null;
          if (cap !== null && movingTab !== target.tabId) {
            const pg = await settlePage(target.tabId, { maxMs: REACTED_SETTLE_MS, quietMs: 200 });
            lastPageCalm = pg.etat;
            if (pg.etat !== 'calme') {
              // Still changing: wait for the page (not only the screen, which may look still while
              // a few characters change) up to the usual 1.2 s in all.
              const more = await settlePage(target.tabId, { maxMs: Math.max(0, 1200 - pg.ms), quietMs: 200 });
              cap = Math.max(150, 1200 - pg.ms - more.ms);
            }
            tl = lap('look.page_calme', tl);
          }
          const st = await settleStream(movingTab === target.tabId ? { maxMs: 300 } : cap !== null ? { maxMs: cap } : {});
          moving = st?.ok === true && st.posee === false;
          movingTab = moving ? target.tabId : null;
          tl = lap('look.flux_pose', tl);
        }
        shot = await snapshot(fresh ? prep : { freshAfter: cleanAfter, ...prep });
        tl = lap('look.flux_image', tl);
      } catch (e) {
        firstError = e;
      }
    }
    if (!shot && !shown) {
      // Hidden tab (A2): never captureVisibleTab. The debugger's photo in Drive (attached
      // for it if needed: the task acts in Drive anyway); otherwise no image, and the brain
      // carries on in text.
      try {
        if (!isAttached(target.tabId) && state.task?.mode !== 'drive') throw new Error('no drive');
        const s = await driveSession(target.tabId);
        const { data } = await s.send('Page.captureScreenshot', { format: 'jpeg', quality });
        tl = lap('look.debug_capture', tl);
        shot = await processVisible({ dataUrl: `data:image/jpeg;base64,${data}`, via: 'debugger' }, prep);
        tl = lap('look.lente_preparation', tl);
      } catch {
        return { ok: false, code: 'image_hidden_tab', message: t('task.noImageHiddenTab') };
      }
    }
    // Stream refused on a tab shown (Mokal not called on it with the icon or a shortcut), in
    // Drive: the debugger's photo (measured Dec 20 2026: 41 to 54 ms, no limit, no call of Mokal
    // needed) instead of captureVisibleTab (2 per second at most: 520 ms between two, plus a fixed
    // 300 ms wait). After an action, the page-calm check replaces the fixed wait.
    if (!shot && shown && (isAttached(target.tabId) || state.task?.mode === 'drive')) {
      try {
        if (settle) {
          const reacted = typeof settle === 'number';
          const pg = await settlePage(target.tabId, { maxMs: reacted ? REACTED_SETTLE_MS : 1200, quietMs: 200 });
          lastPageCalm = pg.etat;
          // Still changing after the short wait: up to the usual 1.2 s in all (as with the stream).
          if (reacted && pg.etat !== 'calme') await settlePage(target.tabId, { maxMs: Math.max(0, 1200 - pg.ms), quietMs: 200 });
          tl = lap('look.page_calme', tl);
        }
        const s = await driveSession(target.tabId);
        const { data } = await s.send('Page.captureScreenshot', { format: 'jpeg', quality });
        tl = lap('look.debug_capture', tl);
        shot = await processVisible({ dataUrl: `data:image/jpeg;base64,${data}`, via: 'debugger' }, prep);
        tl = lap('look.lente_preparation', tl);
      } catch {
        shot = undefined; // debugger unavailable: captureVisibleTab below
      }
    }
    if (!shot) {
      try {
        if (settle) { await sleep(300); tl = lap('look.lente_attente300', tl); }
        const raw = await captureVisible(target.windowId, { quality });
        tl = lap('look.lente_capture', tl);
        shot = await processVisible(raw, prep);
        tl = lap('look.lente_preparation', tl);
      } catch (e2) {
        return { ok: false, code: e2.code ?? 'capture_failed', message: t('task.cannotSeeImage', { error: (firstError ?? e2).message }) };
      }
    }
  } finally {
    await overlay.show(target.tabId);
    tl = lap('look.calque_remis', tl);
  }
  touched = false;
  // "Ultra thrifty", screen unchanged: the last image and its map still hold.
  if (shot.width && !(imageMode.ultra && shot.kind === 'same')) {
    imageSpace = { tabId: target.tabId, w: shot.width, h: shot.height, ...(shot.map ? { map: shot.map } : {}) };
    closeup = null;
  }
  if (shot.kind === 'same') return { ok: true, kind: 'same', via: shot.via, repli: firstError?.code, width: shot.width, height: shot.height, prepMs: shot.prepMs, prepLap: shot.prepLap, ms: performance.now() - t0, masques: nMasked, message: t('task.screenUnchanged') };
  lastImage = { tabId: target.tabId, dataUrl: shot.dataUrl };
  const octets = Math.round((shot.dataUrl.length - shot.dataUrl.indexOf(',') - 1) * 0.75);
  const ms = performance.now() - t0;
  return {
    ok: true, via: shot.via, repli: firstError?.code, octets, ms, prepMs: shot.prepMs, prepLap: shot.prepLap, kind: shot.kind ?? 'full', box: shot.box, width: shot.width, height: shot.height, masques: nMasked, calqueMasque: cleanAfter > 0, ageImageMs: shot.ageMs, apresMasquageMs: shot.at && cleanAfter ? shot.at - cleanAfter : undefined,
    bouge: moving || undefined,
    message: t('task.tookImage', { via: shot.via, kb: Math.round(octets / 1024), ms: Math.round(ms) }) + (moving ? ` ${t('task.stillMoving')}` : ''),
  };
}

// `film S` (Dec 19 2026): what lit up or went off on the tab's screen for S seconds, in order,
// with each change's centre in the coordinates of a whole image (clickxy), and one contact
// sheet of the frames where something lit up. For a sequence that blinks between two pictures.
export async function filmShot(target, cmd, { images = true } = {}) {
  const sec = guard('noircirSecrets') ? await secretRects(target.tabId) : { ok: true, data: null };
  if (!sec.ok) return { ok: false, code: sec.code, message: sec.message };
  const shown = (await chrome.tabs.get(target.tabId).catch(() => null))?.active === true;
  if (!shown) return { ok: false, code: 'film_hidden_tab', message: t('task.filmHiddenTab') };
  let opened = false;
  try {
    opened = !(await startStream(target.tabId, streamOptions())).deja;
  } catch (e) {
    return { ok: false, code: 'film_no_stream', message: t('task.filmNoStream', { error: e.message }) };
  }
  const cleanAfter = await overlay.hide(target.tabId, { bar: true });
  holdStream('film');
  const dom = await filmDom(target.tabId, 'filmDomStart');
  let r;
  let pageEvents = null;
  try {
    r = await filmStream({ ms: cmd.s * 1000, maxShots: images ? 8 : 0, maxW: imageMode.ultra ? IMAGE_MODES.econome.maxW : imageMode.maxW, secrets: sec.data, freshAfter: cleanAfter });
  } catch (e) {
    return { ok: false, code: e.code ?? 'film_failed', message: t('task.filmFailed', { error: e.message }) };
  } finally {
    if (dom?.ok) pageEvents = await filmDom(target.tabId, 'filmDomStop');
    releaseStream('film');
    if (cleanAfter) await overlay.show(target.tabId);
  }
  // Review S8: the black boxes were measured once, before the film. If a secret field moved or
  // appeared meanwhile (a page that scrolled, a payment step), the contact sheet is dropped.
  if (r.strip && guard('noircirSecrets')) {
    const end = await secretRects(target.tabId);
    const sig = (d) => JSON.stringify((d?.rects ?? []).map((x) => [Math.round(x.x), Math.round(x.y), Math.round(x.w), Math.round(x.h)]));
    if (!end.ok || sig(end.data) !== sig(sec.data)) { r.strip = null; r.stripDropped = true; }
  }
  // Places are given in the coordinates of the image the brain has: in "Ultra thrifty", those of
  // the last one if there is one; otherwise those of a whole image at the film's scale.
  const filmed = { tabId: target.tabId, w: r.width, h: r.height };
  const own = imageSpace?.tabId === target.tabId && imageSpace.map ? imageSpace : null;
  if (!own) imageSpace = filmed;
  const onImage = (g) => {
    if (!own) return g;
    const p = pageRect(filmed, { x: g.cx - g.w / 2, y: g.cy - g.h / 2, w: g.w, h: g.h }, 1);
    const c = viewPoint(own, p.x + p.w / 2, p.y + p.h / 2, 1);
    const v = viewRect(own, p, 1);
    return { cx: Math.round(c.x), cy: Math.round(c.y), w: Math.round(v.w), h: Math.round(v.h) };
  };
  const width = (await chrome.tabs.get(target.tabId).catch(() => null))?.width ?? r.width;
  litAreas = { tabId: target.tabId, rects: r.events.flatMap((ev) => ev.regions).filter((g) => g.sign > 0 && (Math.min(g.w, g.h) * width) / r.width >= LIT_PX)
    .map((g) => pageRect(filmed, { x: g.cx - g.w / 2, y: g.cy - g.h / 2, w: g.w, h: g.h }, 1)) };
  const fmt = (ms) => (ms / 1000).toFixed(2);
  const lines = [];
  for (const ev of r.events) {
    for (const g of ev.regions) {
      const v = onImage(g);
      lines.push(t(g.sign > 0 ? 'task.filmLit' : 'task.filmOff', { s: fmt(ev.at), x: v.cx, y: v.cy, w: v.w, h: v.h }));
      if (lines.length >= 40) break;
    }
    if (lines.length >= 40) break;
  }
  // The page's own changes (read the state when there is one). Every change is a
  // numbered element: the brain clicks #N, the contact sheet is not needed (≈ 900 tokens saved).
  const pageLines = filmPageLines(pageEvents, r, imageSpace);
  const byNumber = pageLines.length > 0 && pageEvents.events.every((e) => e.n !== null);
  if (byNumber && r.strip) r.strip = null;
  const head = t('task.filmHead', { s: cmd.s, images: r.images, n: r.events.length, w: imageSpace.w, h: imageSpace.h });
  if (r.strip) lastImage = { tabId: target.tabId, dataUrl: r.strip.dataUrl };
  const nothing = !r.events.length && !pageLines.length;
  const tail = [nothing ? t('task.filmNothing') : r.strip ? t('task.filmSheet') : '', byNumber ? t('task.filmByNumber') : '', r.stripDropped ? t('task.filmSecretMoved') : '', opened ? t('task.filmLateStart') : ''].filter(Boolean).join(' ');
  return {
    // width, height: the contact sheet's, as sent (task log and image token count, noteImage).
    ok: true, kind: 'film', images: r.images, events: r.events, page: pageEvents?.events ?? [], strip: !!r.strip, ms: r.ms,
    width: r.strip?.width ?? null, height: r.strip?.height ?? null,
    message: [head, ...lines, ...(pageLines.length ? [t('task.filmPageHead'), ...pageLines] : []), tail].filter(Boolean).join('\n'),
  };
}

// Start or stop noting the page's own changes (main frame). null if the page cannot be read.
async function filmDom(tabId, fn) {
  try {
    await injectFiles({ tabId, frameIds: [0] }, ['lib/page-actions.js']);
    const [res] = await scopedExec({ target: { tabId, frameIds: [0] }, func: (f) => globalThis.__mokal?.[f]?.() ?? null, args: [fn] });
    return res?.result ?? null;
  } catch {
    return null;
  }
}

// One line per change of the page, on the film's clock, in image coordinates (clickxy).
function filmPageLines(pe, r, space) {
  if (!pe?.ok || !pe.events?.length) return [];
  const onImage = (e) => viewRect(space, e, pe.vw || r.width);
  const at = (e) => (Math.max(0, pe.t0 + e.at - (r.t0Wall ?? pe.t0)) / 1000).toFixed(2);
  const area = (v) => t('task.filmArea', { x: Math.round(v.x), y: Math.round(v.y), w: Math.round(v.w), h: Math.round(v.h) });
  const who = (e) => (e.n !== null ? t(e.name ? 'task.filmElemNamed' : 'task.filmElem', { n: e.n, name: e.name }) : area(onImage(e)));
  return pe.events.slice(0, 40).map((e) => (e.continuous
    ? t('task.filmPageContinuous', { s: at(e), who: who(e), count: e.continuous })
    : t('task.filmPageChange', { s: at(e), who: who(e), change: e.change })));
}

// `zoom X Y L H`, the area of the last image at the page's full
// resolution. Coordinates remain those of the whole image (its grid shows them); in "Ultra
// thrifty", the close-up has its own, for aim.
export async function zoomShot(target, cmd) {
  const sp = imageSpace;
  if (!sp || sp.tabId !== target.tabId) return { ok: false, code: 'zoom_no_image', message: t('task.zoomNoImage') };
  const x = Math.max(0, Math.min(cmd.x, sp.w - 16));
  const y = Math.max(0, Math.min(cmd.y, sp.h - 16));
  const crop = { x, y, w: Math.max(16, Math.min(cmd.w, sp.w - x)), h: Math.max(16, Math.min(cmd.h, sp.h - y)) };
  if (imageMode.ultra) {
    const res = await closeShot(target, { ...pageRect(sp, crop, 1), fit: true });
    return res.ok ? { ...res, message: t('task.closeUp', { width: res.width, height: res.height, scale: res.scale }) } : res;
  }
  const shot = await fullShot(target, { crop, space: { w: sp.w, h: sp.h }, grid: showGrid });
  if (shot.error) return shot.error;
  return { ...shotFacts(target, shot), message: t('task.zoomed', { x: crop.x, y: crop.y, w: crop.w, h: crop.h, width: shot.width, height: shot.height, scale: shot.scale }) };
}

// Where a click by coordinates would land, shown to the brain at the page's real size before
// anything is clicked: (x, y) of the last image, under a cross.
export async function checkShot(target, { x, y }) {
  const res = await closeShot(target, { ...pagePoint(imageSpace, x, y, 1), mark: true }, { asked: { x, y }, calm: true });
  return res.ok ? { ...res, aiming: true, message: t('task.checkClick', { x, y, width: res.width, height: res.height }) } : res;
}

async function closeShot(target, area, { asked = null, calm = false } = {}) {
  const shot = await fullShot(target, { closeup: area }, { calm });
  if (shot.error) return shot.error;
  closeup = { tabId: target.tabId, w: shot.width, h: shot.height, crop: shot.crop, asked };
  return { ...shotFacts(target, shot), scale: shot.scale };
}

function shotFacts(target, shot) {
  lastImage = { tabId: target.tabId, dataUrl: shot.dataUrl };
  const octets = Math.round((shot.dataUrl.length - shot.dataUrl.indexOf(',') - 1) * 0.75);
  return { ok: true, kind: 'zoom', via: shot.via, width: shot.width, height: shot.height, octets, prepMs: shot.prepMs };
}

// The page at its full resolution, prepared by the image worker. { error } if it cannot be taken.
// calm: only if the screen, Mokal's own overlay hidden, keeps still (code image_moving otherwise).
async function fullShot(target, prep, { calm = false } = {}) {
  // Dec 22 2026: secret fields blacked out here too (a zoom showed them); no image if their place
  // cannot be read.
  const sec = guard('noircirSecrets') ? await secretRects(target.tabId) : { ok: true, data: null };
  if (!sec.ok) return { error: { ok: false, code: sec.code, message: sec.message } };
  const tab = await chrome.tabs.get(target.tabId).catch(() => null);
  const options = { ...prep, secrets: sec.data, ...ultraOptions(tab) };
  const cleanAfter = await hideOverlay(target.tabId);
  const fromStream = () => snapshot({ freshAfter: cleanAfter, ...options });
  const fromDebugger = async () => {
    if (!isAttached(target.tabId)) throw new Error('no drive');
    const { data } = await (await driveSession(target.tabId)).send('Page.captureScreenshot', imageMode.ultra ? { format: 'jpeg', quality: imageMode.quality } : { format: 'png' });
    return processVisible({ dataUrl: `data:image/${imageMode.ultra ? 'jpeg' : 'png'};base64,${data}`, via: 'debugger' }, options);
  };
  const fromScreen = async () => processVisible(await captureVisible(target.windowId, { quality: imageMode.quality }), options);
  // Chrome's capture is at full resolution; the stream, however, arrives already reduced
  // (Thrifty, Standard): it only serves as a fallback. In "Ultra thrifty" the stream is whole, and
  // faster. Hidden tab (lot 2): never captureVisibleTab (it would photograph your tab); the
  // debugger's photo in Drive, otherwise the stream.
  const shown = tab?.active === true;
  const ways = imageMode.ultra ? [fromStream, fromDebugger, ...(shown ? [fromScreen] : [])] : [shown ? fromScreen : fromDebugger, fromStream];
  try {
    if (calm && streamTabId() === target.tabId) {
      // Long enough for the stream to show the overlay gone, even on a slow computer: a still page
      // must not pass for a game, its click would go unchecked. A real game pays it once.
      const st = await settleStream({ maxMs: 1200 });
      if (st.ok && st.posee === false) { movingTab = target.tabId; return { error: { ok: false, code: 'image_moving', message: '' } }; }
    }
    let failed;
    for (const way of ways) {
      try { return await way(); } catch (e) { failed = e; }
    }
    return { error: { ok: false, code: failed.code ?? 'capture_failed', message: t('task.zoomFailed', { error: failed.message }) } };
  } finally {
    await overlay.show(target.tabId);
  }
}

// Does a click at this point of the last image need a check first ("Ultra thrifty")? Not on an
// element of the reading (its place is known), nor on a wide place the film saw light up, nor
// while the screen keeps moving (a game: the close-up would come too late; checkShot finds out).
const LISTED = { w: 500, h: 80 }; // a larger element is an area, not a target
export function needsCheck(target, { x, y }) {
  if (!imageSpace?.map || imageSpace.tabId !== target.tabId) return false;
  const p = pagePoint(imageSpace, x, y, 1);
  const within = (r, k = 1) => p.x * k >= r.x && p.y * k >= r.y && p.x * k <= r.x + r.w && p.y * k <= r.y + r.h;
  if (litAreas?.tabId === target.tabId && litAreas.rects.some((r) => within(r))) return false;
  const lo = getLastObservation();
  const listed = lo?.tabId === target.tabId && !touched ? lo.obs : null;
  if (listed?.items.some(({ r }) => r && r[2] <= LISTED.w && r[3] <= LISTED.h && within({ x: r[0], y: r[1], w: r[2], h: r[3] }, listed.viewport.w))) return false;
  return movingTab !== target.tabId;
}

// Drawing or playing by hand on this page (drag, path, hold, double-click, tap, local rule): its
// clicks are no longer checked one by one, the next image shows the whole gesture.
export const noteFreehand = (r) => { r.freehand = pageKey(r.target.tabId); };
export const isFreehand = (r) => r.freehand === pageKey(r.target.tabId);

// A shape drawn on an image whose scale varies from place to place would come out stretched. The
// brain gets an image at one scale both ways, once per page, and draws on that one. null: this
// image already has one scale.
const SHAPE_POINTS = 5; // fewer: a line, an arrow
export async function boardShot(target, points) {
  if (points.length < SHAPE_POINTS || !imageSpace?.map || imageSpace.map.even) return null;
  drawnOn = pageKey(target.tabId);
  const res = await look(target, { compare: 'reset', settle: false, whole: true });
  return res.ok ? { ...res, aiming: true, message: t('task.drawAgain', { width: res.width, height: res.height }) } : null;
}

// A zone of the last image as shares of the page image (local rule, offscreen/senses.js).
export function zoneShares(z) {
  const r = pageRect(imageSpace, z, 1);
  const tall = pageHeight(imageSpace);
  return { x: r.x, y: r.y / tall, w: r.w, h: r.h / tall };
}

// --- On-demand vision (phase 22) ----------------------------------------------
//
// `look` turns vision on for the task's page. While it is on, every
// model turn automatically receives a fresh image (nothing if the screen has not
// changed, only the changed area if it is small). Turned off 15 s after the
// last `look`, at the end of the task, on a tab change, on a held,
// sensitive or unreadable page. Nothing is kept or captured while vision is off.
let VISION_MS = 15000;
let vision = null; // { r, tabId, until, timer }
let lastVisionLog = [];
export const visionHooks = { setMs: (ms) => { VISION_MS = ms; }, state: () => (vision ? { tabId: vision.tabId, until: vision.until } : null), log: () => lastVisionLog };

// View on for this task: an automatic image goes with each turn (task/loop.js then joins
// no reading of its own: the image already shows the page after the action).
export const visionActive = (r) => vision?.r === r && Date.now() < vision.until;

export function visionOn(r) {
  clearTimeout(vision?.timer);
  // Continuous vision: no timeout, turned off only at the end of the task.
  if (r.continuous) {
    const keep = vision?.r === r ? vision.tabId : r.target.tabId;
    vision = { r, tabId: keep, until: Infinity, timer: null };
    dispatch({ type: 'vision.set', vision: { until: null, continue: true } });
    return;
  }
  const until = Date.now() + VISION_MS;
  vision = { r, tabId: r.target.tabId, until, timer: setTimeout(() => visionOff(r, 'delai'), VISION_MS) };
  dispatch({ type: 'vision.set', vision: { until } });
}

// why: 'delai', 'onglet', 'site', 'echec', 'fin'. Capture stops along with vision
// (Chrome's indicator disappears); a `look` will reopen it if needed.
export function visionOff(r, why) {
  if (!vision || vision.r !== r) return;
  clearTimeout(vision.timer);
  vision = null;
  if (why === 'fin') return; // the end of the task already stops the capture
  if (run === r) dispatch({ type: 'vision.set', vision: null });
  if (sensesOn() || holders.size) return; // phase 26: listening and reflexes keep the stream
  // Lot 2: the task works in a hidden tab, where the stream is its quick eye (and
  // keeps the page running at normal speed): it stays open until the end of the task.
  chrome.tabs.get(r.target.tabId).then((x) => {
    if (run === r && x && !x.active) return;
    stopStream().catch(() => {});
  }, () => stopStream().catch(() => {}));
}

// Live vision (Gemini, Dec 19 2026, L2): one image of the tab shown, for the voice service.
// Imposed whatever the guardrails: secret fields blacked out (no image if their place is
// unknown), nothing on a sensitive page or a site you held back, nothing on a hidden tab.
export async function liveFrame(tabId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab?.active || !/^https?:\/\//.test(tab.url ?? '')) return { ok: false, code: 'no_page' };
  if (!(await inScope(tab))) return { ok: false, code: 'out_of_scope' }; // Live never sees a tab out of Mokal's scope
  const origin = originOf(tab.url);
  const chk = await liveSensitive(tabId, origin);
  if (!chk.ok) return chk;
  const sec = await secretRects(tabId);
  if (!sec.ok) return { ok: false, code: sec.code };
  // Review S2: a visible secret field means a sensitive page (a login, a payment): the
  // amounts and names around it would leave even with the field blacked out.
  if (sec.data?.rects?.length) return { ok: false, code: 'sensitive_site' };
  const raw = await captureVisible(tab.windowId);
  // The tab may have changed between the checks and the capture: the image is dropped.
  const [now] = await chrome.tabs.query({ active: true, windowId: tab.windowId }).catch(() => []);
  if (now?.id !== tabId || originOf(now.url ?? '') !== origin) return { ok: false, code: 'tab_changed' };
  const shot = await processVisible(raw, { secrets: sec.data, maxW: 960 });
  const data = String(shot.dataUrl ?? '').split(',')[1];
  return data ? { ok: true, data, bytes: Math.round(data.length * 0.75) } : { ok: false, code: 'capture_failed' };
}

// Live (review S2/S4): a page held back in Settings, or one that shows a secret field now
// (read on the page itself, not from the last task), is not shown nor read to the voice service.
export async function liveSensitive(tabId, origin) {
  const list = (await getSettings()).blocked ?? [];
  let kinds = [];
  try {
    await injectFiles({ tabId, frameIds: [0] }, ['lib/page-actions.js']);
    const [res] = await scopedExec({ target: { tabId, frameIds: [0] }, func: () => globalThis.__mokal?.pageSecrets?.() ?? null });
    if (!Array.isArray(res?.result)) return { ok: false, code: 'image_page_unreadable' };
    kinds = res.result;
  } catch {
    return { ok: false, code: 'image_page_unreadable' };
  }
  return sensitivity({ origin, kinds, list }).sensible ? { ok: false, code: 'sensitive_site' } : { ok: true };
}

// Rectangles of the visible secret fields, in the main frame's viewport.
// A visible secret field in an inner frame: no image (its position on
// the image is not certain). Unreadable page: no image.
async function secretRects(tabId) {
  const fail = (code, message) => ({ ok: false, code, message });
  let res;
  try {
    await injectFiles({ tabId, allFrames: true }, ['lib/page-actions.js']).catch(() =>
      injectFiles({ tabId, frameIds: [0] }, ['lib/page-actions.js']));
    res = await scopedExec({ target: { tabId, allFrames: true }, func: () => globalThis.__mokal?.secretRects?.() ?? null })
      .catch(() => scopedExec({ target: { tabId, frameIds: [0] }, func: () => globalThis.__mokal?.secretRects?.() ?? null }));
  } catch (e) {
    return fail('image_page_unreadable', t('task.secretsUnreadableError', { error: e.message }));
  }
  const top = res?.find((x) => x.frameId === 0)?.result;
  if (!top) return fail('image_page_unreadable', t('task.secretsUnreadable'));
  if (res.some((x) => x.frameId !== 0 && x.result?.rects?.length)) {
    return fail('image_secret_in_frame', t('task.secretInFrame'));
  }
  return { ok: true, data: top };
}

// The brain's last image is of the tab the task works in.
export const viewOnTarget = (r) => visionActive(r) && vision.tabId === r.target.tabId;

// Automatic image before the next turn. Returns { text, image? } or null (vision off).
export async function autoImage(r, items, { first = false } = {}) {
  if (!vision || vision.r !== r || !r.images) return null;
  if (Date.now() >= vision.until) { visionOff(r, 'delai'); return null; }
  let reset = first;
  // Continuous vision: it follows the task to its new tab (whole image).
  if (r.continuous && vision.tabId !== r.target.tabId) { vision.tabId = r.target.tabId; reset = true; }
  if (vision.tabId !== r.target.tabId) {
    visionOff(r, 'onglet');
    return { text: t('task.visionOffTab') };
  }
  const tab = await chrome.tabs.get(r.target.tabId).catch(() => null);
  const origin = originOf(tab?.url ?? '');
  const lo = getLastObservation();
  // Settings re-read: a site added to the held sites during the task counts immediately.
  const list = (await getSettings()).blocked ?? [];
  const s = sensitivity({ origin, kinds: guard('sitesSensibles') && lo?.tabId === r.target.tabId ? secretKinds(lo) : [], list });
  if (s.sensible && !r.allowedSensitive.has(origin)) {
    visionOff(r, 'site');
    return { text: t('task.visionOffSensitive', { reasons: s.raisons.join(', ') }) };
  }
  // A secret field appeared since the last reading: the page has become sensitive.
  const sec = guard('sitesSensibles') ? await secretRects(r.target.tabId) : { ok: false };
  if (sec.ok && sec.data.rects.length && !r.allowedSensitive.has(origin)) {
    visionOff(r, 'site');
    return { text: t('task.visionOffSecret') };
  }
  const acted = [...items].reverse().find((it) => !it.ignored && STOPS_REST.has(String(it.line).split(/\s+/)[0]));
  const t0 = performance.now();
  const res = await look(r.target, { compare: reset ? 'reset' : 'sent', settle: acted ? (r.lastReacted ? REACTED_SETTLE_MS : true) : false, whole: !!r.continuous });
  lap('image_doffice.total', t0);
  dispatch({ type: 'clock.add', clock: 'observer', ms: performance.now() - t0 });
  if (!res.ok) {
    visionOff(r, 'echec');
    return { text: t('task.visionOffError', { error: res.message }) };
  }
  r.visionStats = r.visionStats ?? { same: 0, zone: 0, full: 0 };
  r.visionStats[res.kind] += 1;
  if (!r.visionLog) { r.visionLog = []; lastVisionLog = r.visionLog; }
  r.visionLog.push({ kind: res.kind, apres: acted?.line ?? null, calque: res.calqueMasque, via: res.via, repli: res.repli, width: res.width, height: res.height, box: res.box ?? null, octets: res.octets ?? 0, ms: Math.round(performance.now() - t0), prepMs: res.prepMs ?? null, prepLap: res.prepLap ?? null,
    tokens: res.kind === 'same' ? 0 : res.kind === 'zone' ? imageTokens(res.box?.w, res.box?.h) : imageTokens(res.width, res.height) });
  const left = Math.max(0, Math.round((vision.until - Date.now()) / 1000));
  const tail = r.continuous ? t('task.captureTail') : t('task.visionLeft', { s: left });
  const role = acted ? t('task.afterLine', { line: acted.line }) : t('task.currentState');
  if (res.kind === 'same') dispatch({ type: 'image.add', kind: 'same', w: 0, h: 0, page: `${res.width}×${res.height}`, tokens: 0, prepMs: res.prepMs ?? null, via: res.via });
  if (res.kind === 'same') return { text: t('task.autoImageSame', { role, tail }), same: true };
  const where = res.kind === 'zone'
    ? t('task.zoneChanged', { x: res.box.x, y: res.box.y, w: res.box.w, h: res.box.h, width: res.width, height: res.height })
    : t('task.wholePage', { width: res.width, height: res.height });
  noteImage(res);
  return { text: t('task.autoImage', { role, where, tail }), image: imagePart(getLastImage()) };
}

// Capture mode: the list of visible elements, re-read after each turn (#N numbers
// up to date for clicks), without the page text. same: nothing moved since the last list.
export async function captureList(r) {
  const t0 = performance.now();
  const res = await observe(r.target).catch(() => null);
  lap('liste.lecture', t0);
  dispatch({ type: 'clock.add', clock: 'observer', ms: performance.now() - t0 });
  if (!res?.ok) return { text: '' };
  if (res.inchange) return { text: t('task.elementsUnchanged'), same: true };
  const lo = getLastObservation();
  return { text: lo?.obs ? `${t('task.elementsReread')}\n${formatCompact(lo.obs)}` : '' };
}


//   1. the element from the last reading, re-read in its frame (fresh facts);
//   2. it has not changed since the reading (otherwise: re-read, nothing is done);
//   3. sensitive page: held until you agree;
//   4. the gate classifies the action (gate.js): free, confirmation or refusal;
//   5. Guide refuses (before anything else), Drive acts;
//   6. verification: typed value re-read, page reaction to the click.
// Element #N from the last reading, re-read now in its frame. Returns
// { where, item, seen } or { error }; null if the task has stopped.
// What Mokal has just read, shown in the page (phase 14): "N elements
// found" capsule, #N markers of on-screen elements, shield on secret fields,
// and an alert if hidden text addresses an assistant (it is never followed:
// being invisible, it is not read; we flag it, on screen and in the result).
export async function showReading(r, result) {
  const lo = getLastObservation();
  if (!lo || lo.tabId !== r.target.tabId) return result;
  const { tabId } = r.target;
  const n = lo.obs.items.length;
  overlay.effect(tabId, 0, 'capsule', [{ title: t('task.readingPage'), icon: 'eye', text: t('task.elementsFound', { count: n }), progress: 1, ms: 1500 }]);
  const pairs = [];
  const KIND = (role) => (role === 'link' ? 'lien' : role === 'button' ? 'bouton' : /textbox|searchbox|combobox|checkbox|radio|spinbutton|slider|listbox/.test(role ?? '') ? 'champ' : 'autre');
  lo.obs.map.forEach((w, i) => { if (w?.frameId === 0) pairs.push([w.n, i + 1, !!lo.obs.items[i]?.secret, KIND(lo.obs.items[i]?.role)]); });
  // Dec 20 2026: a light scan while reading; only the shields on secret fields stay.
  overlay.marks(tabId, 0, pairs.filter((p) => p[2]), 1500);
  const hidden = await overlay.effect(tabId, 0, 'hiddenInstructions', [], null, 800);
  if (hidden?.fresh > 0) {
    r.suspect = true; // lot 8: every acting step on this task goes to the judge (when it is on)
    dispatch({ type: 'task.note', code: 'hidden_instruction', message: t('task.hiddenInstructionNote', { text: hidden.texts[0] }) });
    return { ...result, message: `${result.message ?? ''} ${t('task.hiddenInstructionIgnored')}`.trim() };
  }
  return result;
}
