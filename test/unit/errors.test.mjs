import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MokalError, withDeadline } from '../../extension/lib/errors.js';

test('une promesse à temps passe telle quelle', async () => {
  assert.equal(await withDeadline(Promise.resolve(42), 100, 'x', 'trop long'), 42);
});

test('une promesse en retard devient une erreur nommée et déclenche l\'annulation', async () => {
  let canceled = false;
  await assert.rejects(
    withDeadline(new Promise(() => {}), 20, 'input_no_response', 'rien livré', () => { canceled = true; }),
    (e) => e instanceof MokalError && e.code === 'input_no_response' && e.details.delaiMs === 20,
  );
  assert.equal(canceled, true);
});

test('une autre erreur ne déclenche pas l\'annulation', async () => {
  let canceled = false;
  await assert.rejects(withDeadline(Promise.reject(new Error('boum')), 100, 'x', 'y', () => { canceled = true; }), /boum/);
  assert.equal(canceled, false);
});

test('MokalError se sérialise en résultat d\'échec', () => {
  assert.deepEqual(new MokalError('c', 'm', { a: 1 }).toJSON(), { ok: false, code: 'c', message: 'm', a: 1 });
});
