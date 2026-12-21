// Phase 22 (I8): instant voice commands, recognition (lib/instant.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { match } from '../../extension/lib/instant.js';

test('instantané : phrases reconnues en entier, formules de politesse retirées', () => {
  const k = (t) => match(t)?.kind ?? null;
  assert.equal(k('Retour'), 'back');
  assert.equal(k('Mokal, reviens en arrière s\'il te plaît.'), 'back');
  assert.equal(k('page suivante'), 'forward');
  assert.equal(k('Actualise la page'), 'reload');
  assert.equal(k('descends'), 'down');
  assert.equal(k('Monte'), 'up');
  assert.equal(k('tout en haut de la page'), 'top');
  assert.equal(k('bas de page'), 'bottom');
  assert.equal(k('Ouvre un nouvel onglet'), 'newtab');
  assert.equal(k('Stop !'), 'stop');
  assert.equal(k('go back please'), 'back');
  assert.deepEqual(match('Cherche palme dans la page'), { kind: 'find', query: 'palme' });
  assert.deepEqual(match('find the word lagoon on this page'), { kind: 'find', query: 'lagoon' });
});

test('instantané : une phrase plus longue ou différente va au modèle', () => {
  for (const t of ['retourne au panier et commande', 'descends jusqu\'au formulaire', 'reviens sur la fiche Abysse',
    'cherche les palmes pas chères', 'recharge mon compte de 20 euros', 'stop la musique', 'arrête de parler et résume', '']) {
    assert.equal(match(t), null, t);
  }
});
