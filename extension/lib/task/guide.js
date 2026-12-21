// Guide: step-by-step card attached to the step's element (phase 15).

import * as overlay from '../overlay.js';
import { dispatch } from './core.js';
import { locate } from './locate.js';
import { t } from '../i18n.js';

// Step-by-step card: Mokal shows the element and waits for the person to have done it.
// Dec 20 2026: the card has no Previous / Next any more (once the person has clicked, the
// page has moved on): it moves forward when Mokal sees the step done on the element, and
// shows a single "Done" button only when it lost the element. No timeout.
let guideWait = null; // { id, r, resolve, index, token }
const GUIDE_DONE_MS = 600; // "✓ Done" stays visible before the next step

function guideModel(r, i, extra = {}) {
  const g = r.guideList[i];
  return { id: guideWait?.id ?? null, k: i + 1, total: r.guideList.length, consigne: g.label || g.name, nom: g.name, canBack: i > 0, last: i === r.guideList.length - 1, perdu: !!g.lost, auto: !g.lost, ...extra };
}

async function showGuideStep(r, i) {
  const g = r.guideList[i];
  // Token of THIS display: only a "done" signal carrying it moves forward
  // (not a message from a previous step, nor from another frame).
  const token = crypto.randomUUID();
  if (guideWait?.r === r) guideWait.token = token;
  // The instruction is in the card attached to the element: no duplicate label.
  const res = await overlay.effect(r.target.tabId, g.frameId, 'drawKept', [g.keep, 'highlight', '', { spot: true, sticky: true, watch: token }], null, 1500);
  g.lost = !res?.ok;
  overlay.effect(r.target.tabId, 0, 'capsule', [{ title: 'Guide', text: t('task.guideStepOf', { k: i + 1, total: r.guideList.length }), progress: (i + 1) / r.guideList.length }]);
  return res;
}

export async function doStep(r, cmd) {
  const loc = await locate(r, cmd);
  if (!loc) return null;
  if (loc.error) return loc.error;
  const f = loc.seen.facts;
  // The element is kept in the page (weak reference): "Previous" finds
  // it again even after a new read that changed the numbers.
  const kept = await overlay.effect(r.target.tabId, loc.where.frameId, 'keep', [], loc.where.n, 1500);
  if (!kept?.id) return { ok: false, code: 'overlay_unavailable', message: t('task.cannotShow', { n: cmd.n }) };
  r.guideList ??= [];
  r.guideList.push({ keep: kept.id, frameId: loc.where.frameId, label: cmd.label, name: f.name || f.role });
  const i = r.guideList.length - 1;
  const t0 = performance.now();
  const answer = await new Promise((resolve) => {
    guideWait = { id: crypto.randomUUID(), r, resolve, index: i };
    showGuideStep(r, i).then((res) => {
      if (guideWait?.r !== r) return;
      if (!res?.ok) { guideWait = null; resolve({ error: res ?? { ok: false, code: 'overlay_unavailable', message: t('task.overlayNoAnswer') } }); return; }
      dispatch({ type: 'guide.set', guide: guideModel(r, i) });
    });
  });
  r.waited += performance.now() - t0;
  guideWait = null;
  dispatch({ type: 'guide.set', guide: null });
  overlay.effect(r.target.tabId, 0, 'unstick', [], null, 800);
  for (const fr of new Set(r.guideList.map((g) => g.frameId))) if (fr) overlay.effect(r.target.tabId, fr, 'unstick', [], null, 800);
  if (answer.error) { r.guideList.pop(); return answer.error; }
  if (answer.stopped) return null;
  const how = answer.via === 'auto' ? t('task.guideHowAuto') : t('task.guideHowButton');
  return { ok: true, etape: i + 1, auto: answer.via === 'auto', message: t('task.guideStepDone', { k: i + 1, label: cmd.label, how }) };
}

// Reply from the card (page or Discussion). dir: 'prev' | 'next'.
export async function answerGuide(id, dir, via = 'bouton') {
  const w = guideWait;
  if (!w || w.id !== id) return { ok: false, code: 'step_stale', message: t('task.stepStale') };
  const r = w.r;
  if (dir === 'prev' && w.index === 0) return { ok: false, code: 'first_step', message: t('task.firstStep') };
  w.token = null; // the current display no longer waits for a signal
  if (dir === 'prev') {
    w.index -= 1;
  } else if (w.index < r.guideList.length - 1) {
    w.index += 1;
  } else {
    w.resolve({ next: true, via });
    return { ok: true };
  }
  await showGuideStep(r, w.index);
  if (guideWait === w) dispatch({ type: 'guide.set', guide: guideModel(r, w.index) });
  return { ok: true };
}

// The person did the step on the highlighted element (lib/page-overlay.js): like
// "Done, next", after "✓ Done" is visible for a moment. A single pass per
// display: the token is consumed, and a click on "Fait, suivant" during
// the "✓ Done" moment does not skip two steps.
export function guideDone(token, { frameId, via } = {}) {
  const w = guideWait;
  if (!w || !token || w.token !== token) return { ok: false, code: 'step_stale' };
  const g = w.r.guideList[w.index];
  if (!g || g.frameId !== frameId) return { ok: false, code: 'unexpected_frame' };
  w.token = null;
  const index = w.index;
  dispatch({ type: 'guide.set', guide: guideModel(w.r, index, { fait: true, via }) });
  setTimeout(() => {
    if (guideWait !== w || w.index !== index || w.token !== null) return;
    answerGuide(w.id, 'next', 'auto');
  }, GUIDE_DONE_MS);
  return { ok: true };
}

// Stopping task r: the pending step ends (with no reply).
export function stopGuideFor(r) {
  if (guideWait?.r === r) guideWait.resolve({ stopped: true });
}

// Is task r waiting for a Guide step to be done?
export const guiding = (r) => guideWait?.r === r;
