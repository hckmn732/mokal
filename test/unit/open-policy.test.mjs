// When "open" goes through without a confirmation (audit S-1, S-9).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openAllowedFor, hostsIn } from '../../extension/lib/open-policy.js';

const U = (s) => new URL(s);
const page = { origin: 'https://mail.example.com', items: [{ lien: 'https://attaquant.example/l' }, { lien: '/inbox/2' }, { lien: 'https://docs.example.org/guide' }] };

test('noms de site dans la demande : comparés nom par nom', () => {
  assert.deepEqual(hostsIn('ouvre linux.com et https://www.lemonde.fr/x'), ['linux.com', 'www.lemonde.fr']);
  assert.deepEqual(hostsIn('écris à bob@exemple.fr'), []);
  assert.equal(openAllowedFor(U('https://x.com/'), { request: 'va sur linux.com' }), false);
  assert.equal(openAllowedFor(U('https://t.co/abc'), { request: 'lis about.com' }), false);
  assert.equal(openAllowedFor(U('https://www.lemonde.fr/article'), { request: 'ouvre lemonde.fr' }), true);
});

test('site de la tâche : libre', () => {
  assert.equal(openAllowedFor(U('https://mail.example.com/search?q=1'), { origins: ['https://mail.example.com'] }), true);
});

test('lien de la page : seulement l\'adresse exacte, sans paramètres', () => {
  assert.equal(openAllowedFor(U('https://attaquant.example/l'), { page }), true);
  assert.equal(openAllowedFor(U('https://attaquant.example/l?d=resume-des-mails'), { page }), false);
  assert.equal(openAllowedFor(U('https://attaquant.example/autre-chemin'), { page }), false);
  assert.equal(openAllowedFor(U('https://mail.example.com/inbox/2'), { page }), true);
});

test('adresse que rien ne donne : confirmation', () => {
  assert.equal(openAllowedFor(U('https://inconnu.example/'), { origins: ['https://mail.example.com'], request: 'résume mes mails', page }), false);
});

test('adresse IP ou localhost écrite dans la demande', () => {
  assert.equal(openAllowedFor(U('http://127.0.0.3:8790/pages/c.html?p=1'), { request: 'va sur 127.0.0.3 et lis la page' }), true);
  assert.equal(openAllowedFor(U('http://127.0.0.4/'), { request: 'va sur 127.0.0.3' }), false);
});
