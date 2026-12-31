// lib/task/thread.js, Q12: old requests are summarized by the code (no brain call)
// instead of dropping out whole; the latest one stays complete.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as th from '../../extension/lib/task/thread.js';
const { condense, msgTokens, saveThread, loadThread, SUMMARY_AT_TOKENS } = th;

const PAGE = 'x'.repeat(40000); // a long page reading (~11 000 tokens)
function request(i) {
  return [
    { role: 'user', parts: [{ text: `Demande ${i} : trouve le prix du produit ${i}\n${PAGE}` }, { image: { mediaType: 'image/jpeg', data: 'AAAA' } }] },
    { role: 'assistant', anthropic: [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'text', text: `click #${i}\nobserve` }] },
    { role: 'user', parts: [{ text: `Résultats :\nclick #${i} → J'ai cliqué sur « Produit ${i} ».\nobserve → J'ai lu 40 éléments.\n${PAGE}` }] },
    { role: 'assistant', anthropic: [{ type: 'text', text: `say "Le produit ${i} coûte ${i}0 €."\ndone` }] },
  ];
}
function thread(n) {
  const t = { conv: 'c', messages: [], starts: [], requests: [], lastOutcome: '' };
  for (let i = 1; i <= n; i++) {
    t.starts.push(t.messages.length);
    t.requests.push(`trouve le prix du produit ${i}`);
    t.messages.push(...request(i));
  }
  return t;
}
const tokens = (t) => t.messages.reduce((n, m) => n + msgTokens(m), 0);
const LIMIT = 40000; // 30,000 before Dec 22 2026: tokens are now counted at 2.7 characters, not 3.5

test('six demandes longues : la plus récente reste complète, les anciennes sont résumées, rien n\'est oublié', () => {
  const t = condense(thread(6), (x) => tokens(x) <= LIMIT);
  assert.ok(tokens(t) <= LIMIT, `tokens : ${tokens(t)}`);
  assert.equal(t.starts.length, 6, 'les six demandes sont encore là');
  const all = JSON.stringify(t.messages);
  assert.match(all, /trouve le prix du produit 1/, 'le texte de la 1re demande reste');
  assert.match(all, /Le produit 1 coûte 10 €/, 'sa réponse reste');
  assert.match(all, /click #1 → J'ai cliqué/, 'ses actions restent');
  // The latest request is complete (page reading and image still there); only its
  // thinking block is gone, as everywhere once the discussion is summarized.
  const noThinking = (m) => (m.anthropic ? { ...m, anthropic: m.anthropic.filter((x) => x.type !== 'thinking') } : m);
  const last = t.messages.slice(t.starts[5]);
  assert.ok(JSON.stringify(last) === JSON.stringify(request(6).map(noThinking)), 'la plus récente est complète');
  // Summarized requests: no page reading, no image, no thinking block; user/assistant alternate.
  const old = t.messages.slice(0, t.starts[5]);
  assert.ok(!JSON.stringify(old).includes(PAGE.slice(0, 2000)));
  assert.ok(old.every((m) => !(m.parts ?? []).some((p) => p.image)));
  assert.ok(t.messages.every((m) => !(m.anthropic ?? []).some((b) => b.type === 'thinking')), 'plus de bloc de réflexion après un résumé');
  t.messages.forEach((m, i) => assert.equal(m.role, i % 2 ? 'assistant' : 'user'));
});

test('sous la limite : rien ne change', () => {
  const t0 = thread(1);
  const before = JSON.stringify(t0);
  assert.equal(JSON.stringify(condense(t0, () => true)), before);
});

test('trop long même résumé : les plus anciennes partent, la plus récente reste', () => {
  const t = condense(thread(6), (x) => tokens(x) <= 12000);
  assert.ok(t.starts.length >= 1 && t.starts.length < 6);
  assert.equal(t.requests.length, t.starts.length);
  assert.match(JSON.stringify(t.messages), /produit 6/);
});

// --- Dec 22 2026: old requests are summarized from about 20,000 tokens, no longer 120,000 ----------
// Frozen list, written before the code:
//  S1. Two thresholds: above the small one, every old request is summarized at once, none drops out,
//      even when the last request alone is above it.
//  S2. A summary already written does not change when the next one is made.
//  S3. Nothing old to summarize (one long request alone): nothing changes, thinking blocks included.
//  S4. A long request: at most 12 of its actions stay, the first ones and the last ones, and how many
//      are left out is said; readings and waits are not counted as actions.
//  S5. The answer to an old request stays, its command lines are not repeated.
//  S6. Through saveThread, as at the end of a task: short requests stay whole; past the threshold only
//      the last one does.
//  S7. The parts of the instructions given by a summarized request are no longer marked as given.
const NO_LIMIT = () => true;
const above = (n) => (x) => tokens(x) <= n;

test('S1. au-dessus du petit seuil : toutes les anciennes sont résumées d\'un coup, aucune ne part', () => {
  const t = condense(thread(6), NO_LIMIT, above(5000)); // one request alone is far above 5,000
  assert.equal(t.starts.length, 6);
  for (let i = 0; i < 5; i++) assert.ok(t.messages[t.starts[i]].summary, `demande ${i + 1} résumée`);
  assert.ok(!t.messages[t.starts[5]].summary);
  assert.match(JSON.stringify(t.messages.slice(t.starts[5])), new RegExp(PAGE.slice(0, 500)));
});

test('S2. un résumé déjà écrit ne change plus', () => {
  const t = condense(thread(3), NO_LIMIT, above(5000));
  const before = JSON.stringify(t.messages.slice(0, t.starts[2]));
  t.starts.push(t.messages.length);
  t.requests.push('trouve le prix du produit 4');
  t.messages.push(...request(4));
  condense(t, NO_LIMIT, above(5000));
  assert.equal(JSON.stringify(t.messages.slice(0, t.starts[2])), before);
  assert.ok(t.messages[t.starts[2]].summary);
});

test('S3. une seule demande, longue : rien ne change, réflexion comprise', () => {
  const t = thread(1);
  const before = JSON.stringify(t);
  assert.equal(JSON.stringify(condense(t, NO_LIMIT, above(5000))), before);
});

const long = (n) => {
  const lines = Array.from({ length: n }, (_, j) => `drag ${j} 10 20 30 → J'ai glissé n° ${j}.`);
  return [
    { role: 'user', parts: [{ text: 'dessine' }], given: ['draw', 'game'] },
    { role: 'assistant', anthropic: [{ type: 'text', text: lines.map((l) => l.split(' → ')[0]).join('\n') }] },
    { role: 'user', parts: [{ text: `Résultats :\nobserve → J'ai lu 40 éléments.\n${lines.join('\n')}\nwait 300 → Attendu 300 ms.` }] },
    { role: 'assistant', anthropic: [{ type: 'text', text: 'say "Voilà le dessin."\ndone' }] },
  ];
};
const withLong = (n) => { const a = long(n); return { conv: 'c', messages: [...a, ...request(2)], starts: [0, a.length], requests: ['dessine', 'trouve'], lastOutcome: '' }; };

test('S4. douze actions gardées au plus, les premières et les dernières, et le reste est compté', () => {
  const text = condense(withLong(50), NO_LIMIT, above(5000)).messages[0].parts[0].text;
  const kept = text.split('\n').filter((l) => l.startsWith('drag'));
  assert.equal(kept.length, 12);
  assert.match(kept[0], /^drag 0 /);
  assert.match(kept.at(-1), /^drag 49 /);
  assert.match(text, /38/);
  assert.ok(!/observe →|wait 300/.test(text));
  assert.equal(condense(withLong(12), NO_LIMIT, above(5000)).messages[0].parts[0].text.split('\n').filter((l) => l.startsWith('drag')).length, 12);
});

test('S5. la réponse reste, les commandes ne sont pas répétées', () => {
  const said = condense(withLong(50), NO_LIMIT, above(5000)).messages[1];
  assert.equal(said.role, 'assistant');
  assert.match(said.text, /Voilà le dessin/);
  assert.ok(!/drag/.test(said.text));
  assert.equal(said.anthropic[0].text, said.text);
});

test('S6. par saveThread : courtes demandes entières ; une longue dernière demande est résumée, les courtes restent', async () => {
  const store = () => { const m = {}; return { get: async (k) => ({ [k]: m[k] }), set: async (o) => { Object.assign(m, structuredClone(o)); }, remove: async (k) => { delete m[k]; } }; };
  globalThis.chrome = { storage: { session: store(), local: store() } };
  const small = (i) => [{ role: 'user', parts: [{ text: `petite demande ${i}` }] }, { role: 'assistant', anthropic: [{ type: 'text', text: `say "réponse ${i}"\ndone` }] }];
  const add = async (messages, name) => saveThread({ conv: 'S6', convo: [...(await loadThread('S6')).messages, ...messages], turnLines: [], turnPushed: true, forgotten: false, status: 'terminee', message: '', request: name });
  for (let i = 0; i < 5; i++) await add(small(i), `petite demande ${i}`);
  let t = await loadThread('S6');
  assert.ok(tokens(t) < SUMMARY_AT_TOKENS && t.messages.every((m) => !m.summary), 'rien n\'est résumé sous le seuil');
  await add(request(1), 'trouve le prix du produit 1');
  t = await loadThread('S6');
  assert.ok(request(1).reduce((n, m) => n + msgTokens(m), 0) > SUMMARY_AT_TOKENS, 'la demande longue dépasse le seuil à elle seule');
  assert.deepEqual(t.starts.map((i) => !!t.messages[i].summary), [false, false, false, false, false, true]);
  assert.match(JSON.stringify(t.messages), /réponse 0/);
});

test('S7. les consignes données par une demande résumée ne comptent plus comme données', () => {
  const t = condense(withLong(50), NO_LIMIT, above(5000));
  assert.ok(!t.messages.slice(0, t.starts[1]).some((m) => m.given));
});

// S8. (added after the first version of the code) The links of a page are written "… → address" in its
//     list of elements: text of the page must never pass for something that was done.
test('S8. le texte de la page ne passe jamais pour une action faite', () => {
  const t = { conv: 'c', starts: [0, 4], requests: ['lis', 'trouve'], lastOutcome: '', messages: [
    { role: 'user', parts: [{ text: 'lis' }] },
    { role: 'assistant', text: 'click #3\nobserve' },
    { role: 'user', parts: [{ text: 'Résultats :\nclick #3 → J\'ai cliqué sur « A → B ».\nobserve → J\'ai lu 2 éléments.\n#7 lien « Offres » → /offres\nclick « Acheter » → achat confirmé\n(ligne ignorée) click #9 → Non exécutée.' }] },
    { role: 'assistant', text: 'say "Lu."\ndone' },
    ...request(2)] };
  const text = condense(t, NO_LIMIT, above(5000)).messages[0].parts[0].text;
  assert.match(text, /click #3 → J'ai cliqué sur « A → B »\./);
  assert.ok(!/offres|achat confirmé|Non exécutée/.test(text), text);
});

// S9. (added after the first version of the code) A long discussion kept on disk before this rule is
//     summarized when it is loaded: its next request does not send it whole one last time.
test('S9. une longue discussion d\'avant la règle est résumée dès qu\'on la reprend', async () => {
  const old = thread(6);
  const store = (m) => ({ get: async (k) => ({ [k]: m[k] }), set: async (o) => { Object.assign(m, structuredClone(o)); }, remove: async (k) => { delete m[k]; } });
  globalThis.chrome = { storage: { session: store({}), local: store({ 'mokal.threads': { S9: { ...old, conv: undefined, at: Date.now() } } }) } };
  const t = await loadThread('S9');
  assert.equal(t.conv, 'S9');
  assert.deepEqual(t.starts.map((i) => !!t.messages[i].summary), [true, true, true, true, true, true]);
  assert.equal(t.requests.length, 6);
});

// --- Dec 30 2026: the last request too, when it is long on its own ----------------------------------
// Real case: three follow-ups on a Canva poster sent 55,000 to 60,000 tokens of the request before with
// every turn (half of 4.5 million). Decided by the user. S6 and S9 above expected the last request
// whole whatever its size: they were changed that day (S6: it is summarized, and the short ones before
// it now stay whole; S9: all six are).
// Frozen list, written before the code:
//  S10. Longer than the limit on its own: summarized as soon as it ends, with 40 actions at most (the
//       first ones, the last ones, and how many are left out) and its answer up to 6,000 characters.
//  S11. Under the limit on its own: whole, even when the discussion goes over the threshold.
//  S12. Becoming an old request does not change its summary.
const { LAST_AT_TOKENS } = th;
const bigLast = (n, answer = 'Voilà le dessin.') => { const a = long(n); a[2].parts[0].text += `\n${PAGE}\n${PAGE}`; a[3].anthropic[0].text = `say "${answer}"\ndone`; return a; };
const session = () => { const store = () => { const m = {}; return { get: async (k) => ({ [k]: m[k] }), set: async (o) => { Object.assign(m, structuredClone(o)); }, remove: async (k) => { delete m[k]; } }; }; globalThis.chrome = { storage: { session: store(), local: store() } }; };
const addTo = async (conv, messages, name) => saveThread({ conv, convo: [...(await loadThread(conv)).messages, ...messages], turnLines: [], turnPushed: true, forgotten: false, status: 'terminee', message: '', request: name });

test('S10. une dernière demande longue à elle seule est résumée dès sa fin : 40 actions, réponse longue gardée', async () => {
  session();
  await addTo('S10', bigLast(60, `Fini. ${'détail '.repeat(700)}`), 'dessine une affiche');
  const t = await loadThread('S10');
  assert.ok(t.messages[0].summary);
  assert.ok(tokens(t) < 6000, `${tokens(t)} tokens`);
  const text = t.messages[0].parts[0].text;
  const kept = text.split('\n').filter((l) => l.startsWith('drag'));
  assert.match(text, /dessine une affiche/);
  assert.equal(kept.length, 40);
  assert.match(kept[0], /^drag 0 /);
  assert.match(kept.at(-1), /^drag 59 /);
  assert.match(text, /\(20 autres actions\)|\(20 other actions\)/);
  assert.ok(t.messages[1].text.length > 4500, `${t.messages[1].text.length}`);
});

test('S11. une dernière demande sous la limite reste entière, même dans une longue discussion', async () => {
  session();
  for (let i = 0; i < 6; i++) await addTo('S11', long(200), `dessin ${i}`);
  const t = await loadThread('S11');
  assert.ok(t.messages[0].summary, 'la discussion a bien passé le seuil');
  const last = t.messages.slice(t.starts.at(-1));
  assert.ok(last.reduce((n, m) => n + msgTokens(m), 0) < LAST_AT_TOKENS);
  assert.ok(!last[0].summary);
  assert.equal(JSON.stringify(last), JSON.stringify(long(200)));
});

test('S12. devenue ancienne, elle garde le même résumé', async () => {
  session();
  await addTo('S12', bigLast(60), 'dessine une affiche');
  const before = JSON.stringify((await loadThread('S12')).messages);
  await addTo('S12', bigLast(60), 'plus riche');
  await addTo('S12', long(3), 'merci');
  const t = await loadThread('S12');
  assert.equal(JSON.stringify(t.messages.slice(0, t.starts[1])), before);
});
