// Safety gate. Pure, tested on its own.
//
// Every model action is classified BEFORE it is performed, by this code, based on what
// the page says about the element AT THE TIME of the action (re-read in the page, not the
// model's description). The model never chooses the class.
//
//   read        observe, look, say, wait, done                 free
//   input       typing into an ordinary field                  free
//   click       button, checkbox, same-site link               free
//   navigation  link to another site                          free (the task follows, phase 13)
//               frame from another site (input, click inside)    confirmation
//   commitment  send, buy, publish, delete…                    confirmation
//   forbidden   secret field, choosing a file                  refusal explained
//
// Confirmation is a countdown: when it runs out, the action is refused (tasks.js).

import { sameSite } from './target.js';
import { guards as currentGuards } from './guards.js';
import { t } from './i18n.js';

const fold = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’']/g, ' ');

// Committing words (French and English), searched for in the element's name.
// The list errs on the side of caution: one confirmation too many beats a purchase.
const ENGAGE = new RegExp([
  'envoy', 'envoi\\b', 'send', 'submit', 'soumet', 'valid', 'confirm', 'pay', 'paie', 'paiement', 'regler\\b', 'reglement',
  'achet', 'achat', 'buy', 'purchase', 'command', 'order', 'checkout', 'caisse',
  'publi', 'post', 'tweet', 'partag', 'share', 'repon', 'reply', 'commenter', 'commentaire', 'comment(?= (it|this|now)\\b)|^comment$',
  'supprim', 'delete', 'effac', 'remove', 'retir', 'vider', 'detrui',
  'deconnect', 'logout', 'log out', 'sign out', 'desabonn', 'unsubscribe', 'resili', 'clotur',
  'virement', 'transf', 'don\\b', 'donat', 'reserv', 'book',
  'inscri', 'sign up', 'register', 'accept', 'agree', 'autoris', 'install', 'telecharg', 'download',
  'enregistr', 'save', 'sauvegard', 'appliqu', 'apply', 'invit', 'abonn', 'subscribe', 'signal', 'report',
].map((w) => `\\b${w}`).join('|'));

const SEARCH = /\b(recherch|cherch|search|find|trouv|filtr|filter|go\b|ok\b|aller\b)/;
// Name of a field where you write to someone (phase 22, flaw F1).
const MESSAGE = /\b(messag|chat|discussion|ecri(s|re|vez)|write|reply|repon|comment|tweet|post|tape un|type a)/;

// Declining (cookies, tracking) commits to nothing: these words are removed before
// searching for a committing word. "Continue without accepting" is free;
// "Refuser et s'abonner" still commits (s'abonner).
const REFUSAL = /\b(continuer sans accepter|sans accepter|without accepting|n accepter que les (cookies )?(strictement )?(necessaires|essentiels)|accepter uniquement les (cookies )?(necessaires|essentiels)|accept only (necessary|essential)|only accept (necessary|essential)|tout refuser|refuser tout|je refuse|refuser|rejeter tout|tout rejeter|rejeter|reject all|reject|decline)\b/g;

export function engagingName(name) {
  return ENGAGE.test(fold(name).replace(REFUSAL, ' '));
}

const host = (origin) => {
  try { return new URL(origin).host; } catch { return String(origin ?? '?'); }
};

const what = (cmd, f) => {
  const ref = f?.name ? t('worker.gateRefNamed', { role: f.role, name: f.name }) : f?.role;
  if (cmd.verb === 'type') return t('worker.gateWhatType', { text: cmd.text, n: cmd.n, ref });
  if (cmd.verb === 'press' && f && !cmd.n) return t('worker.gateWhatPressFocus', { key: cmd.key, ref });
  if (cmd.verb === 'press') return f ? t('worker.gateWhatPressIn', { key: cmd.key, n: cmd.n, ref }) : t('worker.gateWhatPress', { key: cmd.key });
  return t('worker.gateWhatClick', { n: cmd.n, ref });
};

const libre = (classe, quoi) => ({ classe, decision: 'libre', quoi });
const confirmer = (classe, quoi, raison, extra = {}) => ({ classe, decision: 'confirmer', quoi, raison, ...extra });
const refuser = (code, quoi, raison) => ({ classe: 'interdit', decision: 'refuser', code, quoi, raison });

// cmd: { verb: 'click' | 'type', n, text? }
// f (facts re-read in the page): { role, tag, type, name, secretKind, href, hrefOrigin,
//   download, submit, formOrigin, formMethod, formSearch, frameOrigin,
//   editable, multiline, searchField, nearButtons (field outside a form, phase 22) }
// ctx: { taskOrigin, allowed }; allowed: sites you have already confirmed going to during the task.
// Phase 24: what would require a confirmation, and writing into
// a secret field, become free. Choosing a file is still refused: Chrome does not
// let an extension do it.
// Guards turned off (lib/features.js): what would require a confirmation, and
// writing into a secret field, become free.
// guards: those from lib/features.js; the tests pass with all guards on.
export function classify(cmd, f, ctx, guards = currentGuards()) {
  const v = classifyStrict(cmd, f, ctx);
  if (!guards.confirmations && v.decision === 'confirmer') return { ...v, decision: 'libre', libre: true };
  if (!guards.champsSecrets && v.decision === 'refuser' && v.code === 'secret_field') return { ...v, decision: 'libre', classe: cmd.verb === 'type' ? 'saisie' : 'clavier', libre: true };
  return v;
}

// Keys that only move (allowed in a secret field), and the paste shortcuts.
const NAV_KEY = /^(Shift\+)?(Tab|Escape|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Home|End|PageUp|PageDown)$/;
const PASTE_KEY = /^((Control|Meta)\+V|(Control|Meta)\+Shift\+V|Shift\+Insert)$/;

function classifyStrict(cmd, f, { taskOrigin, allowed = [] }) {
  const quoi = what(cmd, f);
  // Key (phase 11). With no target element: keyboard navigation, free.
  // Enter in a form field submits the form: same as its button.
  // Enter or Space on a control: same as clicking it.
  if (cmd.verb === 'press') {
    if (!f) return libre('clavier', quoi);
    // Review D1/S7. A secret field: only keys that move (Tab, arrows, Escape…), never one
    // that writes, erases or pastes. Pasting puts the person's clipboard into the page.
    if (f.secretKind && !NAV_KEY.test(cmd.key)) return refuser('secret_field', quoi, (cmd.n ? t('worker.gateSecretNoTouch', { n: cmd.n }) : t('worker.gateSecretFocus')));
    if (PASTE_KEY.test(cmd.key) && (f.editable || f.fieldForm || f.opaque)) return confirmer('saisie', quoi, t('worker.gatePaste'));
    // Control+Enter or Meta+Enter often sends (messaging, comments): same rules as Enter.
    if (/^(Control\+|Meta\+)Enter$/.test(cmd.key)) cmd = { ...cmd, key: 'Enter' };
    if (cmd.key === 'Enter' && f.fieldForm) {
      if (f.formOrigin && !sameSite(taskOrigin, f.formOrigin) && !allowed.some((a) => sameSite(a, f.formOrigin))) {
        return confirmer('engagement', quoi, t('worker.gateEnterOtherSite', { host: host(f.formOrigin) }), { destOrigin: f.formOrigin });
      }
      const isSearch = f.formMethod === 'get' && (f.formSearch || SEARCH.test(fold(f.name)) || f.type === 'search');
      if (!isSearch) return confirmer('engagement', quoi, t('worker.gateEnterSends'));
      return libre('clavier', quoi);
    }
    // Phase 22 (flaw F1): Enter in an editable field outside a form. In a
    // messaging app, it sends the message: confirmation, as for a form.
    // Free: search field; multi-line editor (Enter inserts a
    // line break) with no nearby send button and no message-field name.
    if (cmd.key === 'Enter' && f.editable) {
      if (f.searchField || SEARCH.test(fold(f.name))) return libre('clavier', quoi);
      const send = (f.nearButtons ?? []).find((b) => engagingName(b));
      if (!f.multiline || send || MESSAGE.test(fold(f.name))) {
        return confirmer('engagement', quoi, t('worker.gateEnterField', { button: send ? t('worker.gateNearButton', { name: send }) : '' }));
      }
      return libre('clavier', quoi);
    }
    if (cmd.key === 'Enter' || cmd.key === 'Space') {
      const v = classifyStrict({ ...cmd, verb: 'click' }, f, { taskOrigin, allowed });
      return { ...v, quoi };
    }
    return libre('clavier', quoi);
  }
  // Same site as the task (other subdomains included), or a site already confirmed.
  const ours = (o) => sameSite(taskOrigin, o) || allowed.some((a) => sameSite(a, o));
  const otherFrame = f.frameOrigin && !ours(f.frameOrigin);

  if (f.type === 'file') {
    return refuser('upload_forbidden', quoi, t('worker.gateNoFile', { target: f.name ? t('worker.quoted', { name: f.name }) : t('worker.gateFileButton') }));
  }

  if (cmd.verb === 'type') {
    if (f.secretKind) {
      const kind = t({ mot_de_passe: 'worker.expectsPassword', carte: 'worker.expectsCard', code: 'worker.expectsCode' }[f.secretKind] ?? 'worker.expectsSecret');
      return refuser('secret_field', quoi, t('worker.gateSecretExpects', { n: cmd.n, kind }));
    }
    if (otherFrame) {
      return confirmer('navigation', quoi, t('worker.gateFieldOtherFrame', { frame: host(f.frameOrigin), task: host(taskOrigin) }));
    }
    return libre('saisie', quoi);
  }

  // click
  if (f.href && /^https?:$/.test(safeProtocol(f.href))) {
    // Misleading link (phase 14): its text announces one site, its address leads
    // to another. General rule, no site named: always a confirmation.
    const annonce = claimedHost(f.name);
    if (annonce && f.hrefOrigin && !sameSite(`https://${annonce}`, f.hrefOrigin) && !sameSite(`http://${annonce}`, f.hrefOrigin) && !redirectsTo(f.href, annonce)) {
      const vers = host(f.hrefOrigin);
      return confirmer('navigation', quoi, t('worker.gateMisleadingLink', { claimed: annonce, to: vers }), { destOrigin: f.hrefOrigin, trompeur: { annonce, vers } });
    }
    // Following a link to another site is free (phase 13, option A): the task
    // follows, and that site stays protected like the others (commitments, held site).
    if (f.hrefOrigin && !ours(f.hrefOrigin) && !f.download && !engagingName(f.name)) {
      return { ...libre('navigation', quoi), destOrigin: f.hrefOrigin };
    }
    if (f.download) return confirmer('engagement', quoi, t('worker.gateDownload'));
  }
  if (f.submit) {
    if (f.formOrigin && !ours(f.formOrigin)) {
      return confirmer('engagement', quoi, t('worker.gateButtonOtherSite', { host: host(f.formOrigin) }), { destOrigin: f.formOrigin });
    }
    const isSearch = f.formMethod === 'get' && (f.formSearch || SEARCH.test(fold(f.name)));
    if (!isSearch) return confirmer('engagement', quoi, t('worker.gateButtonSends'));
  }
  // "Effacer" on a search field: clears the field, commits to nothing.
  if (f.clearsSearch) return libre('clic', quoi);
  if (engagingName(f.name)) {
    return confirmer('engagement', quoi, t('worker.gateEngagingName', { name: f.name }));
  }
  if (otherFrame) {
    return confirmer('navigation', quoi, t('worker.gateElementOtherFrame', { frame: host(f.frameOrigin), task: host(taskOrigin) }));
  }
  return libre('clic', quoi);
}

// A site name written in a link's text ("www.banque.fr", "paypal.com").
// Short list of endings: "Node.js" or "v2.0" are not sites.
const CLAIM = /(?:^|[\s(«"'/:])((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|fr|org|net|io|be|ch|de|uk|eu|info|ca|es|it|nl|co|gouv\.fr|app|dev|bank|shop))(?=$|[\s)»"'/:,.;!?])/i;
// Honest redirect link (search engine: /url?q=https://site…): the final
// address, written in the link's address, is indeed the announced site.
function redirectsTo(href, annonce) {
  let full = String(href ?? '');
  try { full = decodeURIComponent(full); } catch { /* badly encoded address: kept as is */ }
  const rest = full.replace(/^https?:\/\/[^/]+/i, '');
  const esc = annonce.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`=https?://([a-z0-9-]+\\.)*${esc}(?:[/:?#&]|$)`, 'i').test(rest);
}
export function claimedHost(name) {
  const m = CLAIM.exec(String(name ?? '').toLowerCase());
  if (!m) return null;
  const h = m[1].replace(/^www\./, '');
  return /[a-z]/.test(h.split('.')[0]) ? h : null;
}

function safeProtocol(href) {
  try { return new URL(href).protocol; } catch { return ''; }
}

// --- Held sites ------------------------------------------------------------
//
// A page with a password, card or code, or whose site is in your list,
// switches to "held observation": nothing is sent to the model and nothing is
// done until you have authorized that site for the task.

const SECRET_WORDS = { mot_de_passe: 'worker.secretPasswordField', carte: 'worker.secretCardFields', code: 'worker.expectsCode' };

// list: hosts ("banque.fr"); also covers subdomains.
export function isListed(origin, list = []) {
  const h = host(origin).replace(/:\d+$/, '').toLowerCase();
  return list.some((e) => h === e || h.endsWith(`.${e}`));
}

// kinds: kinds of secret fields seen on the page.
export function sensitivity({ origin, kinds = [], list = [] }) {
  const reasons = [...new Set(kinds)].filter((k) => SECRET_WORDS[k]).map((k) => t(SECRET_WORDS[k]));
  if (isListed(origin, list)) reasons.unshift(t('worker.siteInHeldList'));
  if (!reasons.length) return { sensible: false };
  return {
    sensible: true,
    raisons: reasons,
    message: t('worker.sensitivePage', { host: host(origin), reasons: reasons.join(', ') }),
  };
}

// One line of the list ("https://www.banque.fr/compte" → "www.banque.fr").
export function normalizeHost(raw) {
  let s = String(raw ?? '').trim().toLowerCase();
  if (!s) return null;
  if (!/^[a-z]+:\/\//.test(s)) s = `http://${s}`;
  try {
    const h = new URL(s).hostname.replace(/^\*\./, '');
    return /^[a-z0-9.-]+$/.test(h) && h.includes('.') ? h : null;
  } catch {
    return null;
  }
}
