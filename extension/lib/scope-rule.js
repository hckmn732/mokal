// Group mode (Dec 21 2026, PLAN_GROUPE.md): the pure rule, without Chrome.
// A tab is in scope when it is in one of Mokal's groups, or in the allowed list (a tab that
// stays in your own group, a pinned tab, or a browser without tab groups).

export const SCOPE_TITLE = 'Mokal';
export const SCOPES = ['groupe', 'partout'];

// mode: 'groupe' or 'partout' (anything else: out of scope, never "everywhere" by mistake).
export function decide({ mode, tab, groups, allowed }) {
  if (!tab || tab.incognito) return false;
  if (mode === 'partout') return true;
  if (mode !== 'groupe') return false;
  if (allowed.has(tab.id)) return true;
  return tab.groupId != null && tab.groupId !== -1 && groups.has(tab.groupId);
}

// How a tab you call Mokal on joins. windowGroups: the groups of its window.
export function entryPlan({ tab, groups, allowed, supported, windowGroups = [] }) {
  if (decide({ mode: 'groupe', tab, groups, allowed })) return { kind: 'deja' };
  // Never moved out of your own group, never unpinned: the list instead.
  if (!supported || tab.pinned || (tab.groupId != null && tab.groupId !== -1)) return { kind: 'liste' };
  const ours = windowGroups.find((g) => groups.has(g.id));
  if (ours) return { kind: 'groupe', groupId: ours.id, unfold: ours.collapsed === true };
  return { kind: 'nouveau' };
}

// After a browser restart the ids changed: the groups titled exactly "Mokal" are Mokal's again.
export const adoptOnBoot = (all) => all.filter((g) => g.title === SCOPE_TITLE).map((g) => g.id);

// The setting's value: "groupe" unless chosen otherwise (no notice of the change: not released yet).
export function scopeDefaults(stored = {}, { testBuild = false } = {}) {
  if (SCOPES.includes(stored.portee)) return { portee: stored.portee };
  // The bench keeps the old behaviour for its existing suites; test/scope.mjs sets "groupe".
  return { portee: testBuild ? 'partout' : 'groupe' };
}
