// Find element #n from the last reading, and check that it hasn't changed
// since (role and name): otherwise nothing is done, the page must be read again.

import * as act from '../act.js';
import { getLastObservation, observe } from '../observe.js';
import { t } from '../i18n.js';

// `click "name"` (Dec 20 2026): the number of the element called name, read again until it
// appears (ms at most), so that "click #27" then "click \"Date of update\"" fit in one answer.
// An exact name is taken at once; a name that only contains it is taken after 600 ms (the
// expected element may not be there yet); two candidates: nothing is clicked.
// renumbered: the re-read changed the numbers, so #N written later in the same answer may
// point elsewhere (the loop refuses them). reading: the page as read, when the name is not found.
// Names compared loosely: case, accents, curly or straight apostrophes and quotes, dashes,
// no-break spaces and a final "…" do not count (the brain writes "More options" for
// "More options…"). The page cuts names at 80 characters: a longer name the brain copied in
// full still matches its cut version.
const NAME_CUT = 80;
const norm = (s) => String(s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '')
  .replace(/[\u2018\u2019\u02bc\u00b4`]/g, "'").replace(/[\u201c\u201d\u00ab\u00bb]/g, '"').replace(/[\u2010-\u2015]/g, '-')
  .toLowerCase().replace(/\s+/g, ' ').replace(/(\u2026|\.{3})\s*$/, '').trim();
const sameName = (itemName, want) => {
  const n = norm(itemName);
  return n === want || (String(itemName ?? '').length >= NAME_CUT && n.length >= 20 && want.startsWith(n));
};
const signature = (obs) => (obs?.items ?? []).map((it) => `${it.role}|${it.name ?? ''}`).join('\n');
// Same name on several elements: for a click, a button or a link wins over a text field of
// that name ("Rechercher" field and button), and an enabled element over a disabled one.
const TEXT_ENTRY = /^(textbox|searchbox|combobox|spinbutton)$/;
const narrow = (pool, verb) => {
  let p = pool;
  if (verb === 'click' || verb === 'hover') { const q = p.filter((x) => !TEXT_ENTRY.test(x.it.role ?? '')); if (q.length) p = q; }
  const on = p.filter((x) => !x.it.inactif);
  return on.length ? on : p;
};
export async function byName(r, name, { ms = 2000, partialAfter = 600, verb = 'click' } = {}) {
  const want = norm(name);
  const t0 = performance.now();
  const end = t0 + ms;
  const before = getLastObservation();
  const was = before?.tabId === r.target.tabId ? signature(before.obs) : null;
  let failed = null;
  for (;;) {
    let res;
    try {
      res = await observe(r.target, { force: true });
    } catch (e) { // review D4: the page may be navigating (frame removed)
      res = { ok: false, code: 'observe_failed', message: e.message };
    }
    if (r.controller.signal.aborted) return null;
    failed = res?.ok ? null : res;
    // Review I6: a failed read compares nothing (the last reading may be stale); wait, retry.
    if (failed) {
      if (performance.now() >= end) return { renumbered: true, error: { ...failed, message: t('task.nameReadFailed', { name, error: failed.message ?? failed.code }) } };
      await new Promise((res2) => setTimeout(res2, 200));
      continue;
    }
    const lo = getLastObservation();
    const mine = lo?.tabId === r.target.tabId ? lo : null;
    const renumbered = !!mine && signature(mine.obs) !== was;
    const numbered = (mine?.obs.items ?? []).map((it, i) => ({ it, n: i + 1 }));
    const exact = numbered.filter((x) => sameName(x.it.name, want));
    const late = performance.now() - t0 >= partialAfter || performance.now() >= end;
    const pool = narrow(exact.length ? exact : late ? numbered.filter((x) => want.length >= 2 && norm(x.it.name).includes(want)) : [], verb);
    if (pool.length === 1) return { n: pool[0].n, renumbered };
    if (pool.length > 1) {
      return { renumbered, error: { ok: false, code: 'name_ambiguous', message: t('task.nameAmbiguous', { name, list: pool.slice(0, 6).map((x) => `#${x.n}`).join(', ') }), lecture: mine?.payload } };
    }
    if (performance.now() >= end) {
      return { renumbered, error: { ok: false, code: 'name_not_found', message: t('task.nameNotFound', { name, s: ms / 1000 }), lecture: mine?.payload } };
    }
    await new Promise((res2) => setTimeout(res2, 200));
  }
}

// { where, item, seen }; { error } if the element is unknown, gone or changed;
// null if the task was stopped during the check.
export async function locate(r, cmd) {
  const ref = `#${cmd.n}`;
  const lo = getLastObservation();
  if (!lo || lo.tabId !== r.target.tabId) {
    return { error: { ok: false, code: 'not_observed', message: t('task.notObserved', { ref }) } };
  }
  const where = lo.obs.map[cmd.n - 1];
  const item = lo.obs.items[cmd.n - 1];
  if (!where || !item) {
    return { error: { ok: false, code: 'unknown_number', message: t('task.unknownNumber', { ref, count: lo.obs.items.length }) } };
  }
  const seen = await act.inspect(r.target, where.n, { frameId: where.frameId });
  if (r.controller.signal.aborted) return null;
  if (!seen?.ok) return { error: seen?.code ? seen : { ok: false, code: 'element_gone', message: t('task.elementGone', { ref }) } };
  const f = seen.facts;
  if (f.role !== item.role || (f.name ?? '') !== (item.name ?? '')) {
    const was = item.name ? t('task.roleNamed', { role: item.role, name: item.name }) : item.role;
    const now = f.name ? t('task.roleNamed', { role: f.role, name: f.name }) : f.role;
    return { error: { ok: false, code: 'element_changed', message: t('task.elementChanged', { ref, was, now }) } };
  }
  return { where, item, seen };
}
