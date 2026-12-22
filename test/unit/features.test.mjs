// lib/features.js: nine named guardrails, careful start for a new installation (R2);
// lib/guards.js: current values, all ON until loaded; the bench turns them all on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GUARDS, GUARD_LABELS } from '../../extension/lib/features.js';
import { guard, guards, guardsLoaded, setGuards, normalizeGuards, allGuardsOff } from '../../extension/lib/guards.js';
import { classicFeatures } from '../build.mjs';
import { systemPrompt } from '../../extension/lib/prompt.js';

test('valeurs de départ : neuf garde-fous nommés, tous allumés sur une installation neuve', () => {
  assert.deepEqual(Object.keys(GUARDS).sort(), ['accordDrive', 'accordsEnvoi', 'adresses', 'champsSecrets', 'confirmations', 'fichiers', 'noircirSecrets', 'ongletCache', 'sitesSensibles']);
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

// "adresses" (Dec 22 2026, frozen before the code). N7: an installation that saved the eight
// guardrails before it existed; N6: the brain is told what the switches really do.
test('N7. « adresses » : allumé sur une installation existante, éteint si tout y était éteint', () => {
  const eight = Object.fromEntries(Object.keys(GUARDS).filter((k) => k !== 'adresses').map((k) => [k, true]));
  assert.equal(normalizeGuards(eight).adresses, true);
  assert.equal(normalizeGuards({ ...eight, champsSecrets: false }).adresses, true);
  assert.equal(normalizeGuards(Object.fromEntries(Object.keys(eight).map((k) => [k, false]))).adresses, false);
});

test('N6. Consignes du cerveau : l\'attente d\'accord pour une adresse n\'est dite que si elle existe', () => {
  const on = Object.fromEntries(Object.keys(GUARDS).map((k) => [k, true]));
  const said = () => /an address that neither the request nor the page gives waits/.test(systemPrompt('fr'));
  setGuards(on);
  assert.equal(said(), true);
  setGuards({ ...on, adresses: false });
  assert.equal(said(), false);
  assert.match(systemPrompt('fr'), /Prefer the page's links/);
  setGuards({ ...on, confirmations: false });
  assert.equal(said(), false);
  setGuards(on);
});
