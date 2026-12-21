// MCP, extension side.
//
// The gateway (gateway/mokal-mcp.mjs) is started by the MCP client and listens on
// 127.0.0.1. Mokal connects to it when MCP is enabled in the settings (disabled
// by default), with the pairing token entered once.
//
// Rules:
//  - A task coming from MCP runs in Guide (no action) unless a mode is requested; Drive stays refused
//    without the consent given in the panel; every action goes through the gate, and
//    anything committing waits for your confirmation in the panel (refused if it is closed).
//  - Reading a restricted page (list of restricted sites) is refused.
//  - The displayed state is true: "connected" only after the gateway has answered
//    the token.

import { getSettings } from './settings.js';
import { observe, getLastObservation } from './observe.js';
import { pinTarget } from './target.js';
import { isListed } from './gate.js';
import { t } from './i18n.js';
import { inScope, outOfScopeMessage } from './scope.js';

const PROTOCOL = 'mokal.v1';
const PING_MS = 20000;
const RETRY_MIN_MS = 2000;
const RETRY_MAX_MS = 30000;
const TASK_MAX_MS = 180000;
const TOKEN_KEY = 'mcpToken';

let tasks = null; // { startTask, stopTask, getState, subscribe }
let ws = null;
let retryMs = RETRY_MIN_MS;
let retryTimer = null;
let pingTimer = null;
let refused = false;
// The first message is resolved when read (the language is known by then).
let S = { state: 'off', get message() { return t('voice.mcpOff'); }, port: null, at: 0 };
const listeners = new Set();

export const wire = (t) => { tasks = t; };
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const getMcpState = () => ({ ...S });
function setS(patch) {
  S = { ...S, ...patch, at: Date.now() };
  for (const fn of listeners) { try { fn(getMcpState()); } catch { /* panel closed */ } }
}

export async function hasToken() {
  return !!(await chrome.storage.local.get(TOKEN_KEY))[TOKEN_KEY];
}

// Pairing token: a local secret between Mokal and the gateway on this
// computer (not a provider key). Kept so it is not asked for again.
export async function setToken(raw) {
  const tok = String(raw ?? '').trim();
  if (tok.length < 16 || tok.length > 200 || /\s/.test(tok)) return { ok: false, code: 'token_invalid', message: t('voice.mcpTokenInvalid') };
  await chrome.storage.local.set({ [TOKEN_KEY]: tok });
  refused = false;
  await sync(true);
  return { ok: true };
}

export async function forgetToken() {
  await chrome.storage.local.remove(TOKEN_KEY);
  await sync(true);
  return { ok: true };
}

function close() {
  clearTimeout(retryTimer);
  clearInterval(pingTimer);
  retryTimer = null;
  const w = ws;
  ws = null;
  if (w && w.readyState <= WebSocket.OPEN) w.close(1000, 'fin');
}

// Brings the connection in line with the settings. again: settings changed.
export async function sync(again = false) {
  const s = await getSettings();
  const token = (await chrome.storage.local.get(TOKEN_KEY))[TOKEN_KEY];
  if (again) { close(); retryMs = RETRY_MIN_MS; }
  if (!s.mcp.enabled) { close(); setS({ state: 'off', message: t('voice.mcpOff'), port: s.mcp.port }); return; }
  if (!token) { close(); setS({ state: 'no_token', message: t('voice.mcpNoToken'), port: s.mcp.port }); return; }
  if (refused) return;
  if (ws && ws.readyState <= WebSocket.OPEN) return;
  connect(s.mcp.port, token);
}

async function hmacHex(key, msg) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function connect(port, token) {
  setS({ state: 'connecting', message: t('voice.mcpConnecting', { port }), port });
  let w;
  try {
    w = new WebSocket(`ws://127.0.0.1:${port}/mokal`, [PROTOCOL]);
  } catch (e) {
    setS({ state: 'waiting', message: t('voice.mcpUnreachable', { message: String(e.message) }) });
    return retry();
  }
  ws = w;
  let welcomed = false;
  // Pairing in both directions (audit of 18 Dec. 2026, S-3): the token is never
  // sent, and Mokal only obeys a gateway that has proven it knows it.
  const nc = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  w.onopen = () => w.send(JSON.stringify({ type: 'hello', nc }));
  w.onmessage = (ev) => {
    let m;
    try { m = JSON.parse(ev.data); } catch { return; }
    if (m.type === 'challenge') {
      hmacHex(token, `server:${nc}`).then(async (want) => {
        if (typeof m.proof !== 'string' || m.proof !== want || typeof m.ns !== 'string') {
          refused = true;
          setS({ state: 'refused', message: t('voice.mcpGatewayRefusesOrFake') });
          w.close();
          return;
        }
        send(w, { type: 'proof', proof: await hmacHex(token, `client:${m.ns}`) });
      });
    } else if (m.type === 'welcome') {
      welcomed = true;
      retryMs = RETRY_MIN_MS;
      setS({ state: 'connected', message: t('voice.mcpConnected', { port }), version: m.version });
      clearInterval(pingTimer);
      // A regular exchange keeps the worker alive while MCP is connected.
      pingTimer = setInterval(() => { if (w.readyState === WebSocket.OPEN) w.send(JSON.stringify({ type: 'ping' })); }, PING_MS);
    } else if (m.type === 'refused') {
      refused = true;
      setS({ state: 'refused', message: t('voice.mcpRefused') });
    } else if (m.type === 'call') {
      if (!welcomed) return; // never a command before pairing is complete
      handle(m.name, m.args ?? {})
        .then((result) => send(w, { type: 'result', id: m.id, ok: result?.ok !== false, result }))
        .catch((e) => send(w, { type: 'result', id: m.id, ok: false, result: { ok: false, message: t('voice.unexpectedError', { message: String(e.message) }) } }));
    }
  };
  w.onclose = (ev) => {
    clearInterval(pingTimer);
    if (ws !== w) return; // closed by us
    ws = null;
    if (refused) return;
    setS({
      state: 'waiting',
      message: welcomed
        ? t('voice.mcpDisconnected', { reason: ev.reason ? ` (${ev.reason})` : '' })
        : t('voice.mcpNotFound', { port }),
    });
    retry();
  };
}

function send(w, msg) {
  if (w.readyState === WebSocket.OPEN) w.send(JSON.stringify(msg));
}

function retry() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => { retryTimer = null; sync(); }, retryMs);
  retryMs = Math.min(RETRY_MAX_MS, retryMs * 2);
}

// --- Tools --------------------------------------------------------------------------

async function shownTab() {
  const w = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
  if (!w) return null;
  const [tab] = await chrome.tabs.query({ active: true, windowId: w.id });
  if (!tab || tab.url?.startsWith(chrome.runtime.getURL(''))) return null;
  return tab;
}

const originOf = (url) => { try { return new URL(url).origin; } catch { return null; } };
// Task statuses as the MCP client sees them (the extension's own names stay inside).
const STATUS_OUT = { en_cours: 'running', en_pause: 'paused', terminee: 'done', arretee: 'stopped', echec: 'failed', interrompue: 'interrupted' };
const statusOut = (st) => STATUS_OUT[st] ?? st;

export async function handle(name, args) {
  if (!tasks) return { ok: false, message: t('voice.mokalNotReady') };
  switch (name) {
    case 'mokal_status': {
      const st = tasks.getState();
      const tab = await shownTab();
      const shown = tab && await inScope(tab) ? tab : null; // a page out of Mokal's scope is not named
      const t = st.task;
      return {
        ok: true,
        mode: st.mode,
        task: t ? { request: t.request, status: statusOut(t.status), mode: t.mode, outcome: t.outcome?.message ?? null } : null,
        page: shown ? { title: shown.title ?? '', origin: originOf(shown.url) } : null,
      };
    }
    case 'mokal_observe': {
      const tab = await shownTab();
      if (!tab) return { ok: false, message: t('voice.mcpNoPage') };
      if (!(await inScope(tab))) return { ok: false, code: 'out_of_scope', message: outOfScopeMessage() };
      const s = await getSettings();
      const origin = originOf(tab.url);
      if (isListed(origin, s.blocked)) return { ok: false, code: 'site_held', message: t('voice.mcpSiteHeld') };
      const r = await observe(pinTarget(tab), { force: true });
      if (!r.ok) return { ok: false, code: r.code, message: r.message };
      const lo = getLastObservation();
      return { ok: true, title: tab.title ?? '', origin, summary: r.message, page: lo?.payload ?? '' };
    }
    case 'mokal_task': {
      const request = String(args.request ?? '').trim().slice(0, 2000);
      if (!request) return { ok: false, message: t('voice.emptyRequest') };
      const mode = args.mode ?? 'guide';
      if (mode === 'background') return { ok: false, code: 'mode_removed', message: t('voice.modeRemoved') };
      if (!['guide', 'drive'].includes(mode)) return { ok: false, message: t('voice.unknownMode', { mode: String(mode) }) };
      const w = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
      const id = `mcp-${crypto.randomUUID()}`;
      const r = await tasks.startTask({ id, request, windowId: w?.id, source: 'mcp', mode });
      if (!r.ok) return { ok: false, code: r.code, message: r.code === 'consent_required' ? t('voice.mcpConsentHint', { message: String(r.message) }) : r.message };
      const ended = await new Promise((resolve) => {
        const timer = setTimeout(() => { off(); resolve(null); }, TASK_MAX_MS);
        const check = (st) => {
          const t = st.task;
          if (t?.id === id && !['en_cours', 'en_pause'].includes(t.status)) { clearTimeout(timer); off(); resolve(t); }
        };
        const off = tasks.subscribe(check);
        check(tasks.getState());
      });
      if (!ended) return { ok: false, message: t('voice.mcpTaskTooLong') };
      const lines = ended.steps.filter((x) => x.kind === 'line' && x.result);
      return {
        ok: ended.status === 'terminee',
        status: statusOut(ended.status),
        mode: ended.mode,
        outcome: ended.outcome?.message ?? '',
        steps: lines.map((x) => ({ line: x.line, ok: x.result.ok, message: x.result.message })),
      };
    }
    case 'mokal_stop': {
      const r = tasks.stopTask('mcp');
      return { ok: true, stopped: !r?.rien };
    }
    default:
      return { ok: false, message: t('voice.unknownTool', { name: String(name) }) };
  }
}

// Periodic wake-up: if the worker fell asleep, the connection is resumed.
export function onAlarm(alarm) {
  if (alarm.name === 'mokal-mcp') sync().catch(() => {});
}
export async function boot() {
  try { await chrome.alarms.create('mokal-mcp', { periodInMinutes: 0.5 }); } catch { /* no alarm: resumed at the next wake-up */ }
  await sync().catch(() => {});
}
