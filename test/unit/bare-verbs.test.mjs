// Real trials (Dec 21 2026, "efface et dessine la lune", "dessine une étoile"): the brain's lines
// arrived as bare verbs ("click", "press") — its own tool-call format, whose argument was not
// where ToolSyntax looked for it, was reduced to the verb alone. Frozen scenarios (Fable's review),
// written before the code. Tool tags are built by concatenation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ToolSyntax, LineJoiner, bareVerbHint } from '../../extension/lib/lines.js';

const L = '<';
const open = (v, attrs = '') => `${L}invoke name="${v}"${attrs}>`;
const close = `${L}/invoke>`;
const run = (lines) => {
  const ts = new ToolSyntax();
  const j = new LineJoiner();
  const out = lines.flatMap((l) => j.push(ts.push(l)));
  return { out: [...out, ...j.push(ts.end()), ...j.end()], markup: ts.markup };
};

test('B1. invoke avec #11 en texte (sur sa ligne ou dans la balise) : click #11', () => {
  assert.deepEqual(run([open('click'), '#11', close]).out, ['click #11']);
  assert.deepEqual(run([`${open('click')}#11${close}`]).out, ['click #11']);
});

test('B2. invoke press avec "Control+A" en texte : press "Control+A"', () => {
  assert.deepEqual(run([open('press'), '"Control+A"', close]).out, ['press "Control+A"']);
  assert.deepEqual(run([`${open('press')}"Delete"${close}`]).out, ['press "Delete"']);
});

test('B3. arguments en attributs ou en JSON : click #11', () => {
  assert.deepEqual(run([`${open('click', ' n="11"')}${close}`]).out, ['click #11']);
  assert.deepEqual(run([`${L}invoke name="click" n="11"/>`]).out, ['click #11']);
  assert.deepEqual(run([open('click'), '{"n": 11}', close]).out, ['click #11']);
});

test('B4. invoke sans argument (observe) : observe, inchangé', () => {
  assert.deepEqual(run([open('observe'), close]).out, ['observe']);
});

test('B5. formes déjà connues inchangées (commande complète, paramètres)', () => {
  assert.deepEqual(run([open('click #15'), close, open('done'), close]).out, ['click #15', 'done']);
  assert.deepEqual(run([open('click'), `${L}parameter name="n">18${L}/parameter>`, close]).out, ['click #18']);
});

test('B6. verbe seul : un exemple de la bonne forme ; pas pour une commande complète ni observe', () => {
  assert.equal(bareVerbHint('click')?.example, 'click #N');
  assert.equal(bareVerbHint(' press ')?.verb, 'press');
  assert.match(bareVerbHint('path')?.example ?? '', /^path X1 Y1 X2 Y2/);
  assert.equal(bareVerbHint('click #11'), null);
  assert.equal(bareVerbHint('observe'), null);
  assert.equal(bareVerbHint('Correction :'), null);
});

test('B7. le filtre sait s\'il a lu un format d\'appel d\'outil dans ce tour', () => {
  assert.equal(run(['click #11', 'done']).markup, false);
  assert.equal(run([open('click'), '#11', close]).markup, true);
});

test('B13. un « < » dans un texte ordinaire ne touche à rien', () => {
  assert.deepEqual(run(['say "a <b"', 'click "Tom <tom@x.fr>"']).out, ['say "a <b"', 'click "Tom <tom@x.fr>"']);
});

test('B5b. une ligne ordinaire après une balise jamais fermée sort telle quelle', () => {
  assert.deepEqual(run([open('click'), 'say "fini"']).out, ['click', 'say "fini"']);
});
