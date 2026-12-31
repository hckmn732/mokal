// Dec 23 2026, trial: send Claude only the new messages ("message threads", beta).
// Source: platform.claude.com/docs, build-with-claude/message-threads, read on 2026-12-23.
//
// Without it, every turn sends the whole discussion again. With it, the first request ("create")
// sends everything and Claude keeps it, in memory, for a few minutes after its last use (one hour
// at most); the next ones ("continue") name Claude's previous answer and send what came after it.
//
// Mokal keeps its own copy of the discussion, always complete. What Claude holds is remembered as
// one fingerprint per message: a turn continues only if the discussion still starts with exactly
// those messages, with the same instructions, model and settings. Old images removed, a summary, a
// cut answer: the fingerprints no longer match, and everything is sent again. Nothing to signal.
//
// An answer can be continued only once: its link is taken out of the memory before each request
// and put back only when the next answer has arrived whole.

export const THREAD_BETA = 'message-threads-2026-08-12';
const KEY = 'serverThreads'; // session storage: survives the worker's sleep, not Chrome's closing
const KEPT = 20; // discussions remembered at most

// Same content, same fingerprint, whatever the order of the keys (Chrome's storage sorts them).
const sorted = (v) => (Array.isArray(v) ? v.map(sorted)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
async function mark(v) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(sorted(v))));
  return btoa(String.fromCharCode(...new Uint8Array(h).subarray(0, 18)));
}
export async function marksOf({ url, headers, body }) {
  const { messages, max_tokens, stream, ...rest } = body; // these two may change along a thread
  return {
    fixed: await mark({ ...rest, url, betas: headers['anthropic-beta'] ?? '' }),
    msgs: await Promise.all(messages.map(mark)),
  };
}

// Where the new messages start, or -1: the discussion has to be sent whole.
export function newFrom(rec, marks, messages) {
  if (!rec?.id || rec.fixed !== marks.fixed) return -1;
  const n = rec.msgs.length;
  return n < marks.msgs.length && messages[n].role === 'user' && rec.msgs.every((m, i) => m === marks.msgs[i]) ? n : -1;
}

export function threadRequest({ url, headers, body }, from, id) {
  const beta = [headers['anthropic-beta'], THREAD_BETA].filter(Boolean).join(',');
  const { system, messages, ...rest } = body;
  return {
    url,
    headers: { ...headers, 'anthropic-beta': beta },
    body: from < 0 ? { ...body, thread: { type: 'create' } }
      : { ...rest, messages: messages.slice(from), thread: { type: 'continue', previous_message_id: id } },
  };
}

// After a refusal: 'create' (send everything again), 'off' (without the option, for the rest of the
// discussion), or null (the error has nothing to do with it). These refusals come before the model
// runs: nothing was shown, nothing is paid.
export function afterRefusal({ how, replayed, code = '', status, message = '' }) {
  if (code === 'thread_unsupported_request') return 'off';
  if (how === 'continue') {
    if (code === 'thread_not_found' && replayed) return 'off'; // Claude cannot keep this discussion
    return /^thread_/.test(code) || (status === 400 && !/signature/i.test(message)) ? 'create' : null;
  }
  // Any other 400 is asked again without the option: if it was not the cause, the error comes back.
  return /^thread_/.test(code) || (status === 400 && !/signature/i.test(message)) ? 'off' : null;
}

let recs = null; // conv → { id, fixed, msgs, replayed, off, at }
const store = () => globalThis.chrome?.storage?.session;
async function all() {
  recs ??= (await store()?.get(KEY).catch(() => null))?.[KEY] ?? {};
  return recs;
}
async function put(conv, rec) {
  const r = await all();
  r[conv] = { ...rec, at: Date.now() };
  recs = Object.fromEntries(Object.entries(r).sort((a, b) => b[1].at - a[1].at).slice(0, KEPT));
  await store()?.set({ [KEY]: recs }).catch(() => {});
}
export async function take(conv) {
  const rec = (await all())[conv] ?? null;
  if (rec?.id) await put(conv, { off: rec.off });
  return rec;
}
export const refuseThreads = (conv) => put(conv, { off: true });
export async function keep(conv, { id, marks, answer, replayed }) {
  await put(conv, { id, fixed: marks.fixed, msgs: [...marks.msgs, await mark(answer)], replayed });
}
// "Erase the history": Claude's copies cannot be erased by request; Mokal at least forgets them.
export async function forgetServerThreads() {
  recs = {};
  await store()?.remove(KEY).catch(() => {});
}
