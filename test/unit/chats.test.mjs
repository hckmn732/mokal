// Dec 22 2026: chats (all the requests of one discussion) in "Recent" and the history, the link of a
// tab with the one it was opened from, the logs of a whole chat. Through the panel: test/chats.mjs
// and test/tab-return.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupChats, chatBefore, chatDigest, sumUsage, historyForDisk, historyFromDisk } from '../../extension/lib/chats.js';
import { reduce, initialState } from '../../extension/lib/state.js';
import { buildChatJournal } from '../../extension/lib/journal.js';
import { parseLine } from '../../extension/lib/lines.js';
import { setLang } from '../../extension/lib/i18n.js';

setLang('fr');
const req = (id, conv, request, more = {}) => ({ id, conv, request, status: 'terminee', startedAt: Number(id.slice(1)), says: [`réponse ${id}`], ...more });
const HISTORY = [req('t5', 'B', 'go'), req('t4', 'A', 'et la suite ?'), req('t3', 'B', 'importe l\'animation'), req('t2', null, 'ancienne'), req('t1', 'A', 'dessine un chat')];
const apply = (s, ...events) => events.reduce((x, e) => reduce(x, e), s);

test('un chat par ligne : le dernier utilisé d\'abord, ses demandes dans l\'ordre, nommé par la première', () => {
  const chats = groupChats(HISTORY);
  assert.deepEqual(chats.map((c) => [c.title, c.items.map((h) => h.id), c.last.id]), [
    ['importe l\'animation', ['t3', 't5'], 't5'],
    ['dessine un chat', ['t1', 't4'], 't4'],
    ['ancienne', ['t2'], 't2'],
  ]);
  assert.deepEqual(groupChats(undefined), []);
});

test('historique sur disque : textes masqués, numéros de la demande et du chat gardés', () => {
  const id = crypto.randomUUID(), conv = crypto.randomUUID();
  const [h] = historyFromDisk(historyForDisk([{ id, conv, request: 'clé 4f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e' }]));
  assert.deepEqual([h.id, h.conv], [id, conv]);
  assert.ok(!h.request.includes('4f9a8b7c'));
  const old = historyFromDisk([{ id: '[jeton masqué]', conv: '[jeton masqué]', request: 'a' }, { id: '[jeton masqué]', conv: '[jeton masqué]', request: 'b' }]);
  assert.equal(groupChats(old).length, 2, 'des demandes sans numéro ne forment pas un faux chat');
  assert.notEqual(old[0].id, old[1].id);
});

test('deux onglets suivent le même chat : une demande dans l\'un ne le retire pas de l\'autre', () => {
  const s = apply(initialState(), { type: 'conv.set', tabId: 1, conv: 'A' }, { type: 'conv.set', tabId: 2, conv: 'A' });
  assert.deepEqual(s.convs, { 1: 'A', 2: 'A' });
  assert.equal(reduce(s, { type: 'conv.set', tabId: 2, conv: 'A' }), s);
  assert.deepEqual(reduce(s, { type: 'conv.set', tabId: 2, conv: null }).convs, { 1: 'A' });
});

test('onglet renuméroté par Chrome : son chat et son lien le suivent, même oubliés entre-temps', () => {
  const s = apply(initialState(), { type: 'conv.set', tabId: 1, conv: 'A' }, { type: 'conv.from', tabId: 2, conv: 'A' });
  const moved = apply(s, { type: 'conv.move', tabId: 1, to: 9 }, { type: 'conv.move', tabId: 2, to: 8 });
  assert.deepEqual([moved.convs, moved.from], [{ 9: 'A' }, { 8: 'A' }]);
  assert.deepEqual(reduce(initialState(), { type: 'conv.move', tabId: 1, to: 9, conv: 'A', from: null }).convs, { 9: 'A' });
  assert.deepEqual(reduce(initialState(), { type: 'conv.move', tabId: 1, to: 9 }).convs, {});
});

test('onglet ouvert depuis un autre : lien gardé, retiré par « Nouvelle discussion », jamais sur un onglet qui a son chat', () => {
  const s = { ...apply(initialState(), { type: 'conv.set', tabId: 1, conv: 'A' }, { type: 'conv.from', tabId: 2, conv: 'A' }), history: HISTORY };
  assert.equal(chatBefore(s, 2).title, 'dessine un chat');
  assert.equal(chatBefore(s, 1), null);
  assert.equal(chatBefore(apply(s, { type: 'conv.set', tabId: 2, conv: 'N' }), 2).title, 'dessine un chat');
  assert.equal(chatBefore(apply(s, { type: 'conv.set', tabId: 2, conv: 'A' }), 2), null, 'il suit déjà ce chat');
  assert.equal(chatBefore(apply(s, { type: 'conv.set', tabId: 2, conv: null }), 2), null);
  assert.equal(reduce(s, { type: 'conv.from', tabId: 1, conv: 'B' }), s);
});

test('résumé pour le cerveau : demande, lieu et réponse ; trop long, les dernières demandes restent', () => {
  const [, chat] = groupChats(HISTORY.map((h) => ({ ...h, page: { title: 'Tableau' }, sites: ['exemple.fr'] })));
  assert.equal(chatDigest(chat), '1. « dessine un chat » (Tableau, exemple.fr) → réponse t1\n2. « et la suite ? » (Tableau, exemple.fr) → réponse t4');
  const long = chatDigest({ items: Array.from({ length: 30 }, (_, i) => req(`t${i}`, 'A', `demande ${i}`, { says: ['x'.repeat(5000)] })) });
  assert.ok(long.length <= 6100 && long.startsWith('…') && long.includes('« demande 29 »') && !long.includes('« demande 0 »'), String(long.length));
  assert.match(chatDigest({ items: [req('t1', 'A', 'x', { says: [], outcome: { message: 'Arrêtée.' } })] }), /→ Arrêtée\.$/);
});

test('help before est compris, un sujet inconnu non', () => {
  assert.deepEqual(parseLine('help before'), { verb: 'help', topic: 'before' });
  assert.equal(parseLine('help cuisine').verb, 'invalide');
});

test('journaux d\'un chat : total, puis chaque demande dans l\'ordre, secrets masqués', () => {
  const usage = (n, mix) => ({ tours: 2, entree: n, cacheLu: 0, cacheEcrit: 0, sortie: 10, ...(mix && { mix }) });
  const tasks = [req('t1', 'A', 'première', { usage: usage(1000) }), req('t4', 'A', 'mot de passe SECRET-1234', { usage: usage(3000, { old: 2000, rules: 1000 }) })];
  const text = buildChatJournal(tasks, ['SECRET-1234']);
  assert.match(text, /^Mokal · chat · 2 demandes\n/);
  assert.match(text, /4 tours · entrée 4.000 tokens/);
  assert.match(text, /répartition estimée \(1 demandes? sur 2\).*anciennes demandes 2.000 \(67 %\)/);
  assert.ok(text.indexOf('── 1/2 ──') < text.indexOf('première') && text.indexOf('première') < text.indexOf('── 2/2 ──'));
  assert.ok(!text.includes('SECRET-1234'));
  assert.equal(sumUsage([]).known, null);
});
