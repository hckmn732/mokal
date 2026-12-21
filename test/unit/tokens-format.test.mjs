// Abbreviated tokens (lot 5A, lib/util.js tk): the decimal mark follows the language.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { tk } = await import('../../extension/lib/util.js');

test('tokens abrégés : 950, 1,5k / 1.5k, 123k, 9,25M / 9.25M', () => {
  assert.equal(tk(950, 'fr-FR'), '950');
  assert.equal(tk(1500, 'fr-FR'), '1,5k');
  assert.equal(tk(1500, 'en-US'), '1.5k');
  assert.equal(tk(123456, 'en-US'), '123k');
  assert.equal(tk(9250000, 'fr-FR'), '9,25M');
  assert.equal(tk(9250000, 'en-US'), '9.25M');
  assert.equal(tk(undefined, 'fr-FR'), '0');
});
