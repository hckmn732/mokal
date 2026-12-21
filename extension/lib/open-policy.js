// When "open" goes through without confirmation (audit of Dec 18, 2026, S-1 and S-9).
//
// An address chosen by the model can carry data read elsewhere in
// its path or parameters (attaquant.example/l?d=<what it read>), if a page
// whispers it to the model. So it goes through without confirmation only if:
//   - it stays on a site of the task (that of the starting page, or a site
//     already opened during the task);
//   - or its site is written in the person's request, compared label by label
//     ("linux.com" does not authorize x.com);
//   - or it is exactly a link from the page read (same address, without parameters:
//     the reading keeps the origin and path of links, never their parameters).
// Otherwise: confirmation, with the full address.
import { originOf, sameSite } from './target.js';

// Site names written in a text: "lemonde.fr", "https://www.x.com/…".
export function hostsIn(text) {
  const out = new Set();
  const re = /(?:https?:\/\/)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24})(?=[\s/:?#"'»),.;!]|$)/gi;
  for (const m of String(text ?? '').matchAll(re)) {
    const before = m.index > 0 ? text[m.index - 1] : '';
    if (/[a-z0-9.@-]/i.test(before)) continue; // middle of a word or an e-mail address: "linux.com" does not yield "x.com"
    out.add(m[1].toLowerCase().replace(/\.$/, ''));
  }
  // IP addresses and localhost written as is ("va sur 127.0.0.3").
  for (const m of String(text ?? '').matchAll(/(?<![\w.])((?:\d{1,3}\.){3}\d{1,3}|localhost)(?![\w.])/gi)) out.add(m[1].toLowerCase());
  return [...out];
}

export function openAllowedFor(dest, { origins = [], request = '', page = null } = {}) {
  if (!/^https?:$/.test(dest.protocol)) return false;
  if (origins.filter(Boolean).some((o) => sameSite(o, dest.origin))) return true;
  for (const h of hostsIn(request)) {
    if (sameSite(`https://${h}`, dest.origin.replace(/^http:/, 'https:'))) return true;
  }
  if (page && !dest.search) {
    const want = dest.origin + dest.pathname;
    for (const it of page.items ?? []) {
      if (!it.lien) continue;
      const link = it.lien.startsWith('/') ? `${page.origin ?? ''}${it.lien}` : it.lien;
      if (originOf(link) && link === want) return true;
    }
  }
  return false;
}
