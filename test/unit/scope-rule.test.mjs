// Group mode (Dec 21 2026, PLAN_GROUPE.md): the pure rule. Frozen before the code.
//  S1. decide: "partout" reaches every tab; "groupe" only a tab in a Mokal group or in the
//      allowed list; no tab, an incognito tab, or a user group: out of scope.
//  S2. entryPlan: already in scope → nothing; groups unsupported → list; pinned tab → list;
//      tab in one of your groups → list (it stays there); a Mokal group in its window → that
//      group (unfolded first if collapsed); otherwise a new group.
//  S3. adoptOnBoot: after a browser restart (ids changed), only groups titled exactly "Mokal".
//  S4. scopeDefaults: "groupe" by default (existing install or not); a stored choice is kept;
//      the test build keeps "partout". (Dec 21 2026, at the user's request: no notice of the
//      change, nothing was released yet; was G26's one-time notice.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, entryPlan, adoptOnBoot, scopeDefaults, SCOPE_TITLE } from '../../extension/lib/scope-rule.js';

const tab = (o = {}) => ({ id: 7, windowId: 1, groupId: -1, pinned: false, incognito: false, ...o });

test('S1. decide', () => {
  const groups = new Set([11]);
  const allowed = new Set([9]);
  assert.equal(decide({ mode: 'partout', tab: tab(), groups, allowed }), true);
  assert.equal(decide({ mode: 'groupe', tab: tab({ groupId: 11 }), groups, allowed }), true);
  assert.equal(decide({ mode: 'groupe', tab: tab({ id: 9 }), groups, allowed }), true);
  assert.equal(decide({ mode: 'groupe', tab: tab(), groups, allowed }), false);
  assert.equal(decide({ mode: 'groupe', tab: tab({ groupId: 12 }), groups, allowed }), false, 'a user group');
  assert.equal(decide({ mode: 'groupe', tab: null, groups, allowed }), false);
  assert.equal(decide({ mode: 'groupe', tab: tab({ groupId: 11, incognito: true }), groups, allowed }), false);
  assert.equal(decide({ mode: undefined, tab: tab(), groups, allowed }), false, 'unknown mode: out of scope');
});

test('S2. entryPlan', () => {
  const groups = new Set([11]);
  const allowed = new Set();
  const base = { groups, allowed, supported: true, windowGroups: [] };
  assert.deepEqual(entryPlan({ ...base, tab: tab({ groupId: 11 }) }), { kind: 'deja' });
  assert.deepEqual(entryPlan({ ...base, tab: tab(), supported: false }), { kind: 'liste' });
  assert.deepEqual(entryPlan({ ...base, tab: tab({ pinned: true }) }), { kind: 'liste' });
  assert.deepEqual(entryPlan({ ...base, tab: tab({ groupId: 12 }) }), { kind: 'liste' });
  assert.deepEqual(entryPlan({ ...base, tab: tab(), windowGroups: [{ id: 12, title: 'Travail', collapsed: false }, { id: 11, title: 'Perso', collapsed: true }] }), { kind: 'groupe', groupId: 11, unfold: true });
  assert.deepEqual(entryPlan({ ...base, tab: tab(), windowGroups: [{ id: 12, title: 'Mokal', collapsed: false }] }), { kind: 'nouveau' }, 'a group only titled Mokal is not ours');
});

test('S3. adoptOnBoot', () => {
  assert.deepEqual(adoptOnBoot([{ id: 1, title: 'Mokal' }, { id: 2, title: 'mokal ' }, { id: 3, title: 'Travail' }, { id: 4, title: SCOPE_TITLE }]), [1, 4]);
});

test('S4. scopeDefaults', () => {
  assert.deepEqual(scopeDefaults({ welcomed: true, pillAll: true }, { testBuild: false }), { portee: 'groupe' });
  assert.deepEqual(scopeDefaults({}, { testBuild: false }), { portee: 'groupe' });
  assert.deepEqual(scopeDefaults({ welcomed: true, portee: 'partout' }, { testBuild: false }), { portee: 'partout' });
  assert.deepEqual(scopeDefaults({ welcomed: true }, { testBuild: true }), { portee: 'partout' });
});
