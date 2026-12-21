// Local zone rule (Dec. 20 2026), the decision alone: fed with brightness grids taken
// from the stream (offscreen/senses.js), it says when to press. Pure, so that the bench can feed
// it made-up images.
//
// Without lead: press as soon as something enters the zone; armed again when the zone is empty.
// With lead MS (Dec. 20 2026, after a real trial where the press came too early): the zone is a
// window, its edge on the far side from where things come in is the line (the player's side).
// Mokal follows the front of what comes in, measures its speed, and presses when it will reach
// the line in MS. A fixed distance no longer works when the game speeds up; a time does.

export const ZONE_GW = 32;
export const ZONE_GH = 16;
const DIFF = 28; // brightness gap that counts as "something there"

export function createZone({ lead = null } = {}) {
  return { lead, base: null, armed: true, busySince: 0, lastFire: 0, lastFrame: null, axis: null, sign: 0, hist: [], fired: null };
}

const relearn = (z, cur) => { z.base = Float32Array.from(cur); z.busySince = 0; z.armed = true; z.hist = []; z.fired = null; };
const blend = (z, cur) => { for (let i = 0; i < cur.length; i++) z.base[i] += (cur[i] - z.base[i]) * 0.2; };

// cur: ZONE_GW × ZONE_GH brightness values, row by row; t: now, in ms; frameAt: when the image was
// taken (the stream serves the last image again every 100 ms when none comes). true: press now.
export function zoneFrame(z, cur, t, frameAt = t, gw = ZONE_GW, gh = ZONE_GH) {
  if (!z.base) { relearn(z, cur); z.lastFrame = frameAt; return false; }
  // With lead, an image already seen says nothing new: counted again at a later time, it made the
  // thing look slower and the press come late (7th real trial, Dec. 20 2026).
  if (z.lead != null && frameAt === z.lastFrame) return false;
  z.lastFrame = frameAt;
  const occ = new Uint8Array(cur.length);
  let n = 0;
  for (let i = 0; i < cur.length; i++) if (Math.abs(cur[i] - z.base[i]) > DIFF) { occ[i] = 1; n++; }
  // The whole zone changed at once: a new background (day and night in a game), not an obstacle.
  if (n / cur.length > 0.85) { relearn(z, cur); return false; }
  if (z.lead == null) {
    const busy = n / cur.length > 0.06;
    if (!busy) { z.armed = true; z.busySince = 0; blend(z, cur); return false; }
    if (!z.busySince) z.busySince = t;
    // Different for 1.5 s without end: the background changed (scrolled page, still object).
    if (t - z.busySince > 1500) { relearn(z, cur); return false; }
    if (!z.armed || t - z.lastFire <= 250) return false;
    z.armed = false;
    z.lastFire = t;
    return true;
  }
  return leadFrame(z, occ, cur, frameAt, gw, gh);
}

function leadFrame(z, occ, cur, t, gw, gh) {
  // A column (or row) counts when an unbroken stretch of a quarter of it changed: a pebble on a
  // scrolling ground (two cells), or a row of scattered pebbles, is not an obstacle; a thing is.
  const stretch = (get, n) => { let best = 0; let k = 0; for (let i = 0; i < n; i++) { k = get(i) ? k + 1 : 0; if (k > best) best = k; } return best; };
  const col = (c) => stretch((r) => occ[r * gw + c], gh) >= Math.max(2, Math.ceil(gh / 4));
  const row = (r) => stretch((c) => occ[r * gw + c], gw) >= Math.max(2, Math.ceil(gw / 4));
  const cols = Array.from({ length: gw }, (_, c) => col(c));
  const rows = Array.from({ length: gh }, (_, r) => row(r));
  if (!cols.some(Boolean) && !rows.some(Boolean)) {
    // Calm: the background is learned again slowly, as without lead.
    z.busySince = 0; z.hist = []; z.fired = null;
    blend(z, cur);
    return false;
  }
  if (!z.busySince) z.busySince = t;
  if (t - z.busySince > 1500) { relearn(z, cur); return false; }
  // Where things come from, learned on the first one (they keep coming from the same side).
  if (!z.axis) {
    const left = cols[0] || cols[1]; const right = cols[gw - 1] || cols[gw - 2];
    const top = rows[0] || rows[1]; const bottom = rows[gh - 1] || rows[gh - 2];
    if (left !== right) { z.axis = 'x'; z.sign = left ? 1 : -1; } else if (top !== bottom) { z.axis = 'y'; z.sign = top ? 1 : -1; } else return false;
  }
  const L = z.axis === 'x' ? gw : gh;
  const line = z.axis === 'x' ? cols : rows;
  // Cell p, counted from the entry edge (0) towards the line (L).
  const A = Array.from({ length: L }, (_, p) => line[z.sign > 0 ? p : L - 1 - p]);
  // Runs of occupied cells (a gap of one cell does not split a thing).
  const runs = [];
  for (let p = 0; p < L; p++) {
    if (!A[p]) continue;
    const prev = runs.at(-1);
    if (prev && p - prev.end <= 2) prev.end = p; else runs.push({ start: p, end: p });
  }
  // What was already pressed for keeps moving towards the line: left aside.
  let ignoreFrom = Infinity;
  if (z.fired) {
    ignoreFrom = z.fired.tail + (t - z.fired.t) * z.fired.v * 0.7 - 1.5;
    if (!runs.some((r) => r.end >= ignoreFrom) || ignoreFrom >= L) { z.fired = null; ignoreFrom = Infinity; }
  }
  const last = z.hist.at(-1);
  let run = null;
  if (last) {
    // Following one thing: things only move towards the line, so it is the nearest run whose front
    // is where it was or further (images may come 250 ms apart: no limit on the step).
    run = runs.filter((r) => r.end >= last.p - 2 && r.start < ignoreFrom).sort((a, b) => a.end - b.end)[0] ?? null;
    if (!run) z.hist = [];
  }
  if (!run) {
    // A new thing is born near the entry edge only (first quarter), never in the middle.
    run = runs.find((r) => r.start < L / 4 && r.start < ignoreFrom) ?? null;
    if (!run) return false;
    z.hist = [];
  }
  const front = run.end;
  z.hist.push({ t, p: front });
  if (z.hist.length > 10) z.hist.shift();
  const dist = L - 1 - front; // cells left before the line
  let v = 0; // cells per ms, towards the line
  if (z.hist.length >= 3 && t - z.hist[0].t >= 30) {
    const k = z.hist.length;
    const mt = z.hist.reduce((s, h) => s + h.t, 0) / k;
    const mp = z.hist.reduce((s, h) => s + h.p, 0) / k;
    let num = 0; let den = 0;
    for (const h of z.hist) { num += (h.t - mt) * (h.p - mp); den += (h.t - mt) ** 2; }
    v = den ? num / den : 0;
  }
  const due = dist <= 0.5 || (v > 0 && dist / v <= z.lead);
  if (!due || t - z.lastFire <= 120) return false;
  z.fired = { t, v: Math.max(v, 0), tail: run.start };
  z.lastFire = t;
  z.hist = [];
  return true;
}

// The screen froze: it was moving (changes spread over at least `moving` ms), then nothing has
// changed for `still` ms (a finished game). A screen still from the start never counts. grid:
// brightness of the whole image, any fixed size. Returns { frozenAt } once, else null.
export function createFreeze({ still = 2000, moving = 800 } = {}) {
  return { prev: null, firstMove: 0, lastMove: 0, still, moving, done: false };
}
export function freezeFrame(f, grid, t) {
  if (f.done) return null;
  if (!f.prev) { f.prev = Uint8Array.from(grid); return null; }
  let ch = 0;
  for (let i = 0; i < grid.length; i++) if (Math.abs(grid[i] - f.prev[i]) > 10) ch++;
  f.prev = Uint8Array.from(grid);
  if (ch >= 2) { if (!f.firstMove) f.firstMove = t; f.lastMove = t; return null; }
  if (f.firstMove && f.lastMove - f.firstMove >= f.moving && t - f.lastMove >= f.still) { f.done = true; return { frozenAt: f.lastMove }; }
  return null;
}

// Dec 21 2026 (Fable's second review of the prompt): the advice on adjusting a zone rule moved out
// of the system prompt into the rule's end message, given only when the screen froze. Frozen right
// after a press: the press came too late; long after: too early (the jump was over). Seconds.
export const LATE_MAX_S = 0.35;
export const EARLY_MIN_S = 0.8;
export function zoneEndHint({ why, afterPress }) {
  if (why !== 'fige' || afterPress == null) return null;
  if (afterPress <= LATE_MAX_S) return 'late';
  if (afterPress >= EARLY_MIN_S) return 'early';
  return null;
}
