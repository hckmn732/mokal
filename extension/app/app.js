// Mokal — Discussion tab.
// - "panel" port to the worker: same protocol as the side panel.
// - Reactive discussion: each state pushed by the worker redraws the turns
//   (request, "say" replies, steps, outcome, confirmation, pause).
// - The target page is chosen explicitly in the selector; Mokal acts only
//   on it, even when the Mokal tab is the one being shown.

import { statusLine, STATUS_LABELS, modeLabel, usageLine, tokenGauge } from '../lib/state.js';
import { holdButton } from './hold.js';
import { estimateCost } from '../lib/prices.js';
import { groupChats, chatBefore, sumUsage, sentTokens } from '../lib/chats.js';
import { mixLine } from '../lib/journal.js';
import { tk } from '../lib/util.js';
import { ANTICIPATE_DEFAULTS } from '../lib/anticipate.js';
import { renderMarkdown } from '../lib/markdown.js';
import { fitInput } from './fit-input.js';
import { dictatedText, heardNow } from './dictated-text.js';
import { showWaiting } from './waiting-view.js';
import { getRoutines } from '../lib/routines.js';
import { skillLabel } from '../lib/journal.js';
import { skillMenu } from './skill-menu.js';
import { t, setLang, getLang, onLangChange, applyDom, SPEECH_LOCALE } from '../lib/i18n.js';
import { attachUi, bindAttachInputs } from './attach-ui.js';

const $ = (id) => document.getElementById(id);
const pending = new Map();
let port = null;
let state = null;
let visionTick = null;
// Page-dependent welcome (phase 21), see welcomeView.
let pageShown = null;     // page seen last time (tab + address without parameters)
let welcomeForced = false;
let lastTaskId = null;
let routines = [];      // lot 9: saved routines (lib/routines.js)
let view = null;
let awaitingConsent = null;
let confirmShown = null;
let confirmTicker = null;
let targetTabs = [];
let selectedTabId = null;
let selfWindowId = null;
let inSidePanel = false;
let targetsTimer = null;
let accessSeq = 0;
let voiceState = null; // what the microphone and speech synthesis have proven (lib/voice.js)
let liveState = null; // true state of the Live session (lib/live.js)

const isActive = (t) => t?.status === 'en_cours' || t?.status === 'en_pause';
const isTargetUrl = (url) => /^(https?|file):/i.test(String(url ?? ''));
const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };
// Locale for numbers, times and dates: follows the interface language.
const loc = () => SPEECH_LOCALE[getLang()] ?? 'fr-FR';

function mk(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = text;
  return el;
}

function showError(result) {
  const el = $('error');
  if (!result || result.ok) { el.hidden = true; el.textContent = ''; return; }
  el.hidden = false;
  el.className = 'error-banner';
  el.textContent = result.message ?? t('panel.unknownError');
}
function showInfo(message) {
  const el = $('error');
  el.hidden = false;
  el.className = 'error-banner info';
  el.textContent = message;
  setTimeout(() => { if (el.textContent === message) el.hidden = true; }, 2500);
}

// --- Port to the worker ------------------------------------------------------------

let stale = false;
function connect() {
  port = chrome.runtime.connect({ name: 'panel' });
  // Tells the worker which window this panel is open in (confirmation in a single place).
  const p = port;
  chrome.windows.getCurrent().then((w) => { try { p.postMessage({ cmd: 'panel-window', windowId: w.id }); } catch { /* port closed */ } }, () => {});
  port.onMessage.addListener((m) => {
    if (m.type === 'state') { stale = false; render((state = m.state)); }
    if (m.type === 'settings') { view = m.view; renderView(view); }
    if (m.type === 'access-changed') refreshAccess();
    if (m.type === 'voice') renderVoice((voiceState = m.voice));
    if (m.type === 'live') renderLive((liveState = m.live));
    if (m.type === 'voices') renderVoice((voiceState = m.state));
    if (m.type === 'reply') {
      const p = pending.get(m.id);
      pending.delete(m.id);
      p?.resolve(m.result);
    }
  });
  port.onDisconnect.addListener(() => {
    port = null;
    stale = true; // the displayed state predates the disconnection until the next "state"
    // We don't prevent asking: the request is sent on reconnection, and the worker
    // plainly refuses it if a task is really running.
    $('run').disabled = false;
    document.body.dataset.status = 'deconnecte';
    $('status').textContent = t('panel.reconnecting');
    setTimeout(reconnect, 150);
  });
}

function reconnect() {
  connect();
  for (const [, p] of pending) port.postMessage(p.message);
  scheduleRefreshTargets();
}

function send(message) {
  const id = crypto.randomUUID();
  const full = { ...message, id };
  return new Promise((resolve) => {
    pending.set(id, { message: full, resolve });
    port?.postMessage(full);
  });
}

// --- Target page -------------------------------------------------------------------

function currentTarget() {
  return targetTabs.find((t) => t.id === selectedTabId) ?? null;
}

// "Page active" bar: title, site, and a true state (ready, followed during a
// task, blocked during a pause, no page).
function renderPagebar(tab) {
  const host = tab ? (hostOf(tab.url) || tab.url || '') : '';
  $('target-current').textContent = tab ? (tab.title || t('panel.untitled')) : t('panel.noWebPage');
  $('page-host').textContent = host.replace(/^www\./, '');
  renderFavicon(tab, host.replace(/^www\./, '')[0] ?? '?');
  const task = state?.task;
  const onIt = tab && task && isActive(task) && task.target?.tabId === tab.id;
  const st = !tab ? 'aucune' : onIt && task.status === 'en_pause' ? 'bloquee' : onIt ? 'suivie' : 'prete';
  $('pagebar').dataset.state = st;
  $('page-state').textContent = t({ aucune: 'panel.pageNone', bloquee: 'panel.paused', suivie: 'panel.pageFollowed', prete: 'panel.pageReady' }[st]);
}

// The page's own icon, from Chrome's favicon cache (no network request); the
// site's initial stays when the page has no icon or while it loads.
function renderFavicon(tab, letter) {
  const fav = $('page-fav');
  const src = tab?.favIconUrl && /^https?:/.test(tab.url ?? '')
    ? chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(tab.url)}&size=64`) : '';
  if (fav.dataset.src === src && (src || fav.textContent === letter)) return;
  fav.dataset.src = src;
  delete fav.dataset.img;
  fav.textContent = letter;
  if (!src) return;
  const img = new Image();
  img.alt = '';
  img.decoding = 'async';
  img.onload = () => { if (fav.dataset.src === src) { fav.replaceChildren(img); fav.dataset.img = '1'; } };
  img.src = src;
}

function updateTargetNote() {
  const tab = currentTarget();
  const sel = $('target');
  renderPagebar(tab);
  onPageMaybeChanged(tab);
  if (!tab) {
    $('target-note').textContent = inSidePanel
      ? t('panel.noteNoPageSide')
      : t('panel.noteNoPageTab');
    return;
  }
  if (inSidePanel) {
    $('target-note').textContent = t('panel.noteSidePanel', { host: hostOf(tab.url) || tab.url });
  } else if (tab.active) {
    $('target-note').textContent = t('panel.noteActive', { host: hostOf(tab.url) || tab.url });
  } else {
    $('target-note').textContent = t('panel.noteBackground', { host: hostOf(tab.url) || t('panel.page') });
  }
  const active = isActive(state?.task);
  sel.disabled = inSidePanel || active || targetTabs.length === 0;
}

function renderTargetSelect() {
  const sel = $('target');
  sel.replaceChildren();
  if (!targetTabs.length) {
    sel.append(new Option(t('panel.noWebPageOpen'), ''));
  } else {
    for (const tab of targetTabs) {
      const label = `${tab.title || t('panel.untitled')} — ${hostOf(tab.url) || tab.url || '?'}`;
      sel.append(new Option(label, String(tab.id)));
    }
    if (selectedTabId != null && targetTabs.some((t) => t.id === selectedTabId)) sel.value = String(selectedTabId);
  }
  updateTargetNote();
}

async function refreshTargets() {
  let tabs = [];
  try { tabs = await chrome.tabs.query({}); } catch { tabs = []; }
  if (inSidePanel) {
    // In the side panel, the target is simply the active tab of the
    // window (like the old panel): the selector has only one entry.
    targetTabs = tabs.filter((t) => t.id != null && isTargetUrl(t.url) && t.active && t.windowId === selfWindowId);
    selectedTabId = targetTabs[0]?.id ?? null;
    renderTargetSelect();
    await refreshAccess();
    return;
  }
  const candidates = tabs
    .filter((t) => t.id != null && isTargetUrl(t.url))
    .sort((a, b) => {
      // First a page from the Mokal tab's window (the one the person was
      // viewing just before), then the most recently used one.
      if (selfWindowId != null && (a.windowId === selfWindowId) !== (b.windowId === selfWindowId)) {
        return a.windowId === selfWindowId ? -1 : 1;
      }
      if (!!a.active !== !!b.active) return a.active ? -1 : 1;
      return (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0);
    });
  // Group mode: only the tabs in Mokal's scope are offered.
  const scoped = await send({ cmd: 'scope.list' }).catch(() => null);
  targetTabs = scoped?.ok ? candidates.filter((x) => scoped.tabIds.includes(x.id)) : candidates;
  if (!targetTabs.some((t) => t.id === selectedTabId)) selectedTabId = targetTabs[0]?.id ?? null;
  renderTargetSelect();
  await refreshAccess();
}

function scheduleRefreshTargets() {
  clearTimeout(targetsTimer);
  targetsTimer = setTimeout(() => { refreshTargets().catch(() => {}); }, 180);
}

async function refreshAccess() {
  const tab = currentTarget();
  const box = $('access');
  if (!tab) { box.hidden = true; return; }
  const seq = ++accessSeq;
  const a = await send({ cmd: 'access.state', windowId: tab.windowId, tabId: tab.id });
  if (seq !== accessSeq) return;
  const btn = $('access-allow');
  // Group mode (Dec 21 2026): add this tab to Mokal's scope, or take it out.
  const sc = $('access-scope');
  sc.hidden = !(a?.page && a.scope === 'groupe' && a.tabId != null);
  sc.textContent = t(a?.outOfScope ? 'panel.scopeAdd' : 'panel.scopeRemove');
  sc.dataset.cmd = a?.outOfScope ? 'scope.admit' : 'scope.release';
  sc.dataset.tab = String(a?.tabId ?? '');
  if (!a?.page) { box.hidden = true; return; }
  box.hidden = false;
  if (a.outOfScope) {
    box.className = 'card access';
    $('access-text').textContent = a.message;
    btn.hidden = true;
  } else if (a.interdite) {
    box.className = 'card access';
    $('access-text').textContent = a.message;
    btn.hidden = true;
  } else if (a.persistent) {
    box.className = 'card access ok';
    $('access-text').textContent = t('panel.accessYes', { site: a.site });
    btn.hidden = true;
  } else {
    box.className = 'card access';
    $('access-text').textContent = a.readable
      ? t('panel.accessPageOnly', { site: a.site })
      : t('panel.accessNo', { site: a.site });
    btn.hidden = false;
    btn.textContent = t('panel.accessAllow', { site: a.site });
    btn.dataset.patterns = (a.patterns ?? []).join(' ');
    btn.dataset.site = a.site ?? '';
  }
}

$('access-scope').addEventListener('click', async () => {
  const r = await send({ cmd: $('access-scope').dataset.cmd, tabId: Number($('access-scope').dataset.tab) });
  if (r && !r.ok) showError(r);
  refreshAccess();
});

$('access-allow').addEventListener('click', async () => {
  const { patterns, site } = $('access-allow').dataset;
  try {
    const granted = await chrome.permissions.request({ origins: (patterns ?? '').split(' ').filter(Boolean) });
    if (granted) showInfo(t('panel.accessGranted', { site }));
    else showError({ ok: false, message: t('panel.accessRefused', { site }) });
  } catch (e) {
    showError({ ok: false, message: t('panel.accessRequestFailed', { error: e.message }) });
  }
  refreshAccess();
});

$('target').addEventListener('change', () => {
  const v = Number($('target').value);
  if (Number.isFinite(v)) selectedTabId = v;
  updateTargetNote();
  refreshAccess();
});

// --- Discussion --------------------------------------------------------------------

function saysOf(task) {
  if (Array.isArray(task.says)) return task.says;
  return (task.steps ?? [])
    .filter((s) => s.kind === 'line' && s.result?.say && s.result.message)
    .map((s) => s.result.message);
}

function stepElement(st, { live = false } = {}) {
  if (st.kind === 'turn') return mk('li', 'turn', t('panel.turnSent', { n: st.n }));
  if (st.kind === 'mode') return mk('li', 'mode', t('panel.modeChanged', { mode: modeLabel(st.mode) }));
  const ok = st.ok ?? st.result?.ok;
  const li = mk('li', ok === true ? 'ok' : ok === false ? 'ko' : 'running');
  li.append(mk('span', 'ico', ok === true ? '✓' : ok === false ? '✕' : '·'));
  li.append(mk('span', 'cmd', st.line ?? '?'));
  let msg = '';
  if (st.result?.message) msg = st.result.message;
  else if (st.why) msg = st.why;
  else if (st.endedAt && st.startedAt) msg = `${Math.round(st.endedAt - st.startedAt)} ms`;
  else if (typeof st.ms === 'number') msg = `${Math.round(st.ms)} ms`;
  else if (!st.endedAt && st.startedAt) msg = t('panel.stepRunning');
  if (msg) li.append(mk('span', 'msg', msg));
  // Mokal's input (type, fill): can be undone as long as the field hasn't changed.
  if (live && st.result?.ok && Array.isArray(st.result.undo) && st.result.undo.length) {
    for (const id of st.result.undo) li.append(btn('undo-btn linklike', t('panel.undo'), { undoId: id }));
  }
  return li;
}

// Table read from the page (extract): shown as is, to copy or download.
const shownTables = [];
function tableCard(tbl) {
  const i = shownTables.push(tbl) - 1;
  const card = mk('section', 'table-card');
  const head = mk('div', 'table-head');
  head.append(mk('div', 'table-title', tbl.title || (tbl.kind === 'liste' ? t('panel.listRead') : t('panel.tableRead'))));
  head.append(mk('span', 'hint', t('panel.tableInfo', { total: tbl.total, cols: tbl.headers.length, shown: tbl.rows.length < tbl.total ? tbl.rows.length : null })));
  card.append(head);
  const wrap = mk('div', 'table-wrap');
  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const trh = document.createElement('tr');
  for (const h of tbl.headers) trh.append(mk('th', '', h));
  thead.append(trh);
  const tbody = document.createElement('tbody');
  for (const row of tbl.rows) {
    const tr = document.createElement('tr');
    for (const c of row) tr.append(mk('td', '', c));
    tbody.append(tr);
  }
  table.append(thead, tbody);
  wrap.append(table);
  card.append(wrap);
  const actions = mk('div', 'result-actions');
  actions.append(btn('table-copy', t('panel.copy'), { table: String(i) }));
  actions.append(btn('table-csv', t('panel.downloadCsv'), { table: String(i) }));
  card.append(actions);
  return card;
}
const tsvOf = (t) => [t.headers, ...t.rows].map((r) => r.map((c) => String(c).replace(/[\t\n]+/g, ' ')).join('\t')).join('\n');
const csvOf = (t) => [t.headers, ...t.rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n');

// Human-readable step ("Task" card): "Read the page",
// "Type "…"", "Click #6 (button "Send")"…
const VERB_TEXT = { observe: 'panel.verbObserve', scroll: 'panel.verbScroll', wait: 'panel.verbWait', back: 'panel.verbBack', forward: 'panel.verbForward', done: 'panel.verbDone', undo: 'panel.verbUndo', say: 'panel.verbSay', cite: 'panel.verbCite', extract: 'panel.verbExtract', help: 'panel.verbHelp', mark: 'panel.verbMark' };
// "click #1 (link "Offer")" → "click the link "Offer"": never a
// number or technical role on screen.
const ROLE_FR = { link: 'panel.roleLink', button: 'panel.roleButton', textbox: 'panel.roleTextbox', searchbox: 'panel.roleSearchbox', checkbox: 'panel.roleCheckbox', radio: 'panel.roleOption', combobox: 'panel.roleList', listbox: 'panel.roleList', menuitem: 'panel.roleMenuitem', tab: 'panel.roleTab', option: 'panel.roleOption', switch: 'panel.roleSwitch', slider: 'panel.roleSlider' };
const roleText = (role) => t(ROLE_FR[role] ?? 'panel.roleElement');
function humanQuoi(q) {
  // The worker quotes names with « » in French and "…" in English.
  return String(q ?? '')
    .replace(/#\d+ \(([\w-]+) « ([^»]*) »\)/g, (_, role, name) => t('panel.roleNamed', { role: roleText(role), name: name.trim() }))
    .replace(/#\d+ \(([\w-]+) "([^"]*)"\)/g, (_, role, name) => t('panel.roleNamed', { role: roleText(role), name: name.trim() }))
    .replace(/#\d+ \(([\w-]+)\)/g, (_, role) => roleText(role))
    .replace(/#\d+/g, () => t('panel.anElement'));
}
const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
function humanStep(st, confirm = null) {
  const line = String(st.line ?? '');
  const q = st.result?.quoi ?? (confirm && !st.result ? confirm.quoi : null);
  if (q) return cap(humanQuoi(q));
  const verb = line.split(/\s+/)[0];
  const quoted = (line.match(/"([^"]*)"/) ?? [])[1];
  const rest = line.slice(verb.length).trim();
  if (verb === 'type') return t('panel.stepType', { text: quoted ?? '…' });
  if (verb === 'fill') { const n = (line.match(/#\d+/g) ?? []).length; return t('panel.stepFill', { n }); }
  if (verb === 'click') return t('panel.stepClick');
  if (verb === 'press') return t('panel.stepPress', { key: quoted ?? humanQuoi(rest) });
  if (verb === 'open') return t('panel.stepOpen', { url: quoted ?? rest });
  if (verb === 'step') return t('panel.stepShow', { text: quoted ?? '' });
  if (verb === 'hover') return t('panel.stepHover');
  if (st.result?.aiming) return t('panel.stepCheckXY');
  if (verb === 'aim') return t('panel.stepAim');
  if (verb === 'clickxy') return t('panel.stepClickXY', { pos: rest.split(/\s+/).join(', ') });
  if (verb === 'dblclickxy') return t('panel.stepDblClickXY', { pos: rest.split(/\s+/).join(', ') });
  if (verb === 'drag') { const [x1, y1, x2, y2] = rest.split(/\s+/); return t('panel.stepDrag', { x1, y1, x2, y2 }); }
  if (verb === 'keys') return t('panel.stepKeys', { text: quoted ?? '…' });
  if (verb === 'media') {
    const [, op, sec] = rest.split(/\s+/);
    const OPS = { play: 'panel.mediaPlay', pause: 'panel.mediaPause', mute: 'panel.mediaMute', unmute: 'panel.mediaUnmute' };
    return op === 'seek' ? t('panel.mediaSeek', { time: `${Math.floor(Number(sec) / 60)}:${String(Math.floor(Number(sec) % 60)).padStart(2, '0')}` }) : t(OPS[op] ?? 'panel.mediaOther');
  }
  return VERB_TEXT[verb] ? t(VERB_TEXT[verb]) : line;
}
function durOf(st) {
  const ms = st.endedAt && st.startedAt ? st.endedAt - st.startedAt : typeof st.ms === 'number' ? st.ms : null;
  return ms == null ? '' : `${(ms / 1000).toLocaleString(loc(), { maximumFractionDigits: 1, minimumFractionDigits: 1 })} s`;
}
const runningStep = (st) => !st.endedAt && !st.result;

// "Task" card (task in progress): the request, then the checked steps, the
// current step spinning (or paused, or waiting for your answer).
const fmtTok = (x) => tk(x, loc());

// Task badge (mockup): "Running", "Paused", "Done", "Stopped", "Failed".
const BADGES = { en_cours: ['run', 'panel.badgeRunning'], en_pause: ['warn', 'panel.badgePaused'], terminee: ['ok', 'panel.outcomeDone'], arretee: ['stopped', 'panel.statusStopped'], echec: ['bad', 'panel.failed'], interrompue: ['bad', 'panel.statusInterrupted'] };
function badgeOf(task, cls = '') {
  const [kind, key] = BADGES[task.status] ?? BADGES.terminee;
  return mk('span', `badge ${kind}${cls ? ` ${cls}` : ''}`, t(key));
}
const CHEV_SVG = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
function thinkingDots() {
  const d = mk('span', 'thinking');
  d.setAttribute('aria-hidden', 'true');
  d.append(mk('i'), mk('i'), mk('i'));
  return d;
}

// Steps of the running task, as in the mockup: ✓ text … duration, the current one pulsing.
function liveSteps(task) {
  const ol = mk('ol', 'task-steps steps');
  const lines = (task.steps ?? []).filter((s) => s.kind === 'line');
  const shown = lines.slice(-7);
  if (lines.length > shown.length) { const more = mk('li', 'more', t('panel.earlierSteps', { n: lines.length - shown.length })); more.dataset.k = 'more'; ol.append(more); }
  const first = lines.length - shown.length;
  for (const [i, st] of shown.entries()) {
    const run = runningStep(st);
    const ok = st.result?.ok ?? st.ok;
    const li = mk('li', run ? (task.status === 'en_pause' ? 'paused' : 'running') : ok === false ? 'ko' : 'ok');
    li.dataset.k = String(first + i); // the step's own number: its animation plays once (markShown)
    li.append(mk('span', 'ico'), mk('span', 'txt', humanStep(st, run ? task.confirm : null)));
    li.append(mk('span', 'dur', run ? (task.confirm ? t('panel.durWaiting') : task.guide ? t('panel.durWaiting') : task.status === 'en_pause' ? t('panel.paused') : t('panel.durRunning')) : durOf(st)));
    if (ok === false && st.result?.message) li.title = st.result.message;
    if (st.result?.ok && Array.isArray(st.result.undo)) for (const id of st.result.undo) li.append(btn('undo-btn linklike', t('panel.undo'), { undoId: id }));
    ol.append(li);
  }
  if (task.status === 'en_cours' && !lines.some(runningStep)) {
    const li = mk('li', 'running');
    li.dataset.k = 'wait';
    li.append(mk('span', 'ico'), mk('span', 'txt', lines.length ? t('panel.mokalDeciding') : t('panel.mokalReading')), mk('span', 'dur', t('panel.thinking')));
    ol.append(li);
  }
  return ol;
}

// Bottom line of a card: ↑ input · ↓ output · ≈ cost (details on hover), then the sites read.
function metaRow(task, active) {
  const row = mk('div', 'task-meta meta');
  const g = tokenGauge(task.usage, active) ?? { entree: 0, sortie: 0, estime: false };
  const info = mk('span', 'task-meta-info');
  const part = (arrow, n, label) => { const x = mk('span', ''); x.append(`${arrow} `, mk('b', '', n), ` ${label}`); return x; };
  info.append(part('↑', fmtTok(g.entree), t('panel.metaIn')), part('↓', `${g.estime ? '≈ ' : ''}${fmtTok(g.sortie)}`, t('panel.metaOut')));
  const s = view?.settings;
  const usd = estimateCost(task.usage, task.brain?.model ?? s?.[s?.provider]?.model);
  if (usd != null && (g.entree || g.sortie)) info.append(mk('span', '', t('panel.costEstimate', { usd: usd < 0.001 ? '< 0,001' : usd.toLocaleString(loc(), { maximumFractionDigits: 3 }) })));
  const ms = task.durationMs ?? (task.startedAt ? (task.endedAt ?? (active ? Date.now() : null)) - task.startedAt : null);
  info.title = [usageLine(task.usage), ms != null && !Number.isNaN(ms) ? fmtDuration(ms) : '', modeLabel(task.mode)].filter(Boolean).join(' · ');
  row.append(info);
  const sites = sitesOf(task);
  if (sites.length) {
    const box = mk('span', 'result-sites');
    box.setAttribute('aria-label', sites.length > 1 ? t('panel.sitesRead') : t('panel.siteRead'));
    for (const h of sites) box.append(siteChip(h));
    row.append(box);
  }
  return row;
}

// "⋯" menu of a card: the actions used less often (listen, replay, log, routine).
function moreMenu(task, said, active) {
  const d = document.createElement('details');
  d.className = 'more';
  const sum = mk('summary', 'sa more-btn', '⋯');
  sum.title = t('panel.moreActions');
  sum.setAttribute('aria-label', t('panel.moreActions'));
  const menu = mk('div', 'menu');
  if (!active) {
    menu.append(btn('mi speak-text', t('panel.listen'), { text: said }));
    menu.append(btn('mi replay', t('panel.replay'), { historyId: task.id }));
  }
  menu.append(btn('mi copy-journal', t('panel.copyJournal'), { taskId: task.id }));
  if (task.conv) menu.append(btn('mi copy-chat-journal', t('panel.copyChatJournal'), { conv: task.conv }));
  menu.append(btn('mi download-journal', t('panel.downloadJournal'), { taskId: task.id }));
  if (!active && task.status === 'terminee') menu.append(btn('mi save-routine', t('panel.saveRoutine'), { taskId: task.id, request: task.request ?? '' }));
  d.append(sum, menu);
  d.addEventListener('toggle', () => { if (d.open) placeMenu(menu); });
  return d;
}
// The ⋯ menu stays whole inside the conversation, whatever the panel's width (audit Dec 20
// 2026: it opened rightwards and its labels were cut at the panel's edge). Below the button,
// right edge on the button's, moved left or right only as much as needed; above the button
// when there is no room below. Checked again when the panel is resized with the menu open.
function placeMenu(menu) {
  const host = menu.parentElement;
  const box = (menu.closest('.conversation') ?? document.documentElement).getBoundingClientRect();
  menu.classList.remove('up');
  menu.style.left = '';
  menu.style.right = '';
  menu.style.maxWidth = `${Math.max(140, box.width - 16)}px`;
  const b = host.getBoundingClientRect();
  const r = menu.getBoundingClientRect();
  const left = Math.max(box.left + 8, Math.min(box.right - 8 - r.width, b.right - r.width));
  menu.style.left = `${Math.round(left - b.left)}px`;
  menu.style.right = 'auto';
  if (r.bottom > box.bottom - 8 && b.top - box.top >= r.height + 8) menu.classList.add('up');
  else if (r.bottom > box.bottom - 8) menu.scrollIntoView({ block: 'nearest' });
}
addEventListener('resize', () => { for (const m of document.querySelectorAll('details.more[open] > .menu')) placeMenu(m); });
document.addEventListener('click', (e) => {
  for (const d of document.querySelectorAll('details.more[open]')) if (!d.contains(e.target) || e.target.closest('.menu button')) d.open = false;
});

// Finished tasks unfolded by a click (Dec 19 2026): kept open across re-renders.
const openSteps = new Set();
function keepOpen(details, id) {
  details.open = openSteps.has(id);
  details.addEventListener('toggle', () => { if (details.open) openSteps.add(id); else openSteps.delete(id); });
}

// One request = the request bubble on the right, then ONE card (mockup): state, steps,
// answer, sources, actions, tokens.
function addTaskTurn(frag, task, { active, summary }) {
  const turn = mk('article', `turn${summary ? ' past' : ' current'}`);
  turn.dataset.taskId = task.id ?? '';
  if (task.request) turn.append(mk('div', 'msg-user', task.request));
  const says = saysOf(task);
  const lines = (task.steps ?? []).filter((s) => (s.kind ?? 'line') === 'line').length;
  const status = task.status ?? 'terminee';
  const bad = ['echec', 'interrompue'].includes(status);
  const warn = status === 'arretee' || /je n'ai pas fait|I didn't do/.test(task.outcome?.message ?? '');
  const card = mk('section', active
    ? `group msg-mokal task-card${task.status === 'en_pause' ? ' paused' : ' running'}`
    : `group msg-mokal result${bad ? ' bad' : warn ? ' warn' : ''}`);
  card.setAttribute('aria-label', active ? t('panel.taskInProgress') : t('panel.taskResult'));
  const ms = task.durationMs ?? (task.startedAt && task.endedAt ? task.endedAt - task.startedAt : 0);
  const dur = ms > 0 ? ` · ${fmtDuration(ms)}` : '';

  if (active) {
    const head = mk('div', 'task-head');
    head.append(badgeOf(task));
    if (task.status === 'en_cours') head.append(thinkingDots());
    head.append(mk('span', 'grow', t('panel.steps', { n: lines })));
    card.append(head, liveSteps(task));
  } else {
    // A click on the head unfolds the steps (and folds them back).
    const recap = mk('button', 'task-head task-recap');
    recap.type = 'button';
    recap.title = t('panel.showSteps');
    recap.setAttribute('aria-expanded', String(openSteps.has(`turn:${task.id}`)));
    const chev = mk('span', `tchev task-recap-chev${openSteps.has(`turn:${task.id}`) ? ' open' : ''}`);
    chev.innerHTML = CHEV_SVG;
    recap.append(badgeOf(task, 'result-title'), mk('span', 'grow task-recap-n', `${t('panel.steps', { n: lines })}${dur}`), chev);
    recap.addEventListener('click', () => {
      const d = card.querySelector('details.activity');
      if (!d) return;
      d.open = !d.open;
      if (d.open) d.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    card.append(recap);
    const steps = (task.steps ?? []).filter((s) => (s.kind ?? 'line') === 'line' || s.kind === 'turn' || s.kind === 'mode');
    if (steps.length) {
      const details = document.createElement('details');
      details.className = 'activity steps';
      details.append(mk('summary', 'sr-only', t('panel.stepDetails', { n: lines })));
      const ol = document.createElement('ol');
      for (const st of steps) ol.append(stepElement(st, { live: !summary }));
      for (const note of (task.notes ?? []).filter((n) => n.code !== 'drive_fallback')) ol.append(mk('li', 'note', note.message));
      details.append(ol);
      keepOpen(details, `turn:${task.id}`);
      details.addEventListener('toggle', () => {
        recap.setAttribute('aria-expanded', String(details.open));
        chev.classList.toggle('open', details.open);
      });
      card.append(details);
    }
  }

  card.append(...skillLines(task));

  const say = mk('div', 'say');
  // Drive impossible → Guide: said in clear, with the way to allow Drive (M1).
  for (const note of (task.notes ?? []).filter((n) => n.code === 'drive_fallback')) {
    const b = mk('div', 'bubble assistant drive-note', note.message);
    const allow = mk('button', 'linklike', t('panel.allowDrive'));
    allow.type = 'button';
    allow.addEventListener('click', () => { pendingDrive = null; $('drive-consent').hidden = false; $('drive-yes').focus(); });
    b.append(' ', allow);
    say.append(b);
  }
  for (const text of says) say.append(mdBubble(text));
  if (!summary) for (const st of task.steps ?? []) if (st.kind === 'line' && st.result?.ok && st.result.table) say.append(tableCard(st.result.table));
  if (!active) resultBody(say, task, says);
  else if (say.childElementCount) {
    const acts = mk('div', 'say-act result-actions');
    acts.append(moreMenu(task, '', true));
    say.append(acts);
  }
  if (say.childElementCount) card.append(say);
  card.append(metaRow(task, active));
  turn.append(card);
  frag.append(turn);
}

// An answer of the brain: its Markdown rendered from a fixed list of elements (lib/markdown.js).
function mdBubble(text) {
  const b = mk('div', 'bubble assistant md');
  b.append(renderMarkdown(text));
  return b;
}

const btn = (cls, text, data = {}) => {
  const b = mk('button', cls, text);
  b.type = 'button';
  Object.assign(b.dataset, data);
  return b;
};
function siteChip(host) {
  const c = mk('span', 'site-chip');
  c.append(mk('b', '', host[0] ?? '?'), document.createTextNode(host));
  return c;
}
function sitesOf(task) {
  if (Array.isArray(task.sites) && task.sites.length) return task.sites;
  const h = hostOf(task.target?.origin ?? task.page?.origin ?? '').replace(/^www\./, '');
  return h ? [h] : [];
}

// Answer part of a finished task: outcome text, quoted passages, Copy / Open as document, ⋯.
function resultBody(say, task, says) {
  // The generic end message says nothing more than the badge: hidden, in either language.
  const text = task.outcome?.message ?? t('panel.taskDone');
  if (text !== t('panel.taskDone', null, 'fr') && text !== t('panel.taskDone', null, 'en')) say.append(mk('p', 'result-text', text));
  // Sources: quoted passages (cite), highlighted in the page.
  const cites = Array.isArray(task.cites) ? task.cites : (task.steps ?? []).map((x) => x.result?.cite).filter(Boolean);
  if (cites.length) {
    const box = mk('div', 'result-cites');
    box.setAttribute('aria-label', t('panel.quotedPassages'));
    const live = state?.task?.id === task.id;
    for (const c of cites) {
      const b = btn(`cite-show src${live ? '' : ' off'}`, '', { k: String(c.k) });
      // The number matches the "[k]" mark highlighted in the page.
      b.append(mk('b', '', '❝'), mk('span', 'cite-k', `[${c.k}]`), document.createTextNode(` ${t('panel.citeQuote', { text: c.texte })}`));
      if (!live) b.disabled = true;
      box.append(b);
    }
    say.append(box);
  }
  const actions = mk('div', 'say-act result-actions');
  const said = [...says, text].join('\n');
  actions.append(btn('sa copy-text', t('panel.copy'), { text: said }));
  if (says.length) actions.append(btn('sa open-doc', t('panel.openDoc'), { text: says.join('\n\n'), title: task.request ?? '' }));
  actions.append(moreMenu(task, said, false));
  say.append(actions);
}

function fmtDuration(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}`;
}

const SUGGESTIONS = ['panel.sugg1', 'panel.sugg2', 'panel.sugg3'];

const RESUME_ICON = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
const REPLAY_ICON = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>';
// --- Welcome ------------------------------------------------------------------------
// Fixed examples, your routines and recent requests: nothing is sent to the model
// before you ask (page suggestions removed on Dec 20 2026).
const DEFAULT_TITLE = 'panel.welcomeTitle'; // French: non-breaking space, the "?" doesn't wrap onto a line by itself
const pageOf = (t) => {
  if (!t) return 'aucune';
  try { const u = new URL(t.url); return `${t.id}|${u.origin}${u.pathname}`; } catch { return `${t.id}|${t.url ?? ''}`; }
};
// Lot 3: each tab has its discussion. A page change in the same tab keeps it on
// screen (R14: the welcome only comes back with "Nouvelle discussion" or in a new tab).
let tabShown = null;
function onPageMaybeChanged(t) {
  const k = pageOf(t);
  if (k === pageShown) return;
  pageShown = k;
  if ((t?.id ?? null) !== tabShown) { tabShown = t?.id ?? null; welcomeForced = false; }
  renderConversation();
  renderElsewhere();
}
// The discussion of the tab shown.
const tabConv = () => (selectedTabId != null ? state?.convs?.[selectedTabId] ?? null : null);
// Task running in another tab (Q5: never a switch on its own; "Y aller" does it on demand).
function taskElsewhere() {
  const task = state?.task;
  return isActive(task) && task.target?.tabId != null && task.target.tabId !== selectedTabId ? task : null;
}
function renderElsewhere() {
  const task = taskElsewhere();
  $('elsewhere').hidden = !task;
  if (task) $('elsewhere-text').textContent = t('panel.taskElsewhere', { title: task.target.title || hostOf(task.target.origin ?? '') || '…' });
}
$('elsewhere-go').addEventListener('click', async () => {
  const task = taskElsewhere();
  if (!task) return;
  const tab = await chrome.tabs.update(task.target.tabId, { active: true }).catch(() => null);
  if (tab?.windowId != null) chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
});
$('elsewhere-stop').addEventListener('click', () => send({ cmd: 'stop', via: 'bouton' }));
function rerenderWelcome() {
  const old = document.querySelector('#conversation .welcome');
  if (old) old.replaceWith(welcomeView(state?.history ?? []));
}
function welcomeView(hist) {
  const welcome = mk('div', 'welcome');
  const h2 = mk('h2', '', t(DEFAULT_TITLE));
  const sub = mk('p', 's', t(state?.mode === 'guide' ? 'panel.welcomeSubGuide' : 'panel.welcomeSubDrive'));
  const sug = mk('div', 'suggestions');
  sug.setAttribute('aria-label', t('panel.suggestions'));
  for (const text of SUGGESTIONS.map((k) => t(k))) sug.append(btn('suggestion', text, { text }));
  welcome.append(h2, sub, sug); // the logo is already in the header just above
  // Lot 9: your routines, one click to run them on this page.
  if (routines.length) {
    const card = mk('section', 'routines');
    card.append(mk('h3', '', t('panel.routines')));
    const row = mk('div', 'suggestions');
    for (const r of routines.slice(0, 6)) {
      const b = btn('suggestion routine-run', `▶ ${r.name}`, { routineId: r.id, request: r.request });
      b.title = r.request;
      b.setAttribute('aria-label', t('panel.runRoutine', { name: r.name }));
      row.append(b);
    }
    card.append(row);
    welcome.append(card);
  }
  // Opened from a tab that has a chat: its summary is kept, and can be continued here.
  const before = chatBefore(state, selectedTabId);
  if (before) {
    const card = mk('p', 'from-chat', `${t('panel.fromChat', { request: before.title })} `);
    card.append(btn('resume linklike', t('panel.fromChatContinue'), { conv: before.conv, historyId: before.last.id }));
    welcome.append(card);
  }
  if (hist.length) {
    const card = mk('section', 'recents');
    const head = mk('div', 'recents-head');
    head.append(mk('h3', '', t('panel.recent')), mk('span', '', t('panel.keptInChrome')));
    card.append(head);
    for (const chat of groupChats(hist).slice(0, 3)) card.append(recentRow(chat));
    welcome.append(card);
  }
  return welcome;
}

// One line per chat (Dec 22 2026: each request looked like a session of its own): its first
// request, how many there are, and the last one's time and state. A click opens the whole chat.
function recentRow(chat) {
  const { last } = chat;
  const row = mk('div', 'recent');
  const tx = chat.conv ? btn('resume r-text', '', { conv: chat.conv, historyId: last.id }) : mk('div', 'r-text');
  tx.append(mk('span', 'r-req', chat.title));
  tx.append(mk('span', 'r-meta', [t('panel.requests', { n: chat.items.length }), when(last.startedAt), (STATUS_LABELS[last.status] ?? last.status ?? '').toLowerCase()].filter(Boolean).join(' · ')));
  row.append(tx);
  if (chat.conv) {
    tx.title = t('panel.continueChat');
    tx.setAttribute('aria-label', t('panel.openChatReq', { request: chat.title }));
    const icon = mk('span', 'r-icon');
    icon.innerHTML = RESUME_ICON;
    tx.append(icon);
  } else {
    const b = btn('replay icon-only', '', { historyId: last.id });
    b.title = t('panel.replay');
    b.setAttribute('aria-label', t('panel.replayReq', { request: chat.title }));
    b.innerHTML = REPLAY_ICON;
    row.append(b);
  }
  return row;
}

function when(at) {
  if (!at) return '';
  const d = new Date(at);
  return d.toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit' });
}

// --- History -----------------------------------------------------------------------

let historyFilter = 'tout';
const FILTERS = {
  tout: () => true,
  terminee: (h) => h.status === 'terminee',
  arretee: (h) => h.status === 'arretee',
  echec: (h) => h.status === 'echec' || h.status === 'interrompue',
};
function dayLabel(at) {
  const d = new Date(at);
  const today = new Date();
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return t('panel.today');
  if (d.toDateString() === y.toDateString()) return t('panel.yesterday');
  return d.toLocaleDateString(loc(), { weekday: 'long', day: 'numeric', month: 'long' });
}
function renderHistory() {
  if (document.body.dataset.pane !== 'history') return;
  const q = $('history-search').value.trim().toLowerCase();
  const all = (state?.history ?? []).slice(); // most recent first
  const items = all.filter(FILTERS[historyFilter]).filter((h) => !q
    || `${h.request ?? ''} ${(sitesOf(h)).join(' ')} ${h.outcome?.message ?? ''}`.toLowerCase().includes(q));
  const list = $('history-list');
  const frag = document.createDocumentFragment();
  if (!items.length) frag.append(mk('p', 'h-empty', all.length ? t('panel.noMatch') : t('panel.noRequestYet')));
  let day = null;
  for (const chat of groupChats(items)) {
    const d = dayLabel(chat.last.startedAt ?? 0);
    if (d !== day) { day = d; frag.append(mk('h3', 'eyebrow day', d)); }
    frag.append(chat.items.length > 1 ? historyChat(chat, !!q) : historyItem(chat.items[0], false));
  }
  list.replaceChildren(frag);
}
// A chat of the history: one line, its requests inside, in their order. A search opens it.
function historyChat(chat, open) {
  const it = document.createElement('details');
  it.className = 'h-chat';
  keepOpen(it, `chat:${chat.key}`);
  if (open) it.open = true;
  const sum = document.createElement('summary');
  sum.append(mk('span', 'h-req', chat.title), mk('span', 'h-count', t('panel.requests', { n: chat.items.length })));
  sum.append(mk('span', 'h-sub', [when(chat.last.startedAt), [...new Set(chat.items.flatMap(sitesOf))].join(', ')].filter(Boolean).join(' · ')));
  const body = mk('div', 'h-body');
  for (const h of chat.items) body.append(historyItem(h, true));
  const row = mk('div', 'row');
  row.append(btn('resume primary', t('panel.continue'), { conv: chat.conv, historyId: chat.last.id }), btn('copy-chat-journal', t('panel.copyChatJournal'), { conv: chat.conv }));
  body.append(row);
  it.append(sum, body);
  return it;
}
// The skills used (lib/skills.js): a group is not named apart when one of its sub-skills is.
function skillLines({ skills = [] }) {
  const used = skills.filter((s) => s.why !== 'off' && !skills.some((x) => x.group === s.name && !s.group));
  const off = skills.filter((s) => s.why === 'off');
  return [
    ...(used.length ? [mk('p', 'skills-used', t('panel.skillsUsed', { n: used.length, list: used.map(skillLabel).join(', ') }))] : []),
    ...(off.length ? [mk('p', 'skills-used off', t('panel.skillsOff', { list: off.map(skillLabel).join(', ') }))] : []),
  ];
}

// One request of the history. inChat: "Continue" is on its chat.
function historyItem(h, inChat) {
  const it = document.createElement('details');
  it.className = 'h-item';
  it.dataset.id = h.id;
  keepOpen(it, `hist:${h.id}`);
  const sum = document.createElement('summary');
  sum.append(mk('span', 'h-req', h.request ?? ''));
  const st = h.status ?? '?';
  // Same badge as the task card (audit Dec 20 2026: "Stopped" was orange here, red there).
  sum.append(BADGES[st] ? badgeOf({ status: st }) : mk('span', 'badge warn', STATUS_LABELS[st] ?? st));
  sum.append(mk('span', 'h-sub', [when(h.startedAt), modeLabel(h.mode), sitesOf(h).join(', ')].filter(Boolean).join(' · ')));
  it.append(sum);
  const body = mk('div', 'h-body');
  body.append(...skillLines(h));
  for (const say of h.says ?? []) body.append(mk('p', '', say));
  if (h.outcome?.message) body.append(mk('p', 'hint', h.outcome.message));
  const stats = mk('div', 'h-stats');
  const n = (h.steps ?? []).length;
  stats.append(mk('span', '', t('panel.steps', { n })));
  if (h.durationMs) stats.append(mk('span', '', fmtDuration(h.durationMs)));
  if (h.usage?.tours) stats.append(mk('span', '', t('panel.turns', { n: h.usage.tours })));
  if (h.brain?.model) stats.append(mk('span', '', h.brain.model));
  body.append(stats);
  // The steps, as in the discussion (Dec 19 2026).
  const hSteps = (h.steps ?? []).filter((x) => (x.kind ?? 'line') === 'line' || x.kind === 'turn' || x.kind === 'mode');
  if (hSteps.length) {
    const wrap = mk('div', 'activity h-steps');
    const ol = document.createElement('ol');
    for (const x of hSteps) ol.append(stepElement(x));
    wrap.append(ol);
    body.append(wrap);
  }
  const row = mk('div', 'row');
  if (h.conv && !inChat) row.append(btn('resume primary', t('panel.continue'), { conv: h.conv, historyId: h.id }));
  row.append(btn(h.conv ? 'replay' : 'replay primary', t('panel.replay'), { historyId: h.id }), btn('copy-text', t('panel.copySummary'), { text: [...(h.says ?? []), h.outcome?.message ?? ''].filter(Boolean).join('\n') }), btn('copy-journal', t('panel.journal'), { taskId: h.id }));
  body.append(row);
  it.append(body);
  return it;
}
function showPane(pane) {
  document.body.dataset.pane = pane;
  $('history-view').hidden = pane !== 'history';
  $('history-btn').setAttribute('aria-pressed', String(pane === 'history'));
  if (pane === 'history') { renderHistory(); $('history-search').focus(); }
}
$('history-btn').addEventListener('click', () => showPane(document.body.dataset.pane === 'history' ? 'chat' : 'history'));
$('history-close').addEventListener('click', () => showPane('chat'));
// New discussion: the Discussion starts again from the welcome (page suggestions),
// without the previous requests on screen, and the brain forgets the conversation (the
// following requests start from scratch). The history keeps everything. Not while a task is running.
// Q35: the discussion of this tab, in Markdown (requests, answers, sources).
function discussionMarkdown() {
  const conv = tabConv();
  if (!conv) return '';
  const items = (state?.history ?? []).filter((h) => h.conv === conv).reverse();
  if (!items.length) return '';
  const out = [`# ${t('panel.mdTitle')}`, ''];
  for (const h of items) {
    out.push(`## ${String(h.request ?? '').replace(/\s+/g, ' ').trim()}`, '');
    for (const s of h.says ?? []) out.push(s, '');
    if (h.status !== 'terminee' && h.outcome?.message) out.push(`_${h.outcome.message}_`, '');
    const cites = (h.cites ?? []).filter((c) => c?.texte);
    if (cites.length) {
      out.push(`${t('panel.mdSources')}${h.page?.origin ? ` (${h.page.origin})` : ''}`, '');
      for (const c of cites) out.push(`> ${String(c.texte).replace(/\s+/g, ' ').trim()}`, '');
    }
  }
  return out.join('\n').trim() + '\n';
}
$('copy-md').addEventListener('click', async () => {
  const md = discussionMarkdown();
  if (!md) return showInfo(t('panel.mdEmpty'));
  try { await navigator.clipboard.writeText(md); showInfo(t('panel.mdCopied')); }
  catch (err) { showError({ ok: false, message: t('panel.copyFailed', { error: err.message }) }); }
});

$('new-chat').addEventListener('click', () => {
  if (isActive(state?.task) && !taskElsewhere()) return;
  send({ cmd: 'thread.reset', tabId: selectedTabId }).catch(() => {}); // the brain starts from scratch in this tab
  welcomeForced = true;
  showPane('chat');
  renderConversation();
  $('conversation').scrollTop = 0; // the welcome is read from the top
  refreshNewChat();
  $('request').value = '';
  fitRequest();
  $('request').placeholder = t('panel.askPlaceholder');
  $('request').focus();
});
function refreshNewChat() {
  const active = isActive(state?.task) && !taskElsewhere();
  $('new-chat').disabled = active;
  $('new-chat').title = active ? t('panel.newChatBusy') : t('panel.newChat');
}
$('history-search').addEventListener('input', renderHistory);
$('history-filters').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-filter]');
  if (!b) return;
  historyFilter = b.dataset.filter;
  for (const x of $('history-filters').querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
  renderHistory();
});
$('history-clear-all').addEventListener('click', async () => {
  if (!(state?.history ?? []).length) return;
  // eslint-disable-next-line no-alert
  if (!window.confirm(t('panel.clearAllConfirm'))) return;
  showError(await send({ cmd: 'history.clear' }));
});

// Tokens of a whole discussion (its tasks added up), as one line under the input (mockup):
// "Discussion tokens: ↑ 13k sent · ↓ 290 received · ≈ $0.029".
function convTokens(tasks, active) {
  const s = view?.settings;
  const costs = tasks.map((x) => estimateCost(x?.usage, x?.brain?.model ?? s?.[s?.provider]?.model)).filter((c) => c != null);
  const g = tokenGauge(sumUsage(tasks), active);
  const line = t('panel.convTokens', { in: fmtTok(g.entree), out: `${g.estime ? '≈ ' : ''}${fmtTok(g.sortie)}` });
  return costs.length && (g.entree || g.sortie) ? `${line} · ${t('panel.costEstimate', { usd: costs.reduce((a, b) => a + b, 0).toLocaleString(loc(), { maximumFractionDigits: 3 }) })}` : line;
}
// A click on that line says where they went (Dec 22 2026: "928k sent" could not be understood):
// sent again every turn, read from cache, the estimated split, the heaviest requests.
let shownTasks = [];
function renderTokensDetail() {
  const box = $('tokens-detail');
  const u = sumUsage(shownTasks);
  const sent = sentTokens(u);
  const open = $('composer-tokens').getAttribute('aria-expanded') === 'true' && sent > 0;
  $('composer-tokens').disabled = !sent;
  box.hidden = !open;
  if (!open) return;
  const out = [mk('p', '', t('panel.tokensSent', { n: shownTasks.length, tours: u.tours, each: fmtTok(sent / Math.max(1, u.tours)) }))];
  if (u.cacheLu) out.push(mk('p', '', t('panel.tokensCached', { n: fmtTok(u.cacheLu), pct: Math.round((u.cacheLu / sent) * 100) })));
  const mix = mixLine(u.known);
  if (mix) out.push(mk('p', '', t(u.known.requests < shownTasks.length ? 'worker.journalMixSome' : 'worker.journalMix', { mix, known: u.known.requests, count: shownTasks.length })));
  const heavy = shownTasks.filter((x) => sentTokens(x.usage)).sort((a, b) => sentTokens(b.usage) - sentTokens(a.usage)).slice(0, 5);
  if (heavy.length > 1) {
    const ol = mk('ol');
    for (const x of heavy) {
      const li = mk('li');
      li.append(mk('span', 'tk-req', x.request ?? ''), mk('span', 'tk-n', `↑ ${fmtTok(sentTokens(x.usage))} · ${t('panel.turns', { n: x.usage.tours })}`));
      ol.append(li);
    }
    out.push(mk('p', 'tk-head', t('panel.tokensHeaviest')), ol);
  }
  box.replaceChildren(...out);
}
$('composer-tokens').addEventListener('click', () => {
  const b = $('composer-tokens');
  b.setAttribute('aria-expanded', String(b.getAttribute('aria-expanded') !== 'true'));
  renderTokensDetail();
});

// Following the end of the conversation (Dec 20 2026: new lines were written out of sight).
// On by default and for every new task; off only when the person scrolls up themselves, on
// again when they come back to the end (or click ↓). Our own scrolls are instant: with the
// smooth scrolling, the next render read a position in mid-animation and stopped following.
let follow = true;
let ownScroll = false;
let followedTask = null;
function scrollToEnd() {
  const conv = $('conversation');
  ownScroll = true;
  conv.scrollTo({ top: conv.scrollHeight, behavior: 'instant' });
  requestAnimationFrame(() => { ownScroll = false; });
}
$('conversation').addEventListener('scroll', () => {
  if (ownScroll) return;
  const conv = $('conversation');
  const gap = conv.scrollHeight - conv.scrollTop - conv.clientHeight;
  if (gap < 40) { follow = true; toEnd.hidden = true; } else if (gap > 140) follow = false;
}, { passive: true });
const toEnd = mk('button', 'to-end', '↓');
toEnd.type = 'button';
toEnd.hidden = true;
toEnd.addEventListener('click', () => { follow = true; toEnd.hidden = true; scrollToEnd(); });

// The conversation is rebuilt at each state update (several times a second while the brain
// writes): a request, card, answer or step plays its entrance animation once, the first time it
// is shown, never again (Dec 21 2026: the whole thread blinked during a long answer).
const shownOnce = new Set();
function markShown(root) {
  for (const turn of root.querySelectorAll('.turn')) {
    const count = {};
    for (const e of turn.querySelectorAll('.msg-user, .msg-mokal, .say, .steps li')) {
      const kind = e.classList.contains('msg-user') ? 'u' : e.classList.contains('msg-mokal') ? 'c' : e.classList.contains('say') ? 's' : 'l';
      count[kind] = (count[kind] ?? -1) + 1;
      const key = `${turn.dataset.taskId}:${kind}:${e.dataset.k ?? count[kind]}`;
      if (shownOnce.has(key)) e.classList.add('shown');
      else shownOnce.add(key);
    }
  }
}

function renderConversation() {
  shownTables.length = 0;
  const conv = $('conversation');
  const stick = conv.dataset.ready !== '1' || conv.scrollHeight - conv.scrollTop - conv.clientHeight < 140;
  const prevTop = conv.scrollTop;
  const prevHeight = conv.scrollHeight;
  const frag = document.createDocumentFragment();
  // Only the current discussion ("Nouvelle discussion" opens another one;
  // "Continuer" in the history resumes one).
  const convId = tabConv();
  const task = state?.task ?? null;
  const current = task && ((convId && task.conv === convId) || (isActive(task) && task.target?.tabId === selectedTabId)) ? task : null;
  const hist = (state?.history ?? []).filter((h) => convId && h.conv === convId && h.id !== current?.id).slice().reverse();

  const welcomeShown = (!current && !hist.length) || (welcomeForced && !isActive(current));
  if (welcomeShown) {
    frag.append(welcomeView(state?.history ?? []));
  } else {
    let day = null;
    const sep = (at) => { const d = dayLabel(at ?? Date.now()); if (d !== day) { day = d; frag.append(mk('div', 'daysep', d)); } };
    for (const h of hist) { sep(h.startedAt); addTaskTurn(frag, h, { active: false, summary: true }); }
    if (current) { sep(current.startedAt); addTaskTurn(frag, current, { active: isActive(current), summary: false }); }
  }
  // A new task (from here, the bar, the voice…): the conversation follows it again.
  if (current && isActive(current) && current.id !== followedTask) { followedTask = current.id; follow = true; }
  toEnd.title = t('panel.toEnd');
  toEnd.setAttribute('aria-label', t('panel.toEnd'));
  if (!welcomeShown) frag.append(toEnd);
  markShown(frag);
  conv.replaceChildren(frag);
  // Under the input: the tokens of this discussion, abbreviated (lot 5A), always shown (mockup).
  shownTasks = welcomeShown ? [] : [...hist, current].filter(Boolean);
  $('composer-tokens').textContent = convTokens(shownTasks, isActive(current));
  $('composer-tokens').hidden = false;
  renderTokensDetail();
  if (welcomeShown ? stick : follow) { toEnd.hidden = true; scrollToEnd(); }
  else {
    ownScroll = true;
    conv.scrollTo({ top: prevTop, behavior: 'instant' });
    requestAnimationFrame(() => { ownScroll = false; });
    // Something new below, out of sight: the ↓ button says so.
    if (conv.scrollHeight > prevHeight + 4) toEnd.hidden = false;
  }
  conv.dataset.ready = '1';
}

function render(s) {
  if (!s) return;
  const task = s.task;
  // Lot 5B: the chips follow the tab's discussion (new discussion, resumed one, other tab).
  const attachKey = `${selectedTabId}:${tabConv() ?? ''}:${s.attachRev ?? 0}`;
  if (attachKey !== lastAttachKey) { lastAttachKey = attachKey; attachments.refresh(); }
  renderElsewhere();
  // A new task closes the welcome that came back on page change.
  if (task?.id !== lastTaskId) { lastTaskId = task?.id ?? null; if (isActive(task)) welcomeForced = false; }
  document.body.dataset.status = task?.status ?? 'pret';
  $('status').textContent = statusLine(s, voiceState);
  // Phase 22: on-demand view on, the disconnection count advances every second.
  document.body.dataset.vision = task?.vision?.continue || task?.vision?.until > Date.now() ? 'on' : 'off';
  clearInterval(visionTick);
  if (task?.vision?.until > Date.now()) {
    visionTick = setInterval(() => {
      if (state?.task?.vision?.until > Date.now()) $('status').textContent = statusLine(state, voiceState);
      else { clearInterval(visionTick); document.body.dataset.vision = 'off'; if (state) $('status').textContent = statusLine(state, voiceState); }
    }, 1000);
  }
  for (const input of document.querySelectorAll('input[name=mode]')) input.checked = input.value === s.mode;
  const active = isActive(task);
  refreshStop();
  $('run').disabled = active;
  $('target').disabled = active || targetTabs.length === 0;
  $('request').placeholder = active ? (task?.status === 'en_pause' ? t('panel.addDetailPlaceholder') : t('panel.taskRunningPlaceholder')) : !welcomeForced && (state?.history ?? []).some((h) => tabConv() && h.conv === tabConv()) ? t('panel.followUpPlaceholder') : t('panel.askPlaceholder');
  refreshNewChat();
  refreshSend();
  const confirmOn = !!view?.guards?.find((g) => g.id === 'confirmations')?.on;
  const hintKey = (!confirmOn && FREE_HINTS[s.mode]) || MODE_HINTS[s.mode];
  $('mode-hint').textContent = hintKey ? t(hintKey) : '';

  const pause = task?.status === 'en_pause' ? task.pause : null;
  $('pause-banner').hidden = !pause;
  clearInterval(pauseTicker);
  if (pause) {
    $('pause-title').textContent = t(PAUSE_TITLES[pause.code] ?? 'panel.pauseDefault');
    $('task-pause').textContent = pause.message ?? '';
    const tickPause = () => {
      const s2 = Math.max(0, Math.round((Date.now() - (pause.at ?? Date.now())) / 1000));
      $('pause-wait').textContent = t('panel.pauseWait', { time: `${Math.floor(s2 / 60)}:${String(s2 % 60).padStart(2, '0')}` });
    };
    tickPause();
    pauseTicker = setInterval(tickPause, 1000);
    $('continue').hidden = pause.code !== 'target_changed';
    $('resume').hidden = !['user_took_over', 'provider_paused', 'spend_alert', 'attach_cost'].includes(pause.code);
    // Provider down after its retries (Q29): resume, or pick another service in Settings › Brain.
    $('change-service').hidden = pause.code !== 'provider_paused';
    $('allow-sensitive').hidden = pause.code !== 'sensitive_site';
  }

  renderConversation();
  renderHistory();
  renderConfirm(active ? task.confirm : null);
  // Lot 6: a note proposed by the brain waits for your answer, even after the task.
  $('memo').hidden = !state?.memo;
  if (state?.memo) $('memo-text').textContent = `« ${state.memo.text} »`;
  renderGuide(active ? task.guide : null);
  updateTargetNote();
}

let pauseTicker = null;
const MODE_HINTS = {
  guide: 'panel.hintGuide',
  drive: 'panel.hintDrive',
};
// "confirmations" guardrail off: no confirmation, the help says so (the displayed state must be true).
const FREE_HINTS = {
  drive: 'panel.hintDriveFree',
};
const PAUSE_TITLES = {
  human_verification: 'panel.pauseHumanVerification',
  target_hidden: 'panel.pauseTargetHidden',
  hidden_engage: 'panel.pauseHiddenEngage',
  target_changed: 'panel.pauseTargetChanged',
  user_took_over: 'panel.pauseUserTookOver',
  sensitive_site: 'panel.pauseSensitiveSite',
  provider_paused: 'panel.pauseProvider',
  spend_alert: 'panel.pauseSpend',
  attach_cost: 'panel.pauseAttach',
};

function renderView(v) {
  if (!v) return;
  // Shown only once onboarding.js has wired its buttons (data-ready): a click before that
  // would be lost (QA, R9, Dec 20 2026).
  const firstRun = $('first-run');
  firstRun.dataset.want = v.settings?.welcomed === false ? '1' : '';
  firstRun.hidden = !(firstRun.dataset.want && firstRun.dataset.ready);
  const terms = v.drive?.terms ?? [];
  $('drive-terms').replaceChildren(...terms.map((t) => mk('li', '', t)));
  const radio = document.querySelector('input[name=mode][value=drive]');
  const available = v.drive?.available !== false;
  if (radio) radio.disabled = !available;
  // The mode (Guide / Drive) is chosen in the Settings (home).
  document.querySelector('.modes-card').hidden = true;
  if ($('drive-label')) $('drive-label').title = available ? t('panel.driveTitle') : t('panel.driveUnavailable');
}

// --- Confirmations, stop, modes ----------------------------------------------------

// Total duration of each confirmation (seen on first display): for the ring.
const confirmTotals = new Map();
function ring(left, total) {
  const frac = total > 0 ? Math.max(0, Math.min(1, left / total)) : 0;
  $('confirm-ring').setAttribute('stroke-dashoffset', String(Math.round((1 - frac) * 1000) / 10));
  $('confirm-secs').textContent = String(Math.ceil(left / 1000));
}
function renderConfirm(c) {
  confirmShown = c ?? null;
  $('confirm').hidden = !c;
  clearInterval(confirmTicker);
  if (!c) return;
  if (!confirmTotals.has(c.id)) confirmTotals.set(c.id, Math.max(1000, (c.held ? c.remainingMs : c.deadline - Date.now()) || 1000));
  const total = confirmTotals.get(c.id);
  $('confirm-what').textContent = `${humanQuoi(c.quoi)}.`;
  const champs = Array.isArray(c.champs) ? c.champs : [];
  $('confirm-why').textContent = champs.length ? t('panel.fieldsPreview') : c.raison ?? '';
  $('confirm-champs').hidden = !champs.length;
  $('confirm-champs').replaceChildren(...champs.flatMap((x) => [mk('dt', '', x.nom), mk('dd', '', x.valeur)]));
  $('confirm-yes').classList.toggle('hold', !!c.hold);
  $('confirm-yes').textContent = c.hold ? t('panel.holdToConfirm') : champs.length ? t('panel.fill') : t('panel.confirm');
  const tick = () => {
    if (c.held) {
      ring(c.remainingMs, total);
      $('confirm-count').textContent = t('panel.countHeld', { n: Math.ceil(c.remainingMs / 1000) });
      return;
    }
    const left = Math.max(0, c.deadline - Date.now());
    ring(left, total);
    $('confirm-count').textContent = t('panel.countLeft', { n: Math.ceil(left / 1000) });
  };
  tick();
  if (!c.held) confirmTicker = setInterval(tick, 200);
}

function answer(yes, via = 'bouton') {
  if (!confirmShown) return;
  send({ cmd: 'confirm', confirmId: confirmShown.id, yes, via }).then(showError);
}

const HOLD_HINT = 'panel.holdHint';
for (const [el, keep] of [['memo-yes', true], ['memo-no', false]]) {
  $(el).addEventListener('click', () => { if (state?.memo) send({ cmd: 'memo.answer', memoId: state.memo.id, keep }).then((r) => (r.ok ? showInfo(r.message) : showError(r))); });
}
$('confirm-yes').addEventListener('click', () => {
  if (confirmShown?.hold) { showInfo(t(HOLD_HINT)); return; }
  answer(true);
});
holdButton($('confirm-yes'), { active: () => !!confirmShown?.hold, onDone: () => answer(true), onShort: () => showInfo(t(HOLD_HINT)) });

// Step-by-step card (Guide): the same step as in the page.
let guideShown = null;
function renderGuide(g) {
  guideShown = g ?? null;
  $('guide-step').hidden = !g;
  if (!g) return;
  $('guide-num').textContent = String(g.k);
  $('guide-title').textContent = t('panel.guideStepTitle', { k: g.k, total: g.total });
  $('guide-what').textContent = g.consigne;
  $('guide-lost').hidden = !g.perdu;
  $('guide-auto').hidden = !g.auto && !g.fait;
  $('guide-auto').classList.toggle('ok', !!g.fait);
  $('guide-auto').textContent = g.fait ? t('panel.guideDone') : t('panel.guideAuto');
  // Dec 20 2026: no "Previous"; "Done" stays here as a fallback (the card in the page shows it
  // only when Mokal lost the element).
  $('guide-prev').hidden = true;
  $('guide-next').textContent = t('panel.guideDoneNext');
}
const guideGo = (dir) => async () => { if (guideShown) showError(await send({ cmd: 'guide.step', stepId: guideShown.id, dir })); };
$('guide-prev').addEventListener('click', guideGo('prev'));
$('guide-next').addEventListener('click', guideGo('next'));
$('confirm-no').addEventListener('click', () => answer(false));
$('confirm').addEventListener('mouseenter', () => { if (confirmShown) send({ cmd: 'confirm.hold', confirmId: confirmShown.id, held: true }); });
$('confirm').addEventListener('mouseleave', () => { if (confirmShown) send({ cmd: 'confirm.hold', confirmId: confirmShown.id, held: false }); });

let lastEscape = 0;
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (confirmShown) answer(false, 'echap');
  const now = performance.now();
  if (now - lastEscape < 1000) { lastEscape = 0; send({ cmd: 'stop', via: 'echap_panneau' }); }
  else lastEscape = now;
}, true);

// --- Voice in the input area: microphone (hold or toggle) and Live ----------------
// Same protocol as the Voice view: everything goes through the worker (lib/voice.js, lib/live.js),
// and each displayed state has been proven (microphone open, sound received, session open).
const LISTENING = new Set(['ouverture', 'ecoute', 'sans_son']);
const micOpen = () => !!voiceState?.takeId && LISTENING.has(voiceState.status);
const voiceWindow = () => currentTarget()?.windowId ?? selfWindowId;
function refreshStop() {
  const active = isActive(state?.task);
  // Stop also cuts off speech input, Mokal's voice or Live.
  $('stop').disabled = !active && !voiceState?.takeId && !voiceState?.speaking && !liveState?.sessionId;
}
function voiceHint() {
  const v = voiceState;
  if (micOpen()) {
    if (v.status === 'ouverture') return t('panel.voiceOpening');
    if (v.status === 'sans_son') return t('panel.voiceNoSound');
    // The worker says "hold" as soon as it opens: only the hand still pressing confirms it.
    return holding() ? t('panel.listeningRelease') : t('panel.listeningClick');
  }
  if (v?.status === 'transcription') return t('panel.voiceTranscribing');
  if (document.activeElement === $('request')) return t('panel.focusHint');
  return t('panel.holdSpace');
}
function liveText(l) {
  if (!l?.sessionId) return null;
  if (l.status === 'connexion') return t('panel.liveConnecting');
  const parts = [`${t('panel.liveConnected', { what: l.listening ? t('panel.liveListening') : t('panel.liveNoSound') })} (${l.service})`];
  if (l.message) parts.push(l.message);
  if (l.cost > 0.005) parts.push(t('panel.liveCost', { usd: l.cost.toFixed(2) }));
  return parts.join(' · ');
}
// What you are saying is written in the request box (or on this line when the box holds your text).
const dictated = dictatedText($('request'), { send, changed: () => fitRequest() });
let dictatedAside = null;
const answered = new Set(); // "tell me if you accept" messages already settled
function renderVoiceLine() {
  const v = voiceState;
  const l = liveState;
  const fresh = (m) => (m && !answered.has(m) ? m : null);
  const live = liveText(l) ?? (!l?.sessionId ? fresh(l?.message) : null);
  const aside = dictatedAside && t('panel.dictatedAside', { text: dictatedAside });
  const msg = [aside, fresh(v?.message), v?.noVoice, live].filter(Boolean).join(' · ');
  $('voice-line').hidden = !msg && !v?.pending && !l?.pending && !l?.journal;
  $('voice-msg').textContent = msg;
  $('voice-line').classList.toggle('error', !!(v?.error || (!l?.sessionId && l?.error)));
  // Live on: the line becomes a banner (lot 5A), whatever else it says.
  $('voice-line').classList.toggle('live', !!l?.sessionId);
  $('pending-use').hidden = !v?.pending && !l?.pending;
  $('live-journal').hidden = !l?.journal;
  $('voice-hint').textContent = voiceHint();
}
function renderVoice(v) {
  if (!v) return;
  const open = micOpen();
  $('mic').setAttribute('aria-pressed', String(open));
  $('mic').classList.toggle('on', open);
  $('mic').setAttribute('aria-label', open ? (holding() ? t('panel.releaseToSend') : t('panel.sendWhatYouSaid')) : t('panel.micLabel'));
  $('mic').style.setProperty('--lvl', String(v.status === 'ecoute' ? Math.min(1, v.level ?? 0) : 0));
  if (v.pending?.code === 'consent_required' && v.pending.recipient && !awaitingConsent) showConsent(v.pending.recipient, v.pending.text, currentTarget());
  if (state) $('status').textContent = statusLine(state, v);
  renderHeard();
  refreshStop();
}
function renderHeard() {
  const v = heardNow(voiceState, liveState);
  dictatedAside = dictated.render(v, v?.windowId == null || v.windowId === voiceWindow());
  renderVoiceLine();
}
function renderLive(l) {
  if (!l) return;
  const on = !!l.sessionId;
  $('live').setAttribute('aria-pressed', String(on));
  $('live').classList.toggle('on', on);
  $('live').setAttribute('aria-label', on ? t('panel.endLive') : t('panel.liveLabel'));
  showWaiting($('live-waiting'), l.waiting, send);
  if (l.pending?.code === 'consent_required' && l.pending.recipient && !awaitingConsent) showConsent(l.pending.recipient, l.pending.text, currentTarget());
  renderHeard();
  refreshStop();
}
// Hold (button or Space): the capture lasts as long as you hold. A short click:
// the microphone stays open, a second click sends (or the silence does).
let press = null;
const holding = () => !!press && !press.stopper;
async function micDown(via) {
  if (press) return;
  if (micOpen()) { // a toggle capture is open: this gesture sends it
    press = { at: performance.now(), stopper: true };
    showError(await send({ cmd: 'mic.stop' }));
    return;
  }
  const p = { at: performance.now(), via };
  press = p;
  const r = await send({ cmd: 'mic.start', windowId: voiceWindow(), geste: 'maintien' });
  if (r.code === 'voice_consent_required' && r.recipient) { showError({ ok: true }); showConsent(r.recipient, null, null); }
  else if (!r.ok) showError(r);
  p.started = r.ok;
  if (r.ok && p.releasedAt && p.releasedAt - p.at >= 300) showError(await send({ cmd: 'mic.stop' }));
}
async function micUp() {
  const p = press;
  press = null;
  if (!p || p.stopper) return;
  p.releasedAt = performance.now();
  if (voiceState) renderVoice(voiceState); // the hint follows the hand
  if (!p.started) return; // micDown will decide on the reply
  if (p.releasedAt - p.at < 300) return; // short click: the microphone stays open (toggle)
  showError(await send({ cmd: 'mic.stop' }));
}
// The pointer stays captured by the button during the press: if the input area moves
// (consent request, message), the release still arrives here.
$('mic').addEventListener('pointerdown', (e) => {
  anticipate(''); // the page is read while you speak
  if (e.button !== 0) return;
  try { $('mic').setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  micDown('souris');
});
$('mic').addEventListener('pointerup', micUp);
$('mic').addEventListener('pointercancel', micUp);
$('mic').addEventListener('lostpointercapture', () => { if (press?.via === 'souris') micUp(); });
$('mic').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
const typingIn = (el) => el && (el.matches('input, textarea, select, [contenteditable]') || el.isContentEditable);
document.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || e.repeat || typingIn(e.target) || e.target.closest?.('button')) return;
  e.preventDefault();
  micDown('espace');
});
document.addEventListener('keyup', (e) => {
  if (e.code !== 'Space' || typingIn(e.target) || e.target.closest?.('button')) return;
  e.preventDefault();
  micUp();
});
$('request').addEventListener('focus', renderVoiceLine);
$('request').addEventListener('blur', renderVoiceLine);
$('pending-use').addEventListener('click', () => {
  const text = voiceState?.pending?.text ?? liveState?.pending?.text;
  if (text) { $('request').value = text; fitRequest(); }
  send({ cmd: voiceState?.pending ? 'mic.pending.clear' : 'live.pending.clear' });
  $('request').focus();
});
$('live-journal').addEventListener('click', async () => {
  const r = await send({ cmd: 'live.journal' });
  if (!r?.ok || !r.text) return showError(r);
  try { await navigator.clipboard.writeText(r.text); showInfo(t('panel.liveJournalCopied')); }
  catch (e) { showError({ ok: false, message: t('panel.copyFailed', { error: e.message }) }); }
});
$('live').addEventListener('click', async () => {
  if (liveState?.sessionId) return showError(await send({ cmd: 'live.stop' }));
  const r = await send({ cmd: 'live.start', windowId: voiceWindow() });
  if (r.code === 'live_consent_required' && r.recipient) { showError({ ok: true }); showConsent(r.recipient, null, null); }
  // A refusal Live has already noted shows in the voice line: not twice.
  else showError(r.ok || liveState?.message === r.message ? { ok: true } : r);
});
$('stop').addEventListener('click', () => send({ cmd: 'stop', via: 'bouton' }));
$('continue').addEventListener('click', async () => showError(await send({ cmd: 'continue' })));
$('resume').addEventListener('click', async () => showError(await send({ cmd: 'resume' })));
$('allow-sensitive').addEventListener('click', async () => showError(await send({ cmd: 'sensitive.allow' })));

$('modes').addEventListener('change', async (e) => {
  const result = await send({ cmd: 'mode', mode: e.target.value });
  $('drive-consent').hidden = result.code !== 'drive_no_consent';
  showError(result.code === 'drive_no_consent' ? { ok: true } : result);
  if (!result.ok && state) render(state);
});
let pendingDrive = null; // request waiting for the Drive answer (M1)
$('drive-yes').addEventListener('click', async () => {
  const r = await send({ cmd: 'drive.consent' });
  $('drive-consent').hidden = true;
  const waiting = pendingDrive;
  pendingDrive = null;
  if (!r.ok) return showError(r);
  if (waiting) return runRequest(waiting.request, waiting.target);
  showError(await send({ cmd: 'mode', mode: 'drive' }));
});
$('drive-no').addEventListener('click', async () => {
  $('drive-consent').hidden = true;
  const waiting = pendingDrive;
  pendingDrive = null;
  await send({ cmd: 'drive.decline' });
  if (waiting) await runRequest(waiting.request, waiting.target); // leaves in Guide, and says why
});

// --- Sending consent ---------------------------------------------------------------

const consentTitle = (rec) => (rec.kind === 'voix' ? t('panel.consentVoiceTitle')
  : rec.kind === 'live' ? t('panel.consentLiveTitle') : t('panel.consentTitle'));
function showConsent(rec, request, target) {
  awaitingConsent = { request, recipient: rec, target };
  $('consent').querySelector('h2').textContent = consentTitle(rec);
  $('consent').hidden = false;
  $('consent-to').textContent = rec.origin;
  $('consent-label').textContent = `${rec.label}${rec.model ? ` · ${rec.model}` : ''}`;
  $('consent-what').replaceChildren(...rec.what.map((w) => mk('li', '', w)));
}
function hideConsent() {
  awaitingConsent = null;
  $('consent').hidden = true;
}

async function runRequest(request, target) {
  follow = true;
  const result = await send({ cmd: 'run', request, windowId: target.windowId, tabId: target.id });
  // M1: Drive is asked once; the request waits for the answer, then leaves (Drive or Guide).
  if (result.code === 'drive_no_consent' && result.ask) {
    showError({ ok: true });
    pendingDrive = { request, target };
    $('drive-consent').hidden = false;
    $('drive-yes').focus();
    return result;
  }
  if (result.code === 'consent_required' && result.recipient) {
    showError({ ok: true });
    showConsent(result.recipient, request, target);
    return result;
  }
  hideConsent();
  showError(result);
  if (result.ok) { $('request').value = ''; fitRequest(); }
  return result;
}

// Lot 5B: attachments of the tab's discussion (paperclip, Ctrl+V, drop on the panel).
let lastAttachKey = null;
const attachments = attachUi({ send, extra: () => ({ tabId: selectedTabId }), list: $('attach-list'), msg: $('attach-msg') });
bindAttachInputs(attachments, { button: $('attach'), input: $('attach-input'), pasteTarget: $('request'), dropRoot: document, dropZone: $('ask') });

$('ask').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (dictated.submit(heardNow(voiceState, liveState))) return; // dictated text: the take ends and sends it, once
  const request = $('request').value.trim();
  if (!request) return;
  // During a reconnection, the displayed state predates the disconnection: the request is sent
  // on reconnection and the worker decides (the old task is already "interrompue" there).
  // Task in another tab (Q5): the request stays in the input, nothing leaves on its own.
  const other = !stale && taskElsewhere();
  if (other) return showError({ ok: false, message: t('panel.waitOtherTab', { title: other.target.title || '…' }) });
  if (!stale && isActive(state?.task)) return showError({ ok: false, message: t('panel.taskAlreadyRunning') });
  const target = currentTarget();
  if (!target) return showError({ ok: false, message: t('panel.chooseTargetLeft') });
  await runRequest(request, target);
});

$('change-service').addEventListener('click', () => document.dispatchEvent(new CustomEvent('mokal-open-settings', { detail: 'brain' })));

// Send: grey while there is nothing to send, blue (gradient) as soon as there is (mockup).
function refreshSend() {
  $('run').classList.toggle('empty', !$('request').value.trim() && $('attach-list').hidden);
}
// The input's height follows its text (Dec 20 2026). Text that fits on one line of the whole
// width stays on the buttons' line, on one line and without a scrollbar (it slides sideways
// past the buttons); more than one line, or a line break: the text takes the whole width and the
// buttons go under it. The choice is always measured at the whole width, so it never flips back
// and forth at every key.
function fitRequest() {
  fitInput($('request'), $('ask'), 140);
  refreshSend();
}
$('request').addEventListener('input', fitRequest);

// Anticipation (Dec 21 2026): the worker reads the page as soon as you enter the box or press the
// microphone, and, if you turned it on in the settings, prepares while you pause typing. Nothing
// acts on the page before you submit (lib/anticipate-run.js).
let anticipateTimer = null;
function anticipate(text) {
  if (stale || isActive(state?.task)) return;
  const target = currentTarget();
  if (target) send({ cmd: 'anticipate', tabId: target.id, windowId: target.windowId, text });
}
$('request').addEventListener('focus', () => anticipate(''));
$('request').addEventListener('input', () => {
  clearTimeout(anticipateTimer);
  anticipateTimer = setTimeout(() => anticipate($('request').value), ANTICIPATE_DEFAULTS.idleMs);
});
$('ask').addEventListener('submit', () => clearTimeout(anticipateTimer), true);
addEventListener('resize', () => { if ($('request').value) fitRequest(); });
new MutationObserver(refreshSend).observe($('attach-list'), { attributes: true, attributeFilter: ['hidden'] });
skillMenu($('request'), $('skill-menu'), { changed: () => { fitRequest(); refreshSend(); } });
$('request').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $('ask').requestSubmit();
  }
});

$('consent-yes').addEventListener('click', async () => {
  const pendingConsent = awaitingConsent;
  if (!pendingConsent) return;
  const { recipient: rec, request, target } = pendingConsent;
  let granted = true;
  try {
    if (/^https?:/.test(rec.origin)) granted = await chrome.permissions.request({ origins: [`${rec.origin}/*`] });
  } catch (e) {
    return showError({ ok: false, message: t('panel.originRequestFailed', { origin: rec.origin, error: e.message }) });
  }
  if (!granted) return showError({ ok: false, message: t('panel.originRefused', { origin: rec.origin }) });
  const ok = await send({ cmd: 'consent', origin: rec.origin, whatId: rec.whatId, kind: rec.kind });
  if (!ok.ok) { hideConsent(); return showError(ok); }
  hideConsent();
  // The consent request is settled: its message must no longer show.
  if (rec.kind === 'voix' || rec.kind === 'live') { answered.add(voiceState?.message); answered.add(liveState?.message); renderVoiceLine(); }
  if (rec.kind === 'voix') return showInfo(t('panel.consentVoiceOk'));
  if (rec.kind === 'live') return showInfo(t('panel.consentLiveOk'));
  if (voiceState?.pending) send({ cmd: 'mic.pending.clear' });
  if (liveState?.pending) send({ cmd: 'live.pending.clear' });
  const where = target ?? currentTarget();
  if (!where) return showError({ ok: false, message: t('panel.chooseTarget') });
  await runRequest(request, where);
});

$('consent-no').addEventListener('click', () => {
  hideConsent();
  showError({ ok: false, message: t('panel.nothingSent') });
});

// --- Replay / log from the discussion ----------------------------------------------

async function onListClick(e) {
  const btn = e.target.closest?.('button');
  if (!btn) return;
  if (btn.classList.contains('routine-run')) {
    const target = currentTarget();
    if (!target) return showError({ ok: false, message: t('panel.chooseTargetReplay') });
    const r = await send({ cmd: 'routine.run', routineId: btn.dataset.routineId, windowId: target.windowId, tabId: target.id });
    if (r.code === 'consent_required' && r.recipient) { showError({ ok: true }); showConsent(r.recipient, btn.dataset.request ?? '', target); }
    else showError(r);
    return;
  }
  if (btn.classList.contains('save-routine')) {
    const name = prompt(t('panel.routineName'), (btn.dataset.request ?? '').slice(0, 60));
    if (name == null) return;
    const r = await send({ cmd: 'routine.save', historyId: btn.dataset.taskId, name });
    if (r.ok) showInfo(r.message); else showError(r);
    return;
  }
  if (btn.classList.contains('suggestion')) {
    $('request').value = btn.dataset.text ?? '';
    fitRequest();
    $('request').focus();
    return;
  }
  if (btn.classList.contains('open-doc')) {
    // Read once by app/doc.html, then erased (lot 5A).
    const id = crypto.randomUUID();
    await chrome.storage.session.set({ [`doc:${id}`]: { title: btn.dataset.title ?? '', md: btn.dataset.text ?? '', at: Date.now() } });
    await chrome.tabs.create({ url: chrome.runtime.getURL(`app/doc.html#${id}`) });
    return;
  }
  if (btn.classList.contains('copy-text')) {
    try { await navigator.clipboard.writeText(btn.dataset.text ?? ''); showInfo(t('panel.copied')); }
    catch (err) { showError({ ok: false, message: t('panel.copyFailed', { error: err.message }) }); }
    return;
  }
  if (btn.classList.contains('undo-btn')) {
    const r = await send({ cmd: 'undo', undoId: btn.dataset.undoId });
    if (r.ok) showInfo(r.message); else showError(r);
    return;
  }
  if (btn.classList.contains('cite-show')) {
    const r = await send({ cmd: 'cite.show', k: btn.dataset.k });
    if (!r.ok) showError(r);
    return;
  }
  if (btn.classList.contains('table-copy') || btn.classList.contains('table-csv')) {
    const tbl = shownTables[Number(btn.dataset.table)];
    if (!tbl) return;
    if (btn.classList.contains('table-copy')) {
      try { await navigator.clipboard.writeText(tsvOf(tbl)); showInfo(t('panel.tableCopied')); }
      catch (err) { showError({ ok: false, message: t('panel.copyFailed', { error: err.message }) }); }
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff', csvOf(tbl)], { type: 'text/csv;charset=utf-8' }));
    a.download = `${(tbl.title || t('panel.tableFile')).replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || t('panel.tableFile')}.csv`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return;
  }
  if (btn.classList.contains('speak-text')) {
    const r = await send({ cmd: 'speak', text: btn.dataset.text ?? '' });
    if (!r.ok) showError(r);
    return;
  }
  if (btn.classList.contains('resume')) {
    // No web page in the tab shown (new tab, chrome://…): the discussion cannot be attached
    // there, but its history still shows, with what to do (audit Dec 20 2026).
    if (selectedTabId == null) {
      if (btn.dataset.historyId) openSteps.add(`hist:${btn.dataset.historyId}`);
      openSteps.add(`chat:${btn.dataset.conv}`);
      showPane('history');
      return showError({ ok: false, message: t('panel.resumeNeedsPage') });
    }
    const r = await send({ cmd: 'thread.resume', conv: btn.dataset.conv, tabId: selectedTabId });
    if (!r.ok) return showError(r);
    welcomeForced = false;
    showPane('chat');
    renderConversation();
    refreshNewChat();
    $('request').placeholder = t('panel.followUpPlaceholder');
    $('request').focus();
    showInfo(r.message);
    return;
  }
  if (btn.classList.contains('replay')) {
    showPane('chat');
    const target = currentTarget();
    if (!target) return showError({ ok: false, message: t('panel.chooseTargetReplay') });
    const id = btn.dataset.historyId;
    const h = state?.history?.find((x) => x.id === id);
    const r = await send({ cmd: 'replay', historyId: id, windowId: target.windowId, tabId: target.id });
    if (r.code === 'consent_required' && r.recipient) { showError({ ok: true }); showConsent(r.recipient, h?.request ?? '', target); }
    else showError(r);
  } else if (btn.classList.contains('download-journal')) {
    const r = await send({ cmd: 'journal', taskId: btn.dataset.taskId });
    if (!r.ok) return showError(r);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([r.text], { type: 'text/plain;charset=utf-8' }));
    a.download = `mokal-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.txt`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  } else if (btn.classList.contains('copy-journal') || btn.classList.contains('copy-chat-journal')) {
    const whole = btn.classList.contains('copy-chat-journal');
    const r = await send(whole ? { cmd: 'journal.chat', conv: btn.dataset.conv } : { cmd: 'journal', taskId: btn.dataset.taskId });
    if (!r.ok) return showError(r);
    try { await navigator.clipboard.writeText(r.text); showInfo(t(whole ? 'panel.chatJournalCopied' : 'panel.journalCopied')); }
    catch (err) { showError({ ok: false, message: t('panel.journalCopyFailed', { error: err.message }) }); }
  }
}
$('conversation').addEventListener('click', onListClick);
$('history-list').addEventListener('click', onListClick);


// --- Startup -----------------------------------------------------------------------

chrome.tabs.onCreated.addListener(scheduleRefreshTargets);
chrome.tabs.onRemoved.addListener(scheduleRefreshTargets);
chrome.tabs.onUpdated.addListener((_id, info) => { if (info.url || info.status === 'complete' || info.title) scheduleRefreshTargets(); });
chrome.tabs.onActivated.addListener(scheduleRefreshTargets);
chrome.windows.onFocusChanged.addListener(scheduleRefreshTargets);

// Interface language (setting "lang"): applied before the first render, and again
// on every change, without reloading: the conversation is redrawn from the state.
onLangChange(() => {
  applyDom();
  attachments.refresh();
  if (view) renderView(view);
  renderTargetSelect();
  if (state) render(state);
  if (voiceState) renderVoice(voiceState);
  if (liveState) renderLive(liveState);
  renderVoiceLine();
  if (awaitingConsent) $('consent').querySelector('h2').textContent = consentTitle(awaitingConsent.recipient);
  refreshAccess().catch(() => {});
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings) setLang(changes.settings.newValue?.lang ?? 'auto');
  if (area === 'local' && changes.routines) loadRoutines();
});
// Lot 9: the routines shown on the welcome.
async function loadRoutines() {
  routines = await getRoutines().catch(() => []);
  rerenderWelcome();
}
loadRoutines();
try { setLang((await chrome.storage.local.get('settings')).settings?.lang ?? 'auto'); } catch { /* keep Chrome's language */ }
applyDom();

connect();
(async () => {
  try {
    const [tab, win] = await Promise.all([
      chrome.tabs.getCurrent().catch(() => null),
      chrome.windows.getCurrent().catch(() => null),
    ]);
    inSidePanel = !tab;
    selfWindowId = tab?.windowId ?? win?.id ?? null;
    document.body.dataset.context = inSidePanel ? 'sidepanel' : 'tab';
  } catch { /* stay in tab mode by default */ }
  await refreshTargets().catch(() => {});
})();

// Interface layout (app/layout/): guardrails banner, Settings in the panel.
import('./layout/boot.js').then((m) => m.bootLayout()).catch(() => {});

// First launch (lot 5A): 3 screens, key, mode, ready (app/onboarding.js). Seen once.
import('./onboarding.js').then((m) => m.initOnboarding({ send, $ })).catch(() => {});
