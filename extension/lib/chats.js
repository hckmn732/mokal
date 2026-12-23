// A chat = all the requests of one discussion (Dec 22 2026: "Recent" and the history listed every
// request as if it were a session of its own). Pure, tested on its own.

import { maskDeepForDisk } from './redact.js';

// The history on disk: its texts go through the secrets filter, the numbers of the request and of
// its discussion do not. The filter took them for keys (Dec 22 2026): once the worker had slept, no
// request belonged to a chat any more, and the panel had lost the whole discussion.
export const historyForDisk = (history) => history.map((h) => ({ ...maskDeepForDisk(h), id: h.id, conv: h.conv ?? null }));
// Numbers already erased by that filter: each such request stands alone, with a number of its own.
const erased = (x) => /^\[.*\]$/.test(x ?? '');
export const historyFromDisk = (history) => (history ?? []).map((h) => (erased(h.id) || erased(h.conv) ? { ...h, id: crypto.randomUUID(), conv: null } : h));

// history: most recent request first. Returns the chats, the last used first; in each one, the
// requests in the order they were made. A request without a discussion (old history) stands alone.
export function groupChats(history) {
  const chats = new Map();
  for (const h of history ?? []) {
    const key = h.conv ?? `alone:${h.id}`;
    if (!chats.has(key)) chats.set(key, { key, conv: h.conv ?? null, items: [] });
    chats.get(key).items.unshift(h);
  }
  // The first request names the chat: "go" or "and now?" say nothing about it.
  return [...chats.values()].map((c) => ({ ...c, title: c.items[0].request ?? '', last: c.items.at(-1) }));
}

const COUNTS = ['tours', 'entree', 'cacheLu', 'cacheEcrit', 'sortie', 'enCours', 'images'];
export const sentTokens = (u) => (u?.entree ?? 0) + (u?.cacheLu ?? 0) + (u?.cacheEcrit ?? 0);

// The tokens of several requests added up. mix (input-mix.js) covers only the requests that have it:
// `known` holds their totals, so that a share is never computed on more than what it describes.
export function sumUsage(tasks) {
  const add = (list) => {
    const u = Object.fromEntries(COUNTS.map((k) => [k, 0]));
    for (const x of list) for (const k of COUNTS) u[k] += x?.usage?.[k] ?? 0;
    return u;
  };
  const withMix = tasks.filter((x) => x?.usage?.mix);
  const mix = {};
  for (const x of withMix) for (const [k, n] of Object.entries(x.usage.mix)) mix[k] = (mix[k] ?? 0) + n;
  return { ...add(tasks), known: withMix.length ? { ...add(withMix), mix, requests: withMix.length } : null };
}

// The chat a tab was opened from (state.from), as long as this tab does not follow it already.
export function chatBefore(state, tabId) {
  const conv = state?.from?.[tabId];
  if (!conv || conv === state.convs?.[tabId]) return null;
  return groupChats((state.history ?? []).filter((h) => h.conv === conv))[0] ?? null;
}

// Its compact version for the brain: what was asked, where, and the answer. The latest requests
// matter most: they are the ones kept when it is too long.
const DIGEST_MAX = 6000;
const REQUEST_MAX = 300;
const ANSWER_MAX = 700;
const cut = (x, max) => { const s = String(x ?? '').replace(/\s+/g, ' ').trim(); return s.length > max ? `${s.slice(0, max)}…` : s; };
export function chatDigest(chat) {
  const lines = chat.items.map((h, i) => {
    const where = [cut(h.page?.title, 80), ...(h.sites ?? []).slice(0, 4)].filter(Boolean).join(', ');
    return `${i + 1}. « ${cut(h.request, REQUEST_MAX)} »${where ? ` (${where})` : ''} → ${cut((h.says ?? []).join(' ') || h.outcome?.message, ANSWER_MAX) || '—'}`;
  });
  let size = 0;
  let from = lines.length;
  while (from > 0 && (size += lines[from - 1].length + 1) <= DIGEST_MAX) from--;
  return `${from > 0 ? '…\n' : ''}${lines.slice(from).join('\n')}`;
}
