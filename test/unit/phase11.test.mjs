import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLine } from '../../extension/lib/lines.js';
import { classify as classifyWith, engagingName } from '../../extension/lib/gate.js';
// The barrier with all its guardrails on (lib/features.js turns them off by default).
const ALL_ON = { confirmations: true, champsSecrets: true };
const classify = (cmd, f, ctx) => classifyWith(cmd, f, ctx, ALL_ON);
import { checkTarget } from '../../extension/lib/target.js';
import { systemPrompt } from '../../extension/lib/prompt.js';

test('press : grammaire', () => {
  assert.deepEqual(parseLine('press #3 "Enter"'), { verb: 'press', n: 3, key: 'Enter' });
  assert.deepEqual(parseLine('press "Escape"'), { verb: 'press', key: 'Escape' });
  assert.deepEqual(parseLine('press #2 "Shift+Tab"'), { verb: 'press', n: 2, key: 'Shift+Tab' });
  // Since Dec 20 2026 (user's decision): accepted when read, judged by the gate on the focused element.
  assert.deepEqual(parseLine('press "Enter"'), { verb: 'press', key: 'Enter' }, 'Entrée sans élément : vers le focus');
  // Corrected: key combinations are accepted since Dec. 19 (Ctrl+A was refused before).
  assert.deepEqual(parseLine('press #1 "Ctrl+A"'), { verb: 'press', n: 1, key: 'Control+A' });
  assert.equal(parseLine('press #1 "Ctrl+Banane"').verb, 'invalide', 'touche inconnue');
  assert.equal(parseLine('press #1 Enter').verb, 'invalide');
});

test('scroll : grammaire', () => {
  assert.deepEqual(parseLine('scroll down'), { verb: 'scroll', dir: 'down' });
  assert.deepEqual(parseLine('scroll bottom'), { verb: 'scroll', dir: 'bottom' });
  assert.deepEqual(parseLine('scroll #12'), { verb: 'scroll', n: 12 });
  assert.equal(parseLine('scroll left').verb, 'invalide');
});

test('barrière : Entrée dans un champ envoie le formulaire', () => {
  const ctx = { taskOrigin: 'https://exemple.fr' };
  const champ = (extra) => ({ role: 'textbox', name: 'Nom', fieldForm: true, formOrigin: 'https://exemple.fr', formMethod: 'post', ...extra });
  assert.equal(classify({ verb: 'press', n: 1, key: 'Enter' }, champ(), ctx).decision, 'confirmer');
  assert.equal(classify({ verb: 'press', n: 1, key: 'Enter' }, champ({ formMethod: 'get', formSearch: true, name: 'Rechercher' }), ctx).decision, 'libre');
  assert.equal(classify({ verb: 'press', n: 1, key: 'Enter' }, champ({ formMethod: 'get', formOrigin: 'https://ailleurs.com', name: 'Rechercher' }), ctx).decision, 'confirmer');
  assert.equal(classify({ verb: 'press', n: 1, key: 'ArrowDown' }, champ(), ctx).decision, 'libre');
});

test('barrière : Entrée sur un lien ou un bouton, comme un clic', () => {
  const ctx = { taskOrigin: 'https://exemple.fr' };
  const lien = { role: 'link', name: 'Ailleurs', href: 'https://ailleurs.com/', hrefOrigin: 'https://ailleurs.com' };
  assert.equal(classify({ verb: 'press', n: 1, key: 'Enter' }, lien, ctx).classe, 'navigation');
  assert.equal(classify({ verb: 'press', n: 1, key: 'Space' }, { role: 'button', name: 'Supprimer le compte' }, ctx).classe, 'engagement');
  assert.equal(classify({ verb: 'press', key: 'Escape' }, null, ctx).decision, 'libre');
  assert.match(classify({ verb: 'press', key: 'Escape' }, null, ctx).quoi, /Escape/);
});

test('vérification humaine (CAPTCHA) : pause, passation, jamais résolue', () => {
  const pinned = { tabId: 1, origin: 'https://exemple.fr' };
  const r = checkTarget(pinned, { active: true, url: 'https://exemple.fr/' }, { visible: true, verification: 'reCAPTCHA' });
  assert.equal(r.code, 'human_verification');
  assert.match(r.message, /reCAPTCHA.*jamais.*résous-la/);
  assert.equal(checkTarget(pinned, { active: true, url: 'https://exemple.fr/' }, { visible: true, verification: null }).ok, true);
});

test('le modèle connaît press et scroll, et la règle des CAPTCHA', () => {
  const system = systemPrompt('fr');
  assert.match(system, /press #N "key"/);
  assert.match(system, /scroll down/);
  assert.match(system, /CAPTCHA\) is never solved/);
});

test('barrière : refuser les cookies n\'engage pas (essai réel, Météo-France)', () => {
  assert.equal(engagingName('Continuer sans accepter →'), false);
  assert.equal(engagingName('Tout refuser'), false);
  assert.equal(engagingName("N'accepter que les cookies nécessaires"), false);
  assert.equal(engagingName('Reject all'), false);
  assert.equal(engagingName("Refuser et s'abonner"), true, 'payer pour refuser : engage');
  assert.equal(engagingName('Accepter et fermer'), true);
  assert.equal(engagingName('Tout accepter'), true);
});
