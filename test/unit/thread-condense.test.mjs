// lib/task/thread.js, Q12: old requests are summarized by the code (no brain call)
// instead of dropping out whole; the latest one stays complete.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { condense, msgTokens } from '../../extension/lib/task/thread.js';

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
const LIMIT = 30000;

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
