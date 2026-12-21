// lib/features.js: seven named guardrails, careful start for a new installation (R2);
// lib/guards.js: current values, all ON until loaded; the bench turns them all on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GUARDS, GUARD_LABELS } from '../../extension/lib/features.js';
import { guard, guards, guardsLoaded, setGuards, normalizeGuards, allGuardsOff } from '../../extension/lib/guards.js';
import { classicFeatures } from '../build.mjs';

test('valeurs de départ : huit garde-fous nommés, tous allumés sur une installation neuve', () => {
  assert.deepEqual(Object.keys(GUARDS).sort(), ['accordDrive', 'accordsEnvoi', 'champsSecrets', 'confirmations', 'fichiers', 'noircirSecrets', 'ongletCache', 'sitesSensibles']);
  assert.ok(Object.values(GUARDS).every(Boolean), JSON.stringify(GUARDS));
  assert.ok(Object.isFrozen(GUARDS));
  for (const k of Object.keys(GUARDS)) assert.ok(GUARD_LABELS[k], `libellé de ${k}`);
});

test('valeurs courantes : tout allumé tant que rien n\'est chargé, puis les réglages', () => {
  assert.equal(guardsLoaded(), false);
  assert.ok(Object.values(guards()).every(Boolean), 'avant chargement : tout allumé');
  assert.equal(guard('confirmations'), true);
  setGuards(Object.fromEntries(Object.keys(GUARDS).map((k) => [k, false])));
  assert.equal(guardsLoaded(), true);
  assert.equal(guard('confirmations'), false);
  assert.equal(allGuardsOff(), true);
  setGuards({ confirmations: true });
  assert.equal(guard('confirmations'), true);
  assert.equal(guard('champsSecrets'), true, 'nom absent : valeur de départ (allumé)');
  assert.equal(allGuardsOff(), false);
  assert.deepEqual(Object.keys(normalizeGuards({ inconnu: true })).sort(), Object.keys(GUARDS).sort());
});

test('banc d\'essai : tous les garde-fous allumés, mêmes clés', async () => {
  const m = await import(`data:text/javascript,${encodeURIComponent(classicFeatures())}`);
  assert.equal(m.LIBRE, undefined);
  assert.deepEqual(Object.keys(m.GUARDS).sort(), Object.keys(GUARDS).sort());
  assert.ok(Object.values(m.GUARDS).every((v) => v === true));
});

// Lot 10: an installation where every saved guardrail is off keeps a new one off.
test('nouveau garde-fou : éteint si tous les garde-fous gardés sont éteints, sinon valeur de départ', () => {
  const off = { confirmations: false, champsSecrets: false, sitesSensibles: false, noircirSecrets: false, accordsEnvoi: false, accordDrive: false, ongletCache: false };
  assert.equal(normalizeGuards(off).fichiers, false);
  assert.equal(normalizeGuards({ ...off, confirmations: true }).fichiers, true);
  assert.equal(normalizeGuards(null).fichiers, true);
});
