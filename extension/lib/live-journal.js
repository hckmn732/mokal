// Live journal: what the last Live session heard and what became of it, to copy, like a task's
// journal.
//
//  - Kept in chrome.storage.session only (memory, cleared with Chrome, never on disk); it
//    survives a worker restart and the end of the session; the next Live clears it.
//  - Never a key, a token or sound; each text is cut at 2000 characters, 300 lines at most.
//  - The words are the service's own: they may hold what was said around the microphone.
//  - Writes go one after another (a promise chain), so lines keep their order.

import { t, getLang } from './i18n.js';

const KEY = 'liveJournal';
const MAX_LINES = 300;
const MAX_TEXT = 2000;

let J = null; // cache of the stored journal
let loaded = false;
let chain = Promise.resolve();

async function load() {
  if (loaded) return J;
  const got = await chrome.storage.session.get(KEY).catch(() => ({}));
  J = got?.[KEY] ?? null;
  loaded = true;
  return J;
}
const save = () => chrome.storage.session.set({ [KEY]: J }).catch(() => {});
const queue = (fn) => (chain = chain.then(fn, fn));

// A new session: the previous journal goes. service: its name; model: null for Chrome.
export function journalStart({ service, model }) {
  return queue(async () => {
    J = { service, model: model ? String(model).slice(0, 200) : null, startedAt: Date.now(), lines: [], dropped: 0 };
    loaded = true;
    await save();
  });
}

// kind: one of KINDS below; data: what its text needs.
export function journalAdd(kind, data = {}) {
  return queue(async () => {
    if (!(await load())) return;
    const line = { at: Date.now(), kind };
    for (const [k, v] of Object.entries(data)) if (v != null) line[k] = typeof v === 'string' ? v.slice(0, MAX_TEXT) : v;
    J.lines.push(line);
    const extra = J.lines.length - MAX_LINES;
    if (extra > 0) { J.lines.splice(0, extra); J.dropped += extra; }
    await save();
  });
}

export async function hasJournal() {
  await chain;
  return !!(await load());
}

const KINDS = {
  connected: 'voice.jConnected', again: 'voice.jAgain', heard: 'voice.jHeard', notYou: 'voice.jNotYou',
  instant: 'voice.jInstant', waits: 'voice.jWaits', full: 'voice.jFull', removed: 'voice.jRemoved', started: 'voice.jStarted',
  notStarted: 'voice.jNotStarted', task: 'voice.jTask', aside: 'voice.jAside', confirm: 'voice.jConfirm', error: 'voice.jError', end: 'voice.jEnd',
};

export async function journalText() {
  await chain;
  const j = await load();
  if (!j) return null;
  const loc = getLang() === 'fr' ? 'fr-FR' : 'en-US';
  const secs = (at) => ((at - j.startedAt) / 1000).toLocaleString(loc, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const detail = (x) => (x.soundMs == null ? '' : t('voice.jErrorDetail', { s: (x.soundMs / 1000).toLocaleString(loc, { maximumFractionDigits: 1 }), got: x.got || t('voice.jNothing') }));
  const of = (x) => t(KINDS[x.kind], { text: x.text ?? '', message: x.message ?? '', status: x.status ?? '', code: x.code ?? '?', more: x.message ? ` — ${x.message}` : '' });
  return [
    t('voice.jTitle'),
    t('voice.jService', { service: j.service, model: j.model ? ` · ${j.model}` : '' }),
    t('voice.jStart', { at: new Date(j.startedAt).toISOString() }),
    t('voice.jTranscripts'),
    t('voice.jLines'),
    ...(j.dropped ? [`  ${t('voice.jDropped', { n: j.dropped })}`] : []),
    ...j.lines.map((x) => `  +${secs(x.at)} s  ${of(x)}${detail(x)}`),
  ].join('\n');
}
