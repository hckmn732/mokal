import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLine, bareVerbHint, XY_VERBS, STOPS_REST } from '../../extension/lib/lines.js';
import { SCRIPTS } from '../../extension/lib/models/fake.js';

test('les verbes connus', () => {
  assert.deepEqual(parseLine('observe'), { verb: 'observe' });
  assert.deepEqual(parseLine('click #12'), { verb: 'click', n: 12 });
  assert.deepEqual(parseLine('type #2 "bonjour \\"toi\\""'), { verb: 'type', n: 2, text: 'bonjour "toi"' });
  assert.deepEqual(parseLine('say "C\'est fait."'), { verb: 'say', text: 'C\'est fait.' });
  // Lot 5A: \n is a new line in say only (a Markdown list); typed text keeps its backslashes as before.
  assert.deepEqual(parseLine('say "Prix :\\n- A : 3 €\\n- B : 4 €"'), { verb: 'say', text: 'Prix :\n- A : 3 €\n- B : 4 €' });
  assert.deepEqual(parseLine('wait 99999'), { verb: 'wait', ms: 10000 });
  assert.deepEqual(parseLine('  done  '), { verb: 'done' });
});

test('tout le reste est invalide, jamais exécuté', () => {
  for (const l of ['', 'eval alert(1)', 'click 3', 'click #a', 'type #2 bonjour', 'say bonjour', 'wait -1', 'done maintenant', 'navigate http://x']) {
    assert.equal(parseLine(l).verb, 'invalide', l);
  }
});

test('les scripts du faux modèle sont valides et finissent par done', () => {
  for (const [name, lines] of Object.entries(SCRIPTS)) {
    for (const l of lines) assert.notEqual(parseLine(l).verb, 'invalide', `${name}: ${l}`);
    assert.equal(lines.at(-1), 'done');
  }
});

test('lignes : back, forward, open (phase 13)', () => {
  assert.deepEqual(parseLine('back'), { verb: 'back' });
  assert.deepEqual(parseLine('forward'), { verb: 'forward' });
  assert.equal(parseLine('back 2').verb, 'invalide');
  assert.deepEqual(parseLine('open "google.com"'), { verb: 'open', url: 'https://google.com/' });
  assert.deepEqual(parseLine('open "https://fr.wikipedia.org/wiki/Apn%C3%A9e"'), { verb: 'open', url: 'https://fr.wikipedia.org/wiki/Apn%C3%A9e' });
  for (const bad of ['open "javascript:alert(1)"', 'open "file:///c:/x"', 'open "chrome://settings"', 'open "data:text/html,x"', 'open "https://u:p@x.com"', 'open google.com', 'open "a b.com"', 'open "intranet"']) {
    assert.equal(parseLine(bad).verb, 'invalide', bad);
  }
});

// Phase 15: card, preview, cancel, quote, extract.
test('phase 15 : les nouveaux verbes', () => {
  assert.deepEqual(parseLine('step #3 "Clique sur Réserver"'), { verb: 'step', n: 3, label: 'Clique sur Réserver' });
  assert.deepEqual(parseLine('fill #4 "Camille" #7 "a \\"b\\""'), { verb: 'fill', fields: [{ n: 4, text: 'Camille' }, { n: 7, text: 'a "b"' }] });
  assert.deepEqual(parseLine('undo'), { verb: 'undo' });
  assert.deepEqual(parseLine('cite "Le prix   est de 189 €"'), { verb: 'cite', text: 'Le prix est de 189 €' });
  assert.deepEqual(parseLine('extract #5'), { verb: 'extract', n: 5, title: '' });
  assert.deepEqual(parseLine('extract #5 "Prix"'), { verb: 'extract', n: 5, title: 'Prix' });
});

test('phase 15 : formes invalides', () => {
  for (const l of ['step #3', 'step "x"', 'fill', 'fill #4', 'fill #4 "a" #4 "b"', 'fill #4 "a"x', 'undo #2',
    'cite "ab"', `cite "${'x'.repeat(301)}"`, 'cite passage', 'extract 5', 'extract #5 titre',
    `fill ${Array.from({ length: 9 }, (_, i) => `#${i + 1} "v"`).join(' ')}`]) {
    assert.equal(parseLine(l).verb, 'invalide', l);
  }
});

test('phase 23 : media et hover', () => {
  assert.deepEqual(parseLine('media #4 play'), { verb: 'media', n: 4, op: 'play' });
  assert.deepEqual(parseLine('media #4 pause'), { verb: 'media', n: 4, op: 'pause' });
  assert.deepEqual(parseLine('media #4 mute'), { verb: 'media', n: 4, op: 'mute' });
  assert.deepEqual(parseLine('media #4 unmute'), { verb: 'media', n: 4, op: 'unmute' });
  assert.deepEqual(parseLine('media #4 seek 12.5'), { verb: 'media', n: 4, op: 'seek', s: 12.5 });
  assert.deepEqual(parseLine('hover #7'), { verb: 'hover', n: 7 });
  for (const bad of ['media #4', 'media 4 play', 'media #4 stop', 'media #4 seek', 'media #4 play 3', 'media #4 seek -2', 'media #4 seek dix', 'hover', 'hover 7', 'hover #7 #8']) {
    assert.equal(parseLine(bad).verb, 'invalide', bad);
  }
});

// Lot 5: the task's own tabs.
test('onglets de la tâche : tab open, tab switch, tab close', () => {
  assert.deepEqual(parseLine('tab open "exemple.fr"'), { verb: 'tab', op: 'open', url: 'https://exemple.fr/' });
  assert.deepEqual(parseLine('tab switch 2'), { verb: 'tab', op: 'switch', n: 2 });
  assert.deepEqual(parseLine('tab close 3'), { verb: 'tab', op: 'close', n: 3 });
  for (const bad of ['tab', 'tab open', 'tab open "javascript:alert(1)"', 'tab switch', 'tab switch #2', 'tab close two', 'tab switch 1 2', 'tab move 2']) {
    assert.equal(parseLine(bad).verb, 'invalide', bad);
  }
});

// Lot 6: a note proposed by the brain.
test('remember "note"', () => {
  assert.deepEqual(parseLine('remember "J\'habite à Lyon"'), { verb: 'remember', text: 'J\'habite à Lyon' });
  for (const bad of ['remember', 'remember Lyon', 'remember ""', 'remember "   "']) assert.equal(parseLine(bad).verb, 'invalide', bad);
});

// Dec 22 2026: aim, a click in the latest close-up (Ultra thrifty images).
test('aim X Y: two whole numbers, nothing else', () => {
  assert.deepEqual(parseLine('aim 252 154'), { verb: 'aim', x: 252, y: 154 });
  for (const l of ['aim', 'aim 10', 'aim 10 20 30', 'aim #3', 'aim -1 5']) assert.equal(parseLine(l).verb, 'invalide', l);
  assert.equal(bareVerbHint('aim')?.example, 'aim X Y');
  assert.ok(XY_VERBS.has('aim') && STOPS_REST.has('aim'));
});
