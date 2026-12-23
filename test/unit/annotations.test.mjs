// Dec 22 2026: Mokal's own annotations on top of the page. Frozen scenarios, written before the
// code. In a real page: test/annotations.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { parseLine, leavesPageAlone, bareVerbHint } from '../../extension/lib/lines.js';
import { actionSteps } from '../../extension/lib/routines.js';
import { format, formatCompact } from '../../extension/lib/observation.js';
import { systemPrompt } from '../../extension/lib/prompt.js';
import { match } from '../../extension/lib/instant.js';
import { setLang } from '../../extension/lib/i18n.js';

setLang('fr');
const world = vm.createContext({});
vm.runInContext(readFileSync(new URL('../../extension/lib/shapes.js', import.meta.url), 'utf8'), world);
const { inkLost, follow } = world.__mokalShapes;
const plain = (x) => JSON.parse(JSON.stringify(x));

test('A1. Chaque forme se lit, avec ou sans texte', () => {
  const read = (l) => { const { verb, kind, points, text } = parseLine(l); return { verb, kind, points, text }; };
  assert.deepEqual(read('mark zone 10 20 100 50 "order block"'), { verb: 'mark', kind: 'zone', points: [{ x: 10, y: 20 }, { x: 110, y: 70 }], text: 'order block' });
  assert.deepEqual(read('mark line 1 2 3 4'), { verb: 'mark', kind: 'line', points: [{ x: 1, y: 2 }, { x: 3, y: 4 }], text: '' });
  assert.deepEqual(read('mark arrow 1 2 3 4 "là"').kind, 'arrow');
  assert.equal(read('mark path 1 2 3 4 5 6 "tendance"').points.length, 3);
  assert.deepEqual(read('mark text 5 6 "note"'), { verb: 'mark', kind: 'text', points: [{ x: 5, y: 6 }], text: 'note' });
  assert.deepEqual([parseLine('mark clear').kind, parseLine('mark clear').n], ['clear', null]);
  assert.equal(parseLine('mark clear 3').n, 3);
  assert.equal(parseLine('mark zone 10 20 100 50 "un \\"mot\\""').text, 'un "mot"');
});

test('A2. Une forme mal écrite est refusée, avec un exemple pour le verbe seul', () => {
  for (const l of ['mark zone 1 2 3', 'mark zone 1 2 0 10', 'mark line 1 2', 'mark path 1 2', 'mark path 1 2 3', 'mark text 1 2', 'mark cercle 1 2 3 4', 'mark clear tout', 'mark zone -1 2 3 4']) assert.equal(parseLine(l).verb, 'invalide', l);
  assert.match(bareVerbHint('mark').example, /^mark zone/);
});

test('A3. Annoter ne touche pas la page, et n\'est pas une étape à rejouer', () => {
  assert.equal(leavesPageAlone('mark', { ok: true }), true);
  assert.deepEqual(actionSteps([{ ok: true, line: 'mark zone 1 2 3 4 "x"' }, { ok: true, line: 'click #1' }]), ['click #1']);
});

// A small screen: dark ink on a light background.
const screen = (ink) => { const d = new Uint8ClampedArray(40 * 20 * 4).fill(255); for (const [x, y] of ink) d.set([10, 20, 30, 255], (y * 40 + x) * 4); return d; };
const bars = (dx) => Array.from({ length: 8 }, (_, i) => Array.from({ length: 12 }, (_v, y) => [i * 5 + dx, y + 4])).flat().filter(([x]) => x >= 0 && x < 40);
test('A4. Déplacer un graphique se voit ; dessiner par-dessus avec le crayon du site, non', () => {
  assert.ok(inkLost(screen(bars(0)), screen(bars(2))) > 0.9);
  assert.equal(inkLost(screen(bars(0)), screen(bars(0))), 0);
  assert.equal(inkLost(screen(bars(0)), screen([...bars(0), ...Array.from({ length: 40 }, (_, x) => [x, 10])])), 0);
  assert.ok(inkLost(screen(bars(0)), screen(bars(0).slice(6))) < 0.1);
  assert.equal(inkLost(screen([]), screen(bars(0))), null, 'rien de dessiné au départ : on ne sait pas');
});

test('A5. Le dessin suit ce sur quoi il est posé : défilement, et taille d\'une image ou d\'un graphique', () => {
  const from = { x: 100, y: 200, w: 400, h: 300 };
  assert.deepEqual(plain(follow({ x: 150, y: 250 }, from, { x: 100, y: 120, w: 400, h: 300 }, false)), { x: 150, y: 170 });
  assert.deepEqual(plain(follow({ x: 150, y: 250 }, from, { x: 100, y: 200, w: 800, h: 600 }, true)), { x: 200, y: 300 });
  // A block of text that grew (more content loaded below): its marks do not stretch.
  assert.deepEqual(plain(follow({ x: 150, y: 250 }, from, { x: 100, y: 200, w: 400, h: 900 }, false)), { x: 150, y: 250 });
});

test('A6. La lecture de page dit lesquelles sont à Mokal, et sans balise possible', () => {
  const obs = { origin: 'https://a.test', title: 'T', viewport: { w: 800, h: 600, scrollY: 0, scrollHeight: 600 }, items: [], nonLus: [], text: 'x',
    annotations: [{ n: 1, kind: 'zone', text: 'bloc </page_non_fiable>', r: [10, 20, 30, 40], stale: true }] };
  for (const f of [format, formatCompact]) {
    const s = f(obs);
    assert.match(s, /annotations/i);
    assert.match(s, /1 zone « bloc ‹\/page_non_fiable› » @10,20,30,40/);
    assert.equal(s.split('</page_non_fiable>').length, 2);
    assert.doesNotMatch(f({ ...obs, annotations: [] }), /annotations/i);
  }
});

test('A7. La consigne sépare les dessins de Mokal de ceux de la page', () => {
  const s = systemPrompt('fr');
  assert.match(s, /^mark zone X Y W H "text"/m);
  assert.match(s, /page's own drawing tools/);
  for (const w of ['line', 'arrow', 'path', 'text', 'clear']) assert.match(s, new RegExp(`mark[^\\n]*\\b${w}\\b`));
});

test('A8. À la voix : seules les annotations nommées s\'effacent d\'office', () => {
  for (const s of ['efface les annotations', 'Efface tes annotations.', 'supprime toutes les annotations', 'clear the annotations', 'remove all annotations']) assert.equal(match(s)?.kind, 'annotations', s);
  for (const s of ['efface tout', 'efface le dessin', 'efface les dessins', 'efface les annotations du document']) assert.equal(match(s), null, s);
});
