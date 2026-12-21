// A task's target: the page open at the time of the request, and only that page.
// Mokal never acts on or looks at a hidden page: if the target is no longer the
// visible page, the task pauses and says so.

import { t } from './i18n.js';

export function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

// "Site" in the browser sense: the registered domain (www.fnac.com and
// secure.fnac.com are the same site, fnac.com), without the port. Approximation
// without the public suffix list (no dependency):
//  - common two-level suffixes (co.uk, gouv.fr…);
//  - shared hosting, where each subdomain belongs to someone else
//    (github.io, vercel.app…): each subdomain there stays a separate site.
// An unknown case falls back to the last two levels of the name.
const MULTI_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'nhs.uk',
  'gouv.fr', 'asso.fr', 'nom.fr', 'com.fr', 'tm.fr',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'co.nz', 'org.nz', 'govt.nz',
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp', 'co.kr', 'or.kr',
  'com.br', 'net.br', 'org.br', 'gov.br', 'com.mx', 'com.ar', 'com.co', 'com.pe',
  'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'com.hk', 'com.tw', 'com.sg', 'com.my',
  'co.in', 'net.in', 'org.in', 'gov.in', 'co.za', 'org.za', 'com.tr', 'gov.tr',
  'com.es', 'org.es', 'com.pl', 'com.pt', 'co.il', 'org.il', 'com.ua', 'com.eg',
  'com.sa', 'com.ng', 'co.ke', 'qc.ca', 'gc.ca',
]);
const SHARED_HOSTS = new Set([
  'github.io', 'gitlab.io', 'blogspot.com', 'wordpress.com', 'wixsite.com', 'weebly.com',
  'netlify.app', 'vercel.app', 'pages.dev', 'workers.dev', 'web.app', 'firebaseapp.com',
  'herokuapp.com', 'appspot.com', 'azurewebsites.net', 'cloudfront.net', 'amazonaws.com',
  'onrender.com', 'fly.dev', 'glitch.me', 'repl.co', 'replit.app', 'myshopify.com',
  'notion.site', 'sharepoint.com', 'ngrok.io', 'ngrok-free.app', 'surge.sh', 'neocities.org',
]);

export function siteOf(origin) {
  let u;
  try { u = new URL(origin); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return u.origin;
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  if (/^[\d.]+$/.test(h) || h.includes(':') || !h.includes('.')) return h; // IP address, localhost
  const parts = h.split('.');
  const last2 = parts.slice(-2).join('.');
  const last3 = parts.slice(-3).join('.');
  // Shared hosting: the full name (cautious: two subdomains there are
  // never the same site).
  if (SHARED_HOSTS.has(last2)) return h;
  if (MULTI_SUFFIXES.has(last2)) return parts.length >= 3 ? last3 : h;
  return last2;
}

// Same site: same registered domain, and never https to http.
export function sameSite(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const sa = siteOf(a);
  if (!sa || sa !== siteOf(b)) return false;
  return !(a.startsWith('https:') && b.startsWith('http:'));
}

export function pinTarget(tab) {
  if (!tab?.id) throw new Error(t('worker.noTabToPin'));
  return { tabId: tab.id, windowId: tab.windowId, origin: originOf(tab.url) };
}

const pause = (code, message) => ({ ok: false, pause: true, code, message });

// tab: current chrome.tabs.Tab (or null if it no longer exists).
// page: { visible, verification } read in the page, or null if unknown.
// verification: name of a displayed human verification (CAPTCHA), or null.
// Mokal never solves it: it hands over and resumes once it has disappeared.
// pinned.hiddenOk (lot 2): the task carries on while its tab is not shown (Drive).
// Guide shows things to you: it waits for you on its tab, and resumes there.
export function checkTarget(pinned, tab, page = null) {
  if (!tab) {
    return pause('target_closed', t('worker.targetClosed'));
  }
  if (!pinned.hiddenOk && !tab.active) {
    return pause('target_hidden', t('worker.targetLeft'));
  }
  if (!pinned.hiddenOk && page && page.visible === false) {
    return pause('target_hidden', t('worker.targetNotVisible'));
  }
  if (page?.verification) {
    return pause('human_verification', t('worker.humanVerification', { kind: page.verification }));
  }
  const origin = originOf(tab.url);
  // Same site (other subdomain, other page): carry on without asking anything.
  // extra: sites you confirmed going to during the task (gate, phase 4).
  if (!sameSite(pinned.origin, origin) && !(pinned.extra ?? []).some((o) => sameSite(o, origin))) {
    return pause('target_changed', t('worker.targetChangedSite'));
  }
  return { ok: true };
}
