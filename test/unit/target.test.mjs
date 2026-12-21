import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkTarget, pinTarget, originOf } from '../../extension/lib/target.js';

const tab = (over = {}) => ({ id: 7, windowId: 1, active: true, url: 'https://exemple.fr/a', ...over });
const pinned = pinTarget(tab());

test('la page de départ, visible, est une cible valable', () => {
  assert.deepEqual(checkTarget(pinned, tab(), { visible: true }), { ok: true });
});

test('même site, autre chemin : toujours valable', () => {
  assert.equal(checkTarget(pinned, tab({ url: 'https://exemple.fr/b?x=1' })).ok, true);
});

test('onglet fermé : arrêt', () => {
  const r = checkTarget(pinned, null);
  assert.equal(r.code, 'target_closed');
  assert.equal(r.pause, true);
});

test('onglet plus au premier plan : pause', () => {
  assert.equal(checkTarget(pinned, tab({ active: false })).code, 'target_hidden');
});

test('fenêtre réduite (page non visible) : pause', () => {
  assert.equal(checkTarget(pinned, tab(), { visible: false }).code, 'target_hidden');
});

test('onglet caché (lot 2) : la tâche continue hors Guide ; un autre site met toujours en pause', () => {
  assert.deepEqual(checkTarget({ ...pinned, hiddenOk: true }, tab({ active: false }), { visible: false }), { ok: true });
  // Guide (hiddenOk false): it waits for you on its tab.
  assert.equal(checkTarget(pinned, tab({ active: false }), { visible: false }).code, 'target_hidden');
  assert.equal(checkTarget({ ...pinned, hiddenOk: true }, tab({ active: false, url: 'https://autre.fr/' }), null).code, 'target_changed');
});

test('autre site : pause', () => {
  assert.equal(checkTarget(pinned, tab({ url: 'https://autre.fr/' })).code, 'target_changed');
});

test('chaque refus porte un message en clair', () => {
  for (const r of [checkTarget(pinned, null), checkTarget(pinned, tab({ active: false })), checkTarget(pinned, tab({ url: 'https://autre.fr/' }))]) {
    assert.ok(r.message.length > 20);
  }
});

test('originOf ignore les URL invalides', () => {
  assert.equal(originOf('pas une url'), null);
  assert.equal(originOf('https://exemple.fr:8443/x'), 'https://exemple.fr:8443');
});
