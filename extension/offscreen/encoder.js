// Dedicated worker (module): prepares a page image for the model.
//  - scaled down to at most maxW wide;
//  - secret fields painted black BEFORE encoding (phase 22, I5): they never
//    leave the computer, even when masked by dots;
//  - compared with the last image sent (phase 22, on-demand view):
//    unchanged (nothing is encoded), changed area only, or whole image;
//  - "Ultra thrifty" (Dec 22 2026): 200 tokens at most, small texts drawn larger than their
//    surroundings (legible.js), and close-ups of the page at its real size.
// Input: a stream image (VideoFrame) or a capture (Blob).
import { lumaGrid, decide, sameGrid, GRID_W, GRID_H } from '../lib/vision.js';

// Small canvas read back often (comparison), kept from one call to the next.
let gcv = null;
const gridCanvas = () => {
  if (!gcv) { const c = new OffscreenCanvas(GRID_W, GRID_H); gcv = { c, g: c.getContext('2d', { willReadFrequently: true }) }; }
  return gcv;
};

let sent = null; // grid of the last image sent to the model
let small = null; // reduced grid of the last image looked at (page settled?)
let sentSize = null; // size of the last "Ultra thrifty" image sent

// The composer of the "Ultra thrifty" images, loaded at the first one, or ahead of it.
let composer = null;
const loadComposer = () => (composer ??= import('./legible.js'));
// It composes made-up pages first (sample-page.js), small ones to begin with: an image asked for
// meanwhile goes between two of them.
let warming = null;
const WARM_SIZES = [[380, 240], [480, 300], [600, 360], [760, 460], [760, 460], [760, 460], [760, 460]];
const warmComposer = () => (warming ??= (async () => {
  const [{ makeView }, { samplePage }] = await Promise.all([loadComposer(), import('./sample-page.js')]);
  for (const [i, [w, h]] of WARM_SIZES.entries()) {
    makeView(samplePage(w, h, i % 2 === 1));
    await new Promise((r) => { setTimeout(r); });
  }
})().catch(() => { warming = null; }));
const VIEW_AREA = 1.5e6; // page pixels read at most (1630 × 920): beyond, the time would pass 0.3 s
const CLOSE_W = 504, CLOSE_H = 308; // a close-up: 198 tokens
const SHARP = 0.92; // JPEG quality of these small images (as well read as a lossless one)

async function source(data) {
  if (data.frame) return { img: data.frame, w: data.frame.displayWidth, h: data.frame.displayHeight, close: () => data.frame.close() };
  const bmp = await createImageBitmap(data.blob);
  return { img: bmp, w: bmp.width, h: bmp.height, close: () => bmp.close() };
}

async function toDataUrl(canvas, quality = 0.7) {
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
  return new FileReaderSync().readAsDataURL(blob);
}

// Phase 25: luminance grid read directly from the Y plane of a video frame
// (I420, NV12…): about 0.5 ms, without pulling the image back from the graphics card
// (7 to 11 ms measured). null if the image is not in a planar format.
let ybuf = null;
async function lumaFromFrame(frame, gw, gh) {
  if (!frame || !/^(I420|I420A|I422|I444|NV12)$/.test(frame.format ?? '')) return null;
  const n = frame.allocationSize();
  if (!ybuf || ybuf.length < n) ybuf = new Uint8Array(n);
  const [y] = await frame.copyTo(ybuf);
  const w = frame.visibleRect?.width ?? frame.codedWidth;
  const h = frame.visibleRect?.height ?? frame.codedHeight;
  const out = new Uint8Array(gw * gh);
  for (let j = 0; j < gh; j++) {
    const row = y.offset + Math.min(h - 1, Math.floor((j * h + h / 2) / gh)) * y.stride;
    for (let i = 0; i < gw; i++) out[j * gw + i] = ybuf[row + Math.min(w - 1, Math.floor((i * w + w / 2) / gw))];
  }
  return out;
}

// Grid of an image without planes (fallback capture): small copy read back.
function lumaFromImage(img) {
  const gc = gridCanvas();
  gc.g.drawImage(img, 0, 0, GRID_W, GRID_H);
  return lumaGrid(gc.g.getImageData(0, 0, GRID_W, GRID_H).data, GRID_W, GRID_H);
}

// Secret fields painted black on a canvas: k canvas pixels per page pixel, (ox, oy) the canvas
// corner in those pixels.
function blackOut(g, secrets, k, ox = 0, oy = 0) {
  if (!secrets?.rects?.length) return;
  g.fillStyle = '#000';
  for (const r of secrets.rects) g.fillRect(Math.floor(r.x * k - ox) - 2, Math.floor(r.y * k - oy) - 2, Math.ceil(r.w * k) + 4, Math.ceil(r.h * k) + 4);
}

// Draws the part (sx, sy, sw, sh) of the reduced W × H image on a canvas held
// by the CPU (faster JPEG), secret fields blacked out.
function draw(src, W, H, box, secrets, smooth = false) {
  const k0 = src.w / W; // source pixels per pixel of the reduced image
  const c = new OffscreenCanvas(box.w, box.h);
  const g = c.getContext('2d', { willReadFrequently: true });
  if (smooth) g.imageSmoothingQuality = 'high';
  g.drawImage(src.img, box.x * k0, box.y * k0, box.w * k0, box.h * k0, 0, 0, box.w, box.h);
  blackOut(g, secrets, W / (secrets?.vw || W), box.x, box.y);
  return c;
}

// Coordinate grid: a line every `step` pixels of the whole
// image, a number every `label` pixels at the top and left. (ox, oy): point of
// the whole image at the canvas corner; scale: canvas pixels per image pixel.
function drawGrid(c, { ox = 0, oy = 0, scale = 1, step = 50, label = 100 } = {}) {
  const g = c.getContext('2d');
  const W = c.width / scale;
  const H = c.height / scale;
  g.save();
  g.lineWidth = 1;
  g.strokeStyle = 'rgba(255, 0, 170, 0.35)';
  g.beginPath();
  for (let x = Math.ceil(ox / step) * step; x <= ox + W; x += step) { const px = Math.round((x - ox) * scale) + 0.5; g.moveTo(px, 0); g.lineTo(px, c.height); }
  for (let y = Math.ceil(oy / step) * step; y <= oy + H; y += step) { const py = Math.round((y - oy) * scale) + 0.5; g.moveTo(0, py); g.lineTo(c.width, py); }
  g.stroke();
  g.font = 'bold 10px sans-serif';
  g.textBaseline = 'top';
  g.lineWidth = 3;
  g.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  g.fillStyle = 'rgb(190, 0, 120)';
  const tag = (t, x, y) => { g.strokeText(t, x, y); g.fillText(t, x, y); };
  for (let x = Math.ceil(ox / label) * label; x <= ox + W; x += label) if (x > ox) tag(String(x), Math.round((x - ox) * scale) + 2, 1);
  for (let y = Math.ceil(oy / label) * label; y <= oy + H; y += label) if (y > oy) tag(String(y), 2, Math.round((y - oy) * scale) + 1);
  g.restore();
}
const niceStep = (w) => [5, 10, 20, 25, 50, 100].find((s) => w / s <= 10) ?? 100;

// Zoom: the crop area (pixels of the whole image space.w × space.h) at
// the page's full resolution, 900 px wide at most.
async function zoom(src, data) {
  const { crop, space } = data;
  const k = src.w / space.w; // source pixels per pixel of the whole image
  const sw = crop.w * k;
  const sh = crop.h * k;
  const s = Math.min(900 / sw, 700 / sh, 2) * k; // zoom pixels per pixel of the whole image (2 times the page at most)
  const c = new OffscreenCanvas(Math.max(1, Math.round(crop.w * s)), Math.max(1, Math.round(crop.h * s)));
  const g = c.getContext('2d');
  g.drawImage(src.img, crop.x * k, crop.y * k, sw, sh, 0, 0, c.width, c.height);
  blackOut(g, data.secrets, (space.w / (data.secrets?.vw || space.w)) * s, crop.x * s, crop.y * s);
  if (data.grid) { const step = niceStep(crop.w); drawGrid(c, { ox: crop.x, oy: crop.y, scale: s, step, label: step * 2 }); }
  return { ok: true, kind: 'zoom', dataUrl: await toDataUrl(c), width: c.width, height: c.height, scale: Math.round(s * 10) / 10 };
}

// Width the page is read at, so that a high-density screen gives the same image as another: that of
// the tab (ultra.w), or of the page itself (secrets.vw) when it is zoomed out and its texts smaller.
const pageWidth = (src, data) => Math.min(src.w, Math.max(data.ultra.w ?? 0, Math.round(data.secrets?.vw ?? 0)) || src.w);

// "Ultra thrifty": the whole page in 200 tokens at most, with the map of its points
// (lib/view-map.js). Should the composer fail, a plain reduction goes instead, without a map.
async function ultraView(src, data) {
  let k = pageWidth(src, data) / src.w;
  k *= Math.min(1, Math.sqrt(VIEW_AREA / (src.w * src.h * k * k)));
  const W = Math.round(src.w * k);
  const H = Math.round(src.h * k);
  try {
    if (data.ultra.fail) throw new Error('test');
    const { makeView } = await loadComposer();
    const page = draw(src, W, H, { x: 0, y: 0, w: W, h: H }, data.secrets, true);
    const { image, map } = makeView({ w: W, h: H, data: page.getContext('2d').getImageData(0, 0, W, H).data }, { even: data.ultra.even });
    const c = new OffscreenCanvas(image.w, image.h);
    c.getContext('2d').putImageData(new ImageData(image.data, image.w, image.h), 0, 0);
    return { dataUrl: await toDataUrl(c, SHARP), width: image.w, height: image.h, map };
  } catch {
    const w = Math.min(640, src.w);
    const h = Math.round((src.h * w) / src.w);
    return { dataUrl: await toDataUrl(draw(src, w, h, { x: 0, y: 0, w, h }, data.secrets)), width: w, height: h };
  }
}

// A close-up of the page, 504 × 308 pixels at most, round the middle of an area given in page
// widths. At the page's real size, or (fit) at the scale that shows the whole area, enlarged twice
// at most. mark: a hollow diagonal cross round the middle, which stays visible under it.
async function closeUp(src, data) {
  const { x, y, w = 0, h = 0, fit = false, mark = false } = data.closeup;
  const W = pageWidth(src, data); // page pixels
  const H = (src.h * W) / src.w;
  const s = fit ? Math.min(CLOSE_W / (w * W), CLOSE_H / (h * W), 2) : 1;
  const cw = Math.min(CLOSE_W / s, W);
  const ch = Math.min(CLOSE_H / s, H);
  const corner = (at, size, all) => Math.round(Math.max(0, Math.min(all - size, at - size / 2)));
  const x0 = corner((x + w / 2) * W, cw, W);
  const y0 = corner((y + h / 2) * W, ch, H);
  const c = new OffscreenCanvas(Math.max(1, Math.round(cw * s)), Math.max(1, Math.round(ch * s)));
  const g = c.getContext('2d');
  const k0 = src.w / W;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src.img, x0 * k0, y0 * k0, cw * k0, ch * k0, 0, 0, c.width, c.height);
  blackOut(g, data.secrets, (W / (data.secrets?.vw || W)) * s, x0 * s, y0 * s);
  if (mark) {
    const cx = (x + w / 2) * W - x0;
    const cy = (y + h / 2) * W - y0;
    for (const [style, width] of [['white', 4.5], ['magenta', 2]]) {
      g.strokeStyle = style;
      g.lineWidth = width;
      g.beginPath();
      for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { g.moveTo(cx + 7 * a, cy + 7 * b); g.lineTo(cx + 15 * a, cy + 15 * b); }
      g.stroke();
    }
  }
  return { ok: true, kind: 'zoom', dataUrl: await toDataUrl(c, SHARP), width: c.width, height: c.height, crop: { x: x0 / W, y: y0 / W, k: 1 / (s * W) }, scale: Math.round(s * 10) / 10 };
}

async function prepare(data) {
  const t0 = performance.now(); // phase 25: preparation time (comparison, drawing, JPEG)
  const lap = {}; // detail in ms
  let tl = t0;
  const mark = (k) => { const n = performance.now(); lap[k] = Math.round((n - tl) * 10) / 10; tl = n; };
  const src = await source(data);
  mark('source');
  const done = (r) => (mark('jpeg'), { ...r, prepMs: Math.round((performance.now() - t0) * 10) / 10, prepLap: lap });
  try {
    if (data.closeup) { const r = await closeUp(src, data); mark('dessin'); return done(r); }
    if (data.crop) { const r = await zoom(src, data); mark('dessin'); return done(r); }
    const maxW = data.maxW || src.w;
    const W = Math.min(maxW, src.w);
    const H = Math.round((src.h * W) / src.w);
    const whole = { x: 0, y: 0, w: W, h: H };
    if (!data.compare && !data.ultra) { const c = draw(src, W, H, whole, data.secrets); if (data.grid) drawGrid(c); mark('dessin'); return done({ ok: true, kind: 'full', dataUrl: await toDataUrl(c), width: W, height: H }); }
    // 1. Compare first (nothing is drawn if the screen hasn't changed).
    const grid = (await lumaFromFrame(data.frame, GRID_W, GRID_H)) ?? lumaFromImage(src.img);
    const d = decide(data.compare === 'reset' ? null : sent, grid, W, H, data.zone ?? {});
    mark('comparaison');
    if (d.kind === 'same') return done({ ok: true, kind: 'same', width: data.ultra ? sentSize?.w : W, height: data.ultra ? sentSize?.h : H });
    sent = grid;
    if (data.ultra) {
      const v = await ultraView(src, data);
      sentSize = { w: v.width, h: v.height };
      return done({ ok: true, kind: 'full', ...v });
    }
    // 2. Draw only what goes out: the changed area, or the whole image.
    const c = draw(src, W, H, d.kind === 'zone' ? d.box : whole, data.secrets);
    if (data.grid) drawGrid(c, d.kind === 'zone' ? { ox: d.box.x, oy: d.box.y } : {});
    mark('dessin');
    if (d.kind === 'zone') return done({ ok: true, kind: 'zone', box: d.box, fraction: d.fraction, dataUrl: await toDataUrl(c), width: W, height: H });
    return done({ ok: true, kind: 'full', dataUrl: await toDataUrl(c), width: W, height: H });
  } finally {
    src.close();
  }
}

// Has the page settled? Reduced grid (64 × 40) compared with the previous one.
async function still(data) {
  const src = await source(data);
  try {
    let grid = await lumaFromFrame(data.frame, 64, 40);
    if (!grid) {
      const c = new OffscreenCanvas(256, 160);
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(src.img, 0, 0, 256, 160);
      grid = lumaGrid(g.getImageData(0, 0, 256, 160).data, 256, 160, 64, 40);
    }
    const same = sameGrid(small, grid);
    small = grid;
    return { ok: true, same };
  } finally {
    src.close();
  }
}

// "film": a small luminance grid of one frame (64 × 40), nothing kept.
async function filmGrid(data) {
  const src = await source(data);
  try {
    let grid = await lumaFromFrame(data.frame, 64, 40);
    if (!grid) {
      const c = new OffscreenCanvas(256, 160);
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(src.img, 0, 0, 256, 160);
      grid = lumaGrid(g.getImageData(0, 0, 256, 160).data, 256, 160, 64, 40);
    }
    return { ok: true, grid, w: src.w, h: src.h };
  } finally {
    src.close();
  }
}

// "film": one contact sheet of the kept frames, in order, each with its number and time,
// what lit up framed in red. Secret fields blacked out as on any image. Coordinates on the
// sheet are not click coordinates: the text gives those (in the W × H image space).
async function filmStrip(data) {
  const frames = data.frames;
  try {
    const first = frames[0];
    const W = Math.min(data.maxW || first.displayWidth, first.displayWidth);
    const H = Math.round((first.displayHeight * W) / first.displayWidth);
    const n = frames.length;
    const cols = Math.min(4, n);
    const rows = Math.ceil(n / cols);
    const sheetW = Math.min(W, 1024);
    const tw = Math.floor(sheetW / cols);
    const th = Math.round((H * tw) / W);
    const lab = 18;
    const sheet = new OffscreenCanvas(tw * cols, (th + lab) * rows);
    const g = sheet.getContext('2d');
    g.fillStyle = '#111';
    g.fillRect(0, 0, sheet.width, sheet.height);
    const k = tw / W;
    frames.forEach((frame, i) => {
      const src = { img: frame, w: frame.displayWidth, h: frame.displayHeight };
      const c = draw(src, W, H, { x: 0, y: 0, w: W, h: H }, data.secrets);
      const ox = (i % cols) * tw; const oy = Math.floor(i / cols) * (th + lab);
      g.drawImage(c, ox, oy + lab, tw, th);
      g.fillStyle = '#fff';
      g.font = 'bold 13px sans-serif';
      g.fillText(data.labels?.[i] ?? String(i + 1), ox + 4, oy + 13);
      g.strokeStyle = '#ff2d2d';
      g.lineWidth = 2;
      for (const r of data.boxes?.[i] ?? []) g.strokeRect(ox + r.x * k, oy + lab + r.y * k, Math.max(4, r.w * k), Math.max(4, r.h * k));
    });
    return { ok: true, dataUrl: await toDataUrl(sheet), width: sheet.width, height: sheet.height };
  } finally {
    for (const f of frames) f.close();
  }
}

self.onmessage = async ({ data }) => {
  try {
    if (data.op === 'warm-composer') { await warmComposer(); self.postMessage({ id: data.id, ok: true }); return; }
    if (data.op === 'reset') { sent = null; small = null; self.postMessage({ id: data.id, ok: true }); return; }
    const r = data.op === 'still' ? await still(data) : data.op === 'grid' ? await filmGrid(data) : data.op === 'strip' ? await filmStrip(data) : await prepare(data);
    self.postMessage({ id: data.id, ...r });
  } catch (e) {
    self.postMessage({ id: data.id, ok: false, message: e.message });
  }
};
