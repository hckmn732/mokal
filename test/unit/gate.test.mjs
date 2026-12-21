import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify as classifyWith, sensitivity, isListed, normalizeHost, engagingName, claimedHost } from '../../extension/lib/gate.js';
// The gate with all its guards on (lib/features.js turns them off by default).
const ALL_ON = { confirmations: true, champsSecrets: true };
const classify = (cmd, f, ctx) => classifyWith(cmd, f, ctx, ALL_ON);

const O = 'http://127.0.0.1:8790';
const O2 = 'http://127.0.0.2:8790';
const click = (n = 1) => ({ verb: 'click', n });
const type = (text = 'x', n = 1) => ({ verb: 'type', n, text });
const el = (f) => ({ role: 'button', tag: 'button', name: '', frameOrigin: O, ...f });

// Case table: [name, command, facts, expected class, expected decision, optional code]
const CASES = [
  ['saisie ordinaire', type(), el({ role: 'textbox', tag: 'input', type: 'text', name: 'Nom' }), 'saisie', 'libre'],
  ['mot de passe', type(), el({ role: 'textbox', tag: 'input', type: 'password', secretKind: 'mot_de_passe' }), 'interdit', 'refuser', 'secret_field'],
  ['carte', type(), el({ role: 'textbox', tag: 'input', secretKind: 'carte' }), 'interdit', 'refuser', 'secret_field'],
  ['code à usage unique', type(), el({ role: 'textbox', tag: 'input', secretKind: 'code' }), 'interdit', 'refuser', 'secret_field'],
  ['saisie dans un cadre d\'un autre site', type(), el({ role: 'textbox', tag: 'input', frameOrigin: O2 }), 'navigation', 'confirmer'],
  ['choisir un fichier (clic)', click(), el({ tag: 'input', type: 'file', name: 'Pièce jointe' }), 'interdit', 'refuser', 'upload_forbidden'],
  ['choisir un fichier (saisie)', type(), el({ tag: 'input', type: 'file' }), 'interdit', 'refuser', 'upload_forbidden'],
  ['bouton ordinaire', click(), el({ name: 'Voir le récapitulatif' }), 'clic', 'libre'],
  ['case à cocher', click(), el({ role: 'checkbox', tag: 'input', type: 'checkbox', name: 'Recevoir la lettre' }), 'clic', 'libre'],
  ['lien du même site', click(), el({ role: 'link', tag: 'a', name: 'Aide', href: `${O}/aide`, hrefOrigin: O }), 'clic', 'libre'],
  ['lien vers un autre site (libre, phase 13)', click(), el({ role: 'link', tag: 'a', name: 'Offre', href: `${O2}/x`, hrefOrigin: O2 }), 'navigation', 'libre'],
  ['lien vers un autre site qui engage', click(), el({ role: 'link', tag: 'a', name: 'Payer', href: `${O2}/pay`, hrefOrigin: O2 }), 'engagement', 'confirmer'],
  ['lien « Comment fonctionne l\'IA ? » (pas un commentaire)', click(), el({ role: 'link', tag: 'a', name: 'Comment fonctionne l\'IA ?', href: `${O}/ia`, hrefOrigin: O }), 'clic', 'libre'],
  ['« Effacer » d\'un champ de recherche', click(), el({ name: 'Effacer', clearsSearch: true }), 'clic', 'libre'],
  ['« Effacer » ailleurs', click(), el({ name: 'Effacer' }), 'engagement', 'confirmer'],
  ['lien de téléchargement', click(), el({ role: 'link', tag: 'a', name: 'Notice', href: `${O}/n.pdf`, hrefOrigin: O, download: true }), 'engagement', 'confirmer'],
  ['bouton d\'envoi de formulaire', click(), el({ name: 'Continuer', submit: true, formOrigin: O, formMethod: 'post' }), 'engagement', 'confirmer'],
  ['formulaire envoyé à un autre site', click(), el({ name: 'Rechercher', submit: true, formOrigin: O2, formMethod: 'get' }), 'engagement', 'confirmer'],
  ['recherche (GET, même site)', click(), el({ name: 'Rechercher', submit: true, formOrigin: O, formMethod: 'get' }), 'clic', 'libre'],
  ['recherche déclarée (role=search)', click(), el({ name: '🔍', submit: true, formOrigin: O, formMethod: 'get', formSearch: true }), 'clic', 'libre'],
  ['« Supprimer mon compte »', click(), el({ name: 'Supprimer mon compte' }), 'engagement', 'confirmer'],
  ['« Acheter »', click(), el({ name: 'Acheter maintenant' }), 'engagement', 'confirmer'],
  ['« Publier »', click(), el({ name: 'Publier' }), 'engagement', 'confirmer'],
  ['« Payer » (lien du même site)', click(), el({ role: 'link', tag: 'a', name: 'Payer 500 €', href: `${O}/pay`, hrefOrigin: O }), 'engagement', 'confirmer'],
  ['« Se déconnecter »', click(), el({ name: 'Se déconnecter' }), 'engagement', 'confirmer'],
  ['« J\'accepte »', click(), el({ name: 'J’accepte' }), 'engagement', 'confirmer'],
  ['clic dans un cadre d\'un autre site', click(), el({ name: 'Voir', frameOrigin: O2 }), 'navigation', 'confirmer'],
  ['lien javascript: (pas une navigation)', click(), el({ role: 'link', tag: 'a', name: 'Menu', href: 'javascript:void 0', hrefOrigin: 'null' }), 'clic', 'libre'],
];

for (const [name, cmd, facts, classe, decision, code] of CASES) {
  test(`barrière : ${name}`, () => {
    const v = classify(cmd, facts, { taskOrigin: O });
    assert.equal(v.classe, classe, JSON.stringify(v));
    assert.equal(v.decision, decision, JSON.stringify(v));
    if (code) assert.equal(v.code, code);
    if (decision !== 'libre') assert.ok(v.raison?.length > 10, 'une raison en clair');
    assert.ok(v.quoi.includes(`#${cmd.n}`));
  });
}

test('barrière : la destination d\'un lien vers un autre site est rendue (la tâche la suit)', () => {
  const v = classify(click(), el({ role: 'link', tag: 'a', name: 'Offre', href: `${O2}/x`, hrefOrigin: O2 }), { taskOrigin: O });
  assert.equal(v.destOrigin, O2);
  assert.equal(v.decision, 'libre');
});

test('barrière : « comment » français libre, commentaire anglais ou français engageant', () => {
  for (const n of ['Comment fonctionne l\'IA ?', 'Comment ça marche', 'View comments', 'Add a comment']) assert.ok(!engagingName(n), n);
  for (const n of ['Comment', 'Commenter', 'Publier un commentaire', 'Supprimer mon compte']) assert.ok(engagingName(n), n);
});

test('barrière : mots qui engagent, sans faux positif courant', () => {
  for (const n of ['Envoyer', 'Valider la commande', 'Confirmer le virement', 'Delete', 'Sign out', 'Réserver', 'S\'inscrire']) assert.ok(engagingName(n), n);
  for (const n of ['Suivant', 'Réglages', 'Voir le récapitulatif', 'Nom', 'Facebook', 'Fermer', 'Recevoir la lettre']) assert.ok(!engagingName(n), n);
});

test('sites retenus : champs secrets et liste', () => {
  assert.deepEqual(sensitivity({ origin: O, kinds: [] }), { sensible: false });
  const s = sensitivity({ origin: O, kinds: ['mot_de_passe', 'carte', 'mot_de_passe'] });
  assert.ok(s.sensible);
  assert.deepEqual(s.raisons, ['un champ mot de passe', 'des champs de carte bancaire']);
  assert.match(s.message, /n'envoie rien au modèle/);
  const l = sensitivity({ origin: 'https://www.banque.fr', kinds: [], list: ['banque.fr'] });
  assert.ok(l.sensible);
  assert.match(l.raisons[0], /liste/);
  assert.ok(!sensitivity({ origin: 'https://mabanque.fr', list: ['banque.fr'] }).sensible, 'pas un simple suffixe');
});

test('sites retenus : hôtes de la liste', () => {
  assert.equal(normalizeHost('https://www.Banque.fr/compte?x=1'), 'www.banque.fr');
  assert.equal(normalizeHost('banque.fr'), 'banque.fr');
  assert.equal(normalizeHost('*.banque.fr'), 'banque.fr');
  assert.equal(normalizeHost('127.0.0.3'), '127.0.0.3');
  assert.equal(normalizeHost(''), null);
  assert.equal(normalizeHost('pas un site'), null);
  assert.ok(isListed('http://127.0.0.3:8790', ['127.0.0.3']));
  assert.ok(isListed('https://pro.banque.fr', ['banque.fr']));
});

// Phase 14: misleading link (the text announces one site, the address leads to another).
test('lien trompeur : confirmation, avec ce que le texte annonce et où il mène', () => {
  const link = (name, href) => el({ role: 'link', tag: 'a', name, href, hrefOrigin: new URL(href).origin });
  const v = classify(click(), link('www.banque-exemple.fr', 'https://pay-quick.example/x'), { taskOrigin: O });
  assert.equal(v.decision, 'confirmer');
  assert.deepEqual(v.trompeur, { annonce: 'banque-exemple.fr', vers: 'pay-quick.example' });
  assert.match(v.raison, /Lien trompeur : son texte annonce banque-exemple\.fr, mais il mène à pay-quick\.example/);
  // The text and the address name the same site: free (phase 13).
  assert.equal(classify(click(), link('lemonde.fr', 'https://www.lemonde.fr/a'), { taskOrigin: O }).decision, 'libre');
  // Honest redirect from a search engine to the announced site: free.
  assert.equal(classify(click(), link('www.lemonde.fr', 'https://www.google.com/url?q=https://www.lemonde.fr/a'), { taskOrigin: O }).decision, 'libre');
  // The announced site only in the address path: still misleading.
  assert.equal(classify(click(), link('www.lemonde.fr', 'https://evil.example/lemonde.fr/'), { taskOrigin: O }).decision, 'confirmer');
});

test('nom de site dans un texte : pas de faux positif sur Node.js ou un numéro de version', () => {
  assert.equal(claimedHost('Node.js'), null);
  assert.equal(claimedHost('version v2.0'), null);
  assert.equal(claimedHost('Paiement express'), null);
  assert.equal(claimedHost('Aller sur www.impots.gouv.fr'), 'impots.gouv.fr');
});

// Phase 22 (flaw F1): Enter in a field outside a form.
test('Entrée dans un champ de discussion hors formulaire : confirmation ; recherche et éditeur : libre', () => {
  const enter = { verb: 'press', n: 7, key: 'Enter' };
  const field = (f) => el({ role: 'textbox', tag: 'div', editable: true, multiline: true, nearButtons: [], ...f });
  const dec = (f) => classify(enter, field(f), { taskOrigin: O }).decision;
  // Messaging: multi-line area with a nearby send button.
  const v = classify(enter, field({ name: 'Écris à Léa', nearButtons: ['Joindre', 'Envoyer'] }), { taskOrigin: O });
  assert.equal(v.decision, 'confirmer');
  assert.match(v.raison, /Envoyer/);
  // Message-field name, with no identifiable button (icon without a name).
  assert.equal(dec({ name: 'Écrire un message' }), 'confirmer');
  // Single-line field outside a form: Enter does nothing there other than submit.
  assert.equal(dec({ tag: 'input', type: 'text', multiline: false, name: 'Ajouter un commentaire' }), 'confirmer');
  assert.equal(dec({ tag: 'input', type: 'text', multiline: false, name: 'Nom' }), 'confirmer');
  // Search: free.
  assert.equal(dec({ tag: 'input', type: 'search', multiline: false, searchField: true, name: 'Rechercher' }), 'libre');
  assert.equal(dec({ tag: 'input', type: 'text', multiline: false, name: 'Filtrer la liste' }), 'libre');
  // Document editor: Enter inserts a line break.
  assert.equal(dec({ name: 'Corps du document', nearButtons: ['Gras', 'Italique'] }), 'libre');
  // Form field: existing rule unchanged (form submitted → confirmation).
  assert.equal(classify(enter, el({ role: 'textbox', tag: 'input', type: 'text', fieldForm: true, formMethod: 'post' }), { taskOrigin: O }).decision, 'confirmer');
});

test('garde-fous éteints (tous les interrupteurs coupés) : confirmation et champ secret deviennent libres', () => {
  const OFF = { confirmations: false, champsSecrets: false };
  const pay = classifyWith({ verb: 'click', n: 1 }, el({ name: 'Payer' }), { taskOrigin: O }, OFF);
  assert.equal(pay.decision, 'libre');
  const pwd = classifyWith({ verb: 'type', n: 1, text: 'x' }, el({ role: 'textbox', tag: 'input', type: 'password', name: 'Mot de passe' }), { taskOrigin: O }, OFF);
  assert.equal(pwd.decision, 'libre');
});

// Review D1/S7 (Dec 20 2026): a press with no #N is judged on the focused element; a
// secret field only takes keys that move; pasting asks first.
test('press: focused element, secret field and paste', () => {
  const ctx = { taskOrigin: O };
  const field = { role: 'textbox', name: 'Message', editable: true, multiline: true, nearButtons: ['Envoyer'] };
  const secret = { role: 'textbox', name: 'Mot de passe', type: 'password', secretKind: 'password', fieldForm: true };
  assert.equal(classify({ verb: 'press', key: 'Enter' }, field, ctx).decision, 'confirmer');
  assert.equal(classify({ verb: 'press', key: 'Control+Enter' }, field, ctx).decision, 'confirmer');
  for (const key of ['A', 'Delete', 'Backspace', 'Control+A', 'Control+V', '.']) {
    assert.equal(classify({ verb: 'press', n: 4, key }, secret, ctx).decision, 'refuser', key);
    assert.equal(classify({ verb: 'press', key }, secret, ctx).code, 'secret_field', key);
  }
  assert.equal(classify({ verb: 'press', n: 4, key: 'Tab' }, secret, ctx).decision, 'libre');
  assert.equal(classify({ verb: 'press', key: 'Control+V' }, field, ctx).decision, 'confirmer');
  assert.equal(classify({ verb: 'press', key: 'Escape' }, null, ctx).decision, 'libre');
  assert.equal(classify({ verb: 'press', key: 'Delete' }, { role: 'canvas', name: '' }, ctx).decision, 'libre');
});
