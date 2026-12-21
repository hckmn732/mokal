import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sitePatterns } from '../../extension/lib/access.js';

// Chrome refuses a pattern that is not contained in ONE pattern of the manifest
// (http://*/* or https://*/*): never "*://".
test('motifs du site : un schéma par motif, tout le site', () => {
  assert.deepEqual(sitePatterns('https://fr.wikipedia.org'), ['https://*.wikipedia.org/*']);
  assert.deepEqual(sitePatterns('http://exemple.fr:8080'), ['http://*.exemple.fr/*', 'https://*.exemple.fr/*']);
  assert.deepEqual(sitePatterns('https://www.bbc.co.uk'), ['https://*.bbc.co.uk/*']);
  assert.deepEqual(sitePatterns('https://alice.github.io'), ['https://*.alice.github.io/*']);
  assert.deepEqual(sitePatterns('http://127.0.0.1:8790'), ['http://127.0.0.1/*', 'https://127.0.0.1/*']);
  assert.equal(sitePatterns('chrome://extensions'), null);
  for (const o of ['https://fr.wikipedia.org', 'http://a.b.fr', 'http://localhost:3000']) {
    for (const p of sitePatterns(o)) assert.match(p, /^https?:\/\//);
  }
});
