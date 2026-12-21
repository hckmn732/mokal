// Task senses (phase 26): watch (wait for an event from the senses
// log, judged when needed by a small watcher model), prewatch and reflex
// (click the spots of a color, in the page, at the pace of the stream).

import { sleep } from '../util.js';
import { startStream } from '../capture.js';
import { modelTurn } from '../models/providers.js';
import { sensesStart, sensesOn, sensesRead, sensesWait, prewatch, onReflex, noteReflex } from '../senses.js';
import { dispatch } from './core.js';
import { streamOptions, ensureEar, holdStream, releaseStream } from './vision.js';
import { t } from '../i18n.js';
import * as act from '../act.js';
import * as overlay from '../overlay.js';
import { keyRefusal, driveRefusal } from './actions.js';
import { state } from './core.js';
import { getImageSpace } from './vision.js';
import { zoneEndHint } from '../zone-rule.js';
import { scopedExec } from '../scope.js';

let reflexRun = null; // { r, end }: reflex in progress
export async function doSense(r, cmd) {
  const { tabId } = r.target;
  const signal = r.controller.signal;
  if (cmd.verb === 'prewatch') return prewatch(tabId);
  if (cmd.verb === 'watch') {
    if (!sensesOn()) {
      // Listening turned off in the settings: we turn it on for this task.
      ensureEar(r.settings);
      try { sensesStart(tabId); await startStream(tabId, streamOptions()); } catch (e) { return { ok: false, code: 'listening_failed', message: t('task.listeningFailed', { error: e.message }) }; }
    }
    const t0 = Date.now();
    const until = t0 + cmd.s * 1000;
    const veilleur = cmd.question ? autoWatcher(r.settings.provider) : '';
    let asked = 0;
    for (;;) {
      const ev = await sensesWait(cmd.kinds, Math.max(0, until - Date.now()), signal);
      if (signal.aborted) return { ok: false, code: 'halted', message: t('task.halted') };
      if (!ev) return { ok: true, message: t('task.watchNothing', { s: cmd.s, asked }) };
      await sleep(600, signal).catch(() => {}); // let what goes with it arrive (end of sentence, subtitle)
      if (!veilleur) return { ok: true, message: t('task.watchEvent', { kind: ev.kind, s: ((Date.now() - t0) / 1000).toFixed(1) }) };
      asked++;
      const yes = await askWatcher(r, veilleur, cmd.question, signal);
      if (yes) return { ok: true, message: t('task.watcherYes', { model: veilleur, s: ((Date.now() - t0) / 1000).toFixed(1), asked }) };
      if (Date.now() >= until) return { ok: true, message: t('task.watcherAlwaysNo', { s: cmd.s, asked }) };
    }
  }
  if (cmd.verb === 'reflex' && cmd.zone) {
    // The key is judged once, before starting, on the focused element: Mokal will then press it
    // without asking. One that would need a confirmation (Enter on "Pay") is refused.
    if (state.task?.mode !== 'drive') return { ok: false, code: 'mode_no_action', message: t('task.reflexZoneDrive') };
    const dr = await driveRefusal();
    if (dr) return dr;
    const no = await keyRefusal(r, [cmd.key], cmd.raw ?? `reflex zone … key "${cmd.key}"`);
    if (no === null) return { ok: false, code: 'halted', message: t('task.halted') };
    if (no) return no.code === 'tap_needs_confirmation' ? { ...no, code: 'reflex_needs_confirmation', message: t('task.reflexZoneConfirm', { key: cmd.key }) } : no;
    const sp = getImageSpace();
    if (!sp?.w || sp.tabId !== tabId) return { ok: false, code: 'reflex_no_image', message: t('task.reflexZoneNoImage') };
    try { await startStream(tabId, streamOptions()); } catch (e) { return { ok: false, code: 'reflex_no_stream', message: t('task.reflexNoStream', { error: e.message }) }; }
    const z = cmd.zone;
    const zone = { x: z.x / sp.w, y: z.y / sp.h, w: z.w / sp.w, h: z.h / sp.h };
    return runReflex(r, cmd, zone);
  }
  if (cmd.verb === 'reflex') {
    try { await startStream(tabId, streamOptions()); } catch (e) { return { ok: false, code: 'reflex_no_stream', message: t('task.reflexNoStream', { error: e.message }) }; }
    return runReflex(r, cmd);
  }
  return { ok: false, code: 'unknown_command', message: t('task.unknownCommand') };
}

// Watcher chosen automatically based on the provider (empty field in the settings).
function autoWatcher(provider) {
  if (provider === 'anthropic') return 'claude-haiku-5-5';
  if (provider === 'deepseek') return 'deepseek-flash';
  return '';
}

// The watcher: a small model ("veilleur" setting) reads the recent lines of the
// senses log and answers YES or NO. It sees no image: a few hundred
// tokens per consultation.
async function askWatcher(r, model, question, signal) {
  const s = r.settings;
  const cfg = { ...s, [s.provider]: { ...s[s.provider], model } };
  const journal = sensesRead({ all: true, max: 25 });
  let text = '';
  const out = { onUsage: (u) => dispatch({ type: 'usage.add', ...u, tour: 0 }) };
  try {
    for await (const chunk of modelTurn(cfg, { system: t('task.watcherSystem'), messages: [{ role: 'user', parts: [{ text: `${t('task.watcherQuestion', { question })}\n${journal || t('task.watcherEmptyLog')}` }] }], signal, clock: () => {}, out })) {
      text += chunk;
      if (text.length > 20) break;
    }
  } catch { return true; } // watcher down: wake the brain rather than miss the event
  return /^\s*(oui|yes)/i.test(text); // French or English prompt
}

function runReflex(r, cmd, zone = null) {
  const { tabId } = r.target;
  const t0 = Date.now();
  return new Promise((resolve) => {
    const lat = [];
    const pressAt = []; // when each press was sent (zone rule), for the report on a frozen screen
    let clicks = 0;
    let busy = 0;
    const end = async (why, info = {}) => {
      if (reflexRun?.r !== r) return;
      reflexRun = null;
      if (zone) overlay.effect(tabId, 0, 'still', [false]).catch(() => {});
      releaseStream('reflexe');
      onReflex(null);
      const st = await chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'reflex-stop' }).catch(() => ({}));
      const avg = lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) : null;
      const sorted = [...lat].sort((a, b) => a - b);
      const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : null;
      const secs = ((Date.now() - t0) / 1000).toFixed(1);
      const scan = info.scanMs ?? st?.scanMs;
      clearTimeout(guard);
      let msg = t(zone ? 'task.reflexZoneDone' : 'task.reflexDone', { hex: cmd.hex, key: cmd.key, why: t(why === 'max' ? 'task.reflexWhyMax' : why === 'temps' ? 'task.reflexWhyTime' : why === 'fige' ? 'task.reflexWhyFrozen' : 'task.reflexWhyStopped'), clicks, s: secs, avg, p95, scan, frames: st?.frames });
      // Facts, then one hint when the screen froze (Fable, Dec 21: moved here from the system prompt).
      if (zone && why === 'fige' && info.frozenAt) {
        const before = pressAt.filter((p) => p <= info.frozenAt + 50);
        const s1 = (ms) => (ms / 1000).toFixed(2).replace('.', t('task.decimalSep'));
        msg += ` ${before.length ? t('task.reflexZoneFrozenAfter', { s: s1(info.frozenAt - before.at(-1)), n: before.length }) : t('task.reflexZoneFrozenNone', { s: s1(info.frozenAt - t0) })}`;
        if (pressAt.length) msg += ` ${t('task.reflexZonePressTimes', { list: pressAt.slice(-5).map((p) => s1(p - t0)).join(' ; ') })}`;
        const hint = zoneEndHint({ why, afterPress: before.length ? (info.frozenAt - before.at(-1)) / 1000 : null });
        if (hint) msg += ` ${t(hint === 'late' ? 'task.reflexZoneLate' : 'task.reflexZoneEarly')}`;
      }
      noteReflex(msg);
      resolve({ ok: true, clicks, latences: lat, message: `${msg} ${t('task.reflexLookFirst')}` });
    };
    reflexRun = { r, end };
    holdStream('reflexe');
    if (zone) overlay.effect(tabId, 0, 'still', [true]).catch(() => {});
    // Still page: with no new image, the stream does not wake the reflex; the
    // time limit is therefore enforced here as well.
    const guard = setTimeout(() => end('temps'), cmd.s * 1000 + 300);
    r.controller.signal.addEventListener('abort', () => clearTimeout(guard), { once: true });
    onReflex(async (m) => {
      if (m.cmd === 'reflex-end') { while (busy) await sleep(5); end(m.why, m); return { ok: true }; }
      if (zone && busy) return { ok: true }; // a press still going: this sighting is the same obstacle
      busy++;
      try {
        if (zone) {
          pressAt.push(Date.now());
          const res = await act.press(r.target, null, cmd.key, 'drive', { signal: r.controller.signal });
          if (!res?.ok) return { ok: true };
        } else await scopedExec({ target: { tabId }, func: reflexClick, args: [m.x, m.y] });
        clicks++;
        lat.push(Date.now() - m.frameAt);
      } catch { /* page gone */ } finally { busy--; }
      return { ok: true };
    });
    chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'reflex-start', rgb: cmd.rgb, tol: cmd.tol, max: cmd.max, ms: cmd.s * 1000, zone, lead: cmd.lead ?? null }).catch(() => end('stopped'));
    r.controller.signal.addEventListener('abort', () => end('stopped'), { once: true });
  });
}

// Scripted click at the point (fraction of the window): pointer then mouse, like clickxy.
function reflexClick(nx, ny) {
  const x = nx * innerWidth;
  const y = ny * innerHeight;
  const el = document.elementFromPoint(x, y) ?? document.body;
  const init = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, button: 0 };
  el.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  el.dispatchEvent(new MouseEvent('mousedown', { ...init, buttons: 1 }));
  el.dispatchEvent(new PointerEvent('pointerup', { ...init, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  el.dispatchEvent(new MouseEvent('mouseup', { ...init, buttons: 0 }));
  el.dispatchEvent(new MouseEvent('click', { ...init, buttons: 0 }));
}

// Stopping task r: its reflex in progress stops.
export function stopReflexFor(r) {
  if (reflexRun?.r === r) reflexRun.end('stopped');
}
