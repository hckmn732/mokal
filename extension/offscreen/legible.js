// "Legible view": one picture of the page, at most `budget` tokens, in which every small text is
// drawn at a size the brain can read, at its own place; the rest of the page is reduced more.
//
//   1. marks: small connected ink (glyphs, words, icons, dots) found on the full-resolution pixels,
//      grouped into line tiles; long lines, outlines, bars and photos stay "structure";
//   2. each tile gets the scale that brings its letters to the target height T (never above 1:1);
//   3. two monotone curves f (columns) and g (rows) say where the page goes on the picture: straight
//      where there is room, steeper where tiles need it, flatter where nothing is drawn. Left stays
//      left, above stays above, straight lines stay straight;
//   4. the reduced page is drawn through f and g, each tile over it at its own scale;
//   5. the map (f, g, tiles) turns a point of the picture back into a point of the page
//      (lib/view-map.js).
//
// Plain JavaScript, no dependency, no DOM: runs in the image worker (encoder.js), loaded only for the
// "Ultra thrifty" images. Measured in Chrome: 70 to 200 ms for a page of 1280 x 772.
// Input: { w, h, data } RGBA, page pixels (dpr device pixels per CSS pixel).

const tokensOf = (w, h) => Math.ceil(w / 28) * Math.ceil(h / 28);

const DEFAULTS = {
  budget: 200, thr: 12,
  runH: 30, runV: 22, // straight runs at least this long are lines, not letters (page px)
  markMax: 36, // a mark's smaller side is at most this
  T: [10, 8.4, 7.4, 5.5], // target letter size (em, picture px) at quality 1, .6, .3, 0
  S: [0.45, 0.33, 0.24, 0.10], // base scale of the page at the same qualities
  E: [1, 0.55, 0.35, 0.25], // scale of columns and rows that hold nothing, relative to the base
  iconTo: 11, dotScale: 0.72, maxScale: 1.0,
  gapX: 4, gapY: 0.5, knownT: 0.8, lines: 0.6, pale: 125,
};

// ---------- small image tools ----------
const now = () => performance.now();

function inkMaps(px, W, H, thr) { // gv: differs from the pixel above; gh: from the pixel at its left
  const n = W * H; const gv = new Uint8Array(n); const gh = new Uint8Array(n); const ink = new Uint8Array(n); const p32 = new Uint32Array(px.buffer, px.byteOffset, n);
  const far = (q, r) => { const a = px[q] - px[r]; const b = px[q + 1] - px[r + 1]; const c = px[q + 2] - px[r + 2]; return a > thr || -a > thr || b > thr || -b > thr || c > thr || -c > thr; };
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
    const v = p32[i];
    if (x > 0 && v !== p32[i - 1] && far(i * 4, i * 4 - 4)) { gh[i] = 1; ink[i] = 1; }
    if (y > 0 && v !== p32[i - W] && far(i * 4, (i - W) * 4)) { gv[i] = 1; ink[i] = 1; }
  }
  return { gv, gh, ink };
}

// Straight runs: horizontal edges in gv, vertical edges in gh. Returns the mask of line pixels.
function straightLines(gv, gh, W, H, runH, runV) {
  const L = new Uint8Array(W * H); // bit 1: horizontal line, bit 2: vertical line, bit 3: short vertical rule, only to separate words
  // An edge counts along its own direction only: a stem of a letter stops at its ends.
  const run = (n, m, at, not, step, next, need, bit, need2, bit2, hole) => {
    for (let j = 0; j < m; j++) { const o = j * next; let s = -1; let e = -1;
      const end = () => { const l = e + 1 - s; if (l >= need) for (let q = s, i = o + s * step; q <= e; q++, i += step) L[i] |= bit; if (l >= need2) for (let q = s, i = o + s * step; q <= e; q++, i += step) L[i] |= bit2; s = -1; };
      for (let k = 0, i = o; k < n; k++, i += step) { if (at[i] === 1 && not[i] === 0) { if (s < 0) s = k; e = k; } else if (s >= 0 && k - e > (e - s >= hole ? 2 : 0)) end(); }
      if (s >= 0) end(); } };
  run(W, H, gv, gh, 1, W, runH, 1, 1e9, 0, 0.85 * runH); run(H, W, gh, gv, W, 1, runV, 2, Math.round(0.6 * runV), 4, 0.55 * runV);
  return L;
}

function components(mask, W, H) { // 8-connected; returns labels, count and boxes [x0,y0,x1,y1,area]
  const lab = new Int32Array(W * H); let par = new Int32Array(4096); let n = 0;
  const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
    if (!mask[i]) continue;
    let a = x > 0 ? lab[i - 1] : 0;
    if (y > 0) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= W) continue; const b = lab[i - W + dx]; if (!b) continue; if (!a) a = b; else if (a !== b) { const ra = find(a); const rb = find(b); if (ra !== rb) par[rb] = ra; a = ra; } }
    if (!a) { a = ++n; if (n >= par.length) { const p2 = new Int32Array(par.length * 2); p2.set(par); par = p2; } par[a] = a; }
    lab[i] = a;
  }
  const map = new Int32Array(n + 1); let m = 0;
  for (let k = 1; k <= n; k++) { const r = find(k); if (!map[r]) map[r] = ++m; map[k] = map[r]; }
  const box = new Int32Array((m + 1) * 5); for (let k = 0; k <= m; k++) { box[k * 5] = W; box[k * 5 + 1] = H; box[k * 5 + 2] = -1; box[k * 5 + 3] = -1; }
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) { if (!lab[i]) continue; const k = map[lab[i]]; lab[i] = k; const o = k * 5; if (x < box[o]) box[o] = x; if (y < box[o + 1]) box[o + 1] = y; if (x > box[o + 2]) box[o + 2] = x; if (y > box[o + 3]) box[o + 3] = y; box[o + 4]++; }
  return { lab, n: m, box };
}

function sparse(on, lab, W) { // same as components, from a sorted list of pixels; lab is cleaned after use
  const par = [0]; const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (let t = 0; t < on.length; t++) { const i = on[t]; const x = i % W; let a = x > 0 ? lab[i - 1] : 0; if (i >= W) for (let d = x > 0 ? -1 : 0; d <= (x < W - 1 ? 1 : 0); d++) { const b = lab[i - W + d]; if (!b) continue; if (!a) a = b; else if (a !== b) { const ra = find(a); const rb = find(b); if (ra !== rb) par[rb] = ra; a = ra; } } if (!a) { a = par.length; par.push(a); } lab[i] = a; }
  const map = new Int32Array(par.length); let n = 0; for (let k = 1; k < par.length; k++) { const r = find(k); if (!map[r]) map[r] = ++n; map[k] = map[r]; }
  const box = new Int32Array((n + 1) * 5); for (let k = 0; k <= n; k++) { box[k * 5] = 1e9; box[k * 5 + 1] = 1e9; box[k * 5 + 2] = -1; box[k * 5 + 3] = -1; }
  for (let t = 0; t < on.length; t++) { const i = on[t]; const o = map[lab[i]] * 5; lab[i] = 0; const x = i % W; const y = (i - x) / W; if (x < box[o]) box[o] = x; if (y < box[o + 1]) box[o + 1] = y; if (x > box[o + 2]) box[o + 2] = x; if (y > box[o + 3]) box[o + 3] = y; box[o + 4]++; }
  return { n, box };
}

const dilate1 = (m, W, H) => { // 3 x 3
  const o = new Uint8Array(W * H);
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) { if (!m[i]) continue; const a = x > 0 ? -1 : 0; const b = x < W - 1 ? 1 : 0; for (let k = y > 0 ? i - W : i; k <= (y < H - 1 ? i + W : i); k += W) { o[k + a] = 1; o[k] = 1; o[k + b] = 1; } }
  return o;
};

// ---------- 1. marks and tiles ----------
// Rows without any ink inside a tall mark: a label sitting just above a body.
function splitRows(ink, lab, box, n, W, u) {
  const out = new Map();
  for (let k = 1; k <= n; k++) { const o = k * 5; const x0 = box[o] + 1; const y0 = box[o + 1] + 1; const x1 = box[o + 2]; const y1 = box[o + 3]; const h = y1 - y0; if (h < 17 * u || h > 60 * u || x1 - x0 > 160 * u || x1 - x0 < 8 * u) continue;
    const cuts = []; let a = -1; for (let y = y0 + Math.ceil(5 * u); y <= y1 - Math.ceil(5 * u); y++) { let any = false; for (let x = x0; x < x1; x++) if (ink[y * W + x] && lab[y * W + x] === k) { any = true; break; } if (!any) { if (a < 0) a = y; } else if (a >= 0) { cuts.push([a, y]); a = -1; } }
    if (cuts.length) out.set(k, cuts); }
  return out;
}
// Columns without ink inside a mark, where the pieces on each side do not have the same height:
// a coin or a pin and its label. Letters of one word stay together.
function splitCols(m, ink, lab, W, u) {
  const w = m.x1 - m.x0; const h = m.y1 - m.y0; if (h < 9 * u || w < 1.25 * h) return [m];
  const seg = []; let cur = null; let gap = 0;
  for (let x = m.x0; x <= m.x1; x++) { let a = -1; let b = -1; let c = 0; if (x < m.x1) for (let y = m.y0; y < m.y1; y++) if (ink[y * W + x] && lab[y * W + x] === m.k) { if (a < 0) a = y; b = y + 1; c++; } if (a < 0) { if (cur) { seg.push(cur); cur = null; } gap++; continue; } if (!cur) { cur = { x0: x, x1: x + 1, y0: a, y1: b, c: 0, k: m.k, gap }; } cur.x1 = x + 1; cur.y0 = Math.min(cur.y0, a); cur.y1 = Math.max(cur.y1, b); cur.c += c; gap = 0; }
  if (seg.length < 2) return [m];
  const hOf = (q) => q.y1 - q.y0; const out = [seg[0]]; for (let i = 1; i < seg.length; i++) { const A = out.at(-1); const B = seg[i]; const small = Math.min(hOf(A), hOf(B)); const big = Math.max(hOf(A), hOf(B)); const round = (q) => hOf(q) >= 9 * u && q.x1 - q.x0 >= 0.7 * hOf(q) && q.x1 - q.x0 <= 1.4 * hOf(q); const tall = hOf(A) > hOf(B) ? A : B; const flat = (q) => { if (!round(q)) return false; let c = 0; const g = Math.round(3 * u); for (let y = q.y0 + g; y < q.y1 - g; y++) for (let x = q.x0 + g; x < q.x1 - g; x++) c += ink[y * W + x]; return c === 0 && q.c > 2 * hOf(q); }; if ((B.gap >= 1 && (flat(A) || flat(B))) || (big >= 1.35 * small && small >= 5 * u && round(tall) && tall.y0 < (A === tall ? B.y0 : A.y0) - 1 && tall.y1 > (A === tall ? B.y1 : A.y1) + 1)) out.push(B); else { A.x1 = B.x1; A.y0 = Math.min(A.y0, B.y0); A.y1 = Math.max(A.y1, B.y1); A.c += B.c; } }
  return out;
}
// The content of a frame (badge, button, key) whose outline is glued to it: the parts that do not
// touch the border of its box. Null when there is none, or when the mark looks like an icon.
function peel(m, ink, lab, W, u, px) {
  const w = m.x1 - m.x0; const h = m.y1 - m.y0; if (h < 13 * u || w < 14 * u) return null;
  const square = w < 1.3 * h && h < 24 * u; // an icon, unless it is a filled shape with a short text in it
  if (square) { if (h < 16 * u) return null; let c = 0; const mx = (m.x0 + m.x1) >> 1; const my = (m.y0 + m.y1) >> 1; const o = Math.round(3 * u); const i = Math.round(4 * u); const far = (ax, ay, bx, by) => { if (ax < 0 || ay < 0 || ax >= W) return false; const p = (ay * W + ax) * 4; const q = (by * W + bx) * 4; return Math.max(Math.abs(px[p] - px[q]), Math.abs(px[p + 1] - px[q + 1]), Math.abs(px[p + 2] - px[q + 2])) > 24; }; if (far(m.x0 - o, my, m.x0 + i, my)) c++; if (far(m.x1 + o, my, m.x1 - 1 - i, my)) c++; if (far(mx, m.y0 - o, mx, m.y0 + i)) c++; if (far(mx, m.y1 + o, mx, m.y1 - 1 - i)) c++; if (c < 3) return null; }
  const sub = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (m.y0 + y) * W + m.x0 + x; if (ink[i] && lab[i] === m.k) sub[y * w + x] = 1; }
  const c = components(sub, w, h); if (c.n < 2) return null; let x0 = 1e9; let y0 = 1e9; let x1 = -1; let y1 = -1; let n = 0; let edge = 0;
  for (let k = 1; k <= c.n; k++) { const o = k * 5; const B = c.box; if (B[o] <= 0 || B[o + 1] <= 0 || B[o + 2] >= w - 1 || B[o + 3] >= h - 1) { if (B[o + 2] - B[o] > 0.8 * w && B[o + 3] - B[o + 1] > 0.8 * h) edge = 1; continue; } x0 = Math.min(x0, B[o]); y0 = Math.min(y0, B[o + 1]); x1 = Math.max(x1, B[o + 2]); y1 = Math.max(y1, B[o + 3]); n += B[o + 4]; }
  if (!edge || n < 8 || y1 - y0 < 4 * u) return null; if (square && (y1 - y0 > 0.68 * h || x1 - x0 > 0.85 * w)) return null;
  return { x0: m.x0 + x0, y0: m.y0 + y0, x1: m.x0 + x1 + 1, y1: m.y0 + y1 + 1, c: n, k: m.k };
}

// The letters inside a small filled disc or key, found by colour: what differs from its fill well
// inside its rim. For initials whose ink touches the rim.
function disc(m, px, W, H, u) {
  const w = m.x1 - m.x0; const h = m.y1 - m.y0; if (h < 15 * u || h > 36 * u || w < 0.8 * h || w > 1.35 * h) return null;
  const n = new Map(); let tot = 0; const bin = (q) => (px[q] >> 4) * 256 + (px[q + 1] >> 4) * 16 + (px[q + 2] >> 4); const cx = (m.x0 + m.x1 - 1) / 2; const cy = (m.y0 + m.y1 - 1) / 2; const rx = w / 2; const ry = h / 2; const in_ = (x, y, k) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= k * k;
  for (let y = m.y0; y < m.y1; y++) for (let x = m.x0; x < m.x1; x++) if (in_(x, y, 0.86)) { const b = bin((y * W + x) * 4); n.set(b, (n.get(b) ?? 0) + 1); tot++; }
  let best = 0; let top = 0; for (const [b, c] of n) if (c > top) { top = c; best = b; } if (top < 0.22 * tot) return null; let r = 0; let g = 0; let b = 0; let c = 0; for (let y = m.y0; y < m.y1; y++) for (let x = m.x0; x < m.x1; x++) if (in_(x, y, 0.86)) { const q = (y * W + x) * 4; if (bin(q) === best) { r += px[q]; g += px[q + 1]; b += px[q + 2]; c++; } } r /= c; g /= c; b /= c;
  const d = (x, y) => { const q = (y * W + x) * 4; return Math.abs(px[q] - r) + Math.abs(px[q + 1] - g) + Math.abs(px[q + 2] - b); }; const e = Math.round(2 * u); let out = 0; for (const [x, y] of [[m.x0 - e, cy], [m.x1 - 1 + e, cy], [cx, m.y0 - e], [cx, m.y1 - 1 + e]]) { const X = Math.round(x); const Y = Math.round(y); if (X < 0 || Y < 0 || X >= W || Y >= H || d(X, Y) > 60) out++; } if (out < 3) return null;
  // Rows of the letters, from the middle outwards: the rim and its shadow are not part of them.
  const row = (y) => { let k = 0; for (let x = m.x0; x < m.x1; x++) if (in_(x, y, 0.82) && d(x, y) > 150) k++; return k; }; let y0 = Math.round(cy); for (const e of [0, -1, 1, -2, 2]) if (row(Math.round(cy) + e)) { y0 = Math.round(cy) + e; break; } let y1 = y0; while (y0 > m.y0 && row(y0 - 1)) y0--; while (y1 < m.y1 - 1 && row(y1 + 1)) y1++;
  let x0 = 1e9; let x1 = -1; let k = 0; let flat = 0; for (let y = m.y0; y < m.y1; y++) for (let x = m.x0; x < m.x1; x++) if (in_(x, y, 0.82)) { const v = d(x, y); if (v < 40) flat++; if (v > 150 && y >= y0 && y <= y1) { k++; if (x < x0) x0 = x; if (x > x1) x1 = x; } }
  if (k < 10 * u * u || flat < 0.3 * tot || y1 - y0 + 1 < 4.5 * u || y1 - y0 + 1 > 0.68 * h || x1 - x0 + 1 > 0.86 * w || x1 - x0 + 1 < 0.5 * (y1 - y0 + 1)) return null;
  return { x0, y0, x1: x1 + 1, y1: y1 + 1, c: k, k: m.k };
}

// Thin strokes on any background: closing - Y (dark strokes) and Y - opening (light strokes), 7 x 7,
// computed only in the blocks where `near` is set.
const lumaOf = (px, n) => { const Y = new Uint8Array(n); for (let i = 0, q = 0; i < n; i++, q += 4) Y[i] = (px[q] * 77 + px[q + 1] * 150 + px[q + 2] * 29) >> 8; return Y; };
const max3 = (a, o, d, len) => { const n = len - d; for (let i = d; i < n; i++) o[i] = Math.max(a[i - d], a[i], a[i + d]); for (let i = 0; i < d; i++) { o[i] = a[i]; o[len - 1 - i] = a[len - 1 - i]; } };
const min3 = (a, o, d, len) => { const n = len - d; for (let i = d; i < n; i++) o[i] = Math.min(a[i - d], a[i], a[i + d]); for (let i = 0; i < d; i++) { o[i] = a[i]; o[len - 1 - i] = a[len - 1 - i]; } };
const put = (out, c, Y, near, W, bx, by, xe, ye, w, M, sign) => { for (let y = by; y < ye; y++) { let k = (y - by + M) * w + M; for (let i = y * W + bx, e = y * W + xe; i < e; i++, k++) if (near[i] === 1) out[i] = sign * (c[k] - Y[i]); } };
function strokes(px, W, H, near, S) {
  const n = W * H; const Y = lumaOf(px, n); const dark = new Uint8Array(n); const light = new Uint8Array(n); const B = 64; const M = 6; const cap = (B + 2 * M) * (B + 2 * M);
  const src = new Uint8Array(cap); const t1 = new Uint8Array(cap); const t2 = new Uint8Array(cap); const c = new Uint8Array(cap);
  // Max or min over 7 x 7, by three samples 1 then 2 apart, along rows then columns; only the inside of the block is used.
  const wide = (w, len) => { max3(c, t1, 1, len); max3(t1, t2, 2, len); max3(t2, t1, w, len); max3(t1, c, 2 * w, len); };
  const thin = (w, len) => { min3(c, t1, 1, len); min3(t1, t2, 2, len); min3(t2, t1, w, len); min3(t1, c, 2 * w, len); };
  for (let by0 = 0; by0 < H; by0 += B) for (let bx0 = 0; bx0 < W; bx0 += B) {
    let any = false; const ye0 = Math.min(H, by0 + B); const xe0 = Math.min(W, bx0 + B); let bx = W; let xe = 0; let by = H; let ye = 0;
    for (let y = by0; y < ye0; y++) for (let x = bx0, i = y * W + bx0; x < xe0; x++, i++) if (near[i] === 1) { if (S[i]) any = true; if (x < bx) bx = x; if (x >= xe) xe = x + 1; if (y < by) by = y; ye = y + 1; }
    if (!any) continue; const w = xe - bx + 2 * M; const h = ye - by + 2 * M; const len = w * h;
    for (let y = 0, k = 0; y < h; y++) { const yy = Math.min(H - 1, Math.max(0, by - M + y)) * W; for (let x = 0; x < w; x++, k++) src[k] = Y[yy + Math.min(W - 1, Math.max(0, bx - M + x))]; }
    c.set(src); wide(w, len); thin(w, len); put(dark, c, Y, near, W, bx, by, xe, ye, w, M, 1);
    c.set(src); thin(w, len); wide(w, len); put(light, c, Y, near, W, bx, by, xe, ye, w, M, -1);
  }
  return { dark, light, Y };
}
const pixelsOf = (m) => { let c = 0; const n = m.length; for (let i = 0; i < n; i++) c += m[i]; const at = new Int32Array(c); for (let i = 0, k = 0; k < c; i++) if (m[i] === 1) at[k++] = i; return at; };
const offLines = (at, near, L, W, H) => { for (let k = 0; k < at.length; k++) { const i = at[k]; if (i < W || i >= (H - 1) * W) continue; const x = i % W; if ((L[i] & 3) !== 0 || (L[i - W] & L[i + W] & 1) !== 0 || (x > 0 && x < W - 1 && (L[i - 1] & L[i + 1] & 2) !== 0)) near[i] = 0; } };
const blocksOf = (at, W, bw, st) => { const b = new Int32Array(at.length); for (let k = 0; k < at.length; k++) { const i = at[k]; const x = i % W; b[k] = (((i - x) / W / st) | 0) * bw + ((x / st) | 0); } return b; };
const strong = (at, blk, hat, tv, part, m, on) => { let c = 0; for (let k = 0; k < at.length; k++) { const i = at[k]; const v = hat[i]; if (v < 26) continue; if (v >= tv[blk[k]] * part) { m[i] = 1; on[c++] = i; } } return c; };
const structureOf = (ink, lab, kind, n) => { const S = new Uint8Array(n); for (let i = 0; i < n; i++) if (ink[i] === 1) { const k = kind[lab[i]]; if (k === 2 || k === 4) S[i] = 1; } return S; };

function findTiles(img, p, u = 1) {
  const { w: W, h: H, data: px } = img; const n0 = W * H;
  const { gv, gh, ink } = inkMaps(px, W, H, p.thr);
  const L = straightLines(gv, gh, W, H, p.runH * u, p.runV * u);
  const { lab, n, box } = components(dilate1(ink, W, H), W, H);
  const mm = p.markMax * u; const splits = splitRows(ink, lab, box, n, W, u); const kind = new Uint8Array(n + 1); // 1 mark, 2 structure, 3 speck, 4 container (its content is read again)
  // Ink well inside a mark: letters are full of it, a dot or a square has none.
  const inkIn = (m, g) => { let c = 0; for (let y = m.y0 + g; y < m.y1 - g; y++) for (let x = m.x0 + g; x < m.x1 - g; x++) { const i = y * W + x; if (ink[i] && lab[i] === m.k) c++; } return c; };
  const cut = (m) => { const at = splits.get(m.k); if (!at) return [m]; const out = []; let y = m.y0; for (const [a, b] of at.concat([[m.y1, m.y1]])) { let x0 = 1e9; let x1 = -1; let c = 0; let y0 = -1; let y1 = -1; for (let yy = y; yy < a; yy++) for (let x = m.x0; x < m.x1; x++) if (ink[yy * W + x] && lab[yy * W + x] === m.k) { c++; if (x < x0) x0 = x; if (x + 1 > x1) x1 = x + 1; if (y0 < 0) y0 = yy; y1 = yy + 1; } if (c) out.push({ x0, y0, x1, y1, c, k: m.k }); y = b; } return out; };
  const B = (k) => { const o = k * 5; return { x0: box[o] + 1, y0: box[o + 1] + 1, x1: box[o + 2], y1: box[o + 3], c: box[o + 4], k }; }; // without the dilation ring, half-open
  const marks = []; const specks = []; const big = []; const frames = [];
  const sides = (m) => { const w = m.x1 - m.x0; const h = m.y1 - m.y0; let c = 0; const hr = (ys) => ys.some((y) => { let r = 0; let b = 0; for (let x = m.x0; x < m.x1; x++) { if (y >= 0 && y < H && gv[y * W + x]) { if (++r > b) b = r; } else r = 0; } return b >= 0.6 * w; }); const vr = (xs) => xs.some((x) => { let r = 0; let b = 0; for (let y = m.y0; y < m.y1; y++) { if (x >= 0 && x < W && gh[y * W + x]) { if (++r > b) b = r; } else r = 0; } return b >= 0.6 * h; }); if (hr([m.y0, m.y0 + 1])) c++; if (hr([m.y1 - 1, m.y1 - 2])) c++; if (vr([m.x0, m.x0 + 1])) c++; if (vr([m.x1 - 1, m.x1 - 2])) c++; return c; };
  for (let k = 1; k <= n; k++) for (const m of cut(B(k)).flatMap((q) => splitCols(q, ink, lab, W, u))) {
    const w = m.x1 - m.x0; const h = m.y1 - m.y0; const mn = Math.min(w, h); const mx = Math.max(w, h);
    if (mx <= 3.3 * u) { kind[k] = 3; specks.push(Object.assign(m, { speck: true })); continue; }
    m.slant = slantOf(m, ink, lab, W, u); if (m.slant) { m.badge = true; m.fill = 1; kind[k] = 1; marks.push(m); continue; }
    if (mn > mm || (mn <= 4.5 * u && mx >= 26 * u) || (mn <= 6.5 * u && mx >= 120 * u) || (mx >= 150 * u && m.c < 0.35 * w * h)) { kind[k] = 2; big.push(m); continue; }
    if (h <= 2 * u) { kind[k] = 3; specks.push(Object.assign(m, { speck: true, dash: true })); continue; }
    const marg = Math.round(Math.max(2 * u, 0.2 * mn)); m.fill = inkIn(m, marg) / Math.max(1, (w - 2 * marg) * (h - 2 * marg)); // ink density inside
   
    let inside = peel(m, ink, lab, W, u, px); if (!inside) { inside = disc(m, px, W, H, u); if (inside) { let a = 0; let b = 0; for (let y = inside.y0; y < inside.y1; y++) for (let x = inside.x0; x < inside.x1; x++) { const i = y * W + x; if (ink[i]) { a++; if (lab[i] === k) b++; } } if (b < 0.6 * a) inside = null; } } // its letters are a mark of their own otherwise
   
    if (inside) { inside.fill = 1; if (w <= 48 * u && h <= 28 * u) { m.core = inside; m.fill = 1; m.badge = true; kind[k] = 1; marks.push(m); } else { frames.push(m); inside.peeled = true; marks.push(inside); } continue; }
    m.box = mn >= 9 * u && mx <= 30 * u && mx <= 1.6 * mn && sides(m) >= 4; // check box, small square, button frame
    m.plain = m.box || (mn >= 6 * u && m.fill < 0.34); // a filled or hollow shape, not letters
    kind[k] = 1; marks.push(m);
  }
  // A plain shape that contains other marks, or is wide, is a container (button, pill, field): structure.
  for (const m of marks) if (m.plain) { const w = m.x1 - m.x0; const h = m.y1 - m.y0; const holds = marks.some((o) => o !== m && o.x0 >= m.x0 && o.x1 <= m.x1 && o.y0 >= m.y0 && o.y1 <= m.y1 && o.y1 - o.y0 >= 4 * u); if (holds || w > 2.2 * h || h > 2.6 * w) { kind[m.k] = 2; m.gone = true; big.push(m); } }
  // A mark with a straight edge along most of a side holds a frame glued to its text: read again.
  for (const m of marks) if (!m.gone && !m.plain) { const w = m.x1 - m.x0; const h = m.y1 - m.y0; if (w < 1.6 * h || h < 11 * u) continue; let best = 0; for (const y of [m.y0, m.y0 + 1, m.y1 - 1, m.y1 - 2]) { let run = 0; let r = 0; for (let x = m.x0; x < m.x1; x++) { if (gv[y * W + x]) { if (++r > run) run = r; } else r = 0; } if (run > best) best = run; } if (best >= 0.75 * w && best >= 24 * u) { kind[m.k] = 4; m.gone = true; big.push(m); } }
  const S = structureOf(ink, lab, kind, n0);
  for (const m of frames) for (let y = m.y0; y < m.y1; y++) for (let x = m.x0; x < m.x1; x++) { const i = y * W + x; if (ink[i] && lab[i] === m.k) S[i] = 1; } for (const m of marks) if (m.peeled) for (let y = m.y0; y < m.y1; y++) S.fill(0, y * W + m.x0, y * W + m.x1);
  let list = marks.filter((m) => !m.gone);
  const maybe = list.filter((m) => !m.plain && !m.box && !m.badge && !m.peeled && m.y1 - m.y0 >= 19 * u && m.x1 - m.x0 >= 1.2 * (m.y1 - m.y0)); for (const m of maybe) for (let y = m.y0; y < m.y1; y++) for (let x = m.x0; x < m.x1; x++) { const i = y * W + x; if (ink[i] && lab[i] === m.k) S[i] = 1; }
  // Second reading, only where ink belongs to structure: text that touches lines, roads, frames.
  let extra = [];
  if (big.length || maybe.length) {
    const near = dilate1(dilate1(S, W, H), W, H);
    offLines(pixelsOf(near), near, L, W, H); const { dark, light, Y } = strokes(px, W, H, near, S); const at = pixelsOf(near); const lab2 = new Int32Array(n0); const m = new Uint8Array(n0); const buf = new Int32Array(at.length); let used = 0;
    const st = 8 * Math.max(1, Math.round(u)); const bw = Math.ceil(W / st); const blk = blocksOf(at, W, bw, st);
    for (const hat of [dark, light]) { const tv = localMax(hat, at, blk, bw, Math.ceil(H / st)); for (const part of [0.28, 0.46]) {
      const lim = 0; for (let k = 0; k < used; k++) m[buf[k]] = 0; used = strong(at, blk, hat, tv, part, m, buf); if (!used) continue; const on = buf.subarray(0, used);
      const q = sparse(on, lab2, W); const gl = [];
      for (let k = 1; k <= q.n; k++) { const o = k * 5; const w = q.box[o + 2] - q.box[o] + 1; const h = q.box[o + 3] - q.box[o + 1] + 1; if (h > 14 * u && w > 1.5 * h && q.box[o + 4] < 0.3 * w * h) continue; if (h >= 6 * u && h <= 16 * u && w > 2.2 * h) { const cut = offLine(m, W, q.box[o], q.box[o + 1], w, h, u); if (cut) { gl.push(...cut); continue; } } if (h < 4 * u || h > 26 * u || w > 3.2 * h + 14 * u || w < 1) { if (h >= 1 && h < 4 * u && w <= 4 * u) gl.push({ x0: q.box[o], y0: q.box[o + 1], x1: q.box[o + 2] + 1, y1: q.box[o + 3] + 1, c: q.box[o + 4], speck: true }); continue; } gl.push({ x0: q.box[o], y0: q.box[o + 1], x1: q.box[o + 2] + 1, y1: q.box[o + 3] + 1, c: q.box[o + 4], lim }); }
      for (const g of lines(gl, L, W, u)) { const solid = g.parts.filter((x) => !x.speck); const w = g.x1 - g.x0; const h = g.y1 - g.y0; if (h > 30 * u) continue; const one = solid.length < 2 && h >= 6 * u && h <= 14 * u && w >= 0.55 * h && w <= 1.15 * h; if (!one && w < 1.15 * h) continue; if (solid.length < 2 && !one && w < (h <= 13 * u ? 1 : 1.8) * h) continue; if (!trim(g, u) || !texty(px, W, g)) continue; let c = 0; let v = 0; let ys = 0; for (let y = g.y0; y < g.y1; y++) for (let x = g.x0; x < g.x1; x++) { const i = y * W + x; if (m[i]) { c++; v += hat[i]; ys += Y[i]; } } g.power = v / Math.max(1, c); ys /= Math.max(1, c); g.ys = ys; g.ring = ringLuma(Y, L, W, H, g, [3, 4]); g.pol = hat === dark ? 0 : 1; if (Math.abs(ys - g.ring) < 0.5 * g.power) { g.ring = ringLuma(Y, L, W, H, g, [2], 0.3 * g.power); if (g.ring === null || Math.abs(ys - g.ring) < 0.5 * g.power) continue; } // a tight pill: look nearer
        { const side = (xs) => { const v = []; for (const x of xs) if (x >= 0 && x < W) for (let y = g.y0; y < g.y1; y++) if (!(L[y * W + x] & 3)) v.push(Y[y * W + x]); return v.length ? v.sort((a, b) => a - b)[v.length >> 1] : -999; }; const a = side([g.x0 - 3, g.x0 - 4]); const b = side([g.x1 + 2, g.x1 + 3]); if (Math.abs(ys - a) < 0.35 * g.power && Math.abs(ys - b) < 0.35 * g.power) continue; } g.x0 = Math.max(0, g.x0 - 1); g.y0 = Math.max(0, g.y0 - 1); g.x1 = Math.min(W, g.x1 + 1); g.y1 = Math.min(H, g.y1 + 1); g.second = true; extra.push(g); }
    } }
    // Dark on light or light on dark: the wrong reading is made of the background of the right one.
    { const bad = new Set(); for (const a of extra) for (const b of extra) if (a.pol !== b.pol && overlap(a, b) > 0.3 && Math.abs(a.ys - b.ring) < 0.35 * b.power && (Math.abs(b.ys - a.ring) >= 0.35 * a.power || (a.x0 <= b.x0 && a.y0 <= b.y0 && a.x1 >= b.x1 && a.y1 >= b.y1 && (a.x1 - a.x0) * (a.y1 - a.y0) > 1.3 * (b.x1 - b.x0) * (b.y1 - b.y0)))) bad.add(a); // white text on a pill on a white card: the inner one is the text
      if (bad.size) extra = extra.filter((g) => !bad.has(g)); }
    // The same text found at two limits or in both polarities: keep the fuller one.
    const worth = (g) => { const h = g.y1 - g.y0; let c = 0; for (const m of g.parts) if (!m.speck) { const mw = m.x1 - m.x0; const mh = m.y1 - m.y0; if (mh > 0.4 * h) c += Math.min(mw, 1.7 * mh) - (mw > 2.6 * mh ? 0.5 * mw : 0); } return c * Math.min(2.5, g.power / 60); }; extra.sort((a, b) => worth(b) - worth(a));
    const keep = []; for (const g of extra) { if (keep.some((k) => overlap(k, g) > 0.3)) continue; keep.push(g); } extra = keep;
  }
  for (const m of maybe) { const by = extra.filter((g) => overlap(g, m) > 0.4); if (by.length && Math.max(...by.map((g) => g.y1 - g.y0)) < 0.68 * (m.y1 - m.y0)) { m.gone = true; continue; } extra = extra.filter((g) => !by.includes(g)); for (let y = m.y0; y < m.y1; y++) for (let x = m.x0; x < m.x1; x++) { const i = y * W + x; if (lab[i] === m.k) S[i] = 0; } }
  list = list.filter((m) => !m.gone);
  const groups = lines(list.filter((m) => !m.box && !m.badge).concat(specks), L, W, u).map((g) => (g.parts.length === 1 && g.parts[0].plain ? { ...g, plain: true } : g));
  for (const m of list) if (m.box || m.badge) groups.push({ ...m, parts: [m], plain: true });
  // First and second readings of one line meet (a word that touches a rule, its neighbour that does not).
  let tiles = groups; for (const g of extra) { let keepG = true; tiles = tiles.filter((t) => { if (overlap(t, g) > 0.5 && !t.plain) { if ((t.x1 - t.x0) * (t.y1 - t.y0) >= 0.6 * (g.x1 - g.x0) * (g.y1 - g.y0)) { keepG = false; return true; } join(g, t); return false; } return true; }); if (keepG) tiles.push(g); }
  tiles = absorb(lines(tiles.filter((t) => !t.plain).map((t) => ({ x0: t.x0, y0: t.y0, x1: t.x1, y1: t.y1, c: t.c, second: t.second, letter: t.letter, peeled: t.parts.some((m) => m.peeled), sub: t.parts })), L, W, u).map((g) => { const parts = g.parts.flatMap((m) => m.sub); return { ...g, parts, second: g.parts.some((m) => m.second), letter: g.parts.every((m) => m.letter) ? Math.max(...g.parts.map((m) => m.letter)) : undefined }; }), tiles.filter((t) => t.plain), u);
  if (big.length || maybe.length) { const found = []; for (const m of blobs(px, ink, S, W, H, u).sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0))) if (!found.some((o) => overlap(o, m) > 0.6)) found.push(m); /* the white eye of a pin belongs to the pin */ const g = Math.round(3 * u); const touch = (a, o) => a.x0 - g < o.x1 && o.x0 - g < a.x1 && a.y0 - g < o.y1 && o.y0 - g < a.y1;
    for (const m of found) { let near = 0; for (const o of found) if (o !== m && touch(m, o)) near++; if (near >= 2 || (near && found.length > 24)) continue; // cells of a grid, pieces of a photo: structure
      if (tiles.some((t) => overlap(t, m) > 0.05)) continue; const e = Math.round(2 * u); const core = disc({ x0: m.x0 + e, y0: m.y0 + e, x1: m.x1 - e, y1: m.y1 - e }, px, W, H, u); if (core) m.core = core; tiles.push({ ...m, parts: [m], plain: true, solid: true, second: true }); } }
  tiles = tiles.filter((t) => { const w = t.x1 - t.x0; const h = t.y1 - t.y0; return Math.max(w, h) >= 7.5 * u || (Math.min(w, h) >= 5 * u && t.c >= 0.55 * w * h); });
  { const dots = tiles.filter((t) => t.parts.every((m) => m.plain && !m.core) && Math.max(t.x1 - t.x0, t.y1 - t.y0) <= 20 * u); if (dots.length > 90) tiles = tiles.filter((t) => !dots.includes(t)); } // a cloud of points
  tiles = tiles.flatMap((t) => (t.plain || t.letter ? [t] : bySize(t, u)));
  for (const t of tiles) measure(t, px, W, H, u, ink, lab);
  agree(tiles, u);
  // A line cut by the edge of the page looks smaller than it is: it takes the usual size.
  { const e = tiles.filter((t) => !t.icon).map((t) => t.em).sort((a, b) => a - b); const mid = e[e.length >> 1] ?? 14 * u; for (const t of tiles) if (!t.icon && (t.y0 <= 1 || t.y1 >= H - 1)) t.em = Math.max(t.em, mid); }
  for (const t of tiles) if (t.second) for (let y = Math.max(0, t.y0 - 2); y < Math.min(H, t.y1 + 2); y++) for (let x = Math.max(0, t.x0 - 2); x < Math.min(W, t.x1 + 2); x++) { const i = y * W + x; if (!(L[i] & 3)) S[i] = 0; }
  return { tiles, S, L, ink };
}

const overlap = (a, b) => { const x = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0); const y = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0); return x > 0 && y > 0 ? (x * y) / Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0)) : 0; };
const join = (a, b) => { a.x0 = Math.min(a.x0, b.x0); a.y0 = Math.min(a.y0, b.y0); a.x1 = Math.max(a.x1, b.x1); a.y1 = Math.max(a.y1, b.y1); a.c += b.c; a.parts.push(...b.parts); };
// Boxes that still overlap: a text over a plain mark (digit on a pin) or two crossing texts become one tile.
function absorb(texts, plains, u) {
  const out = texts.slice(); for (const m of plains) { const i = out.findIndex((t) => overlap(t, m) > 0.25); if (i >= 0) join(out[i], m); else out.push(m); }
  const merge = (i, j) => { join(out[i], out[j]); if (out[j].second) out[i].second = true; out.splice(j, 1); };
  for (let i = 0; i < out.length;) { let j = i + 1; while (j < out.length && overlap(out[i], out[j]) <= 0.2) j++; if (j >= out.length) { i++; continue; } merge(i, j); for (let a = 0; a < i;) { if (overlap(out[a], out[i]) > 0.2) { merge(a, i); i = a; a = 0; } else a++; } }
  return out;
}

const icony = (m, u) => { const w = m.x1 - m.x0; const h = m.y1 - m.y0; return h >= 13 * u && w <= 1.6 * h && h <= 1.6 * w; };

// Marks of one line of text, close to each other: union by neighbourhood and common base line.
function lines(marks, L, W, u) {
  const all = marks.slice().sort((a, b) => a.x0 - b.x0); const par = all.map((_, i) => i);
  const find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  const vline = (x0, x1, y0, y1) => { if (!L || x1 <= x0) return false; const need = Math.max(3, (y1 - y0) * 0.8); for (let x = x0; x < x1; x++) { let k = 0; for (let y = y0; y < y1; y++) if (L[y * W + x] & 6) k++; if (k >= need) return true; } return false; };
  for (let i = 0; i < all.length; i++) {
    const A = all[i]; const ha = A.y1 - A.y0; const reach = A.x1 + 13 * u;
    for (let j = i + 1; j < all.length; j++) {
      const B = all[j]; if (B.x0 > reach) break;
      if (!A.peeled !== !B.peeled) continue;
      const hb = B.y1 - B.y0; const gap = B.x0 - A.x1; const ov = Math.min(A.y1, B.y1) - Math.max(A.y0, B.y0); const vgap = -ov;
      const big = Math.max(ha, hb); const lo = Math.min(ha, hb); let ok = false;
      if (A.speck || B.speck) { // dot of an i, full stop, colon, hyphen, accent
        const s = A.speck ? A : B; const o = A.speck ? B : A; if (o.speck) continue; const ho = o.y1 - o.y0;
        ok = gap <= (s.dash ? 4 : s.y0 > o.y0 + 0.2 * ho && s.y1 < o.y1 - 0.2 * ho ? Math.max(3.2, Math.min(6, 0.5 * ho / u)) : 3.2) * u && s.y0 >= o.y0 - 3 * u - 0.25 * ho && s.y1 <= o.y1 + 2 * u + 0.1 * ho;
      } else if (ov > 0 && gap < 0 && ov >= 0.5 * lo) { const t = ha > hb ? A : B; ok = big <= 1.9 * lo || t.x1 - t.x0 <= 0.55 * big; } // overlapping letters (slanted, kerned)
      else {
        const base = Math.abs(A.y1 - B.y1) <= Math.max(1.5 * u, 0.3 * big) && big <= 2.6 * lo; // same line, with or without a descender
        const mid = Math.abs(A.y0 - B.y0) <= Math.max(1.5 * u, 0.34 * big);
        const G = Math.max(4.5 * u, Math.min(13 * u, (Math.abs(A.y1 - B.y1) <= 1.2 * u || big <= 1.25 * lo ? 0.86 : 0.62) * Math.min(big, 1.6 * lo)));
        const flush = big <= 2.2 * lo && (Math.abs(A.y1 - B.y1) <= 1.2 * u || Math.abs(A.y0 - B.y0) <= 1.2 * u); // same base line or same top (n and g)
        ok = gap <= G && ov >= 0.45 * lo && ((base && mid) || flush) && vgap < 0;
        if (ok && big > 1.7 * lo) { const t = ha > hb ? A : B; if (t.x1 - t.x0 > 0.55 * big || Math.min(Math.abs(A.y1 - B.y1), Math.abs(A.y0 - B.y0)) > 0.12 * big + u) ok = false; }
        if (ok && (A.plain || B.plain)) ok = gap <= 3 * u && Math.abs(A.y1 - B.y1) <= Math.max(1, 0.08 * big) && big <= 1.6 * lo;
        if (!ok && lo <= 0.6 * big && gap <= Math.min(9 * u, 0.62 * big)) { const s = ha < hb ? A : B; const o = s === A ? B : A; ok = !s.plain && !o.plain && s.y0 >= o.y0 - u && s.y1 <= o.y1 + u && s.x1 - s.x0 <= 1.6 * big && s.x1 - s.x0 >= 1.2 * (s.y1 - s.y0) && big <= 24 * u; if (!ok) ok = !s.plain && !o.plain && Math.max(s.x1 - s.x0, s.y1 - s.y0) <= Math.min(8 * u, 0.62 * big) && gap <= Math.min(6 * u, 0.5 * big) && s.y0 >= o.y0 - 2 * u && s.y1 <= o.y1 + 0.35 * big && big <= 24 * u; } // = ~ and dashes; comma, quote, star
        if (ok && gap >= 3.5 * u && icony(A, u) && icony(B, u)) ok = false;
        if (ok && gap >= 5 * u && icony(A, u) !== icony(B, u) && big >= 1.3 * lo) ok = false; // an icon at the end of a line // a row of icons: one tile each
      }
      if (!ok) continue;
      if (gap >= 1 && vline(A.x1, B.x0, Math.max(A.y0, B.y0), Math.min(A.y1, B.y1))) continue;
      const ra = find(i); const rb = find(j); if (ra !== rb) par[rb] = ra;
    }
  }
  const g = new Map(); all.forEach((m, i) => { const r = find(i); let t = g.get(r); if (!t) g.set(r, (t = { x0: 1e9, y0: 1e9, x1: -1, y1: -1, c: 0, parts: [] })); t.x0 = Math.min(t.x0, m.x0); t.y0 = Math.min(t.y0, m.y0); t.x1 = Math.max(t.x1, m.x1); t.y1 = Math.max(t.y1, m.y1); t.c += m.c; t.parts.push(m); });
  return [...g.values()].filter((t) => !t.parts.every((m) => m.speck));
}

// A title and a smaller text on the same line: two tiles, each with its own scale.
function bySize(t, u) {
  const v = t.parts.filter((m) => !m.speck).sort((a, b) => a.x0 - b.x0); if (v.length < 2 || t.x1 - t.x0 < 60 * u) return [t];
  // Height of the tallest letters of a side above its base line; tails (p, g, commas) only lower the bottom.
  const side = (l) => { const x = l.at(-1).x1 - l[0].x0; const H0 = Math.max(...l.map((m) => m.y1 - m.y0)); const w = l.filter((m) => m.y1 - m.y0 >= 0.45 * H0).sort((a, b) => a.y1 - b.y1); const all = w.reduce((s, m) => s + m.x1 - m.x0, 0); let c = 0; let b = 0; for (const m of w) { c += m.x1 - m.x0; b = m.y1; if (c >= 0.25 * all) break; } return { x, a: Math.max(...l.map((m) => b - m.y0)) }; };
  let end = v[0].x1; for (let i = 1; i < v.length; i++) { const gap = v[i].x0 - end; end = Math.max(end, v[i].x1); if (gap < 6 * u) continue; const A = side(v.slice(0, i)); const B = side(v.slice(i)); const lo = Math.min(A.a, B.a); const hi = Math.max(A.a, B.a); if (gap < 0.75 * hi || A.x < 30 * u || B.x < 30 * u || lo < 5 * u || hi < 1.27 * lo || hi > 2.2 * lo) continue;
    const cut = v[i].x0 - gap / 2; const make = (parts) => ({ ...t, parts, x0: Math.min(...parts.map((m) => m.x0)), y0: Math.min(...parts.map((m) => m.y0)), x1: Math.max(...parts.map((m) => m.x1)), y1: Math.max(...parts.map((m) => m.y1)), c: parts.reduce((s, m) => s + m.c, 0) }); return [make(t.parts.filter((m) => (m.x0 + m.x1) / 2 < cut)), ...bySize(make(t.parts.filter((m) => (m.x0 + m.x1) / 2 >= cut)), u)]; }
  return [t];
}

// A line of text keeps only what stands on its base line (which may slope a little): bits of
// curves, roads and rules leave.
function trim(g, u) {
  const solid = g.parts.filter((m) => !m.speck); if (solid.length < 3) return true;
  const mid = (m) => (m.x0 + m.x1) / 2; const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
  const like = solid.filter((m) => m.x1 - m.x0 <= 2.6 * (m.y1 - m.y0)); const ref = like.length >= 2 ? like : solid; const H0 = med(ref.map((m) => m.y1 - m.y0));
  let slope = 0; if (ref.length >= 5) { const v = []; for (let i = 0; i < ref.length; i++) for (let j = i + 1; j < ref.length; j++) { const dx = mid(ref[j]) - mid(ref[i]); if (Math.abs(dx) > 1.5 * H0) v.push((ref[j].y1 - ref[i].y1) / dx); } if (v.length) slope = med(v); if (Math.abs(slope) > 0.14) slope = 0; }
  const base = (m) => m.y1 - slope * (mid(m) - g.x0); let b0 = 0; let bc = -1; for (const m of ref) { let c = 0; for (const o of ref) if (Math.abs(base(o) - base(m)) <= 1.2 * u) c++; if (c > bc) { bc = c; b0 = base(m); } }
  const hs = ref.filter((m) => Math.abs(base(m) - b0) <= 1.2 * u).map((m) => m.y1 - m.y0).sort((x, y) => x - y); const h = hs[Math.floor(hs.length * 0.7)];
  g.parts = g.parts.filter((m) => { const b = base(m); const t = b - (m.y1 - m.y0); const mw = m.x1 - m.x0; const mh = m.y1 - m.y0; if (m.speck) return t >= b0 - 1.32 * h - 0.5 * u && b < b0 + 0.45 * h; if (b > b0 + 0.5 * h || t < b0 - 1.55 * h) return false; if (t > b0 - 2 * u && mw > 4 * u) return false; if (b < b0 - 0.75 * h && mw > 4 * u) return false; if (mw > 3.5 * mh && mh < 0.6 * h) return false; if (mw <= 2 * u && mh > 1.35 * h) return false; return true; });
  if (g.parts.filter((m) => !m.speck).length < 1) return false; g.x0 = Math.min(...g.parts.map((m) => m.x0)); g.y0 = Math.min(...g.parts.map((m) => m.y0)); g.x1 = Math.max(...g.parts.map((m) => m.x1)); g.y1 = Math.max(...g.parts.map((m) => m.y1)); g.letter = h;
  return true;
}
// Background of a line of text: the usual brightness just outside its box. The gaps between letters
// also look like thin strokes, but of the colour of that background.
function ringLuma(Y, L, W, H, g, at, even = 0) { // even: the ring must be of one colour, within this
  const v = []; const add = (x, y) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const i = y * W + x; if (!(L[i] & 3)) v.push(Y[i]); };
  for (const d of at) { for (let x = g.x0 - 2; x < g.x1 + 2; x++) { add(x, g.y0 - d); add(x, g.y1 - 1 + d); } for (let y = g.y0; y < g.y1; y++) { add(g.x0 - d, y); add(g.x1 - 1 + d, y); } }
  if (!v.length) return 0; const m = v.sort((a, b) => a - b)[v.length >> 1]; if (even) { let c = 0; for (const x of v) if (Math.abs(x - m) <= even) c++; if (c < 0.8 * v.length) return null; } return m;
}
// Strongest stroke round each place, by blocks (3 x 3 blocks).
function localMax(hat, at, blk, bw, bh) {
  const a = new Uint8Array(bw * bh); for (let k = 0; k < at.length; k++) { const v = hat[at[k]]; if (v > a[blk[k]]) a[blk[k]] = v; }
  const v = new Uint8Array(bw * bh); for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { let m = 0; for (let j = Math.max(0, y - 1); j <= Math.min(bh - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(bw - 1, x + 1); i++) if (a[j * bw + i] > m) m = a[j * bw + i]; v[y * bw + x] = m; } return v;
}

// The whole of a coloured shape from one of its pixels: a pin keeps its tip. Not when it runs away
// (a marker drawn on a line of its own colour).
function grow(px, W, H, i0, [r, g, b], box, u, done) {
  const m = Math.round(12 * u); const X0 = Math.max(0, box[0] - m); const Y0 = Math.max(0, box[1] - m); const X1 = Math.min(W - 1, box[2] + m); const Y1 = Math.min(H - 1, box[3] + m); const w = X1 - X0 + 1; const seen = new Uint8Array(w * (Y1 - Y0 + 1)); const st = new Int32Array(seen.length); let sp = 0; st[sp++] = i0; let x0 = 1e9; let y0 = 1e9; let x1 = -1; let y1 = -1; seen[(((i0 / W) | 0) - Y0) * w + (i0 % W) - X0] = 1;
  const go = (x, y) => { const k = (y - Y0) * w + x - X0; if (seen[k]) return; seen[k] = 1; const i = y * W + x; const q = i * 4; if (Math.abs(px[q] - r) + Math.abs(px[q + 1] - g) + Math.abs(px[q + 2] - b) < 90) st[sp++] = i; };
  while (sp) { const i = st[--sp]; const x = i % W; const y = (i - x) / W; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (x === X0 || y === Y0 || x === X1 || y === Y1) return; go(x - 1, y); go(x + 1, y); go(x, y - 1); go(x, y + 1); }
  if (x1 - x0 <= 1.7 * (box[2] - box[0]) + 4 * u && y1 - y0 <= 1.9 * (box[3] - box[1]) + 4 * u) done([Math.min(x0, box[0]), Math.min(y0, box[1]), Math.max(x1, box[2]), Math.max(y1, box[3])]);
}

// Small solid areas closed in by an edge and of another colour than what surrounds them (pin, dot,
// token), when their edge touches the structure.
const startsOf = (free, S, W, H) => { const f = new Uint8Array(W * H); let c = 0; for (let y = 1; y < H - 1; y++) for (let i = y * W + 1, e = y * W + W - 1; i < e; i++) if ((S[i - 1] | S[i - W]) !== 0 && free[i] === 1) { f[i] = 1; c++; } const o = new Int32Array(c); for (let i = 0, k = 0; k < c; i++) if (f[i] === 1) o[k++] = i; return o; };
function blobs(px, ink, S, W, H, u) {
  const n0 = W * H; const free = new Uint8Array(n0); for (let i = 0; i < n0; i++) free[i] = ink[i] ^ 1; const out = []; const lim = 34 * u; const seen = new Uint8Array(n0); const stack = new Int32Array(4096);
  const starts = startsOf(free, S, W, H);
  for (let t = 0; t < starts.length; t++) { const i0 = starts[t]; if (seen[i0]) continue; const x = i0 % W; const y = (i0 - x) / W; // starts against a structure edge
    let sp = 0; stack[sp++] = i0; seen[i0] = 1; let x0 = x; let x1 = x; let y0 = y; let y1 = y; let c = 0; let ok = true; let r = 0; let g = 0; let b = 0;
    while (sp) { const i = stack[--sp]; const xx = i % W; const yy = (i - xx) / W; c++; r += px[i * 4]; g += px[i * 4 + 1]; b += px[i * 4 + 2]; if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (yy < y0) y0 = yy; if (yy > y1) y1 = yy; if (x1 - x0 > lim || y1 - y0 > lim || sp > 4080) { ok = false; break; } let j = i - 1; if (free[j] && !seen[j]) { seen[j] = 1; stack[sp++] = j; } j = i + 1; if (free[j] && !seen[j]) { seen[j] = 1; stack[sp++] = j; } j = i - W; if (j > 0 && free[j] && !seen[j]) { seen[j] = 1; stack[sp++] = j; } j = i + W; if (j < n0 && free[j] && !seen[j]) { seen[j] = 1; stack[sp++] = j; } }
    if (!ok || c < 9 * u * u || x1 - x0 < 2 * u || y1 - y0 < 2 * u) continue; const w = x1 - x0 + 1; const h = y1 - y0 + 1; if (c < 0.42 * w * h || w > 2.6 * h || h > 2.6 * w) continue;
    r /= c; g /= c; b /= c; const cx = (x0 + x1) >> 1; const cy = (y0 + y1) >> 1; let far = 0; const d = Math.round(4 * u); for (const [ax, ay] of [[x0 - d, cy], [x1 + d, cy], [cx, y0 - d], [cx, y1 + d]]) { if (ax < 0 || ay < 0 || ax >= W || ay >= H) continue; const q = (ay * W + ax) * 4; if (Math.max(Math.abs(px[q] - r), Math.abs(px[q + 1] - g), Math.abs(px[q + 2] - b)) > 42) far++; }
    if (far < 4) continue; grow(px, W, H, i0, [r, g, b], [x0, y0, x1, y1], u, (q) => { [x0, y0, x1, y1] = q; });
    const e = Math.round(2 * u); out.push({ x0: Math.max(0, x0 - e), y0: Math.max(0, y0 - e), x1: Math.min(W, x1 + 1 + e), y1: Math.min(H, y1 + 1 + e), c, plain: true, fill: 0 }); }
  return out;
}

// A letter or an arrow head standing on a thin line: the line is dropped, what stands on it is kept.
function offLine(m, W, x0, y0, w, h, u) {
  const seg = []; let low = 0; let cur = null; for (let x = 0; x < w; x++) { let a = -1; let b = -1; let c = 0; for (let y = 0; y < h; y++) if (m[(y0 + y) * W + x0 + x]) { if (a < 0) a = y; b = y; c++; } const e = a < 0 ? 0 : b - a + 1; if (e <= Math.max(3 * u, 0.35 * h)) { low++; if (cur && x - cur.x1 >= 2 * u) { seg.push(cur); cur = null; } continue; } if (!cur) cur = { x0: x, x1: x + 1, y0: a, y1: b + 1, c: 0 }; cur.x1 = x + 1; cur.y0 = Math.min(cur.y0, a); cur.y1 = Math.max(cur.y1, b + 1); cur.c += c; }
  if (cur) seg.push(cur); if (low < 0.35 * w) return null;
  { let run = 0; let best = 0; let y = -9; for (let x = 0; x < w; x++) { let a = -1; let b = -1; for (let j = 0; j < h; j++) if (m[(y0 + j) * W + x0 + x]) { if (a < 0) a = j; b = j; } const mid = (a + b) / 2; if (a >= 0 && b - a + 1 <= 3 * u && Math.abs(mid - y) <= 1) run++; else run = a >= 0 && b - a + 1 <= 3 * u ? 1 : 0; y = mid; if (run > best) best = run; } if (best < 7 * u) return null; } // a real piece of line, not thin letters
  return seg.filter((g) => g.x1 - g.x0 >= 3 * u).map((g) => ({ x0: x0 + g.x0, x1: x0 + g.x1, y0: y0 + g.y0, y1: y0 + g.y1, c: g.c, lim: 0 }));
}

// Text changes direction often along a row: strokes and gaps follow each other; a curve does not.
function texty(px, W, g) {
  const h = g.y1 - g.y0; const w = g.x1 - g.x0; let rows = 0; let sum = 0;
  for (let y = g.y0 + Math.round(h * 0.2); y < g.y1 - Math.round(h * 0.15); y++) { let last = 0; let t = 0; let ref = -1; for (let x = g.x0; x < g.x1; x++) { const q = (y * W + x) * 4; const v = px[q] * 0.3 + px[q + 1] * 0.59 + px[q + 2] * 0.11; if (ref < 0) { ref = v; continue; } const d = v - ref; if (Math.abs(d) > 26) { const s = d > 0 ? 1 : -1; if (s !== last) { t++; last = s; } ref = v; } else if ((d > 0) === (last > 0)) ref = v; } sum += t; rows++; }
  return rows > 0 && sum / rows >= Math.max(w <= 1.15 * h ? 2 : 3, 1.5 * (w / h));
}

// Letter size of a tile: its em, from the height of the ink and from where the ink is dense.
// A label written at an angle (25 to 65 degrees): its ink is a narrow band across its box.
function slantOf(m, ink, lab, W, u) {
  const w0 = m.x1 - m.x0; const h0 = m.y1 - m.y0; if (Math.min(w0, h0) < 18 * u || Math.max(w0, h0) > 170 * u || Math.max(w0, h0) > 2.6 * Math.min(w0, h0) || m.c < 3 * Math.max(w0, h0)) return false;
  let n = 0; let sx = 0; let sy = 0; let xx = 0; let yy = 0; let xy = 0; for (let y = m.y0; y < m.y1; y++) for (let x = m.x0; x < m.x1; x++) { const i = y * W + x; if (!ink[i] || lab[i] !== m.k) continue; n++; sx += x; sy += y; xx += x * x; yy += y * y; xy += x * y; } if (n < 40) return false;
  sx /= n; sy /= n; xx = xx / n - sx * sx; yy = yy / n - sy * sy; xy = xy / n - sx * sy; const d = Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy); const l1 = (xx + yy) / 2 + d; const l2 = (xx + yy) / 2 - d; const a = (Math.abs(0.5 * Math.atan2(2 * xy, xx - yy)) * 180) / Math.PI; const band = Math.sqrt(12 * Math.max(0, l2)); if (l1 < 5 * l2 || a < 25 || a > 65 || band < 5.5 * u || band > 24 * u) return false;
  const w = w0; const h = h0; const own = new Uint8Array(w * h); const r = Math.ceil(1.5 * u); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (m.y0 + y) * W + m.x0 + x; if (!ink[i] || lab[i] !== m.k) continue; for (let b = -r; b <= r; b++) for (let c = -r; c <= r; c++) { const Y = y + b; const X = x + c; if (X >= 0 && Y >= 0 && X < w && Y < h) own[Y * w + X] = 1; } }
  return { dir: xy > 0 ? 1 : -1, em: (band - 0.6 * u) / 0.8, row: band / Math.sin((a * Math.PI) / 180), own }; // row: width of the band along a row
}
function measure(t, px, W, H, u, ink, lab) {
  const h = t.y1 - t.y0; const w = t.x1 - t.x0; const solid = t.parts.filter((m) => !m.speck);
  t.icon = !!t.plain || (w <= 1.7 * h && h <= 1.7 * w && solid.length <= 3 && h >= 12 * u);
  const sl = t.parts.length === 1 && t.parts[0].slant; if (sl) { t.em = sl.em; t.slant = sl.row; t.dir = sl.dir; t.own = sl.own; t.icon = false; return; }
  const core = t.parts.find((m) => m.core)?.core; if (core) { t.icon = false; t.badge = true; const H0 = core.y1 - core.y0; const peak = new Float32Array(H0 + 1); const dens = new Float32Array(H0 + 1); let pk = 0; for (let y = 0; y <= H0; y++) { const yy = core.y0 + y; let m = 0; if (yy > 0 && yy < H) for (let x = Math.max(1, core.x0); x < core.x1; x++) { const q = (yy * W + x) * 4; const v = px[q] * 0.3 + px[q + 1] * 0.59 + px[q + 2] * 0.11; const l = px[q - 4] * 0.3 + px[q - 3] * 0.59 + px[q - 2] * 0.11; const a = px[q - W * 4] * 0.3 + px[q - W * 4 + 1] * 0.59 + px[q - W * 4 + 2] * 0.11; const e = Math.max(Math.abs(v - l), Math.abs(v - a)); dens[y] += e; if (e > m) m = e; } peak[y] = m; if (m > pk) pk = m; }
    let dm = 0; for (const v of dens) if (v > dm) dm = v; const strong = (y) => peak[y] >= 0.38 * pk && dens[y] >= 0.22 * dm; // the tail of a Q does not count
    let a = 0; while (a < H0 && !strong(a)) a++; let z = H0; while (z > a && !strong(z)) z--; t.em = Math.max(z - a - 0.6 * u, 0.55 * H0) / 0.72; return; }
  if (t.plain) { t.em = h / 0.72; return; }
  if (h > 2.4 * w && h > 26 * u) { t.em = (w - 1.6 * u) / 0.93; t.vertical = true; return; } // text written upwards
  // An icon beside the text (coin, flag) does not count: the letters are measured.
  let own = t.parts; if (!t.icon && solid.length > 1) { const hh = solid.map((m) => m.y1 - m.y0).sort((x, y) => x - y); const small = hh[0]; const side = (m) => { const a = m.x1 - m.x0; const b = m.y1 - m.y0; return b >= 11 * u && b >= 1.6 * small && a >= 0.6 * b && a <= 1.6 * b; }; const rest = solid.filter((m) => !side(m)); const rs = rest.map((m) => m.y1 - m.y0).sort((x, y) => x - y); const sh = rs.length ? rs[rs.length >> 1] : 0; if (rest.length && rest.length < solid.length && sh >= 5 * u && solid.filter(side).every((m) => m.y1 - m.y0 >= 1.5 * sh) && rest.some((m) => m.x1 - m.x0 >= 0.9 * sh)) own = rest; }
  const use = new Uint8Array(w + 1); for (const m of own) if (!(m.speck && own.length > 1)) for (let x = m.x0 - 1; x <= m.x1; x++) if (x >= t.x0 && x <= t.x1) use[x - t.x0] = 1;
  const prof = new Float32Array(h + 1); const peak = new Float32Array(h + 1); let mx = 0; let pk = 0; const lum = (x, y) => { const q = (y * W + x) * 4; return px[q] * 0.3 + px[q + 1] * 0.59 + px[q + 2] * 0.11; };
  for (let y = 0; y <= h; y++) { let c = 0; let m = 0; const yy = t.y0 + y; if (yy > 0 && yy < H) for (let x = Math.max(1, t.x0); x < t.x1; x++) { if (!use[x - t.x0]) continue; const v = lum(x, yy); const g = Math.abs(v - lum(x - 1, yy)); const g2 = Math.abs(v - lum(x, yy - 1)); c += g + g2; if (g > m) m = g; if (g2 > m) m = g2; } prof[y] = c; peak[y] = m; if (c > mx) mx = c; if (m > pk) pk = m; }
  // Top and bottom of the letters: rows with a strong stroke (one tall letter is enough; a pale halo is not).
  let a = Math.max(0, Math.min(...own.map((m) => m.y0)) - t.y0); let z = Math.min(h, Math.max(...own.map((m) => m.y1)) - t.y0); while (a < z && peak[a] < 0.38 * pk) a++; while (z > a && peak[z] < 0.38 * pk) z--; let b = z; while (b > a && prof[b] < 0.45 * mx) b--; // base line: below it, only the tails of g, p, y
  if (b - a + 1 < 0.6 * (z - a + 1)) b = z;
  // Only small letters (no, yes, nozzle without its l): the dense rows start at the very top.
  let top = a; while (top < b && prof[top] < 0.45 * mx) top++; const full = b - top <= 0 ? 1 : (b - top) / Math.max(1, b - a); t.low = full > 0.86 && w > 1.1 * h;
  t.em = Math.max(b - a - 0.6 * u, 0.68 * (z - a)) / 0.72;
  if (t.parts.some((m) => m.plain)) { const tx = t.parts.filter((m) => !m.plain && !m.speck); if (tx.length) t.em = Math.min(t.em, Math.max(...tx.map((m) => m.y1 - m.y0)) / 0.72); }
}

// Texts of one line or one column agree on their size: "yes" or "no" (small letters only), a lone 4,
// are measured too small and would be drawn larger than their neighbours.
function agree(tiles, u) {
  const L = tiles.filter((t) => !t.icon && !t.slant && !t.vertical && t.em >= 5 * u); const to = new Map();
  for (const t of L) { const v = []; const h = t.y1 - t.y0; const cy = (t.y0 + t.y1) / 2;
    const far = Math.max(90 * u, 0.5 * h); for (const o of L) { if (Math.abs((o.y0 + o.y1) / 2 - cy) >= far || o === t) continue; const r = t.em / o.em; if (r < 0.6 || r > 1.05) { if (r > 1.6 || r < 0.5) continue; } const dy = Math.abs((o.y0 + o.y1) / 2 - cy); const near = dy < 0.5 * h && Math.max(o.x0 - t.x1, t.x0 - o.x1) < 60 * u; const col = dy < 90 * u && (Math.abs(o.x0 - t.x0) <= 3 * u || Math.abs(o.x1 - t.x1) <= 3 * u || Math.abs(o.x0 + o.x1 - t.x0 - t.x1) <= 5 * u); if (near || col) v.push([o.em, Math.min(120 * u, o.x1 - o.x0), near]); }
    let m = 0; for (const line of [true, false]) { const w = v.filter((q) => q[2] === line).sort((a, b) => a[0] - b[0]); let s = 0; for (const q of w) s += q[1]; if (s < 0.8 * (t.x1 - t.x0)) continue; let c = 0; for (const q of w) { c += q[1]; if (c >= s / 2) { m = Math.max(m, q[0]); break; } } }
    const r = m && !t.badge ? t.em / m : 1; const lone = t.x1 - t.x0 < 1.2 * h; if (r >= 0.6 && r < (lone ? 0.96 : 0.8)) to.set(t, Math.min(0.97 * m, (lone ? 1.4 : 1.12) * t.em)); }
  for (const [t, e] of to) t.em = e;
  const like = (a, b) => { const x = a.x1 - a.x0; const y = b.x1 - b.x0; return Math.min(x, y) > 0.7 * Math.max(x, y) && a.em < 1.75 * b.em && b.em < 1.75 * a.em; }; const cells = new Map();
  for (const t of L) { const v = []; for (const o of L) if (Math.abs(o.y0 + o.y1 - t.y0 - t.y1) < 260 * u && o !== t && like(t, o)) { const dy = Math.abs(o.y0 + o.y1 - t.y0 - t.y1) / 2; const dx = Math.abs(o.x0 + o.x1 - t.x0 - t.x1) / 2; if ((dy < 4 * u && dx < 160 * u) || (dx < 5 * u && dy < 130 * u)) v.push(o.em); } if (v.length >= 4) { v.sort((a, b) => a - b); cells.set(t, v[Math.floor(0.7 * (v.length - 1))]); } }
  for (const [t, m] of cells) { const r = t.em / m; if (r > 1.04 && r < 1.75) t.em = m; else if (r < 0.96 && r > 0.57) t.em = Math.min(m, 1.4 * t.em); }
}

// ---------- 2 and 3. scales, then the two curves ----------
function wanted(t, T, s, p, u) { // scale of a tile for a target letter size T and a page scale s
  const known = t.known ? p.knownT : 1;
  let k = (T * known * (t.vertical ? 1.25 : t.slant ? 1.15 : 1)) / t.em; // turned text is harder to read
  const big = Math.max(t.x1 - t.x0, t.y1 - t.y0);
  if (t.icon) k = Math.max(k, Math.min((p.iconTo * Math.min(1, T / 8)) / big, p.dotScale / u));
  return Math.min(p.maxScale / u, Math.max(s, k));
}

// Free space round a tile, up to the nearest structure on each side (page px).
// free(t, side): the structure on that side is a long line which goes on well beyond the tile.
function clearances(tiles, S, W, H, u) {
  const goesOn = (t) => { const h = t.y1 - t.y0; const w = t.x1 - t.x0; const colOn = (x, y) => { for (let d = -3; d <= 3; d++) { const xx = x + d; if (xx >= 0 && xx < W && y >= 0 && y < H && S[y * W + xx]) return true; } return false; }; const rowOn = (y, x) => { for (let d = -3; d <= 3; d++) { const yy = y + d; if (yy >= 0 && yy < H && x >= 0 && x < W && S[yy * W + x]) return true; } return false; };
    const reach = Math.round(Math.max(24 * u, 1.6 * h)); const long = (x) => { let c = 0; for (let d = 2; d <= reach; d += 2) { if (colOn(x, t.y0 - d)) c++; if (colOn(x, t.y1 + d)) c++; } return c >= 0.85 * 2 * Math.floor(reach / 2); }; t.passL = t.L !== null && long(t.L); t.passR = t.R !== null && long(t.R);
    const wide = Math.round(Math.max(40 * u, 0.6 * w)); const longH = (y) => { let c = 0; for (let d = 2; d <= wide; d += 2) { if (rowOn(y, t.x0 - d)) c++; if (rowOn(y, t.x1 + d)) c++; } return c >= 0.85 * 2 * Math.floor(wide / 2); }; t.passU = t.U !== null && longH(t.U); t.passD = t.D !== null && longH(t.D); };
  const R = Math.round(40 * u);
  for (const t of tiles) {
    const colHas = (x) => { let c = 0; for (let y = t.y0; y < t.y1; y++) c += S[y * W + x]; return c >= Math.max(2, 0.3 * (t.y1 - t.y0)); };
    const rowHas = (y) => { let c = 0; for (let x = t.x0; x < t.x1; x++) c += S[y * W + x]; return c >= Math.max(3, Math.min(8, 0.25 * (t.x1 - t.x0))); };
    t.L = t.R = t.U = t.D = null;
    for (let d = 1; d <= R; d++) { const x = t.x0 - d; if (x < 0) break; if (colHas(x)) { t.L = x; break; } }
    for (let d = 0; d < R; d++) { const x = t.x1 + d; if (x >= W) break; if (colHas(x)) { t.R = x; break; } }
    for (let d = 1; d <= R; d++) { const y = t.y0 - d; if (y < 0) break; if (rowHas(y)) { t.U = y; break; } }
    for (let d = 0; d < R; d++) { const y = t.y1 + d; if (y >= H) break; if (rowHas(y)) { t.D = y; break; } }
    goesOn(t);
  }
}

// A monotone curve through knots: at least slope[i] on each page pixel, plus the constraints
// F(b) - F(a) >= d. Shortest solution by one pass (constraints only point forward).
class Curve {
  constructor(n, slope) { this.n = n; this.base = new Float64Array(n + 1); for (let i = 0; i < n; i++) this.base[i + 1] = this.base[i] + slope[i]; this.cons = []; this.F = Float64Array.from(this.base); this.head = new Int32Array(n + 1).fill(-1); this.next = []; this.from = []; this.need = []; }
  add(a, b, d) { this.cons.push([a, b, d]); if (b > this.n || b < 1) return; const k = this.next.length; this.next.push(this.head[b]); this.from.push(a); this.need.push(d); this.head[b] = k; }
  solve() {
    const { n, base, F, head, next, from, need } = this; F[0] = 0;
    for (let i = 1; i <= n; i++) { let v = F[i - 1] + (base[i] - base[i - 1]); for (let k = head[i]; k >= 0; k = next[k]) { const w = F[from[k]] + need[k]; if (w > v) v = w; } F[i] = v; }
    return F[n];
  }
  at(x) { const i = Math.min(this.n - 1, Math.max(0, Math.floor(x))); return this.F[i] + (this.F[i + 1] - this.F[i]) * (x - i); }
  // The smoothest curve of total length P that keeps every constraint: least squares, by successive
  // projections (Hildreth) on knots 2 px apart. lo: smallest slope; to: slope wished for.
  smooth(P, lo, to, step, sweeps = 70) {
    const n = Math.ceil(this.n / step); const d = new Float64Array(n); const m = new Float64Array(n); const w = new Float64Array(n);
    let sum = 0; for (let i = 0; i < this.n; i++) { const k = Math.floor(i / step); d[k] += to[i]; m[k] += lo[i]; w[k] += 1; } for (let k = 0; k < n; k++) sum += d[k]; const f = P / sum; for (let k = 0; k < n; k++) d[k] *= f;
    const best = new Map(); for (const [a, b, D] of this.cons) { const ka = Math.round(a / step); const kb = Math.max(ka + 1, Math.round(b / step)); const key = ka * 4096 + kb; if (!(best.get(key) >= D)) best.set(key, D); }
    const C = [...best].map(([key, D]) => ({ a: Math.floor(key / 4096), b: Math.min(n, key % 4096), D, l: 0 })).filter((c) => c.b > c.a); const mu = new Float64Array(n);
    for (let it = 0; it < sweeps; it++) {
      let worst = 0;
      for (const c of C) { let t = 0; for (let k = c.a; k < c.b; k++) t += d[k]; const e = Math.max(-c.l, (c.D - t) / (c.b - c.a)); if (e !== 0) { for (let k = c.a; k < c.b; k++) d[k] += e; c.l += e; } if (c.D - t > worst) worst = c.D - t; }
      for (let k = 0; k < n; k++) { const e = Math.max(-mu[k], m[k] - d[k]); d[k] += e; mu[k] += e; }
      let t = 0; for (let k = 0; k < n; k++) t += d[k]; const e = (P - t) / n; for (let k = 0; k < n; k++) d[k] += e; if (worst < 0.15 && it > 6) break;
    }
    this.worst = 0; for (const c of C) { let t = 0; for (let k = c.a; k < c.b; k++) t += d[k]; if (c.D - t > this.worst) this.worst = c.D - t; }
    const F = this.F; F[0] = 0; for (let i = 0; i < this.n; i++) { const k = Math.floor(i / step); F[i + 1] = F[i] + Math.max(0, d[k]) / w[k]; } const z = P / F[this.n]; for (let i = 0; i <= this.n; i++) F[i] *= z;
  }
  // The extra length a constraint needs is all put just before its end point by solve(): spread it
  // over the interval it was asked for, so that nothing is torn (same total, same constraints).
  spread() {
    const n = this.n; const F = this.F; const B = new Float64Array(n + 1); B[n] = F[n];
    const byStart = new Map(); for (const c of this.cons) { let l = byStart.get(c[0]); if (!l) byStart.set(c[0], (l = [])); l.push(c); }
    for (let i = n - 1; i >= 0; i--) { let v = B[i + 1] - (this.base[i + 1] - this.base[i]); const l = byStart.get(i); if (l) for (const [, b, d] of l) if (B[b] - d < v) v = B[b] - d; B[i] = v; }
    for (let i = 0; i <= n; i++) F[i] = (F[i] + Math.max(F[i], B[i])) / 2; // middle of the earliest and latest positions
    const f0 = F[0]; for (let i = 0; i <= n; i++) F[i] -= f0; for (let i = 1; i <= n; i++) if (F[i] < F[i - 1]) F[i] = F[i - 1];
    return F[n];
  }
}

function layout(tiles, W, H, T, sx, sy, emptyX, emptyY, e, p, u, all) {
  const slopeX = new Float32Array(W); const slopeY = new Float32Array(H);
  for (let x = 0; x < W; x++) slopeX[x] = sx * (emptyX[x] ? e : 1); for (let y = 0; y < H; y++) slopeY[y] = sy * (emptyY[y] ? e : 1);
  const f = new Curve(W, slopeX); const g = new Curve(H, slopeY); const s = Math.sqrt(sx * sy);
  const act = [];
  for (const t of tiles) {
    const k = wanted(t, T, s, p, u); t.k = k;
    t.w = Math.max(3, Math.round((t.px1 - t.px0) * k)); t.h = Math.max(3, Math.round((t.py1 - t.py0) * k)); t.cx = Math.round((t.px0 + t.px1) / 2); t.cy = Math.round((t.py0 + t.py1) / 2); act.push(t);
    // Structure beside the tile must stay visible beside it.
    if (t.L !== null && !(p.pass && t.passL)) f.add(t.L, t.cx, t.w / 2 + 1); if (t.R !== null && !(p.pass && t.passR)) f.add(t.cx, t.R, t.w / 2 + 0.5);
    if (t.U !== null && !(p.pass && t.passU)) g.add(t.U, t.cy, t.h / 2 + 1); if (t.D !== null && !(p.pass && t.passD)) g.add(t.cy, t.D, t.h / 2 + 0.5);
    // Never cut at the border of the picture.
    f.add(0, t.cx, t.w / 2 + 1); f.add(t.cx, W, t.w / 2 + 1); g.add(0, t.cy, t.h / 2 + 1); g.add(t.cy, H, t.h / 2 + 1);
  }
  let PW = f.solve(); let PH = g.solve(); if (!all && !bestGrid(PW, PH, p)) return { PW, PH };
  const seen = new Set(); act.sort((a, b) => a.cx - b.cx); const N = act.length; const vx = new Float64Array(N); const vy = new Float64Array(N); const hw = new Float64Array(N); const hh = new Float64Array(N); let wm = 0; for (let i = 0; i < N; i++) { hw[i] = act[i].w / 2; hh[i] = act[i].h / 2; if (hw[i] > wm) wm = hw[i]; }
  for (let it = 0; it < 12; it++) {
    let added = 0; for (let i = 0; i < N; i++) { vx[i] = f.F[act[i].cx]; vy[i] = g.F[act[i].cy]; }
    for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
      const dx = vx[j] - vx[i]; if (dx >= hw[i] + wm + p.gapX) break; const dy = Math.abs(vy[i] - vy[j]); if (dy >= hh[i] + hh[j] + p.gapY || dx >= hw[i] + hw[j] + p.gapX) continue;
      const A = act[i]; const B = act[j];
      if (A.slant && B.slant) { const need = Math.max(A.slant * A.k, B.slant * B.k) + 1.5; if (dx < need - 0.01 && A.cx !== B.cx && !seen.has(i * 100000 + j + 0.5)) { seen.add(i * 100000 + j + 0.5); f.add(A.cx, B.cx, need); added++; } continue; }
      const same = Math.min(A.y1, B.y1) - Math.max(A.y0, B.y0) > 0.4 * Math.min(A.y1 - A.y0, B.y1 - B.y0); // same line: a clear gap
      const nx = (A.w + B.w) / 2 + (same ? Math.min(p.gapX, Math.max(1.5, 0.8 * (Math.max(A.x0, B.x0) - Math.min(A.x1, B.x1)))) : 1.5); const ny = (A.h + B.h) / 2 + p.gapY;
      if (dx >= nx - 0.01 || dy >= ny - 0.01) continue;
      const gx = Math.max(A.x0, B.x0) - Math.min(A.x1, B.x1); const gy = Math.max(A.y0, B.y0) - Math.min(A.y1, B.y1); // page gaps (negative: overlap)
      let inX; if (gx >= 0 && gy < 0) inX = true; else if (gy >= 0 && gx < 0) inX = false; else inX = (nx - dx) / PW < (ny - dy) / PH;
      const key = (i * 100000 + j) * 2 + (inX ? 1 : 0); if (seen.has(key)) { if (seen.has(key ^ 1)) continue; }
      seen.add(key);
      if (inX) { const [a, b] = A.cx <= B.cx ? [A, B] : [B, A]; if (a.cx === b.cx) continue; f.add(a.cx, b.cx, nx); } else { const [a, b] = A.cy <= B.cy ? [A, B] : [B, A]; if (a.cy === b.cy) continue; g.add(a.cy, b.cy, ny); }
      added++;
    }
    if (!added) break;
    PW = f.solve(); PH = g.solve(); if (!all && !bestGrid(PW, PH, p)) return { PW, PH };
  }
  return { f, g, PW, PH, act, slopeX, slopeY };
}

// q from 1 (best) to 0 (letters of 5.5 px); down to -1 only for pages that hold too much for the budget.
const lerpQ = (a, q) => (q < 0 ? a[3] * (1 + 0.55 * q) : q >= 0.6 ? a[1] + (a[0] - a[1]) * ((q - 0.6) / 0.4) : q >= 0.3 ? a[2] + (a[1] - a[2]) * ((q - 0.3) / 0.3) : a[3] + (a[2] - a[3]) * (q / 0.3));

// A board to draw on (Dec 22 2026): a page almost empty, or one already drawn on (opts.even). Its
// picture keeps one scale both ways, otherwise a circle drawn on it would be an oval on the page.
// Marks are still drawn larger, as much as this allows.
const BOARD = 0.9; // share of cells of 16 px that hold nothing
const EVEN = 0.92; // smallest scale anywhere on a board, relative to the average one
function isBoard(data, W, H) {
  const C = 16; const nx = Math.floor(W / C); const ny = Math.floor(H / C); let busy = 0; const most = (1 - BOARD) * nx * ny;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let lo = 255; let hi = 0;
    for (let y = j * C; y < j * C + C; y++) for (let q = (y * W + i * C + (y & 1)) * 4, e = q + C * 4 - 4; q < e; q += 8) { // one pixel in two, staggered: no thin line is missed
      const v = (data[q] * 77 + data[q + 1] * 150 + data[q + 2] * 29) >> 8; if (v < lo) lo = v; if (v > hi) hi = v; }
    if (hi - lo > 40 && ++busy > most) return false; // the pale dots or squares of a board count as nothing
  }
  return true;
}
// The largest picture at one scale within the budget.
function evenSize(W, H, budget) {
  let s = 0; for (let a = 1; a <= budget; a++) s = Math.max(s, Math.min((a * 28) / W, (Math.floor(budget / a) * 28) / H)); s = Math.min(1, s);
  return { w: Math.floor(W * s), h: Math.floor(H * s) };
}

function bestGrid(PW, PH, p) { // patches a x b that hold the picture, fewest first
  if (p.even) return PW <= p.even.w && PH <= p.even.h ? [p.even.w / 28, p.even.h / 28] : null;
  const { budget } = p;
  const a = Math.ceil(PW / 28 - 1e-6); const b = Math.ceil(PH / 28 - 1e-6); return a * b <= budget ? [a, b] : null;
}

function choose(tiles, W, H, emptyX, emptyY, p, u) {
  const a = choose1(tiles, W, H, emptyX, emptyY, p, u); const cores = tiles.filter((t) => t.coreBox); if (a.q >= 0.4 || cores.length < 6) return a;
  const swap = () => { for (const t of cores) { const f = [t.px0, t.py0, t.px1, t.py1]; [t.px0, t.py0, t.px1, t.py1] = t.coreBox; t.coreBox = f; } };
  swap(); const b = choose1(tiles, W, H, emptyX, emptyY, p, u); if (b.q > a.q + 0.03) { for (const t of cores) t.cropped = true; return b; } swap(); return choose1(tiles, W, H, emptyX, emptyY, p, u);
}
function choose1(tiles, W, H, emptyX, emptyY, p, u) {
  const a = pick(tiles, W, H, emptyX, emptyY, p, u); if (a.q >= 0.6 || !tiles.some((t) => t.passL || t.passR || t.passU || t.passD)) return a;
  // Tight page: a label may stand over a long line that goes on behind it.
  const b = pick(tiles, W, H, emptyX, emptyY, { ...p, pass: 1 }, u, a.q + 0.04); return b ?? pick(tiles, W, H, emptyX, emptyY, p, u, null, a.q);
}
// The best quality that fits the budget. above: only if it is better than this; known: only this one.
function pick(tiles, W, H, emptyX, emptyY, p, u, above, known) {
  const at = (q, all) => { const s = p.even ? (EVEN * p.even.w) / W : lerpQ(p.S, q) / u; const r = layout(tiles, W, H, lerpQ(p.T, q), s, s, emptyX, emptyY, lerpQ(p.E, q), p, u, all); r.q = q; r.s = s; r.T = lerpQ(p.T, q); r.grid = bestGrid(r.PW, r.PH, p); return r; };
  if (known !== undefined) { const r = at(known, true); fit(r, p); return r; }
  let lo = 0; let hi = 1; let best = at(1); if (best.grid) lo = 1; else { best = null; if (above != null) { const r = at(above); if (!r.grid) return null; best = r; lo = above; } for (let i = 0; i < 7; i++) { const q = (lo + hi) / 2; const r = at(q); if (r.grid) { lo = q; best = r; } else hi = q; } best &&= at(best.q, true); }
  if (!best) { // too much for the budget at the lowest quality
    let l = -1; let h = 0; for (let i = 0; i < 6; i++) { const q = i ? (l + h) / 2 : -1; const r = at(q); if (r.grid) { l = q; best = r; } else if (i) h = q; else break; }
    best = best ? at(best.q, true) : at(-1, true); best.over = !best.grid;
  }
  fit(best, p); return best;
}
// Use the whole of the patches paid for: the grid that leaves the most room on its tighter side.
function fit(best, p) {
  if (p.even) { best.a = p.even.w / 28; best.b = p.even.h / 28; if (!best.grid) { const kx = p.even.w / best.PW; const ky = p.even.h / best.PH; const k = Math.min(1, kx, ky); for (const t of best.act) t.k *= k; for (const c of best.f.cons) c[2] *= Math.min(1, kx); for (const c of best.g.cons) c[2] *= Math.min(1, ky); } return; }
  const a = Math.ceil(best.PW / 28 - 1e-6); const b = Math.ceil(best.PH / 28 - 1e-6); best.a = a; best.b = b;
  if (!best.grid) { // still too much: everything is squeezed into the budget, marks may then touch
    const r = Math.sqrt(p.budget / (a * b)); best.a = Math.max(1, Math.min(p.budget, Math.floor(a * r))); best.b = Math.max(1, Math.min(b, Math.floor(p.budget / best.a))); const kx = (best.a * 28) / best.PW; const ky = (best.b * 28) / best.PH; const k = Math.min(1, kx, ky); for (const t of best.act) t.k *= k; for (const c of best.f.cons) c[2] *= Math.min(1, kx); for (const c of best.g.cons) c[2] *= Math.min(1, ky); best.squeezed = k; return;
  }
  let gain = 0; for (let A = a; A * b <= p.budget; A++) { const B = Math.floor(p.budget / A); const m = Math.min((A * 28) / best.PW, (B * 28) / best.PH); const v = m + 0.25 * Math.sqrt(((A * 28) / best.PW) * ((B * 28) / best.PH)); if (v > gain) { gain = v; best.a = A; best.b = B; } }
}

// ---------- 4. drawing ----------
// Separable reduction through two curves, by exact area average.
function warp(px, W, H, F, G, PW, PH) {
  // For each picture column (row): the page columns it covers and the share of each.
  const spans = (C, n, P) => { const from = new Int32Array(P + 1); const k = []; const c = []; let i = 0; for (let X = 0; X < P; X++) { const at = k.length; from[X] = at; while (i > 0 && C[i] > X) i--; while (i < n && C[i + 1] <= X) i++; let s = 0; for (let j = i; j < n && C[j] < X + 1; j++) { const ov = Math.min(C[j + 1], X + 1) - Math.max(C[j], X); if (ov > 1e-6) { k.push(j); c.push(ov); s += ov; } } if (k.length === at) { k.push(Math.min(n - 1, i)); c.push(1); s = 1; } for (let j = at; j < c.length; j++) c[j] /= s; } from[P] = k.length; return { from, k: Int32Array.from(k), c: Float32Array.from(c) }; };
  const sx = spans(F, W, PW); const sy = spans(G, H, PH); const row = new Float32Array(PW * 3); const out = new Float32Array(PW * PH * 3); const kx = sx.k; const cx = sx.c; const fx = sx.from;
  let done = -1; // page rows are read once, in order; a row shared by two picture rows is computed once
  for (let Y = 0; Y < PH; Y++) { const d = Y * PW * 3;
    for (let j = sy.from[Y]; j < sy.from[Y + 1]; j++) { const y = sy.k[j]; const cy = sy.c[j];
      if (y !== done) { done = y; const base = y * W; for (let X = 0; X < PW; X++) { let r = 0; let g = 0; let b = 0; for (let q = fx[X], e = fx[X + 1]; q < e; q++) { const o = (base + kx[q]) << 2; const c = cx[q]; r += px[o] * c; g += px[o + 1] * c; b += px[o + 2] * c; } const o = X * 3; row[o] = r; row[o + 1] = g; row[o + 2] = b; } }
      for (let i = 0, n = PW * 3; i < n; i++) out[d + i] += row[i] * cy; } }
  return out;
}

// Thin lines survive the reduction: in each picture pixel, the page pixels that differ most from the
// average weigh most (only where there is ink; flat areas do not change).
function keepLines(out, px, ink, W, H, F, G, PW, PH, amount) {
  const X = new Int16Array(W); const Y = new Int16Array(H); for (let x = 0; x < W; x++) X[x] = Math.min(PW - 1, (F[x] + F[x + 1]) / 2); for (let y = 0; y < H; y++) Y[y] = Math.min(PH - 1, (G[y] + G[y + 1]) / 2);
  const n = PW * PH; const sum = new Float32Array(n * 4);
  for (let y = 0, i = 0; y < H; y++) { const r = Y[y] * PW; for (let x = 0; x < W; x++, i++) { if (!ink[i] && !(x + 1 < W && ink[i + 1]) && !(y + 1 < H && ink[i + W])) continue; const k = r + X[x]; const q = i * 4; const a = px[q] - out[k * 3]; const b = px[q + 1] - out[k * 3 + 1]; const c = px[q + 2] - out[k * 3 + 2]; const w = Math.abs(a) + Math.abs(b) + Math.abs(c); if (w < 6) continue; sum[k * 4] += a * w; sum[k * 4 + 1] += b * w; sum[k * 4 + 2] += c * w; sum[k * 4 + 3] += w; } }
  for (let k = 0; k < n; k++) { const w = sum[k * 4 + 3]; if (w > 0) for (let c = 0; c < 3; c++) out[k * 3 + c] = Math.max(0, Math.min(255, out[k * 3 + c] + (amount * sum[k * 4 + c]) / w)); }
}

const lanczos = (x) => { if (x === 0) return 1; if (Math.abs(x) >= 3) return 0; const a = Math.PI * x; return (3 * Math.sin(a) * Math.sin(a / 3)) / (a * a); };
// A region of the page (float box) reduced to w x h with Lanczos 3.
function lanczosCrop(px, W, H, x0, y0, x1, y1, w, h) {
  const axis = (a, b, n, lim) => { const r = (b - a) / n; const f = Math.max(1, r); const from = new Int32Array(n + 1); const idx = []; const wt = []; for (let i = 0; i < n; i++) { const c = a + (i + 0.5) * r - 0.5; const s = Math.ceil(c - 3 * f); const e = Math.floor(c + 3 * f); const at = idx.length; from[i] = at; let sum = 0; for (let k = s; k <= e; k++) { const v = lanczos((k - c) / f); if (v !== 0) { idx.push(Math.min(lim - 1, Math.max(0, k))); wt.push(v); sum += v; } } for (let k = at; k < wt.length; k++) wt[k] /= sum; } from[n] = idx.length; return { from, idx: Int32Array.from(idx), wt: Float64Array.from(wt) }; };
  const ax = axis(x0, x1, w, W); const ay = axis(y0, y1, h, H); let lo = H; let hi = -1; for (const y of ay.idx) { if (y < lo) lo = y; if (y > hi) hi = y; }
  const n = w * 3; const rows = new Float32Array((hi - lo + 1) * n);
  for (let y = lo; y <= hi; y++) { const d = (y - lo) * n; const base = y * W; for (let i = 0; i < w; i++) { let R = 0; let G = 0; let B = 0; for (let k = ax.from[i], e = ax.from[i + 1]; k < e; k++) { const o = (base + ax.idx[k]) << 2; const c = ax.wt[k]; R += px[o] * c; G += px[o + 1] * c; B += px[o + 2] * c; } const o = d + i * 3; rows[o] = R; rows[o + 1] = G; rows[o + 2] = B; } }
  const out = new Float32Array(n * h);
  for (let j = 0; j < h; j++) { const d = j * n; for (let k = ay.from[j], e = ay.from[j + 1]; k < e; k++) { const s = (ay.idx[k] - lo) * n; const c = ay.wt[k]; for (let i = 0; i < n; i++) out[d + i] += rows[s + i] * c; } }
  return out;
}
function sharpen(a, w, h, amount) { // light unsharp mask, 3 x 3 (1 2 1)
  const o = new Float32Array(a.length); const n = w * 3;
  for (let y = 0; y < h; y++) { const u = (y > 0 ? y - 1 : 0) * n; const m = y * n; const d = (y < h - 1 ? y + 1 : y) * n;
    for (let x = 0; x < w; x++) { const l = (x > 0 ? x - 1 : 0) * 3; const c = x * 3; const r = (x < w - 1 ? x + 1 : x) * 3; for (let k = 0; k < 3; k++) { const v = a[m + c + k]; const s = a[u + l + k] + 2 * a[u + c + k] + a[u + r + k] + 2 * a[m + l + k] + 4 * v + 2 * a[m + r + k] + a[d + l + k] + 2 * a[d + c + k] + a[d + r + k]; o[m + c + k] = v + amount * (v - s / 16); } } }
  return o;
}

// Pale small text (grey on white) loses its last contrast when reduced: it is brought back, away from
// its own background, up to `goal`; normal text does not change, and neither does a photo behind a text.
function contrast(c, w, h, goal, most) {
  const n = w * h; const L = new Float32Array(n); for (let i = 0; i < n; i++) L[i] = c[i * 3] * 0.3 + c[i * 3 + 1] * 0.59 + c[i * 3 + 2] * 0.11;
  const rim = []; for (let x = 0; x < w; x++) rim.push(x, (h - 1) * w + x); for (let y = 1; y < h - 1; y++) rim.push(y * w, y * w + w - 1); const v = Float32Array.from(rim, (i) => L[i]).sort(); const mid = v[v.length >> 1];
  let k = 0; let r = 0; let g = 0; let b = 0; for (const i of rim) if (Math.abs(L[i] - mid) <= 14) { k++; r += c[i * 3]; g += c[i * 3 + 1]; b += c[i * 3 + 2]; } if (k < 0.6 * rim.length) return; r /= k; g /= k; b /= k;
  const d = new Float64Array(n); for (let i = 0; i < n; i++) d[i] = Math.abs(L[i] - mid); d.sort(); const D = d[Math.floor(0.96 * (n - 1))]; if (D < 14 || D >= goal) return; const f = Math.min(most, goal / D);
  for (let i = 0; i < n; i++) { const o = i * 3; c[o] = Math.max(0, Math.min(255, r + f * (c[o] - r))); c[o + 1] = Math.max(0, Math.min(255, g + f * (c[o + 1] - g))); c[o + 2] = Math.max(0, Math.min(255, b + f * (c[o + 2] - b))); }
}

// The small text of a tile is taken out of the page before the reduction (its place is refilled from
// the border of its box), so that no faded copy shows beside the readable one.
function erase(px, W, H, t) {
  if (t.own) { // slanted label: only its own ink, refilled along each row from the nearest page pixels
    const w = t.x1 - t.x0; const h = t.y1 - t.y0;
    for (let y = 0; y < h; y++) { let x = 0; while (x < w) { if (!t.own[y * w + x]) { x++; continue; } let e = x; while (e < w && t.own[y * w + e]) e++; const a = ((t.y0 + y) * W + Math.max(0, t.x0 + x - 1)) * 4; const b = ((t.y0 + y) * W + Math.min(W - 1, t.x0 + e)) * 4; for (let i = x; i < e; i++) { const k = (i - x + 1) / (e - x + 1); const o = ((t.y0 + y) * W + t.x0 + i) * 4; for (let c = 0; c < 3; c++) px[o + c] = px[a + c] * (1 - k) + px[b + c] * k; } x = e; } }
    return;
  }
  const x0 = Math.max(0, t.px0 - 1); const x1 = Math.min(W - 1, t.px1); const y0 = Math.max(0, t.py0); const y1 = Math.min(H, t.py1);
  for (let y = y0; y < y1; y++) { const a = (y * W + x0) * 4; const b = (y * W + x1) * 4; const n = x1 - x0; for (let x = x0 + 1; x < x1; x++) { const k = (x - x0) / n; const o = (y * W + x) * 4; for (let c = 0; c < 3; c++) px[o + c] = px[a + c] * (1 - k) + px[b + c] * k; } }
}

// Share of each tile pixel that belongs to the slanted label.
function cover(t, w, h) {
  const W = t.x1 - t.x0; const H = t.y1 - t.y0; const out = new Float32Array(w * h); const kx = (t.px1 - t.px0) / w; const ky = (t.py1 - t.py0) / h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let c = 0; let n = 0; const ax = t.px0 + x * kx - t.x0; const ay = t.py0 + y * ky - t.y0; for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) { const X = Math.floor(ax + ((i + 0.5) * kx) / 3); const Y = Math.floor(ay + ((j + 0.5) * ky) / 3); n++; if (X >= 0 && Y >= 0 && X < W && Y < H && t.own[Y * W + X]) c++; } out[y * w + x] = Math.min(1, (1.6 * c) / n); }
  return out;
}

const profiles = (ink, L, W, H) => { const cx = new Int32Array(W); const cy = new Int32Array(H); for (let y = 0, i = 0; y < H; y++) { let c = 0; for (let x = 0; x < W; x++, i++) { const v = L[i]; if (ink[i] === 1) { cx[x]++; c++; } else if (v !== 0) { if (v & 2) cx[x]++; if (v & 1) c++; } } cy[y] = c; } return { cx, cy }; };
export function makeView(img, opts = {}) {
  const t0 = now(); const laps = {}; let tl = t0; const lap = (k) => { const n = now(); laps[k] = Math.round((n - tl) * 10) / 10; tl = n; };
  const p = { ...DEFAULTS, ...opts }; const u = opts.dpr ?? 1; const { w: W, h: H, data } = img;
  p.even = (opts.even || isBoard(data, W, H)) && evenSize(W, H, p.budget); if (p.even) p.E = [1, 1, 1, 1];
  const { tiles, S, L, ink } = findTiles(img, p, u); lap('marks');
  if (tiles.length > 1200) tiles.length = 0; // no letter would be readable: a plain reduction, at once
  if (opts.known) for (const t of tiles) t.known = opts.known.some((r) => t.x0 >= r[0] - 2 && t.y0 >= r[1] - 2 && t.x1 <= r[0] + r[2] + 2 && t.y1 <= r[1] + r[3] + 2);
  clearances(tiles, S, W, H, u);
  // Padded page box of each tile: 1 px, never over a line of the structure.
  for (const t of tiles) { t.px0 = t.L !== null ? Math.max(t.L + 1, t.x0 - 1) : t.x0 - 1; t.px1 = t.R !== null ? Math.min(t.R, t.x1 + 1) : t.x1 + 1; t.py0 = t.U !== null ? Math.max(t.U + 1, t.y0 - 1) : t.y0 - 1; t.py1 = t.D !== null ? Math.min(t.D, t.y1 + 1) : t.y1 + 1; t.px0 = Math.max(0, Math.min(t.px0, t.x0)); t.py0 = Math.max(0, Math.min(t.py0, t.y0)); t.px1 = Math.min(W, Math.max(t.px1, t.x1)); t.py1 = Math.min(H, Math.max(t.py1, t.y1)); const q = t.parts.find((m) => m.core)?.core; t.coreBox = q && t.parts.length === 1 ? [Math.max(t.px0, q.x0 - Math.round(3 * u)), Math.max(t.py0, q.y0 - Math.round(2 * u)), Math.min(t.px1, q.x1 + Math.round(3 * u)), Math.min(t.py1, q.y1 + Math.round(2 * u))] : null; }
  const emptyX = new Uint8Array(W).fill(1); const emptyY = new Uint8Array(H).fill(1);
  { const { cx, cy } = profiles(ink, L, W, H); for (let x = 0; x < W; x++) if (cx[x] > 1) for (let d = -2; d <= 2; d++) if (emptyX[x + d] !== undefined) emptyX[x + d] = 0; for (let y = 0; y < H; y++) if (cy[y] > 1) for (let d = -2; d <= 2; d++) if (emptyY[y + d] !== undefined) emptyY[y + d] = 0; }
  const r = choose(tiles, W, H, emptyX, emptyY, p, u); const PW = Math.round(r.a * 28); const PH = Math.round(r.b * 28); const step = Math.max(1, Math.round(2 * u));
  r.f.smooth(PW, r.slopeX, r.slopeX, step); r.g.smooth(PH, r.slopeY, r.slopeY, step); lap('layout');
  const clean = Uint8ClampedArray.from(data); for (const t of r.act) if (!t.solid) erase(clean, W, H, t);
  const out = warp(clean, W, H, r.f.F, r.g.F, PW, PH); const left = Uint8Array.from(ink); for (const t of r.act) for (let y = Math.max(0, t.py0 - 1); y < Math.min(H, t.py1 + 1); y++) left.fill(0, y * W + Math.max(0, t.px0 - 1), y * W + Math.min(W, t.px1 + 1));
  if (p.lines > 0) keepLines(out, clean, left, W, H, r.f.F, r.g.F, PW, PH, p.lines); lap('page');
  const regions = []; const boxOf = (m) => (m ? [m.x0, m.y0, m.x1 - m.x0, m.y1 - m.y0] : undefined);
  for (const t of r.act) {
    const w = Math.max(3, Math.round((t.px1 - t.px0) * t.k)); const h = Math.max(3, Math.round((t.py1 - t.py0) * t.k));
    let X = Math.round(r.f.at((t.px0 + t.px1) / 2) - w / 2); let Y = Math.round(r.g.at((t.py0 + t.py1) / 2) - h / 2); X = Math.max(0, Math.min(PW - w, X)); Y = Math.max(0, Math.min(PH - h, Y));
    const c = sharpen(lanczosCrop(data, W, H, t.px0, t.py0, t.px1, t.py1, w, h), w, h, 0.5);
    if (p.pale > 0 && !t.icon && !t.badge && !t.own && t.em * t.k < 11) contrast(c, w, h, p.pale, 1.8);
    const veil = t.own ? cover(t, w, h) : null; // a slanted label covers only its band
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const a = veil ? veil[y * w + x] : 1; if (a <= 0) continue; for (let k = 0; k < 3; k++) { const o = ((Y + y) * PW + X + x) * 3 + k; out[o] = a >= 1 ? c[(y * w + x) * 3 + k] : out[o] * (1 - a) + c[(y * w + x) * 3 + k] * a; } }
    regions.push({ v: [X, Y, w, h], p: [t.px0, t.py0, t.px1 - t.px0, t.py1 - t.py0], em: +t.em.toFixed(1), k: +t.k.toFixed(3), icon: t.icon || undefined, dir: t.dir, full: t.coreBox && t.cropped ? [t.x0, t.y0, t.x1, t.y1] : undefined, core: boxOf(t.parts.find((m) => m.core)?.core), known: t.known || undefined });
  }
  lap('tiles');
  const rgba = new Uint8ClampedArray(PW * PH * 4); for (let i = 0; i < PW * PH; i++) { rgba[i * 4] = out[i * 3]; rgba[i * 4 + 1] = out[i * 3 + 1]; rgba[i * 4 + 2] = out[i * 3 + 2]; rgba[i * 4 + 3] = 255; }
  const map = { even: !!p.even, page: [W, H], dpr: u, view: [PW, PH], f: Array.from(r.f.F, (v) => +v.toFixed(3)), g: Array.from(r.g.F, (v) => +v.toFixed(3)), tiles: regions };
  return { image: { w: PW, h: PH, data: rgba }, map, stats: { tokens: tokensOf(PW, PH), q: +r.q.toFixed(3), T: +r.T.toFixed(2), sx: +(r.s * (r.kx ?? 1)).toFixed(3), sy: +(r.s * (r.ky ?? 1)).toFixed(3), tiles: r.act.length, marks: tiles.length, over: !!r.over, tight: +Math.max(r.f.worst, r.g.worst).toFixed(1), ms: Math.round(now() - t0), laps } };
}
