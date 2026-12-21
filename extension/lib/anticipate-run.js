// Anticipation (Dec 21 2026, Fable's study): what Mokal does while you are still typing or speaking.
// Decisions and settings: lib/anticipate.js. Safety: nothing here ever acts on the page; a
// prepared answer is only held, and its lines run through the task's usual path after you submit.
//
// signal({ tabId, windowId, text }) comes from the panel: on focus of the request box (text ''),
// and after a pause in typing (the text so far).

import { state, dispatch } from './task/core.js';
import { isActive } from './state.js';
import { getSettings, recipient } from './settings.js';
import { observe, getLastObservation } from './observe.js';
import { pinTarget } from './target.js';
import { preflight, modelTurn, warmPrompt } from './models/providers.js';
import { configureVision, look, getLastImage, imagePart, secretKinds, getImageSpace, restoreImageSpace, noteImage } from './task/vision.js';
import { buildOpening, firstObservation, readKeyOf } from './task/opening.js';
import { anticipateSettings, preReadUsable, specUsable, speculateNow } from './anticipate.js';
import { sensitivity } from './gate.js';
import { guard } from './guards.js';
import { attachmentParts, policyFor } from './attach.js';
import { systemPrompt, notesBlock } from './prompt.js';
import { getNotes } from './notes.js';
import { t } from './i18n.js';
import { inScope } from './scope.js';

const norm = (s) => String(s ?? '').trim();
let preRead = null; // { tabId, url, at, result, lo }
let spec = null; // the answer being prepared (one at a time)
let specCount = 0; // prepared answers for the request being typed
let lastWarm = 0;
let warmState = null; // { ok, message } of the last cache warm-up, for the next task's log
const dropped = { n: 0, tokens: 0 }; // prepared answers thrown away since the last task

export async function signal({ tabId, text = '' } = {}) {
  if (isActive(state.task)) return { ok: true, skipped: 'task' };
  const s = await getSettings();
  const a = anticipateSettings(s);
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) return { ok: false, code: 'no_page' };
  if (!(await inScope(tab))) return { ok: true, skipped: 'scope' }; // nothing read out of Mokal's scope
  const words = norm(text);
  if (!words) specCount = 0; // a new request begins
  if (spec && norm(spec.request) !== words) dropSpec();
  // A. The page read in advance (local only), again if it is old or no longer the last reading.
  if (a.preRead || a.thinkAhead) {
    const fresh = preReadUsable(preRead, { tabId, url: tab.url }) && preRead.lo === getLastObservation() && Date.now() - preRead.at < 5000;
    if (!fresh) await readAhead(tab);
  }
  // C. The provider's cache prepared, at most every 4 minutes (it lasts 5).
  if (a.warmCache && s.provider === 'anthropic' && Date.now() - lastWarm > 240000) await warmAhead(s);
  // D. The first turn prepared on the text so far.
  if (a.thinkAhead && speculateNow({ on: true, text: words, idleMs: Infinity, taskActive: false, inFlight: !!spec, count: specCount })) await thinkAhead(s, tab, words);
  return { ok: true };
}

async function readAhead(tab) {
  preRead = null;
  try {
    const result = await observe(pinTarget(tab), { force: true });
    if (result?.ok) preRead = { tabId: tab.id, url: tab.url, at: Date.now(), result, lo: getLastObservation() };
  } catch { /* no access: the task will say so */ }
}

async function warmAhead(s) {
  if (!(await preflight(s)).ok) return;
  lastWarm = Date.now();
  const system = systemPrompt() + notesBlock(await getNotes());
  warmState = await warmPrompt(s, { system }).then(() => ({ ok: true }), (e) => ({ ok: false, message: String(e?.message ?? e) }));
}

async function thinkAhead(s, tab, request) {
  if (!preRead || preRead.tabId !== tab.id || !(await preflight(s)).ok) return;
  const lo = preRead.lo;
  // A sensitive page: nothing leaves before you submit (the task asks you first).
  if (sensitivity({ origin: lo?.obs?.origin, kinds: guard('sitesSensibles') ? secretKinds(lo) : [], list: s.blocked ?? [] }).sensible) return;
  if (s.ecoute) return; // listening on: the opening message gets the senses log at submit
  const conv = state.convs?.[tab.id] ?? null;
  const rec = recipient(s);
  const images = rec ? rec.images : true;
  if (conv) {
    const att = await attachmentParts(conv, policyFor({ images, provider: s.provider })).catch(() => ({ parts: [] }));
    if (att.parts.length) return; // attachments go at the head of every request: not prepared
  }
  const mode = state.mode;
  const target = { ...pinTarget(tab), title: tab.title ?? '' };
  const observation = firstObservation(preRead.result, lo, images);
  const { convo, system, priorRequests } = await buildOpening({ conv, request, mode, target, observation });
  const sp = { request, tabId: tab.id, mode, readKey: readKeyOf(observation), conv, at: Date.now(), convo, system, priorRequests, image: null };
  // Continuous view: the first message carries the page image, taken now.
  if (images) {
    configureVision(s);
    const res = await look(target, { compare: 'reset', settle: false, whole: true }).catch(() => null);
    if (!res?.ok || res.kind === 'same') return;
    const where = t('task.wholePage', { width: res.width, height: res.height });
    const opening = convo.at(-1);
    opening.parts[0].text += `\n${t('task.autoImage', { role: t('task.currentState'), where, tail: t('task.captureTail') })}`;
    opening.parts.push(imagePart(getLastImage()));
    sp.image = { res, space: getImageSpace() };
  }
  if (spec || isActive(state.task)) return; // something else started meanwhile
  specCount += 1;
  spec = startStream(sp, s, system, convo);
}

// The prepared answer streams into a buffer; nothing reads its lines until the task takes it.
// sp is the very object the task later follows (its done and error are read live).
function startStream(sp, s, system, convo) {
  const controller = new AbortController();
  Object.assign(sp, { chunks: [], usage: [], chars: 0, done: false, error: null, waiters: [], controller, sink: null, out: null });
  const out = {
    onUsage: (u) => { sp.usage.push(u); sp.sink?.onUsage?.(u); },
    onThinking: (n) => { sp.chars += n; sp.sink?.onThinking?.(n); },
  };
  sp.out = out;
  const wake = () => sp.waiters.splice(0).forEach((f) => f());
  (async () => {
    try {
      for await (const c of modelTurn(s, { system, messages: convo, signal: controller.signal, clock: () => {}, out })) {
        sp.chunks.push(c);
        sp.chars += String(c).length;
        wake();
      }
    } catch (e) { sp.error = e; } finally { sp.done = true; wake(); }
  })();
  return sp;
}

function dropSpec() {
  if (!spec) return;
  spec.controller.abort();
  const out = spec.usage.reduce((a, u) => a + (u.sortie ?? 0), 0) || Math.round(spec.chars / 3.5);
  const inp = spec.usage.reduce((a, u) => a + (u.entree ?? 0) + (u.cacheEcrit ?? 0), 0);
  dropped.n += 1;
  dropped.tokens += out + inp;
  spec = null;
}

// The task, at its start: the reading made in advance, if it is still the page's last one.
export function takePreRead(tabId, url) {
  return preReadUsable(preRead, { tabId, url }) && preRead.lo === getLastObservation() ? preRead : null;
}

// The task, once its first message is known: { used } the prepared answer if it was made for
// exactly this, otherwise it is dropped; { dropped } what was thrown away since the last task.
export function takeSpec(ask) {
  const sp = spec;
  spec = null;
  let used = null;
  if (sp && specUsable(sp, ask)) used = sp;
  else if (sp) { spec = sp; dropSpec(); }
  specCount = 0;
  const thrown = dropped.n ? { ...dropped } : null;
  if (thrown) {
    dispatch({ type: 'task.note', code: 'anticipate_dropped', message: t('task.anticipateDropped', { n: thrown.n, tokens: thrown.tokens }) });
    dropped.n = 0; dropped.tokens = 0;
  }
  if (warmState) {
    dispatch({ type: 'task.note', code: 'anticipate_warm', message: warmState.ok ? t('task.anticipateWarmOk') : t('task.anticipateWarmFailed', { error: warmState.message }) });
    warmState = null;
  }
  return { used, dropped: thrown };
}

// The prepared image becomes the task's own (its coordinates, its count in the log).
export function adoptImage(sp) {
  if (!sp?.image) return;
  restoreImageSpace(sp.image.space);
  noteImage(sp.image.res);
}

// Turn 1 from the prepared answer: what was already received, then the rest as it comes.
// Its usage goes to the task; its final message becomes the turn's.
export async function* follow(sp, out, taskSignal) {
  const past = sp.usage.slice();
  sp.sink = out;
  for (const u of past) out.onUsage?.(u);
  const stop = () => sp.controller.abort();
  taskSignal?.addEventListener('abort', stop, { once: true });
  let i = 0;
  try {
    for (;;) {
      while (i < sp.chunks.length) yield sp.chunks[i++];
      if (sp.done) break;
      await new Promise((res) => sp.waiters.push(res));
    }
    if (sp.error) throw sp.error;
    for (const k of ['assistant', 'stopReason', 'stopDetails', 'model', 'text']) if (sp.out[k] !== undefined) out[k] = sp.out[k];
  } finally {
    taskSignal?.removeEventListener('abort', stop);
    if (!sp.done) sp.controller.abort(); // the task left the stream early (cut, done, stop)
  }
}

