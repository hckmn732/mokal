// Modules extracted from tasks.js (step 2 of the structure plan): tracked conversation and
// countdown confirmation. chrome.storage is simulated in memory.
import { test } from 'node:test';
import assert from 'node:assert/strict';

function area() {
  const data = {};
  return {
    data,
    get: async (k) => (k in data ? { [k]: structuredClone(data[k]) } : {}),
    set: async (o) => { Object.assign(data, structuredClone(o)); },
    remove: async (k) => { delete data[k]; },
  };
}
globalThis.chrome = { storage: { session: area(), local: area() } };
const T = await import('../../extension/lib/task/thread.js');
const C = await import('../../extension/lib/task/confirm.js');

const user = (text) => ({ role: 'user', parts: [{ text }] });
const bot = (text) => ({ role: 'assistant', text, anthropic: [{ type: 'text', text }] });
const settle = () => new Promise((r) => setTimeout(r, 10));

test('discussion : une demande, puis la suivante la continue ; copie disque sans images', async () => {
  T.saveThread({ conv: 'c1', convo: [user('A'), bot('rép A')], status: 'terminee', message: '', request: 'A' });
  const t1 = await T.loadThread('c1');
  assert.equal(t1.messages.length, 2);
  T.saveThread({ conv: 'c1', convo: [...t1.messages, { role: 'user', parts: [{ text: 'B' }, { image: { data: 'x' } }] }, bot('rép B')], status: 'terminee', message: '', request: 'B' });
  const t2 = await T.loadThread('c1');
  assert.deepEqual(t2.starts, [0, 2]);
  await settle();
  const kept = await T.keptThread('c1');
  assert.ok(kept);
  assert.ok(!JSON.stringify(kept).includes('"image"'), 'pas d\'image sur le disque');
});

test('discussion : fin au milieu d\'un tour, et pas de doublon à la limite de tours', async () => {
  T.saveThread({ conv: 'c2', convo: [user('A')], turnLines: ['say "x"', 'done'], status: 'terminee', request: 'A' });
  assert.equal((await T.loadThread('c2')).messages.at(-1).text, 'say "x"\ndone');
  T.saveThread({ conv: 'c3', convo: [user('A'), bot('tour'), user('résultats')], turnLines: ['tour'], turnPushed: true, status: 'echec', message: 'limite', request: 'A' });
  const t = await T.loadThread('c3');
  assert.equal(t.messages.at(-1).text, '(demande arrêtée ici)');
  assert.equal(t.lastOutcome, 'limite');
});

test('discussion : effacer tout, et plus de 30 jours = introuvable', async () => {
  await T.forgetAllThreads();
  assert.equal(await T.keptThread('c1'), null);
  chrome.storage.local.data['mokal.threads'] = { vieux: { messages: [], starts: [], at: Date.now() - 31 * 24 * 3600 * 1000 } };
  assert.equal(await T.keptThread('vieux'), null);
  await T.pruneThreads();
  assert.deepEqual(chrome.storage.local.data['mokal.threads'], {});
});

test('confirmation : garde-fou éteint → oui d\'office ; allumé sans panneau → refus', async () => {
  C.bindConfirm({ dispatch: () => true, hasPanel: () => false, guards: { confirmations: false } });
  assert.deepEqual(await C.askConfirm({ waited: 0 }, { classe: 'engagement', quoi: 'payer' }), { ok: true, via: 'auto' });
  C.bindConfirm({ dispatch: () => true, hasPanel: () => false, guards: { confirmations: true } });
  const r = await C.askConfirm({ waited: 0 }, { classe: 'engagement', quoi: 'payer' });
  assert.equal(r.code, 'confirmation_unavailable');
});

test('confirmation : réponse, expiration, arrêt de la tâche', async () => {
  const events = [];
  C.bindConfirm({ dispatch: (e) => events.push(e), hasPanel: () => true, guards: { confirmations: true } });
  C.setConfirmDelay(40);
  let p = C.askConfirm({ waited: 0 }, { classe: 'engagement', quoi: 'payer' });
  const id = events.find((e) => e.type === 'confirm.ask').confirm.id;
  assert.equal(C.answerConfirm(id, true).ok, true);
  assert.equal((await p).ok, true);
  assert.equal(C.answerConfirm(id, true).code, 'confirmation_stale');
  p = C.askConfirm({ waited: 0 }, { classe: 'engagement', quoi: 'payer' });
  assert.equal((await p).code, 'confirmation_expired');
  const r = { waited: 0 };
  p = C.askConfirm(r, { classe: 'engagement', quoi: 'payer' });
  C.cancelConfirmFor(r);
  assert.equal((await p).code, 'stopped');
});
