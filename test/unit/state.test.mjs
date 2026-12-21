import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reduce, onBoot, initialState, statusLine, HISTORY_MAX } from '../../extension/lib/state.js';

const target = { tabId: 1, windowId: 1, origin: 'http://127.0.0.1:8790', title: 'Test' };
const apply = (s, ...events) => events.reduce((acc, e, i) => reduce(acc, { at: 1000 + i * 10, ...e }), s);
const started = () => apply(initialState(), { type: 'task.start', id: 't1', request: 'fais ça', target });

test('une tâche va jusqu\'à « terminée » et entre dans l\'historique', () => {
  const s = apply(started(),
    { type: 'step.start', line: 'observe' }, { type: 'step.end', result: { ok: true } },
    { type: 'task.end', status: 'terminee', code: 'finished', message: 'Tâche terminée.' });
  assert.equal(s.task.status, 'terminee');
  assert.equal(s.history.length, 1);
  assert.deepEqual(s.history[0].steps, [{ line: 'observe', ms: 10, ok: true }]);
});

test('l\'historique garde les réponses « say » pour l\'onglet Discussion', () => {
  const s = apply(started(),
    { type: 'step.start', line: 'say "Bonjour."' }, { type: 'step.end', result: { ok: true, message: 'Bonjour.', say: true } },
    { type: 'step.start', line: 'done' }, { type: 'step.end', result: { ok: true, message: 'Fini.' } },
    { type: 'task.end', status: 'terminee', code: 'finished', message: 'Tâche terminée.' });
  assert.deepEqual(s.history[0].says, ['Bonjour.']);
  assert.equal(s.history[0].steps.length, 2, 'les étapes gardent leur forme résumée');
});

test('une seule tâche à la fois', () => {
  const s = started();
  assert.equal(reduce(s, { type: 'task.start', id: 't2', request: 'autre', target, at: 5 }), s);
});

test('changer de mode en cours garde la tâche et ses étapes', () => {
  let s = apply(started(), { type: 'step.start', line: 'say "a"' }, { type: 'step.end', result: { ok: true } });
  s = reduce(s, { type: 'mode.set', mode: 'guide', at: 2000 });
  assert.equal(s.mode, 'guide');
  assert.equal(s.task.mode, 'guide');
  assert.equal(s.task.status, 'en_cours');
  assert.equal(s.task.steps.length, 2);
  assert.deepEqual(s.task.steps[1], { kind: 'mode', mode: 'guide', at: 2000 });
});

test('mode inconnu ou identique : rien ne change', () => {
  const s = initialState();
  assert.equal(reduce(s, { type: 'mode.set', mode: 'turbo' }), s);
  assert.equal(reduce(s, { type: 'mode.set', mode: 'dryrun' }), s); // Dry-run removed: unknown
  assert.equal(reduce(s, { type: 'mode.set', mode: 'drive' }), s); // default mode (Q6)
});

test('un arrêt en pleine étape la clôt avec la raison', () => {
  const s = apply(started(), { type: 'step.start', line: 'wait 400' },
    { type: 'task.end', status: 'arretee', code: 'stopped', message: 'Arrêtée par le bouton Stop.', via: 'bouton' });
  assert.equal(s.task.status, 'arretee');
  assert.equal(s.task.outcome.via, 'bouton');
  assert.equal(s.task.steps[0].result.code, 'stopped');
  assert.ok(s.task.steps[0].endedAt);
});

test('pause puis reprise', () => {
  let s = apply(started(), { type: 'task.pause', code: 'target_hidden', message: 'pause' });
  assert.equal(s.task.status, 'en_pause');
  assert.match(statusLine(s), /^En pause/);
  assert.equal(reduce(s, { type: 'step.start', line: 'x', at: 1 }), s, 'aucune étape en pause');
  s = apply(s, { type: 'task.resume' });
  assert.equal(s.task.status, 'en_cours');
  assert.equal(s.task.pause, null);
});

test('au redémarrage du worker, une tâche active devient « interrompue »', () => {
  for (const s of [started(), apply(started(), { type: 'task.pause', code: 'target_hidden', message: 'p' })]) {
    const b = onBoot(s, 9999);
    assert.equal(b.task.status, 'interrompue');
    assert.equal(b.task.outcome.code, 'mokal_restarted');
    assert.equal(b.history[0].status, 'interrompue');
    assert.doesNotMatch(statusLine(b), /En cours|En pause/);
  }
});

test('au redémarrage, une tâche finie reste telle quelle', () => {
  const s = apply(started(), { type: 'task.end', status: 'terminee', code: 'finished', message: 'ok' });
  assert.equal(onBoot(s, 1), s);
});

test('la ligne d\'état ne prétend jamais écouter', () => {
  assert.match(statusLine(initialState()), /^Prêt · /);
  assert.doesNotMatch(statusLine(initialState()), /j'écoute/i);
});

test('l\'historique est borné', () => {
  let s = initialState();
  for (let i = 0; i < HISTORY_MAX + 5; i++) {
    s = apply(s, { type: 'task.start', id: `t${i}`, request: 'r', target }, { type: 'task.end', status: 'terminee', code: 'finished', message: 'ok' });
  }
  assert.equal(s.history.length, HISTORY_MAX);
  assert.equal(s.history[0].id, `t${HISTORY_MAX + 4}`);
});

test('effacer l\'historique vide la liste sans toucher la tâche en cours', () => {
  const done = apply(started(), { type: 'task.end', status: 'terminee', code: 'finished', message: 'Fini.' });
  const running = apply(done, { type: 'task.start', id: 't2', request: 'encore', target });
  const s = apply(running, { type: 'history.clear' });
  assert.equal(s.history.length, 0);
  assert.equal(s.task.id, 't2');
  assert.equal(s.task.status, 'en_cours');
  assert.equal(apply(s, { type: 'history.clear' }), s, 'déjà vide : rien ne change');
});

// Phase 14: history keeps the starting page, the opened sites and usage.
test('historique : page de départ, sites ouverts, usage', () => {
  const s = apply(started(),
    { type: 'usage.add', tour: 1, entree: 10, sortie: 5 },
    { type: 'step.start', line: 'open "https://www.exemple.fr/a"' },
    { type: 'step.end', result: { ok: true } },
    { type: 'step.start', line: 'open "https://refuse.example/"' },
    { type: 'step.end', result: { ok: false, code: 'x', message: 'non' } },
    { type: 'task.end', status: 'terminee', code: 'finished', message: 'Tâche terminée.' });
  const h = s.history[0];
  assert.deepEqual(h.page, { origin: 'http://127.0.0.1:8790', title: 'Test' });
  assert.deepEqual(h.sites, ['127.0.0.1', 'exemple.fr']);
  assert.equal(h.usage.tours, 1);
  assert.equal(h.usage.sortie, 5);
});
