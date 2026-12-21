// "film" (Dec 19 2026): the command, and the regions found between two small grids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLine } from '../../extension/lib/lines.js';
import { changeRegions, regionToPixels } from '../../extension/lib/vision.js';

test('film : durée par défaut 3 s, bornée de 1 à 10 s, le reste refusé', () => {
  assert.deepEqual(parseLine('film'), { verb: 'film', s: 3 });
  assert.deepEqual(parseLine('film 5'), { verb: 'film', s: 5 });
  assert.deepEqual(parseLine('film 0'), { verb: 'film', s: 1 });
  assert.deepEqual(parseLine('film 60'), { verb: 'film', s: 10 });
  assert.equal(parseLine('film vite').verb, 'invalide');
});

test('changeRegions : une case qui s\'allume et une qui s\'éteint donnent deux zones séparées', () => {
  const gw = 8; const gh = 4;
  const a = new Uint8Array(gw * gh).fill(60);
  const b = a.slice();
  for (const k of [0, 1, 8, 9]) b[k] = 220; // top left lights up
  for (const k of [22, 23, 30, 31]) b[k] = 0; // bottom right goes off
  const r = changeRegions(a, b, gw, gh);
  assert.equal(r.length, 2);
  const on = r.find((x) => x.sign > 0); const off = r.find((x) => x.sign < 0);
  assert.deepEqual([on.x0, on.y0, on.x1, on.y1, on.cells], [0, 0, 1, 1, 4]);
  assert.deepEqual([off.x0, off.y0, off.x1, off.y1, off.cells], [6, 2, 7, 3, 4]);
});

test('changeRegions : petites variations et cellule isolée ignorées, grilles invalides sans erreur', () => {
  const gw = 8; const gh = 4;
  const a = new Uint8Array(gw * gh).fill(100);
  const b = a.map((v) => v + 10); // below the threshold everywhere
  b[5] = 250; // a single cell: noise
  assert.deepEqual(changeRegions(a, b, gw, gh), []);
  assert.deepEqual(changeRegions(null, b, gw, gh), []);
  assert.deepEqual(changeRegions(a, new Uint8Array(3), gw, gh), []);
});

test('regionToPixels : zone et centre en pixels d\'une image entière', () => {
  assert.deepEqual(regionToPixels({ x0: 0, y0: 0, x1: 1, y1: 1 }, 640, 400, 64, 40), { x: 0, y: 0, w: 20, h: 20, cx: 10, cy: 10 });
});
