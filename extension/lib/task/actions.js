// Actions in the page: click, typing, keys, filling, quoting, extraction,
// videos, hover, shapes, and coordinate-based actions.

import * as overlay from '../overlay.js';
import { noteTypedSecret } from '../redact.js';
import * as act from '../act.js';
import { MODE_LABELS } from '../state.js';
import { classify } from '../gate.js';
import { clip } from '../util.js';
import { observe, getLastObservation } from '../observe.js';
import { neutralize } from '../prompt.js';
import { available as driveAvailable } from '../drive.js';
import { hasDriveConsent } from '../settings.js';
import { state, ACTING } from './core.js';
import { askConfirm } from './confirm.js';
import { locate } from './locate.js';
import { remember } from './undo.js';
import { getImageSpace, showReading, secretKinds, getCloseup, dropCloseup, checkShot, needsCheck, noteFreehand, isFreehand, boardShot, noteAnnotated } from './vision.js';
import { pagePoint } from '../view-map.js';
import { sensitiveOk, seenFirst } from './pause.js';
import { judged } from './judging.js';
import { t } from '../i18n.js';

// Time given to the page to react to a click ("Verify" clock).
export const REACTION_MS = 500;

// Drive possible now? null if so, otherwise the refusal in plain words.
export async function driveRefusal() {
  if (!driveAvailable()) return { ok: false, code: 'drive_missing', message: t('task.driveMissing') };
  if (!(await hasDriveConsent())) return { ok: false, code: 'drive_no_consent', message: t('task.driveNoConsent') };
  return null;
}

// --- Phase 23: videos and hover ---------------------------------------------------

export async function doMedia(r, cmd) {
  if (state.task?.mode === 'guide') return { ok: false, code: 'mode_no_action', message: t('task.guideNoMedia') };
  const loc = await locate(r, cmd);
  if (!loc) return null;
  if (loc.error) return loc.error;
  return act.media(r.target, loc.where.n, cmd.op, cmd.s, state.task.mode, { frameId: loc.where.frameId });
}

// Hover, then re-read right away: controls that appear on hover often
// disappear again a few seconds later. The model receives this reading.
// Phase 24: click, double-click, drag by coordinates on the last
// image, free keyboard. No gate (no element to classify).
export async function doPointer(r, cmd) {
  const mode = state.task.mode;
  if (!ACTING.has(mode)) return { ok: false, code: 'mode_no_action', message: t('task.modeNoAction', { mode: MODE_LABELS[mode] ?? mode }) };
  const imageSpace = getImageSpace();
  if (cmd.verb !== 'keys' && cmd.verb !== 'tap' && imageSpace?.tabId !== r.target.tabId) {
    return { ok: false, code: 'image_required', message: t('task.imageRequired') };
  }
  if (cmd.verb === 'tap') {
    const no = await tapRefusal(r, cmd);
    if (no !== false) return no;
  }
  if (cmd.verb === 'aim') return aim(r, cmd, mode);
  if (cmd.verb === 'clickxy' && !isFreehand(r)) {
    const c = getCloseup();
    // The same point again after its close-up: a yes.
    const yes = c?.tabId === r.target.tabId && c.asked?.x === cmd.x && c.asked?.y === cmd.y;
    if (!yes && needsCheck(r.target, cmd)) return checkClick(r, cmd, mode);
  }
  if (cmd.verb === 'path') {
    const board = await boardShot(r.target, cmd.points);
    if (r.controller.signal.aborted) return null;
    if (board) return board;
  }
  if (FREEHAND.has(cmd.verb)) noteFreehand(r);
  return click(r, cmd, mode, imageSpace);
}

// Dec 22 2026, "Ultra thrifty" images. A click by coordinates outside the listed elements is
// first shown to the brain on the page at its real size: nothing is clicked until it answers with
// aim (or the same point again). After CHECKS_MAX close-ups in a row, the click is refused with
// the reason: never a click at random.
const FREEHAND = new Set(['drag', 'path', 'hold', 'dblclickxy', 'tap']);
const CHECKS_MAX = 3;
async function click(r, cmd, mode, space) {
  const res = await act.pointer(r.target, cmd, mode, space, { signal: r.controller.signal });
  if (res?.ok) { r.checks = 0; dropCloseup(); }
  return res;
}
async function checkClick(r, cmd, mode) {
  if ((r.checks ?? 0) >= CHECKS_MAX) {
    r.checks = 0;
    dropCloseup();
    return { ok: false, code: 'aim_lost', message: t('task.aimLost', { n: CHECKS_MAX }) };
  }
  const lo = getLastObservation();
  const mine = lo?.tabId === r.target.tabId;
  if (!(await sensitiveOk(r, mine ? lo.obs.origin : r.target.origin, mine ? secretKinds(lo) : []))) return null;
  const res = await checkShot(r.target, cmd);
  if (r.controller.signal.aborted) return null;
  // The screen keeps moving, or no close-up is possible: the click goes where the brain asked, as
  // with the other image sizes.
  if (!res.ok) return click(r, cmd, mode, getImageSpace());
  r.checks = (r.checks ?? 0) + 1;
  return res;
}
function aim(r, cmd, mode) {
  const c = getCloseup();
  if (c?.tabId !== r.target.tabId) return { ok: false, code: 'aim_no_closeup', message: t('task.aimNoCloseup') };
  if (cmd.x > c.w || cmd.y > c.h) return { ok: false, code: 'aim_outside', message: t('task.aimOutside', { w: c.w, h: c.h }) };
  return click(r, cmd, mode, c);
}

// Dec 20 2026 (found in a real trial): tap sends its keys where the focus is, so each key is
// judged like press "key" on that element (gate, then the security judge). A key that would
// need a confirmation (Enter or Space on "Pay", for example) refuses the whole sequence: the
// brain writes it with press, which asks. false if the sequence may go; null if the task stopped.
const tapRefusal = (r, cmd) => keyRefusal(r, [...new Set(cmd.steps.filter((st) => st.key).map((st) => st.key))], cmd.raw);
// The same judgment for keys Mokal will send later without asking (a zone rule, 2.1).
export async function keyRefusal(r, keys, raw) {
  const foc = await act.inspectFocused(r.target);
  if (r.controller.signal.aborted) return null;
  const f = foc?.ok ? foc.facts : { role: 'textbox', tag: '', name: '', editable: true, opaque: true };
  const ctx = { taskOrigin: r.target.origin, allowed: r.target.extra ?? [] };
  const cmd = { raw };
  for (const key of keys) {
    const rules = classify({ verb: 'press', key }, f, ctx);
    const v = await judged(r, rules, { verb: 'press', line: cmd.raw ?? `tap "${key}"`, key, destOrigin: rules.destOrigin ?? null, element: f ? { role: f.role, name: f.name, type: f.type ?? '' } : null });
    if (r.controller.signal.aborted) return null;
    if (v.decision === 'refuser') return { ok: false, code: v.code, classe: v.classe, message: v.juge ? t('task.judgeRefused', { reason: v.raison }) : v.raison };
    if (v.decision === 'confirmer') return { ok: false, code: 'tap_needs_confirmation', classe: v.classe, message: t('task.tapNeedsConfirm', { key, reason: v.juge ? v.juge.raison : v.raison }) };
  }
  return false;
}

export async function doHover(r, cmd) {
  const loc = await locate(r, cmd);
  if (!loc) return null;
  if (loc.error) return loc.error;
  const h = await act.hover(r.target, loc.where.n, state.task.mode, { frameId: loc.where.frameId });
  if (!h?.ok) return h;
  const read = await observe(r.target, { force: true }).catch((e) => ({ ok: false, code: 'observe_failed', message: t('task.readFailed', { error: e.message }) }));
  if (!read.ok) return { ...read, message: `${h.message} ${read.message}` };
  r.observed = true;
  const shown = await showReading(r, read);
  const lo = getLastObservation();
  if (!(await sensitiveOk(r, lo.obs.origin, secretKinds(lo)))) return null;
  return { ok: true, lu: true, apparues: h.apparues, message: `${h.message} ${shown.message ?? ''}`.trim() };
}

// Text keys (lib/i18n) of the result of each shape.
const SHAPE_DONE = { point: 'task.shapePoint', circle: 'task.shapeCircle', arrow: 'task.shapeArrow', highlight: 'task.shapeHighlight' };
// Element as named in results: « name » (#N), else role #N.
// A frame with no name (a game embedded by a site, real trial on Dec. 20 2026) read "iframe ."
const elementLabel = (f, ref) => (f.name ? t('task.labelNamed', { name: f.name, ref })
  : /^i?frame$/i.test(f.role ?? '') ? t('task.theFrame')
    : t('task.labelRole', { role: f.role, ref }).trim());

// Guide: show #N in the page (overlay). Nothing is done to the page, nothing
// is sent: no gate and no holding.
export async function doShape(r, cmd) {
  const loc = await locate(r, cmd);
  if (!loc) return null;
  if (loc.error) return loc.error;
  const f = loc.seen.facts;
  const label = elementLabel(f, `#${cmd.n}`);
  const with_ = cmd.label ? t('task.shapeWith', { label: cmd.label }) : '';
  const res = await overlay.draw(r.target.tabId, loc.where.frameId, loc.where.n, cmd.verb, cmd.label, {});
  if (!res?.ok) return res;
  return { ok: true, forme: cmd.verb, message: t(SHAPE_DONE[cmd.verb], { label, with: with_ }) };
}

// Mokal's own annotation, on top of the page (page-annotations.js): nothing is done to the page, so
// no gate, and Guide allows it. Coordinates: those of the latest image, a close-up included, which is
// what the brain has under its eyes.
const MARK_KIND = { zone: 'task.markZone', line: 'task.markLine', arrow: 'task.markArrow', path: 'task.markPath', text: 'task.markText' };
export async function doMark(r, cmd) {
  const { tabId } = r.target;
  if (cmd.kind === 'clear') {
    const { count, left } = await overlay.clearAnnotations(tabId, cmd.n);
    if (cmd.n !== null && !count) return { ok: false, code: 'mark_unknown', message: t('task.markUnknown', { n: cmd.n, left: left.join(', ') || t('task.markNone') }) };
    return { ok: true, message: cmd.n === null ? t('task.markCleared', { n: count }) : t('task.markClearedOne', { n: cmd.n }) };
  }
  if (!r.images) return { ok: false, code: 'images_disabled', message: t('task.noImagesMark') };
  const near = getCloseup();
  const space = near?.tabId === tabId ? near : getImageSpace();
  if (space?.tabId !== tabId) return { ok: false, code: 'image_required', message: t('task.imageRequired') };
  const out = cmd.points.find((p) => p.x > space.w || p.y > space.h);
  if (out) return { ok: false, code: 'mark_outside', message: t('task.markOutside', { x: out.x, y: out.y, w: space.w, h: space.h }) };
  const res = await overlay.annotate(tabId, { kind: cmd.kind, points: cmd.points.map((p) => pagePoint(space, p.x, p.y, 1)), text: cmd.text });
  if (!res.ok) return res;
  noteAnnotated(tabId);
  return { ok: true, annotation: res.n, message: t('task.marked', { n: res.n, kind: t(MARK_KIND[cmd.kind]), text: cmd.text ? t('task.markWith', { text: cmd.text }) : '' }) };
}

// --- Phase 15: fill, quote, extract -------------------------------------------

// Preview before writing: every field goes through the gate, the values are
// shown as ghosts (nothing is written), then a single confirmation.
export async function doFill(r, cmd) {
  const k = cmd.fields.length;
  if (state.task.mode === 'guide') {
    return { ok: false, code: 'guide_no_action', message: t('task.guideNoFill', { count: k }) };
  }
  const items = [];
  let secrets = [];
  for (const fd of cmd.fields) {
    const loc = await locate(r, { n: fd.n });
    if (!loc) return null;
    if (loc.error) return { ...loc.error, message: `${loc.error.message} ${t('task.fillNoneWritten', { count: k })}` };
    const f = loc.seen.facts;
    const v = classify({ verb: 'type', n: fd.n, text: fd.text }, f, { taskOrigin: r.target.origin, allowed: r.target.extra ?? [] });
    if (v.decision === 'refuser') return { ok: false, code: v.code, classe: v.classe, message: `${v.raison} ${t('task.fillNoneWritten', { count: k })}` };
    secrets = loc.seen.pageSecrets ?? secrets;
    items.push({ fd, where: loc.where, f, label: elementLabel(f, `#${fd.n}`) });
  }
  if (!(await sensitiveOk(r, r.target.origin, secrets))) return null;
  // Lot 8: one question to the judge for the whole fill.
  const jv = await judged(r, { decision: 'libre', classe: 'saisie' }, { verb: 'fill', line: cmd.raw ?? `fill ${k}`, element: { role: items[0].f.role, name: items[0].f.name, type: items[0].f.type ?? '' } });
  if (r.controller.signal.aborted) return null;
  if (jv.decision === 'refuser') return { ok: false, code: jv.code, classe: 'saisie', message: `${t('task.judgeRefused', { reason: jv.raison })} ${t('task.fillNoneWritten', { count: k })}` };
  const { tabId } = r.target;
  const frames = new Set(items.map((x) => x.where.frameId));
  await Promise.all(items.map((x) => overlay.effect(tabId, x.where.frameId, 'preview', [x.fd.text], x.where.n)));
  const list = items.map((x) => t('task.fieldValue', { name: x.f.name || x.f.role, value: clip(x.fd.text) })).join(t('task.fieldSep'));
  if (!(await seenFirst(r, 'apercu'))) return null;
  const c = await askConfirm(r, {
    quoi: t('task.fillWhat', { count: k }), classe: 'apercu',
    raison: t('task.fillPreview', { list }),
    champs: items.map((x) => ({ nom: x.f.name || x.f.role, valeur: x.fd.text })),
    ...(jv.juge ? { hold: true, force: true, raison: `${t('task.judgeReason', { reason: jv.juge.raison || t('task.judgeNoReason') })} ${t('task.fillPreview', { list })}` } : {}),
  });
  for (const fr of frames) overlay.effect(tabId, fr, 'unpreview', [], null, 800);
  if (!c.ok) return { ...c, message: `${c.message} ${t('task.fillNoneWrittenAfter', { count: k })}` };
  const how = state.task?.mode;
  if (!ACTING.has(how)) return { ok: true, sansEffet: true, message: t('task.confirmedModeChangedNotWritten', { mode: MODE_LABELS[how] ?? '?' }) };
  if (how === 'drive') {
    const no = await driveRefusal();
    if (no) return no;
  }
  const undo = [];
  const done = [];
  for (const x of items) {
    if (r.controller.signal.aborted) return null;
    const opts = { frameId: x.where.frameId };
    await overlay.effect(tabId, x.where.frameId, 'ghost', [{ tag: 'Mokal' }], x.where.n, 300);
    overlay.effect(tabId, x.where.frameId, 'typing', [], x.where.n);
    const mark = await act.undoMark(r.target, x.where.n, opts);
    const res = await act.type(r.target, x.where.n, x.fd.text, how, opts);
    if (!res?.ok) {
      const why = res?.message ?? t('task.couldNotTypeIn', { label: x.label });
      return { ok: false, code: res?.code ?? 'type_failed', ecrits: done.length, undo, message: t('task.fillPartial', { done: done.length, count: k, why }) };
    }
    const u = await remember(r, x.where, mark, x.label);
    if (u) undo.push(u);
    done.push(t('task.fieldValue', { name: x.label, value: clip(x.fd.text) }));
  }
  for (const x of items) if (x.f?.secretKind) noteTypedSecret(x.fd.text); // Q31
  return { ok: true, classe: 'saisie', confirmePar: c.via, champs: k, undo, message: t('task.filled', { count: k, list: done.join(', ') }) };
}

// Quoted passage: searched for in the page's VISIBLE text, highlighted in the overlay.
export async function doCite(r, cmd) {
  const k = (r.cites?.length ?? 0) + 1;
  const res = await overlay.effect(r.target.tabId, 0, 'cite', [cmd.text, k], null, 2500);
  if (!res) return { ok: false, code: 'overlay_unavailable', message: t('task.cannotHighlight') };
  if (!res.ok) {
    const msg = res.code === 'passage_hidden'
      ? t('task.passageHidden', { text: clip(cmd.text) })
      : t('task.passageNotFound', { text: clip(cmd.text) });
    return { ok: false, code: res.code ?? 'passage_not_found', message: msg };
  }
  (r.cites ??= []).push(res.texte);
  return { ok: true, cite: { k, texte: res.texte }, message: t('task.passageFound', { k, text: clip(res.texte) }) };
}

// "[k]" in the Discussion: the page scrolls to the passage.
export async function showCite(k) {
  const tabId = state.task?.target?.tabId;
  if (tabId == null) return { ok: false, code: 'no_page', message: t('task.noPageForPassage') };
  const res = await overlay.effect(tabId, 0, 'citeShow', [k], null, 1500);
  return res?.ok ? { ok: true } : { ok: false, code: 'passage_lost', message: t('task.passageLost') };
}

// Table read in the page: the cells are the page's own, never rewritten.
let lastExtractPayload = null;
export const getLastExtractPayload = () => lastExtractPayload; // tests: what the model receives
export async function doExtract(r, cmd) {
  const loc = await locate(r, cmd);
  if (!loc) return null;
  if (loc.error) return loc.error;
  if (!(await sensitiveOk(r, r.target.origin, loc.seen.pageSecrets))) return null;
  const res = await act.extract(r.target, loc.where.n, { frameId: loc.where.frameId });
  if (!res?.ok) return res ?? { ok: false, code: 'extract_failed', message: t('task.extractFailed', { n: cmd.n }) };
  const title = cmd.title || res.title || '';
  const { headers, rows, total, kind } = res;
  const shown = rows.slice(0, 20).map((row) => row.join(' | ')).join('\n');
  lastExtractPayload = r.extractPayload = `${t('task.extractPayload', { kept: rows.length, total })}\n${neutralize([headers.join(' | '), shown].join('\n'))}`;
  overlay.effect(r.target.tabId, 0, 'tableCard', [{ title, headers, rows: rows.slice(0, 5), total }]);
  return {
    ok: true, table: { title, headers, rows, total, kind },
    message: t('task.extracted', { list: kind === 'liste', total, cols: headers.length, title, kept: rows.length }),
  };
}

// A Mokal click or key press may open a tab: recorded so it can be followed.
async function clicking(r, fn) {
  r.inClick = true;
  try {
    return await fn();
  } finally {
    r.inClick = false;
    r.clickAt = performance.now();
  }
}

export async function doAction(r, cmd) {
  const mode = state.task.mode;
  const ref = cmd.n ? `#${cmd.n}` : '';
  const shown = cmd.verb === 'press' ? `press ${ref ? `${ref} ` : ''}"${cmd.key}"` : `${cmd.verb} ${ref}`;
  // Guide: any line that would act is refused, before even touching the page.
  if (mode === 'guide') {
    return { ok: false, code: 'guide_no_action', message: t('task.guideNoAction', { shown, ref: ref ? ` ${ref}` : '' }) };
  }
  // Key with no target element (Escape, Tab, arrows): nothing to re-read.
  let where = null;
  let f = null;
  if (cmd.n) {
    const loc = await locate(r, cmd);
    if (!loc) return null;
    if (loc.error) return loc.error;
    where = loc.where;
    f = loc.seen.facts;
    if (!(await sensitiveOk(r, r.target.origin, loc.seen.pageSecrets))) return null;
    // Phase 22 (I11): the marker moves toward the target while the gate decides
    // (visual feedback only: we do not wait for the animation).
    overlay.effect(r.target.tabId, where.frameId, 'ghost', [{ tag: 'Mokal', ripple: false }], where.n, 300).catch(() => {});
  }
  // press with no #N (review D1): judged on the element that has focus. If it cannot be
  // read, judged as a text field (the cautious side).
  if (!cmd.n && cmd.verb === 'press') {
    const foc = await act.inspectFocused(r.target);
    if (r.controller.signal.aborted) return null;
    f = foc?.ok ? foc.facts : { role: 'textbox', tag: '', name: '', editable: true, opaque: true };
  }
  const opts = { frameId: where?.frameId ?? 0 };

  const rules = classify(cmd, f, { taskOrigin: r.target.origin, allowed: r.target.extra ?? [] });
  // Lot 8: the security judge, after the rules, only ever stricter (lib/task/judging.js).
  const v = await judged(r, rules, { verb: cmd.verb, line: cmd.raw ?? shown, key: cmd.key, destOrigin: rules.destOrigin ?? null, element: f ? { role: f.role, name: f.name, type: f.type ?? '' } : null });
  if (r.controller.signal.aborted) return null;

  if (v.decision === 'refuser') return { ok: false, code: v.code, classe: v.classe, message: v.juge ? t('task.judgeRefused', { reason: v.raison }) : v.raison };
  if (v.trompeur && where) overlay.effect(r.target.tabId, where.frameId, 'linkWarn', [v.trompeur], where.n);
  let confirmePar = null;
  if (v.decision === 'confirmer') {
    if (!(await seenFirst(r, v.classe))) return null;
    // An action that commits (send, buy, delete…) is confirmed by holding the button.
    const c = await askConfirm(r, v.juge
      ? { quoi: v.quoi ?? shown, classe: v.classe, raison: t('task.judgeReason', { reason: v.juge.raison || t('task.judgeNoReason') }), nom: f?.name ?? '', hold: true, force: true }
      : { quoi: v.quoi, classe: v.classe, raison: v.raison, nom: f?.name ?? '', hold: v.classe === 'engagement' });
    if (!c.ok) return c;
    confirmePar = c.via;
    if (!ACTING.has(state.task?.mode)) {
      return { ok: true, sansEffet: true, classe: v.classe, message: t('task.confirmedModeChanged', { mode: MODE_LABELS[state.task?.mode] ?? '?' }) };
    }
  }
  const label = !f ? t('task.thePage') : elementLabel(f, ref);
  const conf = confirmePar ? { confirmePar } : {};
  const how = state.task.mode; // may have changed during the confirmation
  if (how === 'drive') {
    const no = await driveRefusal();
    if (no) return no;
  }
  // Ghost cursor placed on the element, just before acting (decorative: not waited for).
  if (where) {
    overlay.effect(r.target.tabId, where.frameId, 'ghost', [{ tag: 'Mokal' }], where.n, 300);
    if (cmd.verb === 'type') overlay.effect(r.target.tabId, where.frameId, 'typing', [], where.n);
  }
  if (cmd.verb === 'press') {
    const res = await clicking(r, () => act.press(r.target, where?.n ?? null, cmd.key, how, { ...opts, holdMs: cmd.holdMs ?? 0, signal: r.controller.signal }));
    if (!res?.ok) return res ?? { ok: false, code: 'key_press_failed', message: t('task.pressFailed', { key: cmd.key }) };
    if (v.destOrigin) r.target = { ...r.target, extra: [...new Set([...(r.target.extra ?? []), v.destOrigin])] };
    const base = { ok: true, classe: v.classe, confirme: v.decision === 'confirmer', ...conf, deConfiance: !!res.deConfiance };
    const on = (f ? ` ${t('task.inLabel', { label })}` : '') + (cmd.holdMs ? ` ${t('task.heldFor', { ms: cmd.holdMs })}` : '');
    if (res.navigation) return { ...base, message: t('task.pressedNav', { key: cmd.key, on }) };
    const t1 = performance.now();
    const re = await act.reaction(r.target, REACTION_MS, opts);
    const verifMs = performance.now() - t1;
    const why = re.comment ?? res.defaut;
    return { ...base, verifMs, sansEffet: re.reagi === false && !res.defaut, message: re.reagi === false && !res.defaut
      ? t('task.pressedNoChange', { key: cmd.key, on })
      : t('task.pressed', { key: cmd.key, on, why: why ? ` (${why})` : '' }) };
  }
  if (cmd.verb === 'type') {
    const mark = await act.undoMark(r.target, where.n, opts);
    const res = await act.type(r.target, where.n, cmd.text, how, opts);
    if (!res?.ok) return res ?? { ok: false, code: 'type_failed', message: t('task.typeFailed', { label }) };
    if (f?.secretKind) noteTypedSecret(cmd.text); // Q31: never written to disk
    const undo = await remember(r, where, mark, label);
    const message = res.option ? t('task.chose', { option: res.option, label }) : t('task.typed', { text: cmd.text, label });
    return { ok: true, classe: v.classe, confirme: v.decision === 'confirmer', ...conf, deConfiance: !!res.deConfiance, ...(undo ? { undo: [undo] } : {}), message };
  }
  const res = await clicking(r, () => act.click(r.target, where.n, how, opts));
  if (!res?.ok) return res ?? { ok: false, code: 'click_failed', message: t('task.clickFailed', { label }) };
  // You confirmed going to this other site: the task can continue there.
  if (v.destOrigin) r.target = { ...r.target, extra: [...new Set([...(r.target.extra ?? []), v.destOrigin])] };
  const trusted = { deConfiance: !!res.deConfiance };
  if (res.dialogue) {
    return { ok: true, classe: v.classe, confirme: v.decision === 'confirmer', ...conf, ...trusted, dialogue: res.dialogue.type, message: t('task.clickedDialog', { label }) };
  }
  if (res.navigation) {
    return { ok: true, classe: v.classe, confirme: v.decision === 'confirmer', ...conf, ...trusted, message: t('task.clickedNav', { label }) };
  }
  const t1 = performance.now();
  const re = await act.reaction(r.target, REACTION_MS, opts);
  const verifMs = performance.now() - t1;
  if (re.reagi === false) {
    return {
      ok: false, code: 'site_no_reaction', classe: v.classe, verifMs,
      message: how === 'drive'
        ? t('task.noReactionDrive', { label, s: REACTION_MS / 1000 })
        : t('task.noReaction', { label, s: REACTION_MS / 1000 }),
    };
  }
  return { ok: true, classe: v.classe, confirme: v.decision === 'confirmer', ...conf, ...trusted, verifMs, message: t('task.clicked', { label, why: re.comment ? ` (${re.comment})` : '' }) };
}

// Before each line: is the page still the task's page, and visible?
// A pause waiting for your gesture comes first. false if the task has stopped.
