// Phase 22: image comparison for the on-demand view (lib/vision.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lumaGrid, changedBox, boxToPixels, decide, sameGrid, GRID_W, GRID_H } from '../../extension/lib/vision.js';

const W = 1024, H = 640;
const image = (paint) => {
  const d = new Uint8ClampedArray(W * H * 4).fill(255);
  paint?.((x0, y0, w, h, v) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const k = (y * W + x) * 4; d[k] = d[k + 1] = d[k + 2] = v; }
  });
  return lumaGrid(d, W, H);
};

test('vision : écran inchangé, petit changement (zone), grand changement (image entière)', () => {
  const a = image();
  assert.equal(a.length, GRID_W * GRID_H);
  assert.equal(decide(null, a, W, H).kind, 'full'); // first image: whole
  assert.equal(decide(a, image(), W, H).kind, 'same');
  // 120 × 40 button that changes color: only its area is sent, with a margin.
  const b = image((fill) => fill(400, 300, 120, 40, 30));
  const z = decide(a, b, W, H);
  assert.equal(z.kind, 'zone');
  assert.ok(z.box.x <= 400 && z.box.y <= 300 && z.box.x + z.box.w >= 520 && z.box.y + z.box.h >= 340, JSON.stringify(z.box));
  assert.ok(z.box.w < 200 && z.box.h < 100, JSON.stringify(z.box));
  // Half the page changed: whole image.
  assert.equal(decide(a, image((fill) => fill(0, 0, W, H / 2, 0)), W, H).kind, 'full');
});

test('vision : un léger bruit (sous le seuil) ne compte pas ; grilles réduites', () => {
  const a = image();
  assert.equal(changedBox(a, image((fill) => fill(0, 0, W, H, 252))), null);
  assert.ok(changedBox(a, image((fill) => fill(10, 10, 8, 8, 0))));
  assert.deepEqual(boxToPixels({ x0: 0, y0: 0, x1: GRID_W - 1, y1: GRID_H - 1 }, W, H), { x: 0, y: 0, w: W, h: H });
  assert.ok(sameGrid(new Uint8Array([1, 2, 3]), new Uint8Array([2, 3, 4])));
  assert.ok(!sameGrid(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 90])));
  assert.ok(!sameGrid(null, new Uint8Array([1])));
});
