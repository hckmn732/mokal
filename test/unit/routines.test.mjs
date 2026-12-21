import { test } from 'node:test';
import assert from 'node:assert/strict';
// Lot 9: only the actions that worked become routine steps, secrets masked.
import { actionSteps, cleanName, NAME_MAX } from '../../extension/lib/routines.js';

test('routines : seules les actions réussies sont gardées, secrets masqués', () => {
  const steps = actionSteps([
    { line: 'observe', ok: true }, { line: 'click #4', ok: true }, { line: 'click #9', ok: false },
    { line: 'type #2 "Lyon"', ok: true }, { line: 'say "Voilà"', ok: true }, { line: 'cite "x"', ok: true },
    { line: 'type #3 "sk-ant-abcdefghijklmnopqrstu"', ok: true }, { line: 'done', ok: true }, { line: 'press "Enter"', ok: true },
  ]);
  assert.deepEqual(steps.slice(0, 2), ['click #4', 'type #2 "Lyon"']);
  assert.equal(steps.length, 4);
  assert.ok(!steps.join(' ').includes('sk-ant-abc'), steps[2]);
  assert.equal(steps[3], 'press "Enter"');
});
test('routines : nom nettoyé et borné', () => {
  assert.equal(cleanName('  Mon   panier  '), 'Mon panier');
  assert.equal(cleanName('x'.repeat(200)).length, NAME_MAX);
});
