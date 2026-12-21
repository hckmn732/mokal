// Tool-call formats reduced to one command per line (Claude <invoke>, DeepSeek DSML).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ToolSyntax, parseLine } from '../../extension/lib/lines.js';

const run = (lines) => { const t = new ToolSyntax(); return lines.flatMap((l) => t.push(l)); };

test('une ligne simple passe telle quelle', () => {
  assert.deepEqual(run(['click #3', 'say "a < b"']), ['click #3', 'say "a < b"']);
});

test('<invoke name="commande complète"> : la commande, balises ignorées', () => {
  assert.deepEqual(run(['<invoke name="click #15">', '</invoke>', '<invoke name="done">', '</invoke>']), ['click #15', 'done']);
  assert.deepEqual(run(['<function_calls>', '<invoke name="say &quot;x&quot;">', '</invoke>', '</function_calls>']), ['say "x"']);
});

test('DSML de DeepSeek avec paramètres', () => {
  const out = run(['<｜｜DSML｜｜ calls>', '<｜｜DSML｜｜ invoke name="click">', '<｜｜DSML｜｜ parameter name="num" string="true">18</｜｜DSML｜｜ parameter>', '</｜｜DSML｜｜ invoke>', '</｜｜DSML｜｜ calls>']);
  assert.deepEqual(out, ['click #18']);
  assert.equal(parseLine(out[0]).verb, 'click');
});

test('paramètres texte et nombres, sur une seule ligne', () => {
  assert.deepEqual(run(['<invoke name="keys"><parameter name="text">Bonjour "toi"</parameter></invoke>']), ['keys "Bonjour \\"toi\\""']);
  assert.deepEqual(run(['<invoke name="drag"><parameter name="x1">10</parameter><parameter name="y1">20</parameter><parameter name="x2">30</parameter><parameter name="y2">40</parameter></invoke>']), ['drag 10 20 30 40']);
});

test('zoom : quatre nombres', () => {
  assert.deepEqual(parseLine('zoom 10 20 300 150'), { verb: 'zoom', x: 10, y: 20, w: 300, h: 150 });
  assert.equal(parseLine('zoom 10 20').verb, 'invalide');
});

test('un « < » dans une commande ordinaire ne la touche pas', () => {
  assert.deepEqual(run(['type #4 "Tom <tom@x.fr>"', 'say "Appuie sur <Ctrl> puis C"', 'type #2 "<b>gras</b>"']),
    ['type #4 "Tom <tom@x.fr>"', 'say "Appuie sur <Ctrl> puis C"', 'type #2 "<b>gras</b>"']);
  assert.equal(parseLine(run(['type #4 "Tom <tom@x.fr>"'])[0]).verb, 'type');
});

test('paramètre sur plusieurs lignes : cumulé jusqu\'à sa fin', () => {
  assert.deepEqual(run(['<invoke name="keys">', '<parameter name="text">ligne1', 'ligne2</parameter>', '</invoke>']), ['keys "ligne1 ligne2"']);
});

test('invoke jamais fermé : sa commande part, la suite n\'est pas avalée', () => {
  assert.deepEqual(run(['<invoke name="done">', 'say "fin"']), ['done', 'say "fin"']);
  const t = new ToolSyntax();
  assert.deepEqual([...t.push('<invoke name="done">'), ...t.end()], ['done']);
});

test('nombres, directions et couleurs : texte entre guillemets seulement si c\'est un texte', () => {
  assert.deepEqual(run(['<invoke name="type"><parameter name="n">4</parameter><parameter name="text">75001</parameter></invoke>']), ['type #4 "75001"']);
  assert.deepEqual(run(['<invoke name="scroll"><parameter name="direction">down</parameter></invoke>']), ['scroll down']);
  assert.deepEqual(run(['<invoke name="reflex"><parameter name="color">#ff0000</parameter></invoke>']), ['reflex #ff0000']);
});

test('texte après </invoke> sur la même ligne : gardé', () => {
  assert.deepEqual(run(['<invoke name="click #3"></invoke> done']), ['click #3', 'done']);
});
