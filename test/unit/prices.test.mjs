// lib/prices.js: full-price tokens and estimated cost (lot 7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fullPriceTokens, estimateCost, priceOf } from '../../extension/lib/prices.js';

const u = { entree: 10000, cacheLu: 100000, cacheEcrit: 20000, sortie: 2000 };

test('tokens au plein tarif : entrée hors cache, écriture de cache et sortie, sans la relecture du cache', () => {
  assert.equal(fullPriceTokens(u), 32000);
  assert.equal(fullPriceTokens(null), 0);
});

test('coût estimé : Sonnet 5.5, modèle inconnu sans estimation', () => {
  // 10 000 × 2 + 20 000 × 2 × 1,25 + 100 000 × 0,1 + 2 000 × 10 = 100 000 → 0,10 $
  assert.equal(estimateCost(u, 'claude-sonnet-5-5'), 0.1);
  assert.equal(estimateCost(u, 'modele-inconnu'), null);
  assert.equal(priceOf(' claude-opus-5-5 ').input, 4);
});
