import { test } from 'node:test';
import assert from 'node:assert/strict';
// Lot 6: a note is never a secret.
import { looksSecret, cleanNote, NOTE_MAX } from '../../extension/lib/notes.js';

test('notes : un secret est refusé, une préférence passe', () => {
  for (const s of ['Mon mot de passe est chat123', 'password: hunter2', 'carte 4111 1111 1111 1111', 'clé sk-ant-abcdefghijklmnopq', 'mon code PIN 1234', 'IBAN FR76 3000 6000 0112 3456 7890 189']) {
    assert.equal(looksSecret(s), true, s);
  }
  for (const s of ['J\'habite à Lyon', 'Je chausse du 42', 'Je préfère les vols du matin', 'Mon numéro de commande habituel est au nom de Martin']) {
    assert.equal(looksSecret(s), false, s);
  }
});
test('notes : espaces réduits, longueur bornée', () => {
  assert.equal(cleanNote('  J\'aime   le   thé  '), 'J\'aime le thé');
  assert.equal(cleanNote('x'.repeat(500)).length, NOTE_MAX);
});
