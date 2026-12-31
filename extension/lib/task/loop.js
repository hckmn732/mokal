// A task's loop: each turn sends the conversation to the brain, runs its
// lines as soon as they arrive (runStep dispatches each command), then sends back the
// results, with the automatic image and list in Capture mode.

import * as overlay from '../overlay.js';
import { providerLabel } from '../settings.js';
import * as act from '../act.js';
import { trimOldImages, imagesMax } from '../images-trim.js';
import { weighInput, splitInput } from '../input-mix.js';
import { parseLine, ACTION_VERBS, SHAPE_VERBS, NAV_VERBS, WRITE_VERBS, XY_VERBS, ToolSyntax, LineJoiner, STOPS_REST, FAILS_REST, leavesPageAlone, bareVerbHint } from '../lines.js';
import { state, run, dispatch, finishRun } from './core.js';
import { armPage } from './page.js';
import { doNavigate, doTab, tabsLine } from './navigation.js';
import { REACTED_SETTLE_MS, streamOptions, lap, look, zoomShot, filmShot, visionOn, visionActive, viewOnTarget, autoImage, pageTouched, captureList, showReading, noteImage, imagePart, secretKinds, getLastImage, keepsMoving } from './vision.js';
import { locate, byName } from './locate.js';
import { doStep } from './guide.js';
import { undoLast } from './undo.js';
import { doSense } from './senses.js';
import { sensitiveOk, targetOk, holdOn, waitWhilePaused } from './pause.js';
import { doMedia, doPointer, doHover, doShape, doMark, doFill, doCite, doExtract, doAction } from './actions.js';
import { fakeModel } from '../models/fake.js';
import { fullPriceTokens, estimateCost, priceOf } from '../prices.js';
import { attachmentParts, withAttachments, policyFor } from '../attach.js';
import { sleep } from '../util.js';
import { observe, getLastObservation } from '../observe.js';
import { settlePage } from '../settle.js';
import { startStream } from '../capture.js';
import { modelTurn } from '../models/providers.js';
import { LineSplitter } from '../models/sse.js';
import { resultsMessage, neutralize } from '../prompt.js';
import { partsFor, giveParts, BEFORE } from '../prompt-parts.js';
import { getSkills, chooseSkills, giveSkills, askedSkill, discussionSkills, hostOf } from '../skills.js';
import { chatBefore, chatDigest } from '../chats.js';
import { doubtfulValue } from '../reading-check.js';
import { brainName } from '../brand.js';
import { buildOpening, firstObservation, readKeyOf } from './opening.js';
import { takePreRead, takeSpec, adoptImage, follow } from '../anticipate-run.js';
import { doRemember } from './memo.js';
import { doFiles, doUpload } from './files-act.js';
import { sensesStart, sensesOn, sensesRead, prewatch } from '../senses.js';
import { t, getLang, SPEECH_LOCALE } from '../i18n.js';

// Phase 13: reading 5 sites takes ~4 turns per site (open, read, scroll, go back).
// Default turn limit; Settings > Advanced chooses it (Q36, 20 to 200).
export const MAX_TURNS = 60;
const SETTLE_RETRY_MS = 2000;

async function step(r, line, extra = {}) {
  const cmd = { ...parseLine(line), raw: line, ...extra };
  dispatch({ type: 'step.start', line });
  return runStep(r, cmd);
}

async function runStep(r, cmd) {
  const t0 = performance.now();
  const w0 = r.waited;
  let result;
  // click "name" / hover "name": the element's number, read again until it appears.
  if (cmd.name && (cmd.verb === 'click' || cmd.verb === 'hover')) {
    const found = await resolveName(r, cmd);
    if (!found) return { cmd, result };
    if (found.error) result = found.error;
  }
  if (!result) switch (cmd.verb) {
    case 'observe': {
      // The task's first read is always complete: the model has seen nothing yet.
      // A reading made in advance (anticipation A): not forced, so the page says if it changed.
      const read = () => observe(r.target, { force: !r.observed && !cmd.pre }).catch((e) => ({ ok: false, code: 'observe_failed', message: t('task.readFailed', { error: e.message }) }));
      const { signal } = r.controller;
      // After an action, the page is re-read once ready (loading done, DOM
      // quiet), not 20 ms later, while the old page is still there.
      let waitedMs = 0;
      let to = performance.now();
      if (r.acted) { waitedMs += (await settlePage(r.target.tabId, { signal })).ms; to = lap('observe.page_posee', to); }
      overlay.effect(r.target.tabId, 0, 'capsule', [{ title: t('task.readingPage'), icon: 'eye', text: '…', busy: true }]);
      overlay.effect(r.target.tabId, 0, 'scan');
      result = await read();
      to = lap('observe.lecture', to);
      // Unchanged since the reading made in advance: that reading is this one.
      if (cmd.pre && result.ok && result.inchange) result = { ...cmd.pre.result, preRead: true };
      // Still unchanged right after an action: the new page may be
      // on its way (slow server). We give it a bit more time.
      // Except for the reading Mokal joins on its own after an action (speed, step 1): it
      // reads once; if nothing changed, an observe written later still waits and retries.
      const until = performance.now() + SETTLE_RETRY_MS;
      while (r.acted && !cmd.auto && result.ok && result.inchange && performance.now() < until && !signal.aborted) {
        await sleep(250, signal);
        waitedMs += 250 + (await settlePage(r.target.tabId, { maxMs: Math.max(300, until - performance.now()), signal })).ms;
        result = await read();
      }
      // Continuous view: the reading joined to each turn has no text; an observe written by
      // the model asks for the full text, which it gets even if nothing changed.
      if (r.continuous && !cmd.auto && result.ok && result.inchange && !signal.aborted) {
        result = await observe(r.target, { force: true }).catch((e) => ({ ok: false, code: 'observe_failed', message: t('task.readFailed', { error: e.message }) }));
      }
      if (performance.now() - to > 5) lap('observe.relectures', to);
      r.acted = !!(cmd.auto && result.ok && result.inchange);
      if (signal.aborted) return { cmd, result };
      if (waitedMs >= 50 && result.message) result = { ...result, attenteMs: waitedMs, message: `${result.message} ${t('task.pageWaited', { ms: waitedMs })}` };
      if (result.ok && !result.inchange) {
        r.observed = true;
        result = await showReading(r, result);
        // Sensitive page: nothing from this read goes to the model without your consent.
        const lo = getLastObservation();
        if (!(await sensitiveOk(r, lo.obs.origin, secretKinds(lo)))) return { cmd, result };
        await armPage(r.target.tabId);
      }
      break;
    }
    case 'look': {
      if (!r.images) {
        result = { ok: false, code: 'images_disabled', message: t('task.noImagesLook') };
        break;
      }
      // The image would show a sensitive page: same restraint as for the read.
      const lo = getLastObservation();
      const origin = lo?.tabId === r.target.tabId ? lo.obs.origin : r.target.origin;
      if (!(await sensitiveOk(r, origin, lo?.tabId === r.target.tabId ? secretKinds(lo) : []))) return { cmd, result };
      // Right after an action: wait for the screen to settle (otherwise the stream, slightly
      // delayed, may show the action halfway, for example a shape still being drawn).
      result = await look(r.target, { settle: r.navAt > 0 && performance.now() - r.navAt < 3000 ? (r.lastReacted ? REACTED_SETTLE_MS : true) : false });
      if (result.ok) visionOn(r);
      break;
    }
    case 'zoom': {
      if (!r.images) {
        result = { ok: false, code: 'images_disabled', message: t('task.noImagesZoom') };
        break;
      }
      // An image like another: same restraint on a sensitive page as look (Dec 22 2026).
      const lo = getLastObservation();
      const mine = lo?.tabId === r.target.tabId;
      if (!(await sensitiveOk(r, mine ? lo.obs.origin : r.target.origin, mine ? secretKinds(lo) : []))) return { cmd, result };
      result = await zoomShot(r.target, cmd);
      break;
    }
    case 'say':
      result = doubtInSay(r, cmd);
      if (result) break;
      // What Mokal says stays in the panel (bubbles): no more subtitles on the page,
      // which hid its content (phase 21).
      result = { ok: true, message: cmd.text, say: true };
      break;
    case 'watch':
    case 'prewatch':
    case 'reflex':
      result = await doSense(r, cmd);
      break;
    case 'film': {
      const lo = getLastObservation();
      const origin = lo?.tabId === r.target.tabId ? lo.obs.origin : r.target.origin;
      if (!(await sensitiveOk(r, origin, lo?.tabId === r.target.tabId ? secretKinds(lo) : []))) return { cmd, result };
      result = await filmShot(r.target, cmd, { images: !!r.images });
      break;
    }
    case 'wait':
      await sleep(cmd.ms, r.controller.signal);
      result = { ok: true, message: t('task.waited', { ms: cmd.ms }) };
      break;
    case 'done':
      result = { ok: true, message: t('task.finished') };
      break;
    case 'scroll': {
      let target = cmd.dir;
      let frameId = 0;
      if (cmd.n) {
        const loc = await locate(r, cmd);
        if (!loc) return { cmd, result };
        if (loc.error) { result = loc.error; break; }
        target = loc.where.n;
        frameId = loc.where.frameId;
      }
      const res = await act.scroll(r.target, target, { frameId });
      const next = () => t(r.continuous ? 'task.imageListFollow' : 'task.observeToReread');
      result = !res?.ok ? res : {
        ok: true,
        message: cmd.n ? t('task.scrolledTo', { n: cmd.n, next: next() })
          : t('task.scrolled', { zone: res.zone, dir: t({ down: 'task.scrollDown', up: 'task.scrollUp', top: 'task.scrollTop', bottom: 'task.scrollBottom' }[cmd.dir]), before: res.avant, after: res.apres, height: res.hauteur, next: next() }),
      };
      break;
    }
    case 'mark':
      result = await doMark(r, cmd);
      break;
    case 'clear':
      await overlay.clear(r.target.tabId);
      result = { ok: true, message: t('task.cleared') };
      break;
    case 'invalide': {
      // A verb alone (its argument lost, often in a tool-call format): say what is missing.
      const bare = bareVerbHint(cmd.line);
      const message = bare
        ? `${t('task.bareVerb', { verb: bare.verb, example: bare.example })}${r.turnMarkup ? ` ${t('task.noToolFormat')}` : ''}`
        : t('task.lineInvalid', { line: cmd.line });
      result = { ok: false, code: 'line_invalid', message };
      break;
    }
    case 'back':
    case 'forward':
    case 'open':
      result = await doNavigate(r, cmd);
      break;
    case 'tab':
      result = await doTab(r, cmd);
      break;
    case 'step':
      result = await doStep(r, cmd);
      break;
    case 'clickxy':
    case 'aim':
    case 'dblclickxy':
    case 'drag':
    case 'keys':
    case 'hold':
    case 'path':
    case 'tap':
      result = await doPointer(r, cmd);
      break;
    case 'fill':
      result = await doFill(r, cmd);
      break;
    case 'undo':
      result = state.task?.mode === 'guide'
        ? { ok: false, code: 'guide_no_action', message: t('task.guideNoUndo') }
        : await undoLast(r.target.tabId, 'modele');
      break;
    case 'cite':
      result = await doCite(r, cmd);
      break;
    case 'remember':
      result = await doRemember(r, cmd);
      break;
    case 'help':
      result = cmd.skill ? await askSkill(r, cmd.skill)
        : cmd.topic !== BEFORE ? { ok: true, message: t('task.helpGiven') }
        : chatBefore(state, r.startTabId) ? { ok: true, message: t('task.beforeGiven') }
          : { ok: false, code: 'no_chat_before', message: t('task.beforeNone') };
      break;
    case 'files':
      result = await doFiles(r, cmd);
      break;
    case 'upload':
      result = await doUpload(r, cmd);
      break;
    case 'extract':
      result = await doExtract(r, cmd);
      break;
    case 'media':
      result = await doMedia(r, cmd);
      break;
    case 'hover':
      result = await doHover(r, cmd);
      if (cmd.name && result?.ok) r.renumbered = true; // the hover read the page again
      if (result === null) return { cmd, result };
      break;
    default:
      if (ACTION_VERBS.has(cmd.verb)) result = await doAction(r, cmd);
      // Guide (Dec 20 2026): one way of guiding only, the step card that waits for the person.
      else if (SHAPE_VERBS.has(cmd.verb) && state.task?.mode === 'guide' && cmd.n !== undefined) result = await doStep(r, { ...cmd, verb: 'step' });
      else if (SHAPE_VERBS.has(cmd.verb)) result = await doShape(r, cmd);
  }
  if (r.controller.signal.aborted) return { cmd, result };
  // The click opened a new tab: the old page didn't move, but the click took effect.
  if (cmd.verb === 'click' && r.follow && result?.code === 'site_no_reaction') {
    result = { ok: true, classe: result.classe, message: t('task.clickedNewTab', { n: cmd.n }) };
  }
  // An action happened: the next read will wait for the page to be ready.
  if (result?.ok && !result.sansEffet && !result.aiming && (ACTION_VERBS.has(cmd.verb) || WRITE_VERBS.has(cmd.verb) || NAV_VERBS.has(cmd.verb) || XY_VERBS.has(cmd.verb) || cmd.verb === 'scroll' || cmd.verb === 'step')) {
    r.acted = true;
    pageTouched();
    r.navAt = performance.now();
  }
  // Time spent waiting for you (pause, confirmation) counts in no clock.
  const verif = result?.verifMs ?? 0;
  const ms = Math.max(0, performance.now() - t0 - (r.waited - w0) - verif);
  // A requested wait ("wait") is not work: it does not count in "act".
  if (cmd.verb !== 'wait') dispatch({ type: 'clock.add', clock: ['observe', 'look', 'zoom'].includes(cmd.verb) || result?.aiming ? 'observer' : 'agir', ms });
  if (verif) dispatch({ type: 'clock.add', clock: 'verifier', ms: verif });
  if (NOT_DONE.has(result?.code)) (r.notDone ??= []).push(result);
  // Lot 8: a judged step carries the judge's answer in the log (service, verdict, code, reason, ms).
  if (r.judgeNote) { if (result) result = { ...result, juge: r.judgeNote }; r.judgeNote = null; }
  dispatch({ type: 'step.end', result });
  return { cmd, result };
}

// The brain reads images: a value about to be said that the page does not hold, while it holds one
// very close (lib/reading-check.js), is kept back once per task: the brain corrects it, or writes
// the same line again. null: say it.
function doubtInSay(r, cmd) {
  if (!r.images || r.sayDoubted) return null;
  const lo = getLastObservation();
  if (lo?.tabId !== r.target.tabId) return null;
  const { title, text, items } = lo.obs;
  const d = doubtfulValue(cmd.text, [title, text, ...items.flatMap((i) => [i.name, i.value])], state.task?.request ?? '');
  if (!d) return null;
  r.sayDoubted = true;
  return { ok: false, code: 'say_doubtful', message: t('task.sayDoubtful', d) };
}

// The number for a name (click/hover "name"); null if the task stopped meanwhile.
async function resolveName(r, cmd) {
  const found = await byName(r, cmd.name, { verb: cmd.verb });
  if (!found) return null;
  if (found.renumbered) r.renumbered = true;
  if (!found.error) cmd.n = found.n;
  return found;
}

// A committing action that was not done (declined, no answer, no panel).
// Real trial on December 16: the model said "form submitted" even though the
// confirmation had expired. The model reads it in plain text, and the end of the task
// repeats it, on screen and aloud: the displayed state must be true.
const NOT_DONE = new Set(['confirmation_declined', 'confirmation_expired', 'confirmation_unavailable']);
const NOT_DONE_TO_MODEL = () => ` ${t('task.notDoneToModel')}`;

function finishDone(r) {
  const nd = r.notDone ?? [];
  if (!nd.length) return finishRun(r, 'terminee', 'finished', t('task.taskFinished'));
  const WHY = { confirmation_declined: 'task.whyDeclined', confirmation_expired: 'task.whyExpired', confirmation_unavailable: 'task.whyNoPanel' };
  const list = nd.map((x) => t('task.notDoneItem', { what: x.quoi ?? '?', why: t(WHY[x.code]) })).join(', ');
  dispatch({ type: 'step.start', line: 'bilan' });
  dispatch({ type: 'step.end', result: { ok: false, code: 'action_not_done', message: t('task.notDoneWarning', { count: nd.length, list }) } });
  return finishRun(r, 'terminee', 'finished', t('task.finishedButNotDone', { list }));
}

// A line the model wrote but that is not executed: it is shown.
function skipped(line, message) {
  dispatch({ type: 'step.start', line });
  dispatch({ type: 'step.end', result: { ok: false, code: 'line_ignored', message } });
}

// Page image, as a fallback for the DOM: tabCapture stream, otherwise captureVisibleTab.
// The image is only kept in memory (for the model, in phase 3), never stored.
export function execute(r) {
  return r.settings.provider === 'demo' ? executeDemo(r) : executeModel(r);
}

// Demo: a fixed script, all lines in a single turn (nothing sent).
async function executeDemo(r) {
  const { signal } = r.controller;
  for await (const line of fakeModel(state.task.request, { signal })) {
    if (signal.aborted || !(await targetOk(r))) return;
    const { cmd } = await step(r, line);
    if (signal.aborted) return;
    if (cmd.verb === 'done') return finishDone(r);
  }
  if (!signal.aborted) finishRun(r, 'echec', 'model_no_end', t('task.modelNoDone'));
}

const SOFT_FAIL = new Set(['guide_no_action', 'site_no_reaction']);
const CUT_REASONS = new Set(['max_tokens', 'length']);
// Dec 21 2026 (real trial: a bare "click" then about 150 lines, each shown): after a failed
// action, the first skipped line is shown, the others are counted in one step; past this many
// skipped lines, the rest of the answer is not read at all.
const CUT_AFTER = 6;
// Q29: provider overloaded, rate-limited or unreachable: retried on its own
// (2 s, 6 s, 15 s), then a pause you resume from the panel. Credit or key
// refused: pause right away (fix it in Settings, then resume).
const RETRYABLE = new Set(['rate_limited', 'provider_overloaded', 'provider_down', 'provider_slow', 'model_silent', 'stream_stalled', 'network']);
const PAUSE_NOW = new Set(['facturation', 'key_rejected', 'access_denied']);
const RETRY_DELAYS_MS = [2000, 6000, 15000];
// Tests only: shorter waits.
export const setRetryDelays = (ms) => { RETRY_DELAYS_MS.splice(0, RETRY_DELAYS_MS.length, ...ms); };
// After these commands, the rest of the turn waits until the brain has seen the result.
const WAITS_RESULT = new Set(['observe', 'look', 'zoom', 'hover', 'watch', 'prewatch', 'reflex', 'film', 'help']);

// Real model: each line runs as soon as it is complete, while
// the stream continues. After observe or look, the rest of the turn is shown but not
// executed (the model has not seen the result yet); the results go back to the
// model on the next turn. The conversation only ever grows.
async function executeModel(r) {
  const { signal } = r.controller;
  const convo = await openConversation(r);
  if (!convo) return;
  let lastMode = state.task.mode;
  const addClock = (clock, ms) => dispatch({ type: 'clock.add', clock, ms });

  const turns = r.settings?.maxTurns ?? MAX_TURNS;
  let tries = 0; // retries of the current turn (Q29)
  for (let n = 1; n <= turns; n++) {
    r.turnPushed = false;
    if (!tries) dispatch({ type: 'turn.start', n });
    r.turnLines = [];
    r.renumbered = false; // numbers re-read by a click by name, for this answer only
    const turn = { items: [], waitResult: false, failedAt: null };
    const out = await readTurn(r, convo, turn, addClock);
    if (!out) return; // task finished or stopped during the turn
    if (out.retry) {
      n--; // the same turn again
      const e = out.retry;
      if (RETRYABLE.has(e.code) && tries < RETRY_DELAYS_MS.length) {
        const ms = RETRY_DELAYS_MS[tries++];
        dispatch({ type: 'task.note', code: 'provider_retry', message: t('task.providerRetry', { error: e.message, n: tries, max: RETRY_DELAYS_MS.length, secs: ms / 1000 }) });
        try { await sleep(ms, signal); } catch { return; }
        if (run !== r || signal.aborted) return;
        continue;
      }
      tries = 0;
      holdOn(r, { code: 'provider_paused', message: t('task.providerPaused', { error: e.message }) });
      if (!(await waitWhilePaused(r))) return;
      tries = 1; // no second "turn" marker for the same turn
      continue;
    }
    tries = 0;
    if (!turn.items.length) {
      const why = out.stopReason === 'max_tokens' ? ` ${t('task.lengthLimitReached')}` : '';
      return finishRun(r, 'echec', 'model_no_end', t('task.turnNoCommand', { why }));
    }
    convo.push(out.assistant);
    r.turnPushed = true;
    const next = await nextMessage(r, turn, lastMode);
    if (!next || run !== r || signal.aborted) return;
    convo.push(next);
    lastMode = state.task.mode;
    if (!(await spendOk(r))) return;
  }
  finishRun(r, 'echec', 'too_many_turns', t('task.tooManyTurns', { turns }));
}

// First message: the automatically read page, the earlier requests of the discussion,
// the listening and the Capture mode image. null if the task stopped in the meantime.
async function openConversation(r) {
  const { signal } = r.controller;
  // The page is read before the first turn and attached to the request: one turn
  // fewer (the model does not have to write observe). Same rules as an observe
  // (sensitive site, access); if the read fails, the model will ask for it.
  if (!(await targetOk(r))) return null;
  const tab = await chrome.tabs.get(r.target.tabId).catch(() => null);
  const preRead = takePreRead(r.target.tabId, tab?.url);
  const pre = await step(r, 'observe', preRead ? { pre: preRead } : {});
  if (run !== r || signal.aborted || state.task?.status !== 'en_cours') return null;
  if (pre.result?.preRead) dispatch({ type: 'task.anticipated', read: true });
  const observation = firstObservation(pre.result, getLastObservation(), r.continuous);
  // Anticipation D: the first turn prepared while you typed, kept only for exactly this.
  const openMic = state.task.source === 'live';
  const { used: spec, dropped } = takeSpec({ openMic, request: state.task.request, tabId: r.target.tabId, mode: state.task.mode, ...readKeyOf(observation), conv: r.convNew ? null : r.conv });
  if (spec) dispatch({ type: 'task.anticipated', think: 'used' });
  else if (dropped) dispatch({ type: 'task.anticipated', think: 'dropped', droppedTokens: dropped.tokens });
  const built = spec ?? await buildOpening({ openMic, conv: r.conv, request: state.task.request, mode: state.task.mode, target: state.task.target, observation, before: chatBefore(state, r.startTabId), routine: state.task.routine, ultra: r.settings?.image === 'ultra' });
  const convo = built.convo;
  r.priorRequests = built.priorRequests; // lot 8: the judge reads your words, word for word
  r.skillHost = hostOf(r.target?.origin);
  saySkills(built.skills);
  r.startOrigin ??= r.target?.origin;
  r.convo = convo;
  r.system = built.system;
  r.spec = spec;
  r.first = convo.length - 1;
  r.turnLines = [];
  // Lot 5B: the discussion's attachments, sent at the head of every request (not saved
  // in the discussion: they stay in their encrypted store).
  const att = await attachmentParts(r.conv, policyFor({ images: r.images, provider: r.settings?.provider }))
    .catch(() => ({ parts: [], tokens: 0, dropped: [] }));
  r.attach = att.parts;
  r.attachTokens = att.tokens;
  if (att.dropped.length) dispatch({ type: 'task.note', code: 'attach_dropped', message: t('task.attachDropped', { names: att.dropped.join(', ') }) });
  if (att.tokens && !(await attachCostOk(r, att.tokens))) return null;
  if (run !== r || signal.aborted) return null;
  const opening = convo[r.first];
  // Phase 26 (POC): listening on, the senses start with the task.
  if (streamOptions().ear) {
    try {
      sensesStart(r.target.tabId); // before the stream: the ear's first note (local or service) is not lost
      await startStream(r.target.tabId, streamOptions());
      await sleep(1200, signal).catch(() => {});
      const heard = sensesRead({ all: true });
      opening.parts[0].text += `\n${t('task.listeningOn')}${heard ? `\n${heard}` : ''}`;
      giveParts(opening, convo, ['video']);
    } catch (e) {
      opening.parts[0].text += `\n${t('task.listeningFailed', { error: e.message })}`;
    }
  }
  // Capture mode: the page image goes out from the first turn (taken in advance with D).
  if (r.continuous && spec?.image) {
    visionOn(r);
    adoptImage(spec);
  } else if (r.continuous) {
    visionOn(r);
    const img = await autoImage(r, [], { first: true });
    if (run !== r || signal.aborted) return null;
    if (img) {
      opening.parts[0].text += `\n${img.text}`;
      if (img.image) opening.parts.push(img.image);
    }
  }
  return convo;
}

// Spending alert (lot 7, R11): past the threshold of full-price tokens (input not
// read from cache, cache writes, output), the task pauses; "Resume" lets it go on
// until the threshold is reached again. false if the task stopped meanwhile.
async function spendOk(r) {
  const limit = r.settings?.spendAlert ?? 0;
  if (!limit) return true;
  r.spendNext ??= limit;
  const u = state.task?.usage;
  const used = fullPriceTokens(u);
  if (used < r.spendNext) return true;
  const s = r.settings;
  const usd = estimateCost(u, s?.[s?.provider]?.model);
  const n = (x) => Math.round(x).toLocaleString(SPEECH_LOCALE[getLang()] ?? 'fr-FR');
  holdOn(r, { code: 'spend_alert', message: t('task.spendAlert', { tokens: n(used), cost: usd != null ? t('task.spendCost', { usd: usd.toFixed(2) }) : '' }) });
  const ok = await waitWhilePaused(r);
  if (ok) r.spendNext = fullPriceTokens(state.task?.usage) + limit;
  return ok;
}

// Lot 5B: attachments estimated beyond the spending alert: your agreement before anything
// is sent, with the amount. The spending alert then counts from there.
async function attachCostOk(r, tokens) {
  const limit = r.settings?.spendAlert ?? 0;
  if (!limit || tokens <= limit) return true;
  const s = r.settings;
  const p = priceOf(s?.[s?.provider]?.model);
  const n = (x) => Math.round(x).toLocaleString(SPEECH_LOCALE[getLang()] ?? 'fr-FR');
  const cost = p ? t('task.spendCost', { usd: ((tokens * p.input) / 1e6).toFixed(2) }) : '';
  holdOn(r, { code: 'attach_cost', message: t('task.attachCost', { tokens: n(tokens), cost }) });
  const ok = await waitWhilePaused(r);
  if (ok) r.spendNext = tokens + limit;
  return ok;
}

// One turn: the brain's answer arrives as a stream, each line runs as soon as
// it is complete. Returns out (answer, stop reason), or null if the task is
// finished (done, provider error) or stopped.
async function readTurn(r, convo, turn, addClock) {
  const { signal } = r.controller;
  // Output tokens estimated live during the stream (at most ~3 times per second),
  // reasoning included (DeepSeek).
  let thinkChars = 0;
  let liveChars = 0;
  let liveAt = 0;
  const live = () => {
    if (performance.now() - liveAt <= 300) return;
    liveAt = performance.now();
    dispatch({ type: 'usage.live', sortie: (thinkChars + liveChars) / 3.5 });
  };
  let turnOut = 0; // output tokens of this turn, as reported
  let weights = null; // what this turn sends, by origin (log)
  const out = {
    onUsage: (u) => {
      turnOut += u.sortie ?? 0;
      const mix = u.tour ? splitInput(weights, (u.entree ?? 0) + (u.cacheLu ?? 0) + (u.cacheEcrit ?? 0)) : null;
      dispatch({ type: 'usage.add', ...u, ...(mix && { mix }) });
    },
    onThinking: (n) => { thinkChars += n; live(); },
  };
  r.out = out; // the answer as received, if the task ends on it (tasks.js saveThread)
  const split = new LineSplitter();
  const tools = new ToolSyntax(); // tool-call formats reduced to one command per line
  const joiner = new LineJoiner(); // a command cut over two lines made whole again
  const handle = lineRunner(r, turn);
  const t0 = performance.now();
  let firstMs = null; // delay before the brain's first line (log)
  let raw = ''; // the brain's text as received (log, and history of a cut answer)
  // false: the task is no longer this one (finished by done, or stopped).
  const feed = async (lines) => {
    for (const line of lines) {
      if (firstMs === null && String(line).trim()) firstMs = performance.now() - t0;
      r.turnMarkup = tools.markup;
      await handle(line);
      if (run !== r) return false;
      if (turn.cut) return true;
    }
    return true;
  };
  // While the brain has not answered, the page says so (the reading itself took a few ms):
  // otherwise the reading markers looked like a long scan.
  const who = brainName(state.task?.brain) ?? providerLabel(r.settings);
  let waiting = true;
  overlay.effect(r.target.tabId, 0, 'capsule', [{ title: t('task.sentTo', { who }), busy: true, ms: 30000 }]).catch(() => {});
  const stopWaiting = () => { if (!waiting) return; waiting = false; overlay.effect(r.target.tabId, 0, 'capsule', [null]).catch(() => {}); };
  // Old page images become a mention (2.4): too many for their size, only the last 2 stay.
  trimOldImages(convo, { max: imagesMax(r.settings.image, r.settings.provider), keep: 2, placeholder: t('task.imageTrimmed') });
  const sent = state.task ?? {};
  weights = weighInput({ system: r.system, convo, first: r.first, attachTokens: r.attachTokens,
    imageTokens: sent.imagesSent ? sent.imagesTokens / sent.imagesSent : 0 });
  try {
    // Turn 1 prepared in advance (anticipation D): its stream, already started.
    const spec = r.spec;
    r.spec = null;
    const source = spec ? follow(spec, out, signal) : modelTurn(r.settings, { system: r.system, messages: withAttachments(convo, r.attach), signal, clock: addClock, out, conv: r.conv });
    stream: for await (const chunk of source) {
      stopWaiting();
      liveChars += String(chunk).length;
      if (raw.length < 8000) raw += chunk;
      live();
      for (const piece of split.push(chunk)) {
        if (!(await feed(joiner.push(tools.push(piece))))) return null;
        if (turn.cut) break stream; // leaving the loop closes the stream
      }
    }
    if (turn.cut) {
      // The provider's own message never came: the history keeps the brain's text up to the
      // cut, and the output is estimated from what was received.
      if (!turnOut) {
        turnOut = Math.max(1, Math.round((thinkChars + liveChars) / 3.5));
        dispatch({ type: 'usage.add', sortie: turnOut });
      }
      const text = (tools.markup ? r.turnLines.join('\n') : raw.trim()) || r.turnLines.join('\n') || '(rien)';
      out.assistant = { role: 'assistant', text, anthropic: [{ type: 'text', text }] };
      out.stopReason = 'mokal_cut';
      moreSkipped(turn);
      return out;
    }
    // Phase 22 (F3): answer stopped at the length limit. A
    // line only runs at its end of line: only the final chunk is at
    // risk ("click #12" cut into "click #1"). It is not executed.
    const tail = split.end();
    if (CUT_REASONS.has(out.stopReason)) {
      for (const line of [...joiner.end(), ...tail]) {
        skipped(line, t('task.skippedCut'));
        turn.items.push({ line, message: t('task.skippedCutModel'), ignored: true });
      }
    } else {
      for (const raw of tail) {
        if (!(await feed(joiner.push(tools.push(raw))))) return null;
      }
      if (!(await feed([...joiner.push(tools.end()), ...joiner.end()]))) return null;
    }
    // The brain wrote in its own tool-call format: its history holds the lines as Mokal read them,
    // or it copies its own tags at the next turn (Fable, Dec 21). Thinking blocks are kept as is.
    if (tools.markup && out.assistant) cleanHistory(out, r.turnLines);
    moreSkipped(turn);
  } catch (e) {
    if (run !== r || signal.aborted) return null;
    const retryable = RETRYABLE.has(e.code);
    // Nothing ran yet: the turn is asked again (or the task pauses).
    if ((retryable || PAUSE_NOW.has(e.code)) && !turn.items.length) return { retry: e };
    // Lines already ran: their results go back, with the answer marked as cut.
    if (retryable) {
      turn.items.push({ line: t('task.replyCutLine'), message: t('task.replyCutModel', { error: e.message }), ignored: true });
      const text = r.turnLines.join('\n') || '(rien)';
      return { ...out, assistant: { role: 'assistant', text, anthropic: [{ type: 'text', text }] } };
    }
    finishRun(r, 'echec', e.code ?? 'provider_error', e.message);
    return null;
  } finally {
    stopWaiting();
    dispatch({ type: 'turn.info', firstMs: firstMs === null ? null : Math.round(firstMs), sortie: turnOut, raw: turn.invalid ? raw.slice(0, 2048) : undefined, net: out.net });
  }
  if (run !== r || signal.aborted) return null;
  return out;
}

function cleanHistory(out, lines) {
  const text = lines.join('\n') || '(rien)';
  const blocks = out.assistant.anthropic;
  if (!blocks) { out.assistant = { ...out.assistant, text }; return; }
  const kept = [];
  let placed = false;
  for (const b of blocks) {
    if (b.type !== 'text') kept.push(b);
    else if (!placed) { kept.push({ type: 'text', text }); placed = true; }
  }
  if (!placed) kept.push({ type: 'text', text });
  out.assistant = { ...out.assistant, anthropic: kept };
}

// The lines skipped after a failed action, past the first one: one step, one result.
function moreSkipped(turn) {
  const n = turn.moreSkipped ?? 0;
  if (!n) return;
  // One line more: shown as is (a count would say less in as much room).
  if (n === 1 && turn.secondSkipped !== undefined) {
    skipped(turn.secondSkipped, t('task.skippedAfterFail', { line: turn.failedAt }));
    turn.items.push({ line: turn.secondSkipped, message: t('task.skippedAfterFailModel'), ignored: true });
    return;
  }
  const line = t('task.moreSkippedLine', { n });
  skipped(line, `${t('task.moreSkipped', { n, line: turn.failedAt })}${turn.cut ? ` ${t('task.answerCut')}` : ''}`);
  turn.items.push({ line, message: `${t('task.moreSkippedModel', { n })}${turn.cut ? ` ${t('task.answerCutModel')}` : ''}`, ignored: true });
}

// Runs one brain line, with what it reports for the next message
// (result, read, image). After observe or look, the rest of the turn is shown
// but not executed; after a failed action, neither.
function lineRunner(r, turn) {
  const { signal } = r.controller;
  return async (line) => {
    r.turnLines.push(line);
    if (turn.waitResult) {
      skipped(line, t('task.skippedBeforeResult'));
      turn.items.push({ line, message: t('task.skippedBeforeResultModel'), ignored: true });
      return;
    }
    // A click by name re-read the page and the numbers changed: a #N written in the same answer
    // was chosen from the old reading and may now point to another element.
    if (r.renumbered && parseLine(line).n !== undefined) {
      skipped(line, t('task.skippedRenumbered'));
      turn.items.push({ line, message: t('task.skippedRenumberedModel'), ignored: true });
      return;
    }
    if (turn.failedAt) {
      turn.skippedAfter = (turn.skippedAfter ?? 0) + 1;
      if (turn.skippedAfter === 1) {
        skipped(line, t('task.skippedAfterFail', { line: turn.failedAt }));
        turn.items.push({ line, message: t('task.skippedAfterFailModel'), ignored: true });
      } else {
        turn.moreSkipped = (turn.moreSkipped ?? 0) + 1;
        if (turn.moreSkipped === 1) turn.secondSkipped = line; // shown as is if it is the only one
      }
      if (turn.skippedAfter >= CUT_AFTER) turn.cut = true;
      return;
    }
    // A drawing by coordinates is only checked on the image: "done" waits until the brain
    // has seen the result (look, zoom, or the automatic image), otherwise it finished blind.
    if (r.unseenDraw && r.images && !r.lookFailed && parseLine(line).verb === 'done') {
      skipped(line, t('task.doneBeforeSeen'));
      turn.items.push({ line, message: t('task.doneBeforeSeenModel'), ignored: true });
      return;
    }
    // Speed (one turn): "done" may follow an action in the same answer, but only if the action
    // visibly took effect. After "the site did not react", the brain sees the result first.
    if (turn.noEffect && parseLine(line).verb === 'done') {
      skipped(line, t('task.doneNoEffect'));
      turn.items.push({ line, message: t('task.doneNoEffectModel', { line: turn.noEffect }), ignored: true });
      return;
    }
    if (!(await targetOk(r))) return;
    const { cmd, result } = await step(r, line);
    if (signal.aborted) return;
    if (!leavesPageAlone(cmd.verb, result)) turn.touched = true;
    // The brain got something else done: its next close-ups are a new search (task/actions.js).
    if (result?.ok && cmd.verb !== 'scroll' && !leavesPageAlone(cmd.verb, result)) r.checks = 0;
    // Another extension's frame in the page: Chrome will refuse every action the same way.
    // The task ends here, with the reason, instead of letting the brain try again.
    if (result?.code === 'drive_foreign_frame') { finishRun(r, 'echec', result.code, result.message); return; }
    if (result?.code === 'line_invalid') turn.invalid = true;
    if (XY_VERBS.has(cmd.verb) && result?.ok && !result.aiming) r.unseenDraw = true;
    if (result?.annotation) { r.unseenDraw = true; turn.annotated = true; }
    if ((cmd.verb === 'look' || cmd.verb === 'zoom') && result?.ok) r.unseenDraw = false;
    // Review D2: no image possible (images off, sensitive page refused, capture failed):
    // done is no longer held, or a drawing task would run to the turn limit.
    if (cmd.verb === 'look' || cmd.verb === 'zoom') r.lookFailed = !result?.ok;
    if (result?.code === 'site_no_reaction' || result?.sansEffet) turn.noEffect = line;
    if (STOPS_REST.has(cmd.verb) || XY_VERBS.has(cmd.verb)) r.lastReacted = !!result?.ok && !result.sansEffet && !XY_VERBS.has(cmd.verb);
    const item = { line, message: (result?.message ?? '') + (NOT_DONE.has(result?.code) ? NOT_DONE_TO_MODEL() : '') };
    const again = repeatedNoEffect(r, cmd, result);
    if (again) item.message += ` ${t('task.repeatNoEffect', { count: again })}`;
    if ((cmd.verb === 'observe' || (cmd.verb === 'hover' && result?.lu)) && result?.ok && !result.inchange) item.payload = getLastObservation()?.payload;
    if (cmd.verb === 'extract' && result?.ok && r.extractPayload) item.payload = r.extractPayload;
    // Not a payload: that would pass for a page reading.
    if (cmd.verb === 'help' && result?.ok) { if (cmd.skill) item.skill = result.skill; else item[cmd.topic === BEFORE ? 'before' : 'part'] = cmd.topic; }
    if (cmd.verb === 'files' && result?.ok && result.list) item.payload = result.list; // lot 10
    if (cmd.name && result?.lecture) item.payload = result.lecture; // name not found: the page as it is now
    if ((cmd.verb === 'look' || cmd.verb === 'zoom' || result?.aiming || (cmd.verb === 'film' && result?.strip)) && result?.ok) {
      item.image = imagePart(getLastImage());
      if (item.image) noteImage(result);
    }
    // Phase 22 (F2): a declined, failed or unconfirmed action
    // stops the answer. The following lines assumed it had happened
    // ("type" failing then "press Enter" would submit a half-filled field).
    // In Guide, all actions are refused by design: nothing to stop.
    // "The site did not react" is not a failure: the action happened, with no visible
    // effect (a click in a field, for example); the model is told.
    // A misunderstood action line (badly written "type #4 "…") counts as a failure:
    // what followed assumed it had happened. A free-text line does not.
    const actionLike = cmd.verb === 'invalide' && FAILS_REST.has(String(line).trim().split(/\s+/)[0].toLowerCase());
    if ((FAILS_REST.has(cmd.verb) || actionLike) && result && result.ok === false && !SOFT_FAIL.has(result.code)) {
      turn.failedAt = line;
      item.message += ` ${t('task.restNotRun')}`;
    }
    turn.items.push(item);
    // A hover by name lets the next lines run (written by name, they wait for what it reveals).
    // A click under check, a sentence kept back: the brain answers first.
    if ((WAITS_RESULT.has(cmd.verb) && !(cmd.verb === 'hover' && cmd.name && result?.ok)) || result?.aiming || result?.code === 'say_doubtful') turn.waitResult = true;
    // Done: the task stops right away, which also cuts the stream.
    if (cmd.verb === 'done') finishDone(r);
  };
}

// Dec 20 2026 (actions repeated without progress are a common way to get stuck).
// The same action line, without effect, from turn to turn: from the third time, the brain is
// told plainly to change approach. Only repetitions WITHOUT effect count (an arrow key or a
// "next" that works may be repeated at will); an effect resets the count of that line.
const REPEAT_WARN_AT = 3;
function repeatedNoEffect(r, cmd, result) {
  if (!result || !(STOPS_REST.has(cmd.verb) || XY_VERBS.has(cmd.verb))) return 0;
  const key = String(cmd.raw ?? '').trim().replace(/\s+/g, ' ');
  const seen = (r.noEffectRuns ??= new Map());
  if (!(result.code === 'site_no_reaction' || result.sansEffet)) { seen.delete(key); return 0; }
  const n = (seen.get(key) ?? 0) + 1;
  seen.set(key, n);
  return n >= REPEAT_WARN_AT ? n : 0;
}

// The summary of the chat this tab was opened from, asked for with "help before".
function beforeText(r) {
  const chat = chatBefore(state, r.startTabId);
  return chat ? t('prompt.beforeDigest', { digest: neutralize(chatDigest(chat)) }) : t('task.beforeNone');
}

// The next message to the brain: the turn's results, the automatic image (view
// on), the Capture mode list and what the senses noted. null if stopped.
async function nextMessage(r, turn, lastMode) {
  const { signal } = r.controller;
  const { items } = turn;
  // Speed (step 1): an action changed the page and the brain asked for neither a reading
  // nor an image. Mokal waits for the page to be ready, re-reads it and joins the reading
  // to the results: the turn that only wrote "observe" is saved. Same rules as an
  // observe (sensitive page, hidden instructions); Capture mode has its own list below,
  // and with the view on the automatic image shows the page.
  if (!r.continuous && !visionActive(r) && r.acted && !items.some((it) => it.payload || it.image)) {
    dispatch({ type: 'step.start', line: 'observe' });
    const { result } = await runStep(r, { verb: 'observe', auto: true });
    if (run !== r || signal.aborted) return null;
    if (result) {
      const item = { line: t('prompt.autoRead'), message: result.message ?? '' };
      if (result.ok && !result.inchange) item.payload = getLastObservation()?.payload;
      items.push(item);
    }
  } else if (!r.continuous && r.acted && !items.some((it) => it.payload)) {
    // View on: the image shows the page, but no reading went with it; the #N numbers
    // are those of the previous reading (the results said "the new reading follows").
    items.push({ line: t('prompt.autoRead'), message: t('task.noReadViewOn') });
  }
  // Dec 22 2026: no image when the brain already has it: no line of the turn touched the page and
  // its list of elements, read again, has not moved. 0.2 to 0.3 s saved per such turn.
  const still = r.continuous && !turn.touched && !r.unseenDraw && !items.some((it) => it.payload || it.image) && viewOnTarget(r);
  let list = still ? await captureList(r) : null;
  if (run !== r || signal.aborted) return null;
  // Phase 22: view on, an automatic image (unless `look` just took one).
  const auto = list?.same ? { text: t('task.autoImageSkipped') } : items.some((it) => it.image) ? null : await autoImage(r, items);
  if (run !== r || signal.aborted) return null;
  list ??= r.continuous && !items.some((it) => it.payload) ? await captureList(r) : { text: '' };
  if (run !== r || signal.aborted) return null;
  const heard = sensesOn() ? sensesRead() : '';
  const tabs = await tabsLine(r);
  if (run !== r || signal.aborted) return null;
  const text = resultsMessage({ items, mode: state.task.mode, modeChanged: state.task.mode !== lastMode, noDone: !turn.waitResult && !turn.failedAt })
    + (items.some((it) => it.before) ? `\n\n${beforeText(r)}` : '')
    + (tabs ? `\n${tabs}` : '') + (auto ? `\n${auto.text}` : '') + (list.text ? `\n${list.text}` : '') + (heard ? `\n${heard}` : '');
  // The image with what was just drawn on top of the page: said, or it would pass for the page's.
  const drawn = turn.annotated && (auto?.image || items.some((it) => it.image)) ? `\n${t('task.annotationsOnImage')}` : '';
  const parts = [{ text: text + drawn }];
  for (const it of items) if (it.image) parts.push(it.image);
  if (auto?.image) parts.push(auto.image);
  // Screen unchanged after the gesture: the brain is told so, it has seen the result. Without this,
  // a click with no visible effect had its done refused turn after turn (Dec 22 2026).
  if (auto?.image || auto?.same) r.unseenDraw = false;
  // The parts of the instructions this page calls for, unless the discussion already holds them.
  const lo = getLastObservation();
  const obs = lo?.tabId === r.target.tabId ? lo.obs : null;
  const wanted = partsFor({ mode: state.task.mode, obs, moving: keepsMoving(r.target.tabId), listening: sensesOn() });
  const next = giveParts({ role: 'user', parts }, r.convo, wanted, items.map((it) => it.part).filter(Boolean));
  return joinSkills(r, next, items.map((it) => it.skill).filter(Boolean));
}

// Skills (lib/skills.js) during the task: the one the brain asked for, and those of the site the task
// has just reached.
async function joinSkills(r, message, ids) {
  // pendingUrl: a slow page the task has just opened still shows the address of the one before.
  const tab = await chrome.tabs.get(r.target.tabId).catch(() => null);
  const host = hostOf(tab?.pendingUrl || tab?.url);
  const moved = host !== r.skillHost;
  r.skillHost = host;
  if (!moved && !ids.length) return message;
  const skills = await getSkills();
  const choice = moved ? chooseSkills({ skills, host, request: state.task.request, active: discussionSkills(r.convo) }) : { use: [], offer: [], off: [] };
  saySkills({ used: giveSkills(message, r.convo, { skills, ...choice, asked: skills.filter((s) => ids.includes(s.id)) }) });
  return message;
}
async function askSkill(r, name) {
  const skill = askedSkill(name, await getSkills(), r.skillHost);
  return skill ? { ok: true, skill: skill.id, message: t('task.skillGiven', { name: skill.name }) }
    : { ok: false, code: 'skill_unknown', message: t('task.skillUnknown', { name }) };
}
// The chat and the log say which skills served this request, even when the discussion already held them.
function saySkills({ used, off = [] }) {
  if (used.length || off.length) dispatch({ type: 'task.skills', used, off });
}
