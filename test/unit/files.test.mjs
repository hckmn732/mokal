import { test } from 'node:test';
import assert from 'node:assert/strict';
// Lot 10: paths and names never sent; command lines.
import { excluded, splitPath, sizeText } from '../../extension/lib/files.js';
import { parseLine } from '../../extension/lib/lines.js';

test('fichiers : chemins refusés et noms jamais envoyés', () => {
  assert.equal(splitPath('../secret'), null);
  assert.equal(splitPath('a/./b'), null);
  assert.equal(splitPath(''), null);
  assert.deepEqual(splitPath('CV\\\\cv-2026.pdf'), ['CV', 'cv-2026.pdf']);
  for (const p of ['.ssh/config', 'x/.gnupg/a', 'id_rsa', 'id_ed25519.pub', 'perso/cle.pem', 'coffre.kdbx', '.env', 'AppData/x.txt', 'serveur.key']) {
    assert.equal(excluded(p.split('/')), true, p);
  }
  for (const p of ['cv.pdf', 'docs/lettre.docx', 'photos/id-card.png', 'keynote.txt']) assert.equal(excluded(p.split('/')), false, p);
  assert.equal(sizeText(512), '512 o');
  assert.equal(sizeText(2048), '2 Ko');
});
test('fichiers : commandes files et upload', () => {
  assert.deepEqual(parseLine('files "cv camille"'), { verb: 'files', query: 'cv camille' });
  assert.deepEqual(parseLine('upload #4 "CV/cv.pdf"'), { verb: 'upload', n: 4, path: 'CV/cv.pdf' });
  for (const bad of ['files', 'files cv', 'files ""', 'upload "cv.pdf"', 'upload #4', 'upload #x "a"']) assert.equal(parseLine(bad).verb, 'invalide', bad);
});
