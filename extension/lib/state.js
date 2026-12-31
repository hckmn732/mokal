// Mokal's state: a single object, modified only by reduce(). Pure, tested on its own.
// The worker saves it to chrome.storage.session on every event: if it dies,
// the state survives, and a task found "running" on restart becomes
// "interrupted" (never resumed silently, never shown as running).

import { t, getLang, SPEECH_LOCALE } from './i18n.js';
import { brainName } from './brand.js';

// Two ways of working (Dec 20 2026): Drive acts with real gestures, Guide shows the steps.
export const MODES = ['guide', 'drive'];
export const MODE_LABELS = { guide: 'Guide', drive: 'Drive' };
export const modeLabel = (m) => MODE_LABELS[m] ?? String(m ?? '?');
// Labels follow the interface language: getters, read at the time of use.
export const STATUS_LABELS = {
  get en_cours() { return t('panel.statusRunning'); },
  get en_pause() { return t('panel.statusPaused'); },
  get terminee() { return t('panel.statusCompleted'); },
  get arretee() { return t('panel.statusStopped'); },
  get interrompue() { return t('panel.statusInterrupted'); },
  get echec() { return t('panel.statusFailed'); },
};
export const HISTORY_MAX = 200;

// Task clocks, in cumulative milliseconds:
// observe (read, look), send (until the model's first byte),
// think (waiting on the model stream), act (the steps), verify (phase 4).
export const CLOCKS = ['observer', 'envoyer', 'penser', 'agir', 'verifier'];
export const CLOCK_LABELS = {
  get observer() { return t('panel.clockObserve'); },
  get envoyer() { return t('panel.send'); },
  get penser() { return t('panel.clockThink'); },
  get agir() { return t('panel.clockAct'); },
  get verifier() { return t('panel.clockVerify'); },
};
const zeroClocks = () => Object.fromEntries(CLOCKS.map((c) => [c, 0]));

// convs: the discussion of each tab (lot 3), { [tabId]: conv }; several tabs may follow the same one.
// from: the discussion of the tab this one was opened from (its summary is there if needed).
export const initialState = () => ({ mode: 'drive', task: null, history: [], convs: {}, from: {} });
export const isActive = (task) => !!task && (task.status === 'en_cours' || task.status === 'en_pause');

const lastLineIndex = (steps) => {
  for (let i = steps.length - 1; i >= 0; i--) if (steps[i].kind === 'line') return i;
  return -1;
};

const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
function sitesOf(task, lines) {
  const out = new Set();
  const first = hostOf(task.target?.origin ?? '');
  if (first) out.add(first);
  for (const s of lines) {
    const m = /^open\s+"(.*)"$/.exec(s.line ?? '');
    if (m && s.result?.ok) { const h = hostOf(m[1]); if (h) out.add(h); }
  }
  return [...out].slice(0, 12);
}

function summary(task) {
  const lines = task.steps.filter((s) => s.kind === 'line');
  // What Mokal told the person ("say" commands): kept in the history
  // so the Discussion tab can show past answers again.
  const says = lines.filter((s) => s.result?.say).map((s) => s.result.message).filter(Boolean);
  return {
    id: task.id,
    conv: task.conv ?? null,
    request: task.request,
    source: task.source ?? 'panneau',
    mode: task.mode,
    status: task.status,
    outcome: task.outcome,
    startedAt: task.startedAt,
    durationMs: task.endedAt - task.startedAt,
    brain: task.brain ?? null,
    clocks: task.clocks ?? null,
    steps: lines.map((s) => ({ line: s.line, ms: s.endedAt ? s.endedAt - s.startedAt : null, ok: s.result?.ok ?? null, ...(s.result?.ok === false && s.result.message ? { why: String(s.result.message).slice(0, 240) } : {}) })),
    says,
    // For the history and the result card: the start page, the sites
    // opened during the task (successful "open" lines) and usage.
    page: task.target ? { origin: task.target.origin ?? '', title: task.target.title ?? '' } : null,
    sites: sitesOf(task, lines),
    usage: task.usage?.tours ? task.usage : null,
    // Quoted passages (phase 15), for the result card's sources.
    cites: lines.map((x) => x.result?.cite).filter(Boolean),
    images: task.images ?? null,
    waits: task.waits ?? null,
    ...(task.skills ? { skills: task.skills } : {}),
  };
}

export function reduce(s, e) {
  const task = s.task;
  switch (e.type) {
    case 'mode.set': {
      if (!MODES.includes(e.mode) || e.mode === s.mode) return s;
      if (!isActive(task)) return { ...s, mode: e.mode };
      // Changing mode interrupts nothing: the task goes on, the following lines follow the new mode.
      return { ...s, mode: e.mode, task: { ...task, mode: e.mode, steps: [...task.steps, { kind: 'mode', mode: e.mode, at: e.at }] } };
    }
    case 'history.clear':
      return s.history.length ? { ...s, history: [] } : s;
    // Lot 6: a note proposed by the brain, until you answer (lib/task/memo.js).
    case 'memo.propose':
      return { ...s, memo: e.memo };
    case 'memo.clear':
      return s.memo && (!e.id || s.memo.id === e.id) ? { ...s, memo: null } : s;
    // The task carries on in another tab (link opened in a new tab, tab open, tab switch).
    case 'task.retarget': {
      if (!s.task?.target || e.tabId == null) return s;
      return { ...s, task: { ...s.task, target: { ...s.task.target, tabId: e.tabId, windowId: e.windowId ?? s.task.target.windowId, ...(e.title != null ? { title: e.title } : {}) } } };
    }
    // Lot 5B: attachments changed (added, removed, erased): the panel and the bar re-read them.
    case 'attach.rev': return { ...s, attachRev: (s.attachRev ?? 0) + 1 };
    // One discussion per tab (lot 3): requests in the same tab follow one another (same
    // conversation with the brain). conv null: the tab starts afresh (new discussion, tab
    // closed). The other tabs that follow a discussion keep it, whether the task opened them or
    // you resumed it there (Dec 22 2026: a request in one took the chat away from the other).
    case 'conv.set': {
      if (e.tabId == null) return s;
      const key = String(e.tabId);
      if ((s.convs?.[key] ?? null) === (e.conv ?? null) && (e.conv || !s.from?.[key])) return s;
      const { [key]: _conv, ...convs } = s.convs ?? {};
      if (e.conv) return { ...s, convs: { ...convs, [key]: e.conv } };
      const { [key]: _from, ...from } = s.from ?? {};
      return { ...s, convs, from };
    }
    // A tab opened from another one: which discussion it comes from.
    case 'conv.from': {
      if (e.tabId == null || !e.conv || s.convs?.[e.tabId]) return s;
      return { ...s, from: { ...(s.from ?? {}), [e.tabId]: e.conv } };
    }
    // Chrome gave a tab another number (put to sleep to save memory): its discussion follows.
    // conv, from: given when the state has already forgotten the old number (core.js).
    case 'conv.move': {
      const move = (map, kept) => {
        const { [e.tabId]: had, ...rest } = map ?? {};
        const v = had ?? kept;
        return v ? { ...rest, [e.to]: v } : rest;
      };
      return { ...s, convs: move(s.convs, e.conv), from: move(s.from, e.from) };
    }
    case 'task.start': {
      if (isActive(task)) return s; // only one task at a time
      return {
        ...s,
        task: {
          id: e.id, request: e.request, mode: e.mode ?? s.mode, target: e.target, brain: e.brain ?? null, source: e.source ?? 'panneau', conv: e.conv ?? null, routine: e.routine ?? null,
          status: 'en_cours', pause: null, steps: [], startedAt: e.at, endedAt: null, outcome: null,
          clocks: zeroClocks(),
          usage: { tours: 0, entree: 0, cacheLu: 0, cacheEcrit: 0, sortie: 0 },
        },
      };
    }
    // Model tokens (measurement, bench phase): counted while the task is alive.
    case 'usage.add': {
      if (!isActive(task)) return s;
      const u = { ...(task.usage ?? { tours: 0, entree: 0, cacheLu: 0, cacheEcrit: 0, sortie: 0 }) };
      u.tours += e.tour ?? 0;
      // images: estimated tokens of the images sent (≈ width × height ÷ 750), included in the input.
      for (const k of ['entree', 'cacheLu', 'cacheEcrit', 'sortie', 'images']) u[k] = (u[k] ?? 0) + (e[k] ?? 0);
      if (e.sortie) u.enCours = 0; // the turn's real output replaces the estimate
      // mix: where this turn's input went (input-mix.js), added up over the task.
      if (e.mix) u.mix = Object.fromEntries(Object.entries(e.mix).map(([k, v]) => [k, (u.mix?.[k] ?? 0) + v]));
      return { ...s, task: { ...task, usage: u } };
    }
    // Output of the current turn, estimated during the stream (text received / 3.5), live.
    // Page images sent to the brain (phase 25): size, kind, preparation.
    case 'image.add': {
      if (!isActive(task)) return s;
      const imgs = [...(task.images ?? []), { kind: e.kind, w: e.w, h: e.h, page: e.page, tokens: e.tokens ?? 0, prepMs: e.prepMs ?? null, via: e.via, taille: e.taille, ms: e.ms ?? null, repli: e.repli ?? null }].slice(-60);
      // Separate totals: the list keeps only the last 60 images.
      const sent = e.kind === 'same' ? 0 : 1;
      return { ...s, task: { ...task, images: imgs, imagesSent: (task.imagesSent ?? 0) + sent, imagesTokens: (task.imagesTokens ?? 0) + (sent ? e.tokens ?? 0 : 0), imagesAll: (task.imagesAll ?? 0) + 1 } };
    }
    // Waits of the Observe clock, by kind (overlay, stream, slow capture, page…).
    case 'wait.add': {
      if (!isActive(task) || !(e.ms >= 0)) return s;
      const w = { ...(task.waits ?? {}) };
      const o = w[e.what] ?? { n: 0, ms: 0 };
      w[e.what] = { n: o.n + 1, ms: o.ms + Math.round(e.ms) };
      return { ...s, task: { ...task, waits: w } };
    }
    case 'usage.live': {
      if (!isActive(task)) return s;
      const u = { ...(task.usage ?? { tours: 0, entree: 0, cacheLu: 0, cacheEcrit: 0, sortie: 0 }) };
      u.enCours = Math.max(0, Math.round(e.sortie ?? 0));
      return { ...s, task: { ...task, usage: u } };
    }
    case 'clock.add': {
      if (!isActive(task) || !CLOCKS.includes(e.clock) || !(e.ms >= 0)) return s;
      const clocks = { ...(task.clocks ?? zeroClocks()) };
      clocks[e.clock] = Math.round((clocks[e.clock] + e.ms) * 10) / 10;
      return { ...s, task: { ...task, clocks } };
    }
    case 'turn.start': {
      if (!isActive(task)) return s;
      return { ...s, task: { ...task, steps: [...task.steps, { kind: 'turn', n: e.n, at: e.at }] } };
    }
    // End of a turn (log): delay before the first line, output tokens, raw text if a line was
    // not understood. Kept on the turn's marker.
    case 'turn.info': {
      if (!task?.steps) return s;
      const i = task.steps.findLastIndex((st) => st.kind === 'turn');
      if (i < 0) return s;
      const steps = [...task.steps];
      steps[i] = { ...steps[i], firstMs: e.firstMs, sortie: e.sortie, ...(e.raw ? { raw: e.raw } : {}),
        ...(e.net?.ms != null ? { net: { bytes: e.net.bytes, ms: e.net.ms, onlyNew: e.net.onlyNew, again: e.net.again } } : {}) };
      return { ...s, task: { ...task, steps } };
    }
    // Anticipation (Dec 21 2026): what was prepared before you submitted, and whether it served.
    case 'task.anticipated': {
      if (!isActive(task)) return s;
      return { ...s, task: { ...task, anticipated: { ...(task.anticipated ?? {}), ...(e.read !== undefined ? { read: e.read } : {}), ...(e.think !== undefined ? { think: e.think } : {}), ...(e.droppedTokens !== undefined ? { droppedTokens: e.droppedTokens } : {}) } } };
    }
    // Skills used by this request (lib/skills.js), each once; off: called by name, but switched off.
    case 'task.skills': {
      if (!isActive(task)) return s;
      const known = task.skills ?? [];
      const all = [...known, ...e.used, ...(e.off ?? []).map((name) => ({ name, group: null, why: 'off' }))];
      return { ...s, task: { ...task, skills: all.filter((x, i) => all.findIndex((y) => y.name === x.name && y.group === x.group) === i) } };
    }
    case 'task.note': {
      if (!isActive(task)) return s;
      return { ...s, task: { ...task, notes: [...(task.notes ?? []), { code: e.code, message: e.message }] } };
    }
    case 'step.start': {
      if (task?.status !== 'en_cours') return s;
      return { ...s, task: { ...task, steps: [...task.steps, { kind: 'line', line: e.line, startedAt: e.at, endedAt: null, result: null }] } };
    }
    case 'step.end': {
      if (!isActive(task)) return s;
      const i = lastLineIndex(task.steps);
      if (i < 0 || task.steps[i].endedAt) return s;
      const steps = task.steps.slice();
      steps[i] = { ...steps[i], endedAt: e.at, result: e.result };
      return { ...s, task: { ...task, steps } };
    }
    case 'task.pause': {
      if (task?.status !== 'en_cours') return s;
      const pause = { code: e.code, message: e.message, at: e.at };
      if (e.origin) pause.origin = e.origin;
      return { ...s, task: { ...task, status: 'en_pause', pause } };
    }
    // Countdown confirmation (gate, phase 4). The countdown lives in the
    // worker; the state gives the deadline, or that it is paused (panel hover).
    case 'confirm.ask': {
      if (!isActive(task)) return s;
      return { ...s, task: { ...task, confirm: e.confirm } };
    }
    case 'confirm.hold': {
      if (!task?.confirm || task.confirm.id !== e.id) return s;
      return { ...s, task: { ...task, confirm: { ...task.confirm, held: e.held, deadline: e.deadline, remainingMs: e.remainingMs } } };
    }
    case 'confirm.end': {
      if (!task?.confirm || task.confirm.id !== e.id) return s;
      return { ...s, task: { ...task, confirm: null } };
    }
    // Step-by-step card (phase 15): the step shown, waiting for the person.
    case 'guide.set': {
      if (!isActive(task)) return s;
      return { ...s, task: { ...task, guide: e.guide ?? null } };
    }
    case 'task.resume': {
      if (task?.status !== 'en_pause') return s;
      return { ...s, task: { ...task, status: 'en_cours', pause: null } };
    }
    // Phase 22: on-demand view switched on ({ until }) or off (null).
    case 'vision.set': {
      if (!isActive(task)) return s;
      return { ...s, task: { ...task, vision: e.vision ?? null } };
    }
    case 'task.end': {
      if (!isActive(task)) return s;
      const steps = task.steps.slice();
      const i = lastLineIndex(steps);
      if (i >= 0 && !steps[i].endedAt) {
        steps[i] = { ...steps[i], endedAt: e.at, result: { ok: false, code: e.code, message: e.message } };
      }
      const ended = {
        ...task, steps, status: e.status, pause: null, confirm: null, guide: null, vision: null, endedAt: e.at,
        outcome: { code: e.code, message: e.message, via: e.via ?? null },
      };
      return { ...s, task: ended, history: [summary(ended), ...s.history].slice(0, HISTORY_MAX) };
    }
    default:
      return s;
  }
}

// On worker startup: a still-active task no longer has anyone to run it.
export function onBoot(s, at) {
  if (!isActive(s.task)) return s;
  return reduce(s, {
    type: 'task.end', status: 'interrompue', code: 'mokal_restarted', at,
    message: t('panel.restartedDuringTask'),
  });
}

// What the voice says about itself (voice.js): only what the microphone and
// speech synthesis have proven (samples received, start/end events).
const VOICE_LINES = {
  ouverture: 'panel.voiceOpening',
  ecoute: 'panel.voiceListening',
  sans_son: 'panel.voiceNoSound',
  transcription: 'panel.voiceTranscribing',
};

// The panel's status line. It only says what is true: "Listening"
// only if the microphone delivers sound, "Je parle" only during synthesis.
// What Mokal is doing, in words, for the status line (never the raw command).
const STEP_WORDS = { observe: 'panel.doObserve', click: 'panel.doClick', type: 'panel.doType', fill: 'panel.doFill', press: 'panel.doPress', scroll: 'panel.doScroll', wait: 'panel.doWait', open: 'panel.doOpen', back: 'panel.doBack', forward: 'panel.doForward', say: 'panel.doSay', cite: 'panel.doCite', extract: 'panel.doExtract', step: 'panel.doStep', highlight: 'panel.doShow', circle: 'panel.doShow', point: 'panel.doShow', undo: 'panel.doUndo', done: 'panel.doDone', help: 'panel.doHelp' };
export function statusLine(s, voice = null, now = null) {
  const mode = MODE_LABELS[s.mode];
  const task = s.task;
  if (voice && VOICE_LINES[voice.status]) return t('panel.statusVoice', { voice: t(VOICE_LINES[voice.status]), mode });
  if (voice?.speaking && !(task?.status === 'en_cours' || task?.status === 'en_pause')) return t('panel.statusSpeaking', { mode });
  if (task?.status === 'en_pause') return t('panel.statusPausedLine', { message: task.pause?.message ?? '' }).trim();
  // Short status line: the details are in the card just below.
  if (task?.status === 'en_cours' && task.confirm) return t('panel.statusConfirm');
  if (task?.status === 'en_cours' && task.guide) return t('panel.statusGuide', { k: task.guide.k });
  if (task?.status === 'en_cours') {
    const i = lastLineIndex(task.steps);
    const step = i >= 0 ? task.steps[i] : null;
    // "Claude réfléchit…" (Dec 21 2026): the brain's short name, not the service's full label.
    const who = brainName(task.brain);
    const waiting = who ? t('panel.doWaitBrain', { label: who }) : t('panel.doThink');
    const what = step && !step.endedAt ? t(STEP_WORDS[String(step.line).split(/\s+/)[0]] ?? 'panel.doAct') : waiting;
    // Phase 22: on-demand view switched on, the state says so (with the time left).
    const left = task.vision?.until ? Math.max(0, Math.ceil((task.vision.until - (now ?? Date.now())) / 1000)) : 0;
    if (task.vision?.continue) return t('panel.statusVisionContinue', { what });
    if (left > 0) return t('panel.statusVisionLeft', { left, what });
    return t('panel.statusRunningLine', { what });
  }
  return t('panel.statusReady', { mode });
}

// Counter shown under the task: "↑ 12 345 · ↓ 812 tokens"; "≈" while an
// output is estimated (stream in progress). live: the task is still running.
// Gauge of the current task (phase 25): separate figures for display.
export function tokenGauge(u, live = false) {
  if (!u) return null;
  const inTok = (u.entree ?? 0) + (u.cacheLu ?? 0) + (u.cacheEcrit ?? 0);
  const est = live ? (u.enCours ?? 0) : 0;
  return { entree: inTok, sortie: (u.sortie ?? 0) + est, estime: est > 0, images: u.images ?? 0, cacheLu: u.cacheLu ?? 0, tours: u.tours ?? 0 };
}

// Numbers follow the interface language.
const loc = () => SPEECH_LOCALE[getLang()] ?? 'fr-FR';
export const tokens = (x) => Math.round(x).toLocaleString(loc());

// "4 turns · input 12,345 tokens (cache read 9,000, written 2,000) · output 812"
export function usageLine(u) {
  if (!u || !u.tours) return '';
  const n = tokens;
  return t('panel.usageLine', {
    tours: u.tours, input: n(u.entree + u.cacheLu + u.cacheEcrit), cacheRead: n(u.cacheLu), cacheWritten: n(u.cacheEcrit),
    images: u.images ? n(u.images) : null, output: n(u.sortie),
  });
}
