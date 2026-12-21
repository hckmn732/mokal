// On-demand view (phase 22): image comparison, pure and tested on its own.
//
// A grid of 256 × 160 luminance points per image (one point every 4 to
// 5 pixels of a 1024 px image); an image has changed when a point moves by
// more than the threshold. Used in the offscreen document's encoding worker.

export const GRID_W = 256;
export const GRID_H = 160;
export const THRESHOLD = 6;
// Below this share of the surface, only the changed area is sent.
export const ZONE_MAX = 0.3;

// rgba: RGBA data (ImageData.data) of a w × h image.
export function lumaGrid(rgba, w, h, gw = GRID_W, gh = GRID_H) {
  const out = new Uint8Array(gw * gh);
  for (let j = 0; j < gh; j++) {
    const y = Math.min(h - 1, Math.floor((j * h + h / 2) / gh));
    for (let i = 0; i < gw; i++) {
      const x = Math.min(w - 1, Math.floor((i * w + w / 2) / gw));
      const k = (y * w + x) * 4;
      // Approximate luminance (BT.601), integer.
      out[j * gw + i] = (rgba[k] * 77 + rgba[k + 1] * 150 + rgba[k + 2] * 29) >> 8;
    }
  }
  return out;
}

// Rectangle of changed points, in grid cells; null if nothing changed.
export function changedBox(prev, cur, gw = GRID_W, gh = GRID_H, threshold = THRESHOLD) {
  if (!prev || prev.length !== cur.length) return { x0: 0, y0: 0, x1: gw - 1, y1: gh - 1 };
  let x0 = gw, y0 = gh, x1 = -1, y1 = -1;
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      const k = j * gw + i;
      if (Math.abs(prev[k] - cur[k]) > threshold) {
        if (i < x0) x0 = i;
        if (i > x1) x1 = i;
        if (j < y0) y0 = j;
        if (j > y1) y1 = j;
      }
    }
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

// Rectangle of cells → image pixels, with a margin (context around the change).
export function boxToPixels(box, w, h, gw = GRID_W, gh = GRID_H, pad = 12) {
  const x = Math.max(0, Math.floor((box.x0 * w) / gw) - pad);
  const y = Math.max(0, Math.floor((box.y0 * h) / gh) - pad);
  const r = Math.min(w, Math.ceil(((box.x1 + 1) * w) / gw) + pad);
  const b = Math.min(h, Math.ceil(((box.y1 + 1) * h) / gh) + pad);
  return { x, y, w: r - x, h: b - y };
}

// What goes to the model: nothing (unchanged), the changed area, or the whole image.
// Phase 25 (economy images): zoneMax and pad adjustable.
export function decide(prev, cur, w, h, { zoneMax = ZONE_MAX, pad = 12 } = {}) {
  if (!prev) return { kind: 'full' };
  const box = changedBox(prev, cur);
  if (!box) return { kind: 'same' };
  const px = boxToPixels(box, w, h, GRID_W, GRID_H, pad);
  const fraction = (px.w * px.h) / (w * h);
  return fraction < zoneMax ? { kind: 'zone', box: px, fraction } : { kind: 'full', fraction };
}

// Two identical downscaled grids (the page has settled)?
export const sameGrid = (a, b, threshold = THRESHOLD) => !!a && !!b && a.length === b.length && !changedBox(a, b, a.length, 1, threshold);

// "film" (Dec 19 2026): what changed between two small luminance grids, as separate
// regions (4-neighbour groups of changed cells), each brighter (+1: something lit up or
// appeared) or darker (-1: went off). Lets the brain follow a sequence that blinks
// (a memory game, an animation) instead of guessing between two pictures.
// Returned boxes are in grid cells: { x0, y0, x1, y1 } inclusive, plus cells and sign.
export function changeRegions(prev, cur, gw, gh, { threshold = 24, minCells = 2, max = 6 } = {}) {
  if (!prev || !cur || prev.length !== cur.length || prev.length !== gw * gh) return [];
  const d = new Int16Array(gw * gh);
  for (let i = 0; i < d.length; i++) { const v = cur[i] - prev[i]; d[i] = v >= threshold ? 1 : v <= -threshold ? -1 : 0; }
  const seen = new Uint8Array(d.length);
  const out = [];
  for (let s = 0; s < d.length; s++) {
    if (!d[s] || seen[s]) continue;
    const sign = d[s];
    const stack = [s];
    seen[s] = 1;
    let cells = 0; let x0 = gw; let y0 = gh; let x1 = -1; let y1 = -1;
    while (stack.length) {
      const k = stack.pop();
      const x = k % gw; const y = (k - x) / gw;
      cells++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
        const n = ny * gw + nx;
        if (!seen[n] && d[n] === sign) { seen[n] = 1; stack.push(n); }
      }
    }
    if (cells >= minCells) out.push({ x0, y0, x1, y1, cells, sign });
  }
  return out.sort((a, b) => b.cells - a.cells).slice(0, max);
}

// A region of the grid in pixels of a W × H image, with its center.
export function regionToPixels(r, w, h, gw, gh) {
  const x = Math.floor((r.x0 * w) / gw); const y = Math.floor((r.y0 * h) / gh);
  const x2 = Math.ceil(((r.x1 + 1) * w) / gw); const y2 = Math.ceil(((r.y1 + 1) * h) / gh);
  return { x, y, w: x2 - x, h: y2 - y, cx: Math.round((x + x2) / 2), cy: Math.round((y + y2) / 2) };
}
