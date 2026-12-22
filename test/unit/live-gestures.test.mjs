// Dec 22 2026: which video "the video" is, and which lines leave the page as it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickMedia, GESTURES } from '../../extension/lib/instant.js';
import { leavesPageAlone } from '../../extension/lib/lines.js';

const m = (i, o = {}) => ({ i, playing: false, muted: false, shown: true, inView: true, ...o });

test('P1. une seule vidéo : elle ; aucune : personne', () => {
  assert.equal(pickMedia([m(0)], 'play').i, 0);
  assert.equal(pickMedia([], 'pause'), null);
});
test('P2. plusieurs à l\'arrêt et visibles : doute', () => {
  for (const op of ['play', 'pause', 'mute', 'unmute']) assert.equal(pickMedia([m(0), m(1)], op), null);
});
test('P3. pause : celle qui joue ; avec du son avant une muette de fond', () => {
  assert.equal(pickMedia([m(0), m(1, { playing: true })], 'pause').i, 1);
  assert.equal(pickMedia([m(0, { playing: true, muted: true }), m(1, { playing: true })], 'pause').i, 1);
  assert.equal(pickMedia([m(0, { playing: true }), m(1, { playing: true })], 'pause'), null);
});
test('P4. une seule à l\'écran, d\'autres plus bas : celle de l\'écran', () => {
  assert.equal(pickMedia([m(0), m(1, { inView: false }), m(2, { inView: false })], 'play').i, 0);
});
test('P5. un son caché à l\'arrêt n\'est jamais lancé ; s\'il joue, il peut être coupé', () => {
  assert.equal(pickMedia([m(0, { shown: false, inView: false })], 'play'), null);
  assert.equal(pickMedia([m(0, { shown: false, inView: false, playing: true })], 'pause').i, 0);
});
test('P6. la liste des gestes est fermée et ne contient que des gestes réversibles', () => {
  assert.deepEqual([...GESTURES], ['scroll_down', 'scroll_up', 'scroll_top', 'scroll_bottom', 'media_play', 'media_pause', 'media_mute', 'media_unmute']);
});
test('L1. lignes qui laissent la page telle quelle', () => {
  for (const [verb, res] of [['say', { ok: true }], ['invalide', { ok: false, code: 'line_invalid' }], ['click', { ok: false, code: 'unknown_number' }], ['type', { ok: false, code: 'drive_failed' }]]) assert.equal(leavesPageAlone(verb, res), true, verb);
});
test('L2. dans le doute, la page est tenue pour touchée', () => {
  for (const [verb, res] of [['click', { ok: true }], ['click', { ok: true, sansEffet: true }], ['click', { ok: false, code: 'element_gone' }], ['click', { ok: false, code: 'element_covered' }], ['click', { ok: false, code: 'code_nouveau' }], ['click', undefined], ['wait', { ok: true }], ['tap', { ok: true }]]) assert.equal(leavesPageAlone(verb, res), false, `${verb} ${res?.code}`);
});
