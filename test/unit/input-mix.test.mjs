// Dec 22 2026: the log says where the input tokens went (old requests, instructions, page, actions,
// images, attachments). Frozen scenarios, written before the code. Through real tasks: L8 of
// test/long-discussion.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weighInput, splitInput } from '../../extension/lib/input-mix.js';
import { partText } from '../../extension/lib/prompt-parts.js';
import { systemPrompt } from '../../extension/lib/prompt.js';
import { reduce, initialState } from '../../extension/lib/state.js';
import { buildJournal } from '../../extension/lib/journal.js';
import { setLang } from '../../extension/lib/i18n.js';

const user = (text, ...more) => ({ role: 'user', parts: [{ text }, ...more] });
const brain = (text) => ({ role: 'assistant', text });
const img = { image: { mediaType: 'image/jpeg', data: 'x'.repeat(40000) } };
const sum = (m) => Object.values(m).reduce((a, b) => a + b, 0);
const near = (a, b, pct) => assert.ok(Math.abs(a - b) <= (b * pct) / 100, `${a} au lieu de ${b} (±${pct} %)`);
const RULES = systemPrompt('fr', { ultra: true });

test('M1. La somme des parties vaut le total du fournisseur, à chaque tour', () => {
  const convo = [user('a'.repeat(9000), img), brain('b'.repeat(500)), user('c'.repeat(2700), img), brain('click #1'), user('d'.repeat(800), img)];
  const w = weighInput({ system: RULES, convo, first: 2, imageTokens: 200, attachTokens: 700 });
  for (const total of [3000, 9000, 60000]) near(sum(splitInput(w, total)), total, 0.1);
});

test('M2. Longue discussion : les anciennes demandes ressortent à leur vrai poids', () => {
  const convo = [user('a'.repeat(243000)), brain('ok'), user('p'.repeat(2700), img)];
  // 1,368 tokens were measured with instructions of 4,329 characters: that length, not today's.
  const m = splitInput(weighInput({ system: 'r'.repeat(4329), convo, first: 2, imageTokens: 200 }), 92570);
  near(m.old, 90000, 3);
  near(m.rules, 1368, 5);
  near(m.page, 1000, 5);
  assert.equal(Math.round(m.images), 200);
  assert.equal(m.work, 0);
});

test('M3. Les consignes d\'une partie (dessin, jeu…) comptent comme consignes, où qu\'elles soient', () => {
  const draw = partText('draw');
  const opening = { ...user(`p\n\n${draw}`), given: ['draw'] };
  const only = weighInput({ system: RULES, convo: [user('p')], first: 0, imageTokens: 200 });
  const here = weighInput({ system: RULES, convo: [opening], first: 0, imageTokens: 200 });
  const before = weighInput({ system: RULES, convo: [opening, brain('ok'), user('p')], first: 2, imageTokens: 200 });
  near(here.rules - only.rules, draw.length / 3.2, 1);
  assert.equal(before.rules, here.rules);
  assert.ok(here.page < 5 && before.old < 5, JSON.stringify({ here, before }));
});

test('M4. Images de la demande à leur poids connu, renvoyées à chaque tour ; celles d\'avant vont aux anciennes demandes', () => {
  const convo = [user('a', img, img), brain('ok'), user('p', img), brain('look'), user('r', img)];
  const w = weighInput({ system: RULES, convo, first: 2, imageTokens: 200 });
  assert.equal(w.images, 400);
  near(w.old, 400, 2);
  assert.ok(w.work > 0 && w.work < 5, `${w.work}`);
});

test('M5. Fournisseur sans total, ou total absurde : aucune répartition inventée', () => {
  const w = weighInput({ system: RULES, convo: [user('p', img)], first: 0, imageTokens: 200 });
  assert.equal(splitInput(w, 0), null);
  assert.equal(splitInput(w, undefined), null);
  const tiny = splitInput(w, 50); // less than the images alone
  near(sum(tiny), 50, 0.1);
  assert.ok(Object.values(tiny).every((n) => n >= 0));
});

const ended = (adds) => {
  let s = reduce(initialState(), { type: 'task.start', id: 't1', request: 'dessine', mode: 'drive', target: { tabId: 1 }, at: 0 });
  for (const u of adds) s = reduce(s, { type: 'usage.add', ...u });
  return s.task;
};
const lineOf = (task, start) => buildJournal(task).split('\n').find((l) => l.startsWith(start));

test('M6. Journal : une ligne, du plus lourd au plus léger, avec les parts ; les parties vides sont absentes', () => {
  setLang('fr');
  const mix = { old: 90000, rules: 2200, page: 1000, work: 0, images: 200, files: 0 };
  const task = ended([{ entree: 93400, sortie: 10, tour: 1, mix }, { entree: 93400, sortie: 10, tour: 1, mix: { ...mix, page: 600, work: 400 } }]);
  assert.equal(lineOf(task, 'Entrée').replace(/[\u202f\u00a0]/g, ' '),
    'Entrée, répartition estimée : anciennes demandes 180 000 (96 %) · consignes 4 400 (2 %) · ta demande et la page 1 600 (1 %) · actions et résultats 400 (< 1 %) · images, renvoyées à chaque tour 400 (< 1 %)');
  setLang('en');
  assert.match(lineOf(task, 'Input'), /^Input, estimated split: earlier requests 180,000 \(96%\) · instructions 4,400 \(2%\) · your request and the page 1,600 \(1%\) · actions and results 400 \(< 1%\) · images, sent again every turn 400 \(< 1%\)$/);
  setLang('fr');
});

test('M7. Ce qui est compté hors des tours (écoute) est nommé à part ; une tâche sans répartition n\'a pas de ligne', () => {
  const mix = { old: 0, rules: 1400, page: 600, work: 0, images: 0, files: 0 };
  const line = lineOf(ended([{ entree: 2000, tour: 1, mix }, { entree: 2000, tour: 0 }]), 'Entrée').replace(/[\u202f\u00a0]/g, ' ');
  assert.match(line, /^Entrée, répartition estimée : hors des tours \(écoute\) 2 000 \(50 %\) · consignes 1 400/);
  assert.equal(lineOf(ended([{ entree: 2000, tour: 1 }]), 'Entrée'), undefined);
  assert.equal(lineOf(ended([]), 'Entrée'), undefined);
});

test('M8. La répartition ne garde que des nombres : rien de la page ni de la demande', () => {
  const m = splitInput(weighInput({ system: RULES, convo: [user('mot secret', img)], first: 0, imageTokens: 200 }), 2000);
  assert.deepEqual(Object.keys(m).sort(), ['files', 'images', 'old', 'page', 'rules', 'skills', 'work']);
  assert.ok(Object.values(m).every((n) => Number.isFinite(n)));
});
