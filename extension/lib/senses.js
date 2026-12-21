// Phase 26: the timestamped senses log, for the brain.
// What Mokal hears (transcribed speech), sees change (screen gate) and reads in
// the page (subtitles, announced regions, video player state) becomes short
// text, ordered by time since the start of the task. Each turn, the brain receives
// only the new lines: few tokens, and everything is appended at the end of the message
// (the beginning of the conversation stays cached).
// The sources: offscreen/senses.js (ear, screen, reflexes) and a reading of the
// page every second (pageSense, generic: no site-specific rule).

import { getSettings } from './settings.js';
import { transcribe } from './voice.js';
import { t } from './i18n.js';
import { scopedExec } from './scope.js';

const MAX_EVENTS = 400;
let S = null; // { tabId, t0, events: [{ at, kind, text }], read: 0, poll, last, waiters }

export const sensesOn = () => !!S;

export function sensesStart(tabId) {
  sensesStop();
  S = { tabId, t0: Date.now(), events: [], read: 0, last: {}, waiters: new Set(), transcribed: 0, failed: 0, reflex: null };
  S.poll = setInterval(pollPage, 1000);
  pollPage();
}

export function sensesStop() {
  if (!S) return;
  clearInterval(S.poll);
  for (const w of S.waiters) w(null);
  S = null;
}

function push(kind, text, at = Date.now(), extra = {}) {
  if (!S || !text) return;
  S.events.push({ at, kind, text: String(text).slice(0, 400), ...extra });
  if (S.events.length > MAX_EVENTS) { const cut = S.events.length - MAX_EVENTS; S.events.splice(0, cut); S.read = Math.max(0, S.read - cut); }
  for (const w of S.waiters) w({ kind, text });
}

const LABEL = { parole: 'worker.sensesSpeech', son: 'worker.sensesSound', ecran: 'worker.sensesScreen', soustitre: 'worker.sensesSubtitle', page: 'worker.sensesPage', video: 'worker.sensesVideoLabel', oreille: 'worker.sensesEar', note: 'worker.sensesNote', reflexe: 'worker.sensesReflex' };
const stamp = (at) => `+${((at - S.t0) / 1000).toFixed(1)} s`;
const line = (e) => t('worker.sensesLine', { at: stamp(e.at), label: LABEL[e.kind] ? t(LABEL[e.kind]) : e.kind, text: e.kind === 'parole' || e.kind === 'soustitre' ? t('worker.quoted', { name: e.text }) : e.text });

// New lines since the last call (or all of them with all). Empty text: nothing new.
export function sensesRead({ all = false, max = 40 } = {}) {
  if (!S) return '';
  const from = all ? 0 : S.read;
  const fresh = S.events.slice(from).sort((a, b) => a.at - b.at);
  S.read = S.events.length;
  if (!fresh.length) return '';
  const shown = fresh.slice(-max);
  const skipped = fresh.length - shown.length;
  return `${t('worker.sensesHeader')}${skipped ? `\n${t('worker.sensesSkipped', { n: skipped })}` : ''}\n${shown.map(line).join('\n')}`;
}


// Wait locally for an event of one of the wanted kinds (zero tokens while
// waiting). Returns the event, or null after maxMs.
export function sensesWait(kinds, maxMs, signal) {
  if (!S) return Promise.resolve(null);
  return new Promise((resolve) => {
    const done = (v) => { clearTimeout(timer); S?.waiters.delete(check); resolve(v); };
    const check = (ev) => { if (ev === null || kinds.includes('tout') || kinds.includes(ev.kind)) done(ev); };
    const timer = setTimeout(() => done(null), maxMs);
    signal?.addEventListener('abort', () => done(null), { once: true });
    S.waiters.add(check);
  });
}

// --- messages from the offscreen document ------------------------------------------
let reflexFn = null;
export const onReflex = (fn) => { reflexFn = fn; };
export async function fromOffscreen(m) {
  if (m.cmd === 'reflex-hit' || m.cmd === 'reflex-end') return (await reflexFn?.(m)) ?? { ok: true };
  if (!S) return { ok: false };
  if (m.cmd === 'senses-event') { push(m.kind, m.text, m.at); return { ok: true }; }
  if (m.cmd === 'senses-segment') {
    const s = await getSettings();
    const r = await transcribe(s, { audio: m.audio, mime: m.mime }).catch((e) => ({ ok: false, message: e.message }));
    if (r.ok && r.text.trim()) { S.transcribed++; push('parole', r.text.trim(), m.t0, { via: 'nuage' }); }
    else { S.failed++; push('son', t('worker.sensesNotTranscribed', { s: ((m.t1 - m.t0) / 1000).toFixed(1), error: r.ok ? '' : ` (${r.message})` }), m.t0); }
    return { ok: true };
  }
  return { ok: false };
}
export const noteReflex = (text) => push('reflexe', text);

// --- generic page reading, every second --------------------------------------------
// Main video player (the largest visible one), active subtitles of its tracks,
// subtitle text displayed by the site (elements whose class mentions
// caption/subtitle), announced regions (aria-live, status, log, alert, timer).
function pageSense() {
  const area = (el) => { const b = el.getBoundingClientRect(); return b.width * b.height; };
  const vids = [...document.querySelectorAll('video')].filter((v) => area(v) > 6400).sort((a, b) => area(b) - area(a));
  const v = vids[0];
  let video = null;
  const cues = [];
  if (v) {
    video = { t: Math.round(v.currentTime), d: Number.isFinite(v.duration) ? Math.round(v.duration) : null, paused: v.paused, ended: v.ended, muted: v.muted, rate: v.playbackRate };
    for (const tr of v.textTracks ?? []) {
      if (tr.mode === 'disabled') continue;
      for (const c of tr.activeCues ?? []) if (c.text) cues.push(c.text.replace(/<[^>]+>/g, '').trim());
    }
  }
  const visible = (el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && b.bottom > 0 && b.top < innerHeight; };
  const shown = [...document.querySelectorAll('[class*="caption" i], [class*="subtitle" i], [class*="sous-titre" i]')]
    .filter((el) => visible(el) && !el.querySelector('[class*="caption" i], [class*="subtitle" i]'))
    .map((el) => el.innerText?.trim()).filter((t) => t && t.length < 300).slice(0, 4);
  const live = [...document.querySelectorAll('[aria-live]:not([aria-live="off"]), [role="status"], [role="log"], [role="alert"], [role="timer"]')]
    .filter(visible).map((el) => el.innerText?.trim().replace(/\s+/g, ' ').slice(-200)).filter(Boolean).slice(0, 6);
  return { video, cues: [...new Set([...cues, ...shown])], live };
}

const fmt = (s) => (s == null ? '?' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);

async function pollPage() {
  if (!S) return;
  const { tabId, last } = S;
  let r;
  try {
    [{ result: r }] = await scopedExec({ target: { tabId }, func: pageSense });
  } catch { return; }
  if (!r || !S) return;
  const v = r.video;
  if (v) {
    const state = v.ended ? 'worker.mediaEnded' : v.paused ? 'worker.mediaPaused' : 'worker.mediaPlaying';
    const jumped = last.video && Math.abs(v.t - last.video.t) > 3 && !(state === 'worker.mediaPlaying' && v.t > last.video.t && v.t - last.video.t <= 3);
    if (!last.video || state !== last.state || jumped || v.rate !== last.video.rate || v.muted !== last.video.muted) {
      push('video', t('worker.sensesVideo', { state: t(state), at: fmt(v.t), duration: fmt(v.d), rate: v.rate !== 1 ? t('worker.sensesRate', { rate: v.rate }) : '', muted: v.muted ? t('worker.sensesMuted') : '', jump: jumped ? t('worker.sensesJump') : '' }));
    }
    last.state = state;
  }
  last.video = v;
  for (const c of r.cues) if (!last.cues?.includes(c)) push('soustitre', c);
  last.cues = r.cues;
  for (const l of r.live) if (!last.live?.includes(l)) push('page', l);
  last.live = r.live;
}

// --- preview: all the cues of the main video's tracks ------------------------------
function pageCues(noVideo, quoted) {
  const area = (el) => { const b = el.getBoundingClientRect(); return b.width * b.height; };
  const v = [...document.querySelectorAll('video')].filter((x) => area(x) > 6400).sort((a, b) => area(b) - area(a))[0];
  if (!v) return { ok: false, message: noVideo };
  const tracks = [...(v.textTracks ?? [])];
  // A disabled track has no cues: we switch it to "hidden" (nothing
  // is displayed) while reading them.
  for (const tr of tracks) if (tr.mode === 'disabled') tr.mode = 'hidden';
  const out = [];
  for (const tr of tracks) for (const c of tr.cues ?? []) out.push({ s: Math.round(c.startTime), text: c.text.replace(/<[^>]+>/g, '').trim(), kind: tr.kind, label: tr.label });
  return { ok: true, d: Number.isFinite(v.duration) ? Math.round(v.duration) : null, t: Math.round(v.currentTime), tracks: tracks.map((t) => `${t.kind}${t.label ? ` ${quoted.replace('{name}', () => t.label)}` : ''}${t.language ? ` (${t.language})` : ''}`), cues: out };
}

export async function prewatch(tabId) {
  let r;
  try { [{ result: r }] = await scopedExec({ target: { tabId }, func: pageCues, args: [t('worker.prewatchNoVideo'), t('worker.quoted')] }); } catch (e) { return { ok: false, code: 'prewatch_failed', message: t('worker.prewatchFailed', { message: e.message }) }; }
  if (!r?.ok) return { ok: false, code: 'prewatch_no_video', message: r?.message ?? t('worker.prewatchImpossible') };
  if (!r.cues.length) return { ok: true, message: t('worker.prewatchNoCues', { duration: fmt(r.d), at: fmt(r.t), tracks: r.tracks.length ? r.tracks.join(', ') : t('worker.prewatchNoTrack') }) };
  let text = r.cues.map((c) => `[${fmt(c.s)}] ${c.text}`).join('\n');
  if (text.length > 4000) text = `${text.slice(0, 4000)}\n${t('worker.prewatchCut')}`;
  return { ok: true, message: t('worker.prewatchCues', { duration: fmt(r.d), at: fmt(r.t), tracks: r.tracks.join(', '), text }) };
}
