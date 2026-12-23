// Instant voice commands (phase 22, I8).
//
// A short phrase, recognized IN FULL, runs right away, without a model:
// back, forward, reload, scroll down, scroll up, top or bottom of page, new tab,
// "find … in the page", stop. Any other phrase goes to the model, as before.
// No per-site rule: these gestures are the browser's, the same everywhere.
// Reloading a page where you started typing is not instant (the
// draft would be lost): the phrase goes to the model, which will ask.

import * as act from './act.js';
import * as overlay from './overlay.js';
import { pinTarget } from './target.js';
import { injectFiles } from './page-text.js';
import { t } from './i18n.js';
import { scopedExec, inScope, outOfScopeMessage } from './scope.js';

const fold = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[’']/g, ' ').replace(/[.!?,;:«»"]/g, ' ').replace(/\s+/g, ' ').trim();

// Phrasing around the command, removed before recognition.
const POLITE = /^(?:(?:mokal|ok|okay|alors|vas y|allez|hey|s il te plait|stp|please|peux tu|tu peux|could you|can you)\s+)+|(?:\s+(?:s il te plait|stp|please|merci|thanks))+$/g;

const RULES = [
  ['stop', /^(stop|arrete|arrete tout|stoppe|stop everything)$/],
  ['back', /^(retour|retour en arriere|reviens|reviens en arriere|page precedente|go back|back)$/],
  ['forward', /^(avance|page suivante|go forward|forward)$/],
  ['reload', /^(recharge|recharge la page|actualise|actualise la page|rafraichis|rafraichis la page|reload|reload the page|refresh|refresh the page)$/],
  ['down', /^(descends|descend|plus bas|defile|defile vers le bas|scroll down)$/],
  ['up', /^(monte|remonte|plus haut|defile vers le haut|scroll up)$/],
  ['top', /^((va |aller )?(tout )?en haut( de la page)?|haut de (la )?page|top of (the )?page|go to (the )?top)$/],
  ['bottom', /^((va |aller )?(tout )?en bas( de la page)?|bas de (la )?page|bottom of (the )?page|go to (the )?bottom)$/],
  ['newtab', /^((ouvre )?un nouvel onglet|nouvel onglet|(open )?a new tab|new tab)$/],
  // Only Mokal's own, and only when named so: "erase everything" may be about the page's drawings.
  ['annotations', /^(efface|enleve|retire|supprime|clear|erase|remove) (toutes )?((les|tes|the|your|all|all the|all your) )?annotations( de mokal)?$/],
];
const FIND = /^(?:cherche|trouve|recherche|find|search for|look for)\s+(.{1,60}?)\s+(?:dans|sur|on|in)\s+(?:la|cette|the|this)\s+page$/;

// Returns { kind, query? } or null (the phrase goes to the model).
export function match(text) {
  const t = fold(text).replace(POLITE, '').trim();
  if (!t || t.length > 80) return null;
  for (const [kind, re] of RULES) if (re.test(t)) return { kind };
  const f = FIND.exec(t);
  return f ? { kind: 'find', query: f[1].replace(/^(le mot|le texte|the word)\s+/, '') } : null;
}

const SAID = {
  back: 'worker.instantBack', forward: 'worker.instantForward', reload: 'worker.instantReload',
  down: 'worker.instantDown', up: 'worker.instantUp', top: 'worker.instantTop', bottom: 'worker.instantBottom',
  newtab: 'worker.instantNewTab', stop: 'worker.instantStop',
};

// Runs the command on the displayed tab of the window. Returns { ok, message, ms }
// or { ok: false, toModel: true } when the phrase must go to the model after all.
export async function run(cmd, { windowId, stopTask }) {
  const t0 = performance.now();
  const done = (message) => ({ ok: true, instant: true, kind: cmd.kind, message: t('worker.instantDone', { message }), ms: Math.round(performance.now() - t0) });
  if (cmd.kind === 'stop') { stopTask?.('voix'); return done(t(SAID.stop)); }
  if (cmd.kind === 'newtab') { await chrome.tabs.create({ windowId }); return done(t(SAID.newtab)); }
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  if (!tab || !/^https?:/.test(tab.url ?? '')) return { ok: false, toModel: true };
  if (!(await inScope(tab))) return { ok: false, code: 'out_of_scope', message: outOfScopeMessage() };
  try {
    if (cmd.kind === 'annotations') {
      const { count } = await overlay.clearAnnotations(tab.id);
      return count ? done(t('worker.instantAnnotations', { n: count })) : { ok: false, toModel: true };
    }
    if (cmd.kind === 'back') { await chrome.tabs.goBack(tab.id); return done(t(SAID.back)); }
    if (cmd.kind === 'forward') { await chrome.tabs.goForward(tab.id); return done(t(SAID.forward)); }
    if (cmd.kind === 'reload') {
      // A field modified by the person: no instant command (draft lost otherwise).
      const [{ result: draft } = {}] = await scopedExec({ target: { tabId: tab.id }, func: () =>
        [...document.querySelectorAll('input,textarea')].some((el) => !['checkbox', 'radio', 'button', 'submit', 'hidden'].includes(el.type) && el.value !== el.defaultValue)
        || [...document.querySelectorAll('[contenteditable="true"],[contenteditable=""]')].some((el) => el.textContent.trim().length > 0 && el === document.activeElement) });
      if (draft) return { ok: false, toModel: true };
      await chrome.tabs.reload(tab.id);
      return done(t(SAID.reload));
    }
    const target = pinTarget(tab);
    if (['down', 'up', 'top', 'bottom'].includes(cmd.kind)) {
      const res = await act.scroll(target, cmd.kind);
      return res?.ok ? done(t(SAID[cmd.kind])) : { ok: false, message: res?.message ?? t('worker.instantScrollFailed') };
    }
    if (cmd.kind === 'find') {
      const r = await overlay.effect(tab.id, 0, 'find', [cmd.query], null, 1500);
      if (!r?.ok) return { ok: false, message: t('worker.instantFindFailed') };
      return done(r.count ? t('worker.instantFound', { query: cmd.query, count: r.count }) : t('worker.instantNotFound', { query: cmd.query }));
    }
  } catch (e) {
    return { ok: false, message: t('worker.instantFailed', { message: e.message }) };
  }
  return { ok: false, toModel: true };
}

// --- Live gestures (Dec 22 2026) ----------------------------------------------
// The voice asks for one of these by name (mokal_quick): no model, 0.2 s instead of a turn of
// the brain. Only gestures that undo themselves with the opposite one. Any doubt (several
// videos, none, Guide, a page held back, a refusal of Chrome) goes to the brain: toModel.
export const GESTURES = Object.freeze(['scroll_down', 'scroll_up', 'scroll_top', 'scroll_bottom', 'media_play', 'media_pause', 'media_mute', 'media_unmute']);
const GESTURE_SAID = {
  scroll_down: 'worker.gestureDown', scroll_up: 'worker.gestureUp', scroll_top: 'worker.gestureTop', scroll_bottom: 'worker.gestureBottom',
  media_play: 'worker.gesturePlay', media_pause: 'worker.gesturePause', media_mute: 'worker.gestureMute', media_unmute: 'worker.gestureUnmute',
};
const GESTURE_ALREADY = {
  scroll_down: 'worker.gestureAtBottom', scroll_bottom: 'worker.gestureAtBottom', scroll_up: 'worker.gestureAtTop', scroll_top: 'worker.gestureAtTop',
  media_play: 'worker.gestureAlreadyPlaying', media_pause: 'worker.gestureAlreadyPaused', media_mute: 'worker.gestureAlreadyMuted', media_unmute: 'worker.gestureAlreadyUnmuted',
};

// Which video "the video" is, or null if it takes someone who understands the request.
// The one that plays (with sound first), otherwise the only one in view, otherwise the only
// one of the page. all: { playing, muted, shown, inView } of every frame.
export function pickMedia(all, op) {
  const only = (list) => (list.length === 1 ? list[0] : null);
  const playing = all.filter((m) => m.playing);
  if (playing.length && op !== 'play') return only(playing.filter((m) => !m.muted)) ?? only(playing);
  if (playing.length > 1) return null;
  const inView = all.filter((m) => m.inView);
  return inView.length ? only(inView) : only(all.filter((m) => m.shown));
}
const alreadySo = (m, op) => ({ play: m.playing, pause: !m.playing, mute: m.muted, unmute: !m.muted })[op];

// windowId: the Live session's window. held(tab): true if the page is held back (sensitive).
// Returns { ok: true, message }, { ok: false, code, message } or { ok: false, toModel: true }.
export async function gesture(action, { windowId, mode, held }) {
  const toModel = { ok: false, toModel: true };
  const [tab] = await chrome.tabs.query({ active: true, windowId: windowId ?? undefined }).catch(() => []);
  if (!tab || !/^https?:/.test(tab.url ?? '')) return toModel;
  if (!(await inScope(tab))) return { ok: false, code: 'out_of_scope', message: outOfScopeMessage() };
  const [kind, op] = action.split('_');
  if (kind === 'media' && mode === 'guide') return toModel;
  if (await held(tab)) return toModel;
  const target = pinTarget(tab);
  const said = (already) => ({ ok: true, message: t((already ? GESTURE_ALREADY : GESTURE_SAID)[action]) });
  try {
    if (kind === 'scroll') {
      const res = await act.scroll(target, op);
      if (res?.ok) return said(false);
      return res?.code === 'scroll_failed' && res.room > 4 ? said(true) : toModel;
    }
    if (!(await act.guard(target)).ok) return toModel; // hidden tab, human verification
    await injectFiles({ tabId: tab.id, allFrames: true }, ['lib/page-actions.js']);
    const frames = await scopedExec({ target: { tabId: tab.id, allFrames: true }, func: () => globalThis.__mokal?.mediaFacts() ?? [] });
    const m = pickMedia(frames.flatMap((f) => (f.result ?? []).map((x) => ({ ...x, frameId: f.frameId }))), op);
    if (!m) return toModel;
    if (alreadySo(m, op)) return said(true);
    const [r] = await scopedExec({ target: { tabId: tab.id, frameIds: [m.frameId] }, func: (i, o) => globalThis.__mokal.mediaGesture(i, o), args: [m.i, op] });
    return r?.result?.ok ? said(false) : toModel;
  } catch {
    return toModel; // a page or a frame closed to scripts: the task will say so
  }
}
