// Conversation kept across requests (taken out of tasks.js, step 2 of the
// structure plan). This module knows neither the task state nor the current task: it
// keeps, trims, copies and erases discussions.
//
// Current discussion: chrome.storage.session (Chrome's memory, images included),
// survives the service worker going to sleep. Each discussion is also kept on
// disk without its images (chrome.storage.local, 10 discussions at most), to
// resume it from the history ("Continuer").
import { t as tr } from '../i18n.js';
import { maskForDisk, maskDeepForDisk } from '../redact.js';

const THREAD_KEY = 'mokal.thread';
const THREADS_KEY = 'mokal.threads';
const THREAD_MAX_TOKENS = 120000; // beyond this, old requests are summarized, then the oldest drop out
const THREAD_MAX_BYTES = 8_000_000; // session storage: 10 MB at most
const KEPT_MAX = 10; // discussions kept on disk
const KEPT_MAX_BYTES = 600_000; // per kept discussion (text only)
// Privacy (audit of Dec 18, 2026): a discussion kept on disk (the text
// of the pages read is in it) erases itself 30 days after its last request.
const KEPT_MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const fresh = ([, t]) => Date.now() - (t?.at ?? 0) < KEPT_MAX_AGE_MS;

let thread = null; // { conv, messages, starts: [start of each request], requests: [their text], lastOutcome }

const emptyThread = (conv) => ({ conv, messages: [], starts: [], requests: [], lastOutcome: '' });

// The `conv` discussion: in memory, else in session, else on disk, else empty.
export async function loadThread(conv) {
  if (thread?.conv === conv) return thread;
  const live = (await chrome.storage.session.get(THREAD_KEY).catch(() => ({})))[THREAD_KEY];
  if (live?.conv === conv) return (thread = live);
  const kept = ((await chrome.storage.local.get(THREADS_KEY).catch(() => ({})))[THREADS_KEY] ?? {})[conv];
  return (thread = kept ? { ...kept, conv } : emptyThread(conv));
}

export const msgTokens = (m) => {
  if (m.role === 'assistant') return JSON.stringify(m.anthropic ?? m.text ?? '').length / 3.5;
  return (m.parts ?? []).reduce((t, p) => t + (p.image ? 900 : p.doc ? (p.doc.data.length * 0.75 / 60000) * 2000 : String(p.text ?? '').length / 3.5), 0);
};

// The oldest requests drop out as long as the conversation exceeds the limit
// (the beginning changes: one more cache write, once).
export function trim(t, fits) {
  while (t.starts.length > 1 && !fits(t)) {
    const cut = t.starts[1];
    t.messages.splice(0, cut);
    t.starts.shift();
    t.requests?.shift();
    for (let i = 0; i < t.starts.length; i++) t.starts[i] -= cut;
  }
  return t;
}

// Q12: before anything drops out, the old requests are summarized by the code (no
// call to the brain): each keeps its text, its actions and the results ("→" lines)
// and its replies, without page readings or images. The latest stays complete.
// Thinking blocks are removed from the whole discussion once it is summarized: they
// are only valid in the conversation that produced them, which has just changed.
const textOf = (m) => (m.anthropic ? m.anthropic.filter((b) => b.type === 'text').map((b) => b.text).join('\n') : String(m.text ?? ''));
const SUMMARY_LINE_MAX = 240;
const SUMMARY_LINES_MAX = 40;
function summarizeRequest(t, i) {
  const from = t.starts[i];
  const to = t.starts[i + 1];
  const part = t.messages.slice(from, to);
  if (part[0]?.summary) return 0;
  const userTexts = part.filter((m) => m.role === 'user').map((m) => (m.parts ?? []).filter((p) => !p.image).map((p) => p.text ?? '').join('\n'));
  const request = t.requests?.[i] || userTexts[0]?.slice(0, 300) || '';
  const results = userTexts.slice(1).flatMap((x) => x.split('\n').filter((l) => l.includes(' → ')))
    .slice(0, SUMMARY_LINES_MAX).map((l) => (l.length > SUMMARY_LINE_MAX ? `${l.slice(0, SUMMARY_LINE_MAX)}…` : l));
  const said = part.filter((m) => m.role === 'assistant').map(textOf).join('\n').trim() || '(rien)';
  const summary = [
    { role: 'user', summary: true, parts: [{ text: `${tr('task.oldRequest', { request })}${results.length ? `\n${tr('task.oldResults')}\n${results.join('\n')}` : ''}` }] },
    { role: 'assistant', text: said, anthropic: [{ type: 'text', text: said }] },
  ];
  t.messages.splice(from, to - from, ...summary);
  const removed = to - from - summary.length;
  for (let j = i + 1; j < t.starts.length; j++) t.starts[j] -= removed;
  return removed;
}
const withoutThinking = (m) => {
  if (m.role !== 'assistant' || !m.anthropic) return m;
  const kept = m.anthropic.filter((b) => b.type !== 'thinking' && b.type !== 'redacted_thinking');
  return { ...m, anthropic: kept.length ? kept : [{ type: 'text', text: '(rien)' }] };
};
export function condense(t, fits) {
  if (fits(t)) return t;
  if (!t.requests) t.requests = [];
  for (let i = 0; i < t.starts.length - 1 && !fits(t); i++) summarizeRequest(t, i);
  t.messages = t.messages.map(withoutThinking);
  return trim(t, fits);
}

// Kept on disk: images become a mention (the text stays).
export const withoutImages = (messages) => messages.map((m) => (m.role === 'assistant' ? m
  : { ...m, parts: m.parts.map((p) => (p.image ? { text: tr('task.imagePlaceholder') } : p)) }));

// Writes to mokal.threads one after the other: a copy started before an
// erase cannot rewrite the discussions after it.
let threadsWrite = Promise.resolve();
const queueThreads = (fn) => (threadsWrite = threadsWrite.then(fn, fn));

function keepThread(t, request) {
  return queueThreads(async () => {
    try {
      const all = (await chrome.storage.local.get(THREADS_KEY))[THREADS_KEY] ?? {};
      const copy = condense({ messages: maskDeepForDisk(withoutImages(t.messages)), starts: [...t.starts], requests: maskDeepForDisk([...(t.requests ?? [])]), lastOutcome: maskForDisk(t.lastOutcome ?? '') }, (x) => JSON.stringify(x.messages).length <= KEPT_MAX_BYTES);
      all[t.conv] = { ...copy, at: Date.now(), request: maskForDisk(request) };
      const keep = Object.entries(all).filter(fresh).sort((a, b) => b[1].at - a[1].at).slice(0, KEPT_MAX);
      await chrome.storage.local.set({ [THREADS_KEY]: Object.fromEntries(keep) });
    } catch { /* disk full: the current discussion stays in memory */ }
  });
}

// End of a request: its conversation joins the discussion, in session and on disk.
//   convo: the task's conversation (previous requests included);
//   turnLines: lines of the last turn; turnPushed: this turn is already in convo;
//   forgotten: history erased during the task (only the current request remains).
export function saveThread({ conv, convo, turnLines, turnPushed, forgotten, status, message, request }) {
  if (!convo || !conv) return; // task stopped before talking to the brain
  const prior = !forgotten && thread?.conv === conv ? thread : emptyThread(conv);
  const messages = [...convo];
  // Last turn: the brain may have finished (done) in the middle of its reply, which is not
  // yet in the conversation. Its lines go in as it wrote them.
  if (messages.at(-1)?.role === 'user') {
    // Reply already in the conversation (turn limit reached after the turn): no duplicate.
    const text = turnPushed ? tr('task.requestStoppedHere') : turnLines?.length ? turnLines.join('\n') : tr('task.requestStoppedBeforeReply');
    messages.push({ role: 'assistant', text, anthropic: [{ type: 'text', text }] });
  }
  thread = condense({ conv, messages, starts: [...prior.starts, prior.messages.length], requests: [...(prior.requests ?? []), request ?? ''], lastOutcome: status === 'terminee' ? '' : message },
    (t) => t.messages.reduce((n, m) => n + msgTokens(m), 0) <= THREAD_MAX_TOKENS && JSON.stringify(t.messages).length <= THREAD_MAX_BYTES);
  chrome.storage.session.set({ [THREAD_KEY]: thread }).catch(() => {
    chrome.storage.session.remove(THREAD_KEY).catch(() => {}); // too big: kept in memory only
  });
  keepThread(thread, request ?? '');
}

// "Nouvelle discussion" in a tab: that discussion is no longer the current one (those on
// disk remain; the current discussion of another tab is not touched).
export async function clearCurrentThread(conv) {
  if (thread?.conv === conv) thread = null;
  const live = (await chrome.storage.session.get(THREAD_KEY).catch(() => ({})))[THREAD_KEY];
  if (live?.conv === conv) await chrome.storage.session.remove(THREAD_KEY).catch(() => {});
}

// Discussion kept on disk, if it still exists and is less than 30 days old.
export async function keptThread(conv) {
  const kept = ((await chrome.storage.local.get(THREADS_KEY).catch(() => ({})))[THREADS_KEY] ?? {})[conv];
  return kept && fresh([conv, kept]) ? kept : null;
}

// "Continuer": this discussion becomes the current one again.
export async function setCurrentThread(t) {
  thread = t;
  await chrome.storage.session.set({ [THREAD_KEY]: thread }).catch(() => {});
}

// "Effacer l'historique": all discussions, in memory, in session and on disk.
export async function forgetAllThreads() {
  thread = null;
  await chrome.storage.session.remove(THREAD_KEY).catch(() => {});
  await queueThreads(() => chrome.storage.local.remove(THREADS_KEY).catch(() => {}));
}

// At startup: discussions older than 30 days leave the disk.
export function pruneThreads() {
  return queueThreads(async () => {
    const all = (await chrome.storage.local.get(THREADS_KEY).catch(() => ({})))[THREADS_KEY];
    if (!all) return;
    const keep = Object.entries(all).filter(fresh);
    if (keep.length !== Object.keys(all).length) await chrome.storage.local.set({ [THREADS_KEY]: Object.fromEntries(keep) }).catch(() => {});
  });
}
