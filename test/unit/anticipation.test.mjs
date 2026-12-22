// Lot of Dec 21 2026 (two Fable reviews, then "ajoute A + C + D au lot"). Frozen scenarios,
// written before the code. Pure level here; through the task in test/anticipate.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { systemPrompt } from '../../extension/lib/prompt.js';
import { TOPICS, partText } from '../../extension/lib/prompt-parts.js';
import { zoneEndHint } from '../../extension/lib/zone-rule.js';
import { delayLabel } from '../../extension/lib/journal.js';
import { preReadUsable, specUsable, speculateNow, ANTICIPATE_DEFAULTS } from '../../extension/lib/anticipate.js';

// Dec 22 2026: draw, path and reflex moved to the parts (prompt-parts.js), and the final example is
// no longer a bullet: the same checks, on the base followed by its parts.
const bases = { fr: systemPrompt('fr'), en: systemPrompt('en') };
const withParts = (p) => [p, ...TOPICS.map(partText)].join('\n');
const prompts = { fr: withParts(bases.fr), en: withParts(bases.en) };
const lastLine = (p) => p.trim().split('\n').at(-1);
const lineOf = (p, start) => p.split('\n').find((l) => l.startsWith(start)) ?? '';

test('P1. Consigne : l\'exemple final ne contient pas de path ; drag sans indice « trop rapide »', () => {
  for (const p of Object.values(bases)) {
    assert.doesNotMatch(lastLine(p), /\bpath\b/);
    assert.match(lastLine(p), /click #\d+/);
  }
  for (const p of Object.values(prompts)) {
    assert.ok(lineOf(p, 'drag X1'));
    assert.doesNotMatch(lineOf(p, 'drag X1'), /too fast|ignores/i);
  }
});

test('P2. Consigne : path pour le trait libre ; une boîte ou une flèche droite reste un seul drag', () => {
  for (const p of Object.values(prompts)) {
    const l = lineOf(p, 'path X1');
    assert.match(l, /freehand|curve/i);
    assert.match(l, /one drag/i);
    assert.doesNotMatch(l, /instead of one drag per segment/i);
  }
});

test('P3. Consigne : la règle de zone tient en 350 caractères, avec ses quatre éléments', () => {
  for (const p of Object.values(prompts)) {
    const l = lineOf(p, 'reflex zone');
    assert.ok(l.length <= 350, `${l.length} caractères`);
    assert.match(l, /reflex zone X Y W H key "key"/);
    assert.match(l, /in front of the player/i);
    assert.match(l, /focus/i);
    assert.match(l, /for 10/);
  }
});

test('P4. Consigne : pas plus grosse qu\'avant la branche plus 1 Ko', () => {
  for (const p of Object.values(prompts)) assert.ok(p.length <= 14400, `${p.length} caractères`); // 13 363 before the branch
});

test('Z1h. Fin de règle figée juste après l\'appui : « trop tard » ; longtemps après : « trop tôt » ; sinon rien', () => {
  assert.equal(zoneEndHint({ why: 'fige', afterPress: 0.24 }), 'late');
  assert.equal(zoneEndHint({ why: 'fige', afterPress: 1.8 }), 'early');
  assert.equal(zoneEndHint({ why: 'fige', afterPress: 0.6 }), null);
  assert.equal(zoneEndHint({ why: 'fige', afterPress: null }), null); // frozen before any press
  assert.equal(zoneEndHint({ why: 'temps', afterPress: 0.2 }), null);
  assert.equal(zoneEndHint({ why: 'max', afterPress: 0.2 }), null);
});

test('J1. Journal : le délai avant la 1re ligne en secondes au-delà d\'une seconde', () => {
  assert.equal(delayLabel(4885), '4,9 s');
  assert.equal(delayLabel(800), '800 ms');
  assert.equal(delayLabel(null), '—');
});

const now = 100000;
test('A1. Lecture en avance : utilisable sur le même onglet, récente, sans changement d\'adresse', () => {
  const pre = { tabId: 7, url: 'https://x.test/a', at: now - 3000, message: 'lu', payload: 'p' };
  assert.equal(preReadUsable(pre, { tabId: 7, url: 'https://x.test/a', now }), true);
  assert.equal(preReadUsable(pre, { tabId: 8, url: 'https://x.test/a', now }), false); // other tab
  assert.equal(preReadUsable(pre, { tabId: 7, url: 'https://x.test/b', now }), false); // navigated
  assert.equal(preReadUsable({ ...pre, at: now - ANTICIPATE_DEFAULTS.maxAgeMs - 1 }, { tabId: 7, url: 'https://x.test/a', now }), false); // too old
  assert.equal(preReadUsable(null, { tabId: 7, url: 'https://x.test/a', now }), false);
});

test('D1. Réflexion anticipée : gardée seulement pour exactement la même demande, même onglet, même lecture', () => {
  const spec = { request: 'dessine une étoile', tabId: 7, mode: 'drive', readKey: 'k1', conv: 'c', at: now - 2000 };
  const ask = { request: 'dessine une étoile', tabId: 7, mode: 'drive', readKey: 'k1', conv: 'c', now };
  assert.equal(specUsable(spec, ask), true);
  assert.equal(specUsable(spec, { ...ask, request: 'dessine une étoile rouge' }), false);
  assert.equal(specUsable(spec, { ...ask, request: ' dessine une étoile ' }), true); // spaces around only
  assert.equal(specUsable(spec, { ...ask, tabId: 8 }), false);
  assert.equal(specUsable(spec, { ...ask, mode: 'guide' }), false);
  assert.equal(specUsable(spec, { ...ask, readKey: 'k2' }), false); // the page changed
  assert.equal(specUsable(spec, { ...ask, conv: 'other' }), false);
  assert.equal(specUsable({ ...spec, at: now - ANTICIPATE_DEFAULTS.maxAgeMs - 1 }, ask), false);
});

test('D2. Quand lancer : réglage actif, texte assez long, pause de saisie, aucune tâche, une seule à la fois, 3 au plus', () => {
  const base = { on: true, text: 'dessine une lune', idleMs: 900, taskActive: false, inFlight: false, count: 0 };
  assert.equal(speculateNow(base), true);
  assert.equal(speculateNow({ ...base, on: false }), false); // off by default
  assert.equal(speculateNow({ ...base, text: 'des' }), false);
  assert.equal(speculateNow({ ...base, idleMs: 200 }), false);
  assert.equal(speculateNow({ ...base, taskActive: true }), false);
  assert.equal(speculateNow({ ...base, inFlight: true }), false);
  assert.equal(speculateNow({ ...base, count: 3 }), false);
});

test('D0. La seule anticipation qui envoie quelque chose est éteinte par défaut', () => {
  assert.equal('warmCache' in ANTICIPATE_DEFAULTS, false); // removed on Dec 22 2026
  assert.equal(ANTICIPATE_DEFAULTS.thinkAhead, false);
  assert.equal(ANTICIPATE_DEFAULTS.preRead, true); // local only, nothing leaves the machine
});
