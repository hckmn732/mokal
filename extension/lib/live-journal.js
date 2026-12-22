// Live journal (Dec 21 2026): what happened during the last Live session, to copy, like a
// task's journal. Why: a voice that answered without asking Mokal anything left no trace.
//
//  - Kept in chrome.storage.session only (memory, cleared with Chrome, never on disk); it
//    survives a worker restart and the end of the session; the next Live clears it.
//  - Never a key, a token, an interaction id, sound or an image; page text read for the
//    voice is not copied; each text is cut at 2000 characters, 300 lines at most.
//  - Transcriptions are the service's own: they may hold words caught around the microphone.
//  - Writes go one after another (a promise chain), so lines keep their order.

import { t, getLang } from './i18n.js';

const KEY = 'liveJournal';
export const MAX_LINES = 300;
export const MAX_TEXT = 2000;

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
const clip = (v, n = MAX_TEXT) => (v == null ? v : String(v).slice(0, n));
const queue = (fn) => (chain = chain.then(fn, fn));

// A new session: the previous journal goes.
export function journalStart({ provider, model, vision, hearsYou }) {
  return queue(async () => {
    J = { provider, model: clip(model, 200), vision: !!vision, hearsYou: hearsYou !== false, startedAt: Date.now(), lines: [], dropped: 0, ignored: {} };
    loaded = true;
    await save();
  });
}

export function journalAdd(kind, data = {}) {
  return queue(async () => {
    if (!(await load())) return;
    const line = { at: Date.now(), kind };
    for (const [k, v] of Object.entries(data)) if (v != null) line[k] = typeof v === 'string' ? clip(v) : v;
    J.lines.push(line);
    if (J.lines.length > MAX_LINES) {
      const extra = J.lines.length - MAX_LINES;
      J.lines.splice(0, extra);
      J.dropped += extra;
    }
    await save();
  });
}

// Events of the service Mokal does not read: the name only, counted (never their content).
export function journalIgnored(counts) {
  return queue(async () => {
    if (!(await load())) return;
    for (const [name, n] of Object.entries(counts ?? {})) {
      const clean = String(name).replace(/[^\w.:-]/g, '').slice(0, 60);
      if (clean && Number.isInteger(n) && n > 0) J.ignored[clean] = Math.max(J.ignored[clean] ?? 0, n);
    }
    await save();
  });
}

export async function hasJournal() {
  await chain;
  return !!(await load());
}

const SERVICES = { openai: 'OpenAI Realtime', gemini: 'Gemini Live', fish: 'Fish' };

function lineText(x) {
  switch (x.kind) {
    case 'connected': return t('voice.jConnected');
    case 'you': return t('voice.jYou', { text: x.text ?? '' });
    case 'youUnheard': return t('voice.jYouUnheard');
    case 'voice': return t('voice.jVoice', { text: x.text ?? '' });
    case 'tool': return x.request != null ? t('voice.jToolReq', { name: x.name, request: x.request }) : t('voice.jTool', { name: x.name });
    case 'result': return t('voice.jResult', { name: x.name, status: x.status, more: x.message ? ` — ${x.message}` : '' });
    case 'refused': return t('voice.jRefused', { name: x.name, message: x.message ?? '' });
    case 'noAction': return t('voice.jNoAction');
    case 'speechEnd': return t('voice.jSpeechEnd');
    case 'sound': return t('voice.jSound');
    case 'cutWait': return t('voice.jCutWait');
    case 'state': return t('voice.jState', { state: x.state });
    case 'shape': return t('voice.jShape', { name: x.name, shape: x.shape });
    case 'error': return t('voice.jError', { message: x.message ?? '' });
    case 'end': return t('voice.jEnd', { code: x.code ?? '?', more: x.message ? ` — ${x.message}` : '' });
    default: return x.kind;
  }
}

export async function journalText() {
  await chain;
  const j = await load();
  if (!j) return null;
  const loc = getLang() === 'fr' ? 'fr-FR' : 'en-US';
  const secs = (at) => ((at - j.startedAt) / 1000).toLocaleString(loc, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const out = [
    t('voice.jTitle'),
    t('voice.jService', { service: SERVICES[j.provider] ?? j.provider, model: j.model ?? '?', vision: t(j.vision ? 'voice.jYes' : 'voice.jNo') }),
    t('voice.jStart', { at: new Date(j.startedAt).toISOString() }),
    t('voice.jTranscripts'),
    ...(j.hearsYou ? [] : [t('voice.jNoInputTranscript')]),
    t('voice.jLines'),
    ...(j.dropped ? [`  ${t('voice.jDropped', { n: j.dropped })}`] : []),
    ...j.lines.map((x) => `  +${secs(x.at)} s  ${lineText(x)}`),
  ];
  const ignored = Object.entries(j.ignored ?? {});
  if (ignored.length) out.push(t('voice.jIgnored', { list: ignored.map(([n, c]) => `${n} ×${c}`).join(', ') }));
  return out.join('\n');
}
