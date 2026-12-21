// Speed bench follow-up: general key combinations for press (Control+A, Delete…).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLine, normKey, keySpec, isGlobalKey } from '../../extension/lib/lines.js';

test('normKey: canonical order, aliases, letters in capitals', () => {
  assert.equal(normKey('ctrl+a'), 'Control+A');
  assert.equal(normKey('Shift+Control+z'), 'Control+Shift+Z');
  assert.equal(normKey('Cmd+Enter'), 'Meta+Enter');
  assert.equal(normKey('Suppr'), 'Delete');
  assert.equal(normKey('esc'), 'Escape');
  assert.equal(normKey('Shift+Tab'), 'Shift+Tab');
  assert.equal(normKey('F5'), 'F5');
  assert.equal(normKey('Hyper+A'), null);
  assert.equal(normKey('Control+Banana'), null);
  assert.equal(normKey(''), null);
});

test('press: combinations and Delete, with or without a target', () => {
  assert.deepEqual(parseLine('press "Control+A"'), { verb: 'press', key: 'Control+A' });
  assert.deepEqual(parseLine('press "Delete"'), { verb: 'press', key: 'Delete' });
  assert.deepEqual(parseLine('press #5 "Control+A"'), { verb: 'press', n: 5, key: 'Control+A' });
  assert.deepEqual(parseLine('press "Control+Z"'), { verb: 'press', key: 'Control+Z' });
  // Changed on Dec 20 2026 (user's decision): without an element, any key goes where the focus is,
  // judged by the gate on the focused element (no longer refused when read).
  assert.deepEqual(parseLine('press "Enter"'), { verb: 'press', key: 'Enter' });
  assert.deepEqual(parseLine('press "a"'), { verb: 'press', key: 'A' });
  assert.deepEqual(parseLine('press #2 "a"'), { verb: 'press', n: 2, key: 'A' });
  assert.equal(isGlobalKey('Alt+F4'), true);
});

test('keySpec: what the keyboard sends', () => {
  const a = keySpec('Control+A');
  assert.deepEqual([a.key, a.code, a.keyCode, a.text, a.bits, a.ctrl], ['a', 'KeyA', 65, undefined, 2, true]);
  const d = keySpec('Delete');
  assert.deepEqual([d.key, d.code, d.keyCode, d.bits], ['Delete', 'Delete', 46, 0]);
  const dot = keySpec('.'); // review S7: no invented key code for punctuation (46 is Delete)
  assert.deepEqual([dot.key, dot.keyCode, dot.text], ['.', 0, '.']);
  const z = keySpec('Control+Shift+Z');
  assert.deepEqual([z.key, z.bits], ['Z', 10]);
  const e = keySpec('Enter');
  assert.equal(e.text, '\r');
  assert.equal(keySpec('Control+Banana'), null);
});
