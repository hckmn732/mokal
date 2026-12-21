import { test } from 'node:test';
import assert from 'node:assert/strict';
import { siteOf, sameSite, checkTarget } from '../../extension/lib/target.js';
import { classify as classifyWith } from '../../extension/lib/gate.js';
// The barrier with all its safeguards on (lib/features.js turns them off by default).
const ALL_ON = { confirmations: true, champsSecrets: true };
const classify = (cmd, f, ctx) => classifyWith(cmd, f, ctx, ALL_ON);

test('site : le domaine enregistré, sans sous-domaine ni port', () => {
  assert.equal(siteOf('https://fr.wikipedia.org'), 'wikipedia.org');
  assert.equal(siteOf('https://secure.fnac.com:8443'), 'fnac.com');
  assert.equal(siteOf('https://www.bbc.co.uk'), 'bbc.co.uk');
  assert.equal(siteOf('https://www.impots.gouv.fr'), 'impots.gouv.fr');
  assert.equal(siteOf('http://127.0.0.1:8790'), '127.0.0.1');
  assert.equal(siteOf('http://localhost:3000'), 'localhost');
});

test('hébergement partagé : chaque sous-domaine est un site à part', () => {
  assert.equal(siteOf('https://alice.github.io'), 'alice.github.io');
  assert.notEqual(siteOf('https://alice.github.io'), siteOf('https://bob.github.io'));
  assert.equal(sameSite('https://mon-app.vercel.app', 'https://autre.vercel.app'), false);
  assert.equal(sameSite('https://x.s3.amazonaws.com', 'https://y.s3.amazonaws.com'), false);
});

test('même site : sous-domaines oui, autre domaine non, jamais de https vers http', () => {
  assert.equal(sameSite('https://fr.wikipedia.org', 'https://fr.m.wikipedia.org'), true);
  assert.equal(sameSite('http://exemple.fr', 'https://www.exemple.fr'), true);
  assert.equal(sameSite('https://exemple.fr', 'http://exemple.fr'), false);
  assert.equal(sameSite('https://fr.wikipedia.org', 'https://auth.wikimedia.org'), false);
  assert.equal(sameSite('https://www.bbc.co.uk', 'https://www.itv.co.uk'), false);
  assert.equal(sameSite('http://127.0.0.1:8790', 'http://127.0.0.2:8790'), false);
  assert.equal(sameSite(null, 'https://a.fr'), false);
});

test('pause « autre site » : pas pour un sous-domaine du même site', () => {
  const pinned = { tabId: 1, origin: 'https://fr.wikipedia.org' };
  assert.equal(checkTarget(pinned, { active: true, url: 'https://fr.wikipedia.org/wiki/Autre' }).ok, true);
  assert.equal(checkTarget(pinned, { active: true, url: 'https://fr.m.wikipedia.org/wiki/Lyon' }).ok, true);
  assert.equal(checkTarget(pinned, { active: true, url: 'https://auth.wikimedia.org/connexion' }).code, 'target_changed');
});

test('barrière : lien vers un sous-domaine du même site, clic libre ; vers un autre site, navigation libre (la tâche suit)', () => {
  const ctx = { taskOrigin: 'https://www.exemple.fr' };
  const lien = (href) => classify({ verb: 'click', n: 1 }, { role: 'link', name: 'Aide', href, hrefOrigin: new URL(href).origin }, ctx);
  assert.equal(lien('https://aide.exemple.fr/faq').classe, 'clic');
  assert.equal(lien('https://ailleurs.com/faq').classe, 'navigation');
  assert.equal(lien('https://ailleurs.com/faq').decision, 'libre');
});

// Lot 2: a hidden tab is no longer a pause when the task carries on there (not Guide).
test('onglet caché : la tâche continue (hiddenOk), Guide attend sur son onglet', () => {
  const tab = { active: false, url: 'https://fr.wikipedia.org/wiki/Autre' };
  const base = { tabId: 1, windowId: 1, origin: 'https://fr.wikipedia.org' };
  assert.equal(checkTarget({ ...base, hiddenOk: true }, tab, { visible: false, verification: null }).ok, true);
  const guide = checkTarget({ ...base, hiddenOk: false }, tab);
  assert.equal(guide.ok, false);
  assert.equal(guide.code, 'target_hidden');
  // A CAPTCHA or another site still pauses, even hidden.
  assert.equal(checkTarget({ ...base, hiddenOk: true }, tab, { visible: false, verification: 'reCAPTCHA' }).code, 'human_verification');
  assert.equal(checkTarget({ ...base, hiddenOk: true }, { active: false, url: 'https://exemple.com/' }).code, 'target_changed');
});
