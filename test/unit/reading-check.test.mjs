// A value read on a small image, compared with the page's own texts (lib/reading-check.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { doubtfulValue } from '../../extension/lib/reading-check.js';

const page = ['Fichiers Réf. ZB-421M0', 'walnut-748e.docx 719.3 MB', 'willow-235g.png 997.3 KB', 'birch-291a.png 38.2 KB', 'Total : 1,245.30 €', 'Le 24/10/2026 à 18:24', 'Le 22/10/2026 à 18:24', 'AB-101 AB-102 AB-103'];
const ask = (s, known) => doubtfulValue(s, page, known);

test('one character away from the only value like it: doubtful', () => {
  assert.deepEqual(ask('Il pèse 719.3 KB.'), { said: '719.3 KB', page: '719.3 MB' });
  assert.deepEqual(ask('Référence Z8-421M0'), { said: 'Z8-421M0', page: 'ZB-421M0' });
  assert.deepEqual(ask('Le fichier **birch-291a.jpg** est là'), { said: 'birch-291a.jpg', page: 'birch-291a.png' });
});
test('right values: nothing to say', () => {
  for (const s of ['walnut-748e.docx pèse 719.3 MB.', 'La référence est ZB-421M0 (ouverte).', 'Le 24/10/2026 à 18:24', 'Bonjour !']) assert.equal(ask(s), null, s);
});
test('the same value written another way: nothing to say', () => {
  for (const s of ['Il pèse 719,3 Mo.', 'Total : 1 245,30 €', 'Total : 1245.30 €', 'total 1\u202f245,30 €', 'zb-421m0']) assert.equal(ask(s), null, s);
});
test('several values as close, or none: nothing to say', () => {
  assert.equal(ask('La pièce AB-104'), null);
  assert.equal(ask('Le 23/10/2026'), null);
  assert.equal(ask('Un total de 88 412 lignes'), null);
});
test('too short to judge, or no digit: nothing to say', () => {
  assert.equal(ask('38.3'), null);
  assert.equal(ask('walnut est un fichier'), null);
});
test('the unit is drawn apart by the page: nothing to say; another unit stays a mistake', () => {
  assert.equal(doubtfulValue('It shows 97.2% overall, 3,307 testers.', ['Overall progress 97.2 community-tested', '3,307 testers']), null);
  assert.equal(doubtfulValue('Il reste 128.5 GB', ['Libre : 128.5']), null);
  assert.deepEqual(doubtfulValue('Il pèse 719.3 GB', ['walnut 719.3 MB']), { said: '719.3 GB', page: '719.3 MB' });
});
test('a value of the request may be repeated', () => assert.equal(ask('Pas de ZB-421N0 ici', 'cherche ZB-421N0'), null));
test('a long page stays quick', () => {
  const long = [Array.from({ length: 6000 }, (_, i) => `ref-${i * 7919}x`).join(' ')];
  const t0 = performance.now();
  doubtfulValue('ref-7919y et 12 345,67 € et zz-99999', long);
  assert.ok(performance.now() - t0 < 1500);
});
