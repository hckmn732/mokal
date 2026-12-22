// From a point of an image to a point of the page and back (lib/view-map.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { pagePoint, viewPoint, pageRect, viewRect, pageHeight } from '../../extension/lib/view-map.js';

const near = (a, b, d = 0.6) => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) <= d, `${JSON.stringify(a)} / ${JSON.stringify(b)}`);
// 100 × 50 page: the left half at 1 px per px, the right half squeezed four times; one text drawn apart.
const f = Array.from({ length: 101 }, (_, x) => (x <= 50 ? x : 50 + (x - 50) / 4));
const g = Array.from({ length: 51 }, (_, y) => y / 2);
const space = { w: 62, h: 25, map: { page: [100, 50], f, g, tiles: [{ v: [50, 4, 12, 8], p: [60, 10, 30, 8] }] } };

test('one scale: the image spans the width of the window', () => {
  assert.deepEqual(pagePoint({ w: 640, h: 386 }, 320, 193, 1280), { x: 640, y: 386 });
  assert.deepEqual(viewPoint({ w: 640, h: 386 }, 640, 386, 1280), { x: 320, y: 193 });
  assert.equal(pageHeight({ w: 640, h: 320 }), 0.5);
});
test('uneven image: a point outside the enlarged texts goes through the columns and rows', () => {
  near(pagePoint(space, 20, 20, 100), { x: 20, y: 40 });
  near(pagePoint(space, 55, 20, 100), { x: 70, y: 40 });
  near(viewPoint(space, 70, 40, 100), { x: 55, y: 20 });
  assert.equal(pageHeight(space), 0.5);
});
test('uneven image: a point on an enlarged text goes to the same place of that text', () => {
  near(pagePoint(space, 56, 8, 100), { x: 75, y: 14 });
  near(viewPoint(space, 75, 14, 100), { x: 56, y: 8 });
  near(pagePoint(space, 50, 4, 100), { x: 60, y: 10 });
});
test('a window of another width than the image was made at', () => near(pagePoint(space, 56, 8, 200), { x: 150, y: 28 }));
test('close-up: its corner and its scale', () => {
  const closeup = { w: 504, h: 308, crop: { x: 0.25, y: 0.1, k: 1 / 1280 } };
  near(pagePoint(closeup, 100, 50, 1280), { x: 420, y: 178 });
  near(viewPoint(closeup, 420, 178, 1280), { x: 100, y: 50 });
});
test('there and back, all over the image', () => {
  for (let x = 1; x < 62; x += 3) for (let y = 1; y < 25; y += 3) {
    const p = pagePoint(space, x, y, 100);
    near(pagePoint(space, ...Object.values(viewPoint(space, p.x, p.y, 100)), 100), p, 0.01);
  }
});
test('a rectangle keeps its two corners', () => {
  assert.deepEqual(pageRect({ w: 640, h: 386 }, { x: 10, y: 20, w: 30, h: 40 }, 1280), { x: 20, y: 40, w: 60, h: 80 });
  assert.deepEqual(viewRect({ w: 640, h: 386 }, { x: 20, y: 40, w: 60, h: 80 }, 1280), { x: 10, y: 20, w: 30, h: 40 });
});
