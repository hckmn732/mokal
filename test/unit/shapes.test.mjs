import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { parseLine, SHAPE_VERBS } from '../../extension/lib/lines.js';

const ctx = vm.createContext({});
vm.runInContext(readFileSync(new URL('../../extension/lib/shapes.js', import.meta.url), 'utf8'), ctx);
const { layout, PAD, GAP } = ctx.__mokalShapes;
const VP = { w: 1000, h: 700 };

test('grammaire du Guide', () => {
  assert.deepEqual({ ...parseLine('point #3') }, { verb: 'point', n: 3, label: '' });
  assert.deepEqual({ ...parseLine('circle #12 "Ici"') }, { verb: 'circle', n: 12, label: 'Ici' });
  assert.deepEqual({ ...parseLine('arrow #1 "Clique \\"ici\\""') }, { verb: 'arrow', n: 1, label: 'Clique "ici"' });
  assert.equal(parseLine('highlight #2 "x"').verb, 'highlight');
  assert.deepEqual(parseLine('clear'), { verb: 'clear' });
  for (const bad of ['point', 'point 10 20', 'circle #a', 'arrow #1 ici', 'clear tout', 'highlight #1 "x" y']) {
    assert.equal(parseLine(bad).verb, 'invalide', bad);
  }
  assert.ok(SHAPE_VERBS.has('point') && !SHAPE_VERBS.has('click'));
});

test('highlight : cadre exact autour du rectangle', () => {
  const s = layout('highlight', [100, 200, 80, 30], VP, '');
  assert.deepEqual({ ...s.box }, { x: 100 - PAD, y: 200 - PAD, w: 80 + 2 * PAD, h: 30 + 2 * PAD });
});

test('circle : l\'ellipse contient les quatre coins', () => {
  for (const r of [[100, 200, 80, 30], [10, 10, 300, 20], [500, 300, 24, 24]]) {
    const { ellipse: e } = layout('circle', r, VP, '');
    const [x, y, w, h] = r;
    for (const [px, py] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) {
      assert.ok(((px - e.cx) / e.rx) ** 2 + ((py - e.cy) / e.ry) ** 2 <= 1, `coin ${px},${py} de ${r}`);
    }
    assert.equal(e.cx, x + w / 2);
    assert.equal(e.cy, y + h / 2);
  }
});

test('point : au centre de l\'élément', () => {
  const s = layout('point', [100, 200, 80, 30], VP, 'Clique ici');
  assert.equal(s.dot.x, 140);
  assert.equal(s.dot.y, 215);
  assert.ok(s.label.y >= 230, 'étiquette sous l\'élément quand il y a la place');
});

test('arrow : vient du côté dégagé, pointe à GAP du bord', () => {
  const left = layout('arrow', [900, 300, 60, 30], VP, '');
  assert.equal(left.arrow.side, 'left');
  assert.equal(left.arrow.x2, 900 - GAP);
  assert.ok(left.arrow.x1 < left.arrow.x2);
  const below = layout('arrow', [450, 10, 100, 20], VP, '');
  assert.equal(below.arrow.side, 'below');
  assert.equal(below.arrow.y2, 30 + GAP);
});

test('les étiquettes restent dans l\'écran', () => {
  for (const r of [[0, 0, 20, 20], [980, 680, 20, 20], [0, 690, 1000, 10]]) {
    for (const kind of ['highlight', 'circle', 'point', 'arrow']) {
      const s = layout(kind, r, VP, 'Une étiquette assez longue pour déborder');
      assert.ok(s.label.x >= 0 && s.label.x + s.label.w <= VP.w && s.label.y >= 0 && s.label.y + s.label.h <= VP.h, `${kind} ${r}`);
    }
  }
});

test('forme inconnue : rien', () => {
  assert.equal(layout('click', [0, 0, 1, 1], VP, ''), null);
});
