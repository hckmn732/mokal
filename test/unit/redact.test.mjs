import { test } from 'node:test';
import assert from 'node:assert/strict';
// Phase 22 (I13, U2): log, signed addresses and long tokens.
import { redactJournal, TOKEN_MASK } from '../../extension/lib/redact.js';
test('journal : adresse signée et long jeton effacés, mots ordinaires intacts', () => {
  const signed = 'https://bucket.s3.amazonaws.com/f.pdf?X-Amz-Signature=abc123def&X-Amz-Credential=AKIA1234%2F2026&page=2';
  const out = redactJournal(signed);
  assert.ok(!out.includes('abc123def') && !out.includes('AKIA1234'), out);
  assert.ok(out.includes('page=2') && out.includes('bucket.s3.amazonaws.com/f.pdf'), out);
  assert.equal(redactJournal('https://x.fr/cb?code=4f9a&state=ok'), `https://x.fr/cb?code=${TOKEN_MASK}&state=ok`);
  const tok = 'session a8f3k29dj3k4l5m6n7b8v9c0x1z2q3w4e5r6 fin';
  assert.equal(redactJournal(tok), `session ${TOKEN_MASK} fin`);
  for (const plain of ['anticonstitutionnellement-et-cetera-encore-plus-long', 'https://www.example.fr/produits/palmes?page=3&tri=prix',
    'click #12 puis type #3 "bonjour"', '0123456789012345678901234567890123456789']) {
    assert.equal(redactJournal(plain), plain);
  }
});

// Q31: copies written to disk.
test('disque : carte (Luhn), clé et saisie secrète masquées ; numéros ordinaires intacts', async () => {
  const { maskForDisk, noteTypedSecret, DISK_MASK } = await import('../../extension/lib/redact.js');
  noteTypedSecret('Tr0ub4dor&3');
  const out = maskForDisk('carte 4111 1111 1111 1111 · commande 1234 5678 9012 3456 · tel 06 12 34 56 78 · clé sk-ant-abcdefghijklmnop · type #4 "Tr0ub4dor&3"');
  assert.ok(!out.includes('4111 1111 1111 1111'), out);
  assert.ok(out.includes('1234 5678 9012 3456'), out); // fails the Luhn check: not a card
  assert.ok(out.includes('06 12 34 56 78'), out);
  assert.ok(!out.includes('sk-ant-abcdefghijklmnop') && !out.includes('Tr0ub4dor&3'), out);
  assert.ok(out.includes(DISK_MASK), out);
});
