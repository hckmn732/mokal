// Attachments read on the spot (lot 5B, lib/extract.js): text expected, hidden content
// left out, traps refused without blocking.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractOffice, extractPlain, kindOf, excelDate, estimateTokens, AttachError } from '../../extension/lib/extract.js';
import { makeZip, docx, xlsx, pptx, odt, ods } from '../zip-fixtures.mjs';

const code = async (p) => { try { await p; return 'aucune erreur'; } catch (e) { return e instanceof AttachError ? e.code : `autre: ${e.message}`; } };

test('Word : titres, tableau, texte caché, suppressions et commentaires exclus', async () => {
  const r = await extractOffice('rapport.docx', await docx());
  assert.match(r.text, /^# Rapport annuel/);
  assert.match(r.text, /Chiffre d'affaires : 12 M€/);
  assert.match(r.text, /\| Produit \| Prix \|\n\| Lampe \| 25 \|/);
  assert.match(r.text, /Ajout accepté/);
  for (const hidden of ['TEXTE-CACHE-DOCX', 'SUPPRESSION-SUIVIE', 'COMMENTAIRE-DOCX']) assert.ok(!r.text.includes(hidden), hidden);
  assert.ok(r.notes.includes('hidden'));
});

test('Excel : chaînes partagées, date 1904, fusion, lignes, colonnes et feuilles cachées exclues', async () => {
  const r = await extractOffice('ventes.xlsx', await xlsx());
  assert.match(r.text, /^## Ventes/);
  assert.match(r.text, /Titre fusionné,Titre fusionné/);
  assert.match(r.text, /Produit,Date/);
  assert.match(r.text, /Chaise bleue,1904-01-01/);
  assert.match(r.text, /TRUE,3\.5/);
  for (const hidden of ['COLONNE-CACHEE', 'LIGNE-CACHEE', 'FEUILLE-CACHEE', 'PHONETIQUE']) assert.ok(!r.text.includes(hidden), hidden);
  assert.ok(r.notes.includes('hidden'));
});

test('PowerPoint : texte des diapositives dans l’ordre, sans diapo cachée ni notes', async () => {
  const r = await extractOffice('deck.pptx', await pptx());
  assert.match(r.text, /## 1\nLancement\nObjectif : 10 000 clients/);
  assert.match(r.text, /Merci/);
  assert.ok(!r.text.includes('DIAPO-CACHEE') && !r.text.includes('NOTES-ORATEUR'));
  assert.ok(r.notes.includes('hidden'));
});

test('OpenDocument texte : titre, liste, tableau ; commentaires et suppressions exclus', async () => {
  const r = await extractOffice('cr.odt', await odt());
  assert.match(r.text, /## Compte rendu/);
  assert.match(r.text, /Décision : valider le budget/);
  assert.match(r.text, /- Point A/);
  assert.match(r.text, /\| Nom \| Rôle \|/);
  assert.ok(!r.text.includes('COMMENTAIRE-ODT') && !r.text.includes('SUPPRESSION-ODT'));
});

test('OpenDocument tableur : valeurs, date, lignes répétées bornées, caché exclu', async () => {
  const t0 = Date.now();
  const r = await extractOffice('budget.ods', await ods());
  assert.ok(Date.now() - t0 < 2000, 'rapide malgré 1 048 000 lignes répétées vides');
  assert.match(r.text, /## Budget\nPoste,Montant\nLoyer,1200\n2026-12-14/);
  for (const hidden of ['COL-CACHEE-ODS', 'LIGNE-CACHEE-ODS', 'FEUILLE-CACHEE-ODS']) assert.ok(!r.text.includes(hidden), hidden);
});

test('Anciens formats et fichiers protégés refusés', async () => {
  const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
  assert.equal(await code(extractOffice('vieux.doc', ole)), 'attach_old');
  assert.equal(await code(extractOffice('vieux.xls', ole)), 'attach_old');
  assert.equal(await code(extractOffice('protege.docx', ole)), 'attach_protected');
});

test('ZIP piégé, chiffré, ZIP64 et entités XML : refus, sans blocage', async () => {
  const t0 = Date.now();
  const bomb = await makeZip({ 'word/document.xml': `<w:document>${'a'.repeat(8_000_000)}</w:document>` });
  assert.equal(await code(extractOffice('bombe.docx', bomb)), 'attach_zip_bomb');
  const liar = await makeZip({ 'word/document.xml': `<w:document>${'b'.repeat(3_000_000)}</w:document>` }, { lieSize: { 'word/document.xml': 10 } });
  assert.equal(await code(extractOffice('menteur.docx', liar)), 'attach_zip_bomb');
  const files = { 'word/document.xml': '<w:document/>' };
  assert.equal(await code(extractOffice('chiffre.docx', await makeZip(files, { encryptFlag: true }))), 'attach_zip_unreadable');
  assert.equal(await code(extractOffice('z64.docx', await makeZip(files, { zip64: true }))), 'attach_zip_unreadable');
  const ent = await makeZip({ 'word/document.xml': '<!DOCTYPE x [<!ENTITY a "aaaa">]><w:document>&a;</w:document>' });
  assert.equal(await code(extractOffice('entites.docx', ent)), 'attach_xml_unsafe');
  assert.equal(await code(extractOffice('abime.docx', new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]))), 'attach_corrupt');
  assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
});

test('Texte brut, types et estimations', () => {
  const r = extractPlain(new TextEncoder().encode('\uFEFFnom,prix\nlampe,25'));
  assert.equal(r.text, 'nom,prix\nlampe,25');
  assert.equal(kindOf('a.PNG'), 'image');
  assert.equal(kindOf('', 'image/png'), 'image');
  assert.equal(kindOf('a.exe'), null);
  assert.equal(kindOf('a.xls'), 'old');
  assert.equal(excelDate(45640), '2024-12-14');
  assert.equal(excelDate(0, true), '1904-01-01');
  assert.equal(estimateTokens({ kind: 'text', text: 'x'.repeat(35) }), 10);
  assert.equal(estimateTokens({ kind: 'pdf', size: 120000 }), 4000);
});
