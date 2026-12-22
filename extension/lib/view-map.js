// From a point of an image to a point of the page, and back. Pure, tested on its own.
// An image the brain received (its "space") is one of three kinds:
//   { w, h }          the whole page reduced at one scale (Thrifty, Standard);
//   { w, h, map }     the whole page with its small texts drawn larger (Ultra thrifty): the map
//                     holds where each column (f) and row (g) of the page went, and the places
//                     drawn apart (tiles: v on the image, p on the page);
//   { w, h, crop }    a close-up: crop.x, crop.y its corner and crop.k its scale, in page widths.
// vw: width of the page in the unit wanted (innerWidth for a click; 1 for shares of the width).

const inverse = (F, v) => {
  let lo = 0;
  let hi = F.length - 1;
  if (v <= F[0]) return 0;
  if (v >= F[hi]) return hi;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (F[m] <= v) lo = m; else hi = m; }
  const d = F[hi] - F[lo];
  return lo + (d > 0 ? (v - F[lo]) / d : 0.5);
};
const forward = (F, x) => {
  const n = F.length - 1;
  const i = Math.max(0, Math.min(n - 1, Math.floor(x)));
  return F[i] + (F[i + 1] - F[i]) * Math.max(0, Math.min(1, x - i));
};
// Of the places under a point: the smallest; between slanted labels, the one whose own line is
// the nearest.
const nearest = (list, box, x, y) => {
  let best = null;
  let bv = 0;
  for (const t of list) {
    const [a, b, w, h] = box(t);
    const v = t.dir ? Math.abs(t.dir > 0 ? (x - a) / w - (y - b) / h : (x - a) / w + (y - b) / h - 1) * 1e4 + 1e4 : w * h;
    if (!best || v < bv) { best = t; bv = v; }
  }
  return best;
};
const share = (v, at, size) => Math.min(1, Math.max(0, (v - at) / size));

function mapToPage(map, X, Y) {
  const under = map.tiles.filter(({ v: [x, y, w, h] }) => X >= x - 0.5 && Y >= y - 0.5 && X <= x + w + 0.5 && Y <= y + h + 0.5);
  const best = nearest(under, (t) => t.v, X, Y);
  if (!best) return { x: inverse(map.f, X), y: inverse(map.g, Y) };
  const { v, p } = best;
  return { x: p[0] + share(X, v[0], v[2]) * p[2], y: p[1] + share(Y, v[1], v[3]) * p[3] };
}
function mapToView(map, x, y) {
  const under = map.tiles.filter(({ p }) => x >= p[0] && y >= p[1] && x < p[0] + p[2] && y < p[1] + p[3]);
  const best = nearest(under, (t) => t.p, x, y);
  if (!best) return { x: forward(map.f, x), y: forward(map.g, y) };
  const { v, p } = best;
  return { x: v[0] + ((x - p[0]) / p[2]) * v[2], y: v[1] + ((y - p[1]) / p[3]) * v[3] };
}

export function pagePoint(space, x, y, vw) {
  if (space.crop) return { x: (space.crop.x + x * space.crop.k) * vw, y: (space.crop.y + y * space.crop.k) * vw };
  if (!space.map) return { x: (x * vw) / space.w, y: (y * vw) / space.w };
  const k = vw / space.map.page[0];
  const p = mapToPage(space.map, x, y);
  return { x: p.x * k, y: p.y * k };
}

export function viewPoint(space, x, y, vw) {
  if (space.crop) return { x: (x / vw - space.crop.x) / space.crop.k, y: (y / vw - space.crop.y) / space.crop.k };
  if (!space.map) return { x: (x * space.w) / vw, y: (y * space.w) / vw };
  const k = space.map.page[0] / vw;
  return mapToView(space.map, x * k, y * k);
}

// A rectangle of the image on the page, and the other way round.
const rectBy = (point) => (space, r, vw) => {
  const a = point(space, r.x, r.y, vw);
  const b = point(space, r.x + r.w, r.y + r.h, vw);
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
};
export const pageRect = rectBy(pagePoint);
export const viewRect = rectBy(viewPoint);

// Height of the whole page image, in page widths.
export const pageHeight = (space) => (space.map ? space.map.page[1] / space.map.page[0] : space.h / space.w);
