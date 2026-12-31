// Mokal — Settings tab, reactive and auto-saving.
// Each field change is sent to the worker (with a small debounce for
// typing); the worker pushes the new state to all open Mokal tabs.
// Secrets (keys, tokens) keep an explicit button: they are not sent
// on every keystroke.

import { t, setLang, applyDom, onLangChange } from '../lib/i18n.js';
import { getNotes, addNote, editNote, deleteNote, clearNotes, NOTE_MAX } from '../lib/notes.js';
import { getRoutines, renameRoutine, deleteRoutine, NAME_MAX as ROUTINE_NAME_MAX } from '../lib/routines.js';
import { saveRoot, getRoot, clearRoot, rootState } from '../lib/files.js';
import { createPickers } from './settings-pickers.js';

const $ = (id) => document.getElementById(id);
// Dictionary keys of the key states.
const KEY_STATES = {
  absente: 'settings.keyStateAbsent',
  memoire: 'settings.keyStateMemory',
  retenue: 'settings.keyStateKept',
};
const keyStateText = (state) => (KEY_STATES[state] ? t(KEY_STATES[state]) : '');

let port = null;
const pending = new Map();
let view = null;
let voices = [];
let pendingPatch = null;
let saveTimer = null;
let saveSeq = 0;
let historyArmed = null;
let taskState = null; // the worker's task state: the current mode (Settings › Preferences)
let lastView = null;
let saveLabel = 'settings.saved'; // key of the save pill's text, null for a message from the worker

// --- Port and auto-save ------------------------------------------------------------

function connect() {
  port = chrome.runtime.connect({ name: 'panel' });
  port.onMessage.addListener((m) => {
    if (m.type === 'settings') { view = m.view; renderSettings(view); }
    if (m.type === 'voices') { voices = m.voices ?? []; if (view) renderSettings(view); }
    if (m.type === 'mcp') renderMcp(m.mcp);
    if (m.type === 'state') renderMode((taskState = m.state));
    if (m.type === 'reply') {
      const p = pending.get(m.id);
      pending.delete(m.id);
      p?.resolve(m.result);
    }
  });
  port.onDisconnect.addListener(() => {
    port = null;
    setSaveState('error', 'settings.restarting');
    setTimeout(reconnect, 150);
  });
}

function reconnect() {
  connect();
  for (const [, p] of pending) port.postMessage(p.message);
}

function send(message) {
  const id = crypto.randomUUID();
  const full = { ...message, id };
  return new Promise((resolve) => {
    pending.set(id, { message: full, resolve });
    port?.postMessage(full);
  });
}

// key: dictionary key of the text; raw: a text already written (the worker's message), if any.
function setSaveState(state, key, raw) {
  const el = $('save-status');
  if (!el) return;
  el.dataset.state = state;
  saveLabel = raw == null ? key : null;
  el.textContent = raw ?? t(key);
}

function showSaveError(message) {
  const el = $('save-error');
  if (!message) { el.hidden = true; el.textContent = ''; return; }
  el.hidden = false;
  el.textContent = message;
}

function mergePatch(base, extra) {
  const out = { ...(base ?? {}) };
  for (const [k, v] of Object.entries(extra ?? {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
      out[k] = mergePatch(out[k], v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function queueSave(patch, delay = 450) {
  pendingPatch = mergePatch(pendingPatch, patch);
  setSaveState('saving', 'settings.saving');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, delay);
}

async function flushSave() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!pendingPatch || !port) return;
  const patch = pendingPatch;
  pendingPatch = null;
  const seq = ++saveSeq;
  const result = await send({ cmd: 'settings.set', patch });
  if (result?.ok) {
    if (seq === saveSeq && !pendingPatch) {
      setSaveState('ok', 'settings.saved');
      showSaveError(null);
    }
  } else if (seq === saveSeq) {
    setSaveState('error', 'settings.notSaved');
    showSaveError(result?.message ?? t('settings.refused'));
  }
  // A keystroke arrived during the save: its timer is already set.
}

const pickers = createPickers({ send, queueSave, flushSave, setSaveState, showSaveError, keyStateText });

// --- Rendering the settings --------------------------------------------------------

function fillSelect(sel, entries, value) {
  // Also rebuilt when a label changes (interface language).
  if (sel.options.length !== entries.length || entries.some(([, label], i) => sel.options[i].text !== label)) {
    sel.replaceChildren(...entries.map(([v, label]) => new Option(label, v)));
  }
  sel.value = value;
}

function renderMcp(x) {
  $('mcp-line').textContent = x?.message ?? '';
  $('mcp-line').className = `hint state-line ${x?.state === 'connected' ? 'ok' : x?.state === 'refused' ? 'bad' : ''}`;
  $('mcp-token-state').textContent = x?.hasToken ? t('settings.mcpTokenSet') : t('settings.mcpTokenNone');
}

// Segmented buttons (mockup) drawn over a <select class="seg-src">, which stays the value of
// record: a click sets it and fires "change", like a choice in the list.
function paintSegs() {
  for (const src of document.querySelectorAll('select.seg-src')) {
    let seg = src.nextElementSibling;
    if (!seg?.classList.contains('seg')) {
      seg = document.createElement('div');
      seg.className = `seg${src.classList.contains('wide-seg') ? ' wide' : ''}`;
      seg.setAttribute('role', 'group');
      const label = src.getAttribute('aria-label') ?? (src.getAttribute('aria-labelledby') && document.getElementById(src.getAttribute('aria-labelledby'))?.textContent);
      if (label) seg.setAttribute('aria-label', label);
      seg.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-v]');
        if (!b || src.value === b.dataset.v) return;
        src.value = b.dataset.v;
        src.dispatchEvent(new Event('change', { bubbles: true }));
        paintSegs();
      });
      src.after(seg);
    }
    const opts = [...src.options];
    if (seg.children.length !== opts.length) {
      seg.replaceChildren(...opts.map((o) => Object.assign(document.createElement('button'), { type: 'button', textContent: o.textContent })));
    }
    opts.forEach((o, i) => {
      const b = seg.children[i];
      b.dataset.v = o.value;
      if (b.textContent !== o.textContent) b.textContent = o.textContent;
      b.setAttribute('aria-pressed', String(o.value === src.value));
    });
  }
}

function renderSettings(v) {
  if (!v) return;
  const s = v.settings;
  if (document.activeElement !== $('lang')) $('lang').value = s.lang ?? 'auto';
  const editing = $('scr-brain').contains(document.activeElement);
  // Hidden fields kept for the bench and the pickers: brain choice, models, addresses.
  fillSelect($('provider'), Object.entries(v.providers), s.provider);
  $('a-model').value = s.anthropic.model;
  $('a-url').value = s.anthropic.baseUrl;
  $('o-model').value = s.openai.model;
  $('o-url').value = s.openai.baseUrl;
  fillSelect($('a-effort'), v.efforts.map((e) => [e, e]), editing ? $('a-effort').value : s.anthropic.effort);
  if (!editing) {
    $('ds-effort').value = s.deepseek?.effort ?? 'high';
    $('o-images').checked = !!s.openai.images;
    $('image-size').value = s.image ?? 'standard';
    $('fps').value = String(s.fps ?? 30);
  }
  // Advanced brain fields: only those of the services you use.
  $('effort-field').hidden = s.provider !== 'anthropic';
  $('ds-effort-field').hidden = s.provider !== 'deepseek';
  $('o-images-field').hidden = s.provider !== 'openai';
  if (document.activeElement !== $('blocked')) $('blocked').value = (s.blocked ?? []).join('\n');
  paintSites(s.blocked ?? []);
  $('pill-everywhere').checked = s.pillAll !== false;
  // Group mode (Dec 21 2026): the pill goes where Mokal may act; "every page" only applies without it.
  $('scope-group').checked = s.portee === 'groupe';
  $('pill-row').hidden = s.portee === 'groupe';
  $('ecoute-on').checked = s.ecoute === true;
  lastView = v;
  renderGuards(v);
  if (document.activeElement !== $('max-turns')) $('max-turns').value = String(s.maxTurns ?? 60);
  if (document.activeElement !== $('spend-alert')) $('spend-alert').value = String(s.spendAlert ?? 200000);
  $('ant-read').checked = s.anticipate?.preRead !== false;
  $('ant-think').checked = s.anticipate?.thinkAhead === true;
  $('new-messages').checked = s.anthropic?.threads === true;
  // Home rows: what each screen holds, in a few words.
  $('v-services').textContent = v.services?.length ? t('settings.servicesCount', { n: v.services.length }) : t('settings.toChoose');
  $('v-services').classList.toggle('todo', !v.services?.length);
  $('v-sites').textContent = String((s.blocked ?? []).length);
  // The count matches the list shown on the Consents screen (Drive's consent is under Mode).
  $('v-consents').textContent = String(v.consents.length);
  $('v-version').textContent = `Mokal ${chrome.runtime.getManifest().version}`;
  $('consents-none').hidden = v.consents.length > 0;
  $('dev-version').textContent = chrome.runtime.getManifest().version;
  renderJudge(s).catch(() => {});
  renderMode(taskState);

  const d = v.drive;
  $('drive-terms').replaceChildren(...d.terms.map((x) => { const li = document.createElement('li'); li.textContent = x; return li; }));
  $('drive-state').hidden = !d.consented || !guardOn('accordDrive');
  $('drive-state').firstElementChild.textContent = d.consented ? t('settings.driveConsented') : '';
  $('consents-box').hidden = !v.consents.length;
  $('consents').replaceChildren(...v.consents.map((c) => {
    const li = document.createElement('li');
    li.textContent = `${c.origin} · ${c.usage}`;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'revoke';
    b.dataset.origin = c.key;
    b.textContent = t('settings.revoke');
    li.append(' ', b);
    return li;
  }));

  // Voice
  const vs = s.voice;
  fillSelect($('stt'), Object.entries(v.voice.stt), vs.stt);
  // Short labels in the mockup's order (Never / If I speak / Always); the worker's list decides which exist.
  const REPLY_ORDER = ['jamais', 'voix', 'toujours'];
  const replies = Object.entries(v.voice.replies).sort(([a], [b]) => REPLY_ORDER.indexOf(a) - REPLY_ORDER.indexOf(b))
    .map(([k, label]) => [k, REPLY_ORDER.includes(k) ? t(`settings.replyShort.${k}`) : label]);
  fillSelect($('voice-reply'), replies, document.activeElement === $('voice-reply') ? $('voice-reply').value : vs.reply);
  const voiceEntries = [['', t('settings.voiceAuto', { lang: vs.lang })], ...voices.map((x) => [x.name, `${x.name} (${x.lang})`])];
  fillSelect($('voice-name'), voiceEntries, document.activeElement === $('voice-name') ? $('voice-name').value : vs.voiceName);
  $('stt-url').value = vs.baseUrl;
  $('stt-model').value = vs.model;
  if (document.activeElement !== $('voice-lang')) $('voice-lang').value = vs.lang;
  $('stt-browser-warn').hidden = vs.stt !== 'navigateur';
  // A key for the dictation's or OpenAI Live's address only when that address was typed by you
  // (a custom service); otherwise its key is the service's, in the Services screen.
  for (const use of ['stt', 'live']) {
    const slot = v.slotOf[use];
    const custom = !!slot && slot.startsWith('custom:');
    const st = custom ? v.keys[slot] ?? 'absente' : 'absente';
    $(`${use}-key-form`).hidden = !custom;
    $(`${use}-key-form`).dataset.slot = custom ? slot : '';
    $(`${use}-key-state`).textContent = st === 'absente' ? '' : t(use === 'stt' ? 'settings.ownKeyStt' : 'settings.ownKeyLive', { state: keyStateText(st) });
    $(`${use}-key-forget`).hidden = st === 'absente';
  }

  // MCP
  if (!$('mcp-form').contains(document.activeElement)) {
    $('mcp-on').checked = s.mcp.enabled;
    $('mcp-fold').classList.toggle('open', s.mcp.enabled);
    $('mcp-port').value = String(s.mcp.port);
  }

  // Live
  const ls = s.live;
  fillSelect($('live-voice'), v.live.voices.map((x) => [x, x]), ls.voice);
  fillSelect($('live-provider'), v.live.providers, ls.provider);
  $('live-url').value = ls.baseUrl;
  $('live-model').value = ls.model;
  $('gemini-url').value = ls.gemini.baseUrl;
  $('gemini-model').value = ls.gemini.model;
  $('fish-url').value = ls.fish.baseUrl;
  $('fish-model').value = ls.fish.model;
  if (!$('live-common').contains(document.activeElement)) {
    $('live-silence').value = ls.silenceStopS;
    $('live-cap').value = ls.dailyCapUsd;
    $('gemini-thinking').value = ls.gemini.thinking;
    $('gemini-vision').checked = ls.gemini.vision;
    $('gemini-search').checked = ls.gemini.search;
    $('fish-voice').value = ls.fish.voice;
    $('gemini-voice').value = ls.gemini.voice;
  }
  $('gemini-adv').hidden = ls.provider !== 'gemini';
  $('fish-voice-field').hidden = ls.provider !== 'fish';
  $('live-spent').textContent = t('settings.liveSpent', { usd: (v.live.spentToday ?? 0).toFixed(2) })
    + (ls.provider === 'openai' ? ` ${t('settings.liveCapNotOpenai')}` : '');

  // Way of acting (the panel no longer shows it: it is chosen here).
  const driveOk = v.drive?.available !== false;
  document.querySelector('#mode-choice input[value=drive]').disabled = !driveOk;
  $('mode-drive').title = driveOk ? t('panel.driveTitle') : t('panel.driveUnavailable');
  $('mode-terms').replaceChildren(...(v.drive?.terms ?? []).map((x) => Object.assign(document.createElement('li'), { textContent: x })));
  renderMode(taskState);

  pickers.render(v);
  paintSegs();
}

// --- Brain: advanced fields (the model is chosen in the picker) --------------------

$('a-effort').addEventListener('change', () => queueSave({ anthropic: { effort: $('a-effort').value } }, 0));
$('o-images').addEventListener('change', () => queueSave({ openai: { images: $('o-images').checked } }, 0));
$('ds-effort').addEventListener('change', () => queueSave({ deepseek: { effort: $('ds-effort').value } }, 0));
$('blocked').addEventListener('input', () => queueSave({ blocked: $('blocked').value }, 500));
// Retained sites as a list with an add field (mockup); the hidden text area stays the value saved.
function setSites(list) {
  $('blocked').value = list.join('\n');
  $('blocked').dispatchEvent(new Event('input', { bubbles: true }));
  paintSites(list);
}
function paintSites(list) {
  $('sites-list').replaceChildren(...list.map((site, i) => {
    const li = document.createElement('li');
    const name = Object.assign(document.createElement('span'), { className: 'grow t', textContent: site });
    const del = Object.assign(document.createElement('button'), { type: 'button', textContent: '×', title: t('settings.siteRemove') });
    del.setAttribute('aria-label', `${t('settings.siteRemove')} : ${site}`);
    del.addEventListener('click', () => setSites(list.filter((_, k) => k !== i)));
    li.append(name, del);
    return li;
  }));
}
$('site-add').addEventListener('submit', (e) => {
  e.preventDefault();
  const site = $('site-new').value.trim();
  if (!site) return;
  const list = $('blocked').value.split('\n').map((x) => x.trim()).filter(Boolean);
  if (!list.includes(site)) setSites([...list, site]);
  $('site-new').value = '';
});
$('pill-everywhere').addEventListener('change', () => queueSave({ pillAll: $('pill-everywhere').checked }, 0));
$('scope-group').addEventListener('change', () => {
  $('pill-row').hidden = $('scope-group').checked;
  queueSave({ portee: $('scope-group').checked ? 'groupe' : 'partout' }, 0);
});

// Mode (Guide / Drive): a task-state value, not a saved setting; the worker's state is the truth.
// The note follows the "confirmations" guardrail (the displayed state must be true).
const MODE_NOTES = { guide: 'panel.hintGuide', drive: 'panel.hintDrive' };
const FREE_NOTES = { drive: 'panel.hintDriveFree' };
function renderMode(s) {
  if (!s) return;
  for (const input of document.querySelectorAll('#mode-choice input')) input.checked = input.value === s.mode;
  const key = (!guardOn('confirmations') && FREE_NOTES[s.mode]) || MODE_NOTES[s.mode];
  $('mode-note').textContent = key ? t(key) : '';
}
async function chooseMode(mode) {
  const r = await send({ cmd: 'mode', mode });
  $('mode-consent').hidden = r.code !== 'drive_no_consent';
  if (!r.ok) {
    renderMode(taskState);
    if (r.code !== 'drive_no_consent') $('mode-note').textContent = r.message ?? '';
  }
}
$('mode-choice').addEventListener('change', (e) => { e.stopPropagation(); chooseMode(e.target.value); });
$('mode-drive-yes').addEventListener('click', async () => {
  const r = await send({ cmd: 'drive.consent' });
  $('mode-consent').hidden = true;
  if (r.ok) chooseMode('drive'); else $('mode-note').textContent = r.message ?? '';
});
$('mode-drive-no').addEventListener('click', () => { $('mode-consent').hidden = true; });

// Guardrails: one switch each, changed here only, by hand (never by the brain or a page).
const guardOn = (id) => !!lastView?.guards?.find((g) => g.id === id)?.on;
// The mockup's order; a guardrail not listed here comes last.
const GUARD_ORDER = ['confirmations', 'adresses', 'champsSecrets', 'noircirSecrets', 'sitesSensibles', 'ongletCache', 'accordDrive', 'accordsEnvoi', 'fichiers'];
const guardRank = (id) => { const i = GUARD_ORDER.indexOf(id); return i < 0 ? 99 : i; };
function renderGuards(v) {
  const list = $('guards-list');
  const all = [...(v.guards ?? [])].sort((a, b) => guardRank(a.id) - guardRank(b.id));
  for (const g of all) {
    let row = list.querySelector(`[data-guard="${g.id}"]`);
    if (!row) {
      row = document.createElement('label');
      row.className = 'guard-row';
      row.dataset.guard = g.id;
      row.innerHTML = '<span><b></b><span class="guard-desc"></span></span><input type="checkbox" class="sw">';
      row.querySelector('input').id = `guard-${g.id}`;
      row.querySelector('input').addEventListener('change', (e) => queueSave({ guards: { [g.id]: e.target.checked } }, 0));
      list.append(row);
    }
    row.querySelector('input').checked = g.on;
    row.querySelector('b').textContent = g.label;
    // A few words under the name (mockup); the full sentence as the row's title.
    row.querySelector('.guard-desc').textContent = t(`settings.guardSub.${g.id}`);
    row.title = t(`settings.guardDesc.${g.id}`);
  }
  const on = all.filter((g) => g.on).length;
  const key = on === all.length ? 'settings.guardsAllOn' : on === 0 ? 'settings.guardsAllOff' : 'settings.guardsSome';
  $('guards-summary').textContent = t(key, { on, total: all.length });
  $('guards-summary').className = `hint state-line ${on === all.length ? 'ok' : on === 0 ? 'bad' : ''}`;
  $('v-guards').textContent = t('settings.guardsShort', { on, total: all.length });
  // All guardrails off: a red line on top of every screen (the displayed state must be true).
  $('all-off').hidden = !(all.length && on === 0);
  $('all-off').textContent = t('settings.guardsAllOff', { on, total: all.length });
}
$('image-size').addEventListener('change', () => queueSave({ image: $('image-size').value }, 0));
$('fps').addEventListener('change', () => queueSave({ fps: Number($('fps').value) }, 0));
$('ecoute-on').addEventListener('change', () => queueSave({ ecoute: $('ecoute-on').checked }, 0));
// Anticipation (Dec 21 2026): the one that sends before you submit is off by default.
$('ant-read').addEventListener('change', () => queueSave({ anticipate: { preRead: $('ant-read').checked } }, 0));
$('ant-think').addEventListener('change', () => queueSave({ anticipate: { thinkAhead: $('ant-think').checked } }, 0));
$('new-messages').addEventListener('change', () => queueSave({ anthropic: { threads: $('new-messages').checked } }, 0));
$('spend-alert').addEventListener('change', () => {
  const n = Number($('spend-alert').value);
  if (Number.isInteger(n)) queueSave({ spendAlert: n }, 0);
});
$('max-turns').addEventListener('change', () => {
  const n = Number($('max-turns').value);
  if (Number.isInteger(n)) queueSave({ maxTurns: n }, 0);
});
$('settings-form').addEventListener('submit', (e) => { e.preventDefault(); flushSave(); });

// --- Keys --------------------------------------------------------------------------


// --- Voice and Live ----------------------------------------------------------------

$('voice-reply').addEventListener('change', () => queueSave({ voice: { reply: $('voice-reply').value } }, 0));
$('voice-name').addEventListener('change', () => queueSave({ voice: { voiceName: $('voice-name').value } }, 0));
$('voice-lang').addEventListener('input', () => queueSave({ voice: { lang: $('voice-lang').value } }, 600));
$('voice-form').addEventListener('submit', (e) => { e.preventDefault(); flushSave(); });
$('voice-play').addEventListener('click', () => {
  const name = $('voice-name').value;
  const u = new SpeechSynthesisUtterance(t('settings.voiceSample'));
  const all = speechSynthesis.getVoices();
  u.voice = all.find((x) => x.name === name) ?? all.find((x) => x.localService && x.lang.startsWith((view?.settings.voice.lang ?? 'fr').replace('auto', document.documentElement.lang || 'fr'))) ?? null;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
});
for (const [id, patch, delay] of [
  ['live-silence', () => ({ silenceStopS: Number($('live-silence').value) }), 600],
  ['live-cap', () => ({ dailyCapUsd: Number($('live-cap').value) }), 600],
  ['fish-voice', () => ({ fish: { voice: $('fish-voice').value } }), 600],
  ['gemini-voice', () => ({ gemini: { voice: $('gemini-voice').value } }), 600],
]) $(id).addEventListener('input', () => queueSave({ live: patch() }, delay));
$('gemini-thinking').addEventListener('change', () => queueSave({ live: { gemini: { thinking: $('gemini-thinking').value } } }, 0));
$('gemini-vision').addEventListener('change', () => queueSave({ live: { gemini: { vision: $('gemini-vision').checked } } }, 0));
$('gemini-search').addEventListener('change', () => queueSave({ live: { gemini: { search: $('gemini-search').checked } } }, 0));
$('live-common').addEventListener('submit', (e) => { e.preventDefault(); flushSave(); });

// Key of a typed address for the dictation or OpenAI Live (saved under that address's slot).
for (const [use, saved] of [['stt', 'settings.sttKeySaved'], ['live', 'settings.liveKeySaved']]) {
  const slot = () => $(`${use}-key-form`).dataset.slot;
  const save = async () => {
    if (!$(`${use}-key`).value.trim() || !slot()) return;
    const r = await send({ cmd: 'key.save', slot: slot(), key: $(`${use}-key`).value });
    $(`${use}-key`).value = '';
    if (r.ok) { setSaveState('ok', saved); showSaveError(null); } else showSaveError(r.message ?? t('settings.keyRefusedFull'));
  };
  $(`${use}-key-save`).addEventListener('click', save);
  $(`${use}-key`).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  $(`${use}-key-forget`).addEventListener('click', async () => { if (!slot()) return; const r = await send({ cmd: 'key.forget', slot: slot() }); if (!r.ok) showSaveError(r.message); });
}
$('mic-page').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('micro/micro.html') }));

// --- MCP ----------------------------------------------------------------------------

function mcpPatch() {
  return { enabled: $('mcp-on').checked, port: $('mcp-port').value };
}
$('mcp-form').addEventListener('change', () => queueSave({ mcp: mcpPatch() }, 0));
$('mcp-port').addEventListener('input', () => queueSave({ mcp: mcpPatch() }, 600));
$('mcp-form').addEventListener('submit', (e) => { e.preventDefault(); flushSave(); });
$('mcp-token-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await send({ cmd: 'mcp.token.set', token: $('mcp-token').value });
  $('mcp-token').value = '';
  if (r.ok) { setSaveState('ok', 'settings.mcpTokenSaved'); showSaveError(null); } else showSaveError(r.message ?? t('settings.tokenRefused'));
});
$('mcp-token-forget').addEventListener('click', async () => { const r = await send({ cmd: 'mcp.token.forget' }); if (!r.ok) showSaveError(r.message); });

// --- Consents, Drive, history ------------------------------------------------------

$('consents').addEventListener('click', async (e) => {
  const o = e.target.dataset?.origin;
  if (!o) return;
  const r = await send({ cmd: 'consent.revoke', origin: o });
  if (!r.ok) showSaveError(r.message);
});
$('drive-revoke').addEventListener('click', async () => { const r = await send({ cmd: 'drive.revoke' }); if (!r.ok) showSaveError(r.message); });

$('history-clear').addEventListener('click', async () => {
  if (!historyArmed) {
    $('history-clear').textContent = t('settings.historyConfirm');
    historyArmed = setTimeout(() => { historyArmed = null; $('history-clear').textContent = t('settings.historyClear'); }, 4000);
    return;
  }
  clearTimeout(historyArmed);
  historyArmed = null;
  $('history-clear').textContent = t('settings.historyClear');
  const r = await send({ cmd: 'history.clear' });
  if (r.ok) { setSaveState('ok', 'settings.historyCleared', r.message); showSaveError(null); } else showSaveError(r.message);
});

// If the tab (or the window) becomes active again, refresh what is not being edited.
window.addEventListener('focus', () => { if (view) renderSettings(view); });

// --- Interface language -------------------------------------------------------------

// The page switches at once; the worker saves the setting and sends back its view
// (provider names, Drive terms…) in the new language.
$('lang').addEventListener('change', () => {
  const lang = $('lang').value;
  setLang(lang);
  queueSave({ lang }, 0);
});
function applyLang() {
  applyDom();
  paintSegs();
  if (saveLabel) $('save-status').textContent = t(saveLabel);
  if (historyArmed) $('history-clear').textContent = t('settings.historyConfirm');
  if (view) renderSettings(view);
}
onLangChange(applyLang);
// A change made elsewhere (another Mokal tab, the panel) applies here too.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings?.newValue) setLang(changes.settings.newValue.lang ?? 'auto');
});
applyLang();
chrome.storage.local.get('settings').then((got) => setLang(got.settings?.lang ?? 'auto')).catch(() => {});

connect();

// One screen at a time, as in the mockup (app/layout/settings-screens.js).
import('./layout/settings-screens.js').catch(() => {});

// --- Lot 6: Settings › My data (lib/notes.js) -------------------------------------
async function renderNotes() {
  const notes = await getNotes();
  $('v-notes').textContent = String(notes.length);
  $('notes-empty').hidden = notes.length > 0;
  $('notes-clear').hidden = notes.length === 0;
  $('notes-list').replaceChildren(...notes.map((n) => {
    const li = document.createElement('li');
    const input = document.createElement('input');
    input.type = 'text';
    input.value = n.text;
    input.maxLength = NOTE_MAX;
    input.setAttribute('aria-label', t('settings.noteEdit'));
    input.addEventListener('change', async () => {
      const r = await editNote(n.id, input.value);
      if (!r.ok) { input.value = n.text; alert(r.message); }
      renderNotes();
    });
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'icon-btn';
    del.textContent = '×';
    del.title = t('settings.noteDelete');
    del.setAttribute('aria-label', t('settings.noteDelete'));
    del.addEventListener('click', async () => { await deleteNote(n.id); renderNotes(); });
    li.append(input, del);
    return li;
  }));
}
// Add a note by hand (mockup); the same checks as a note Mokal proposes (no secret).
$('note-add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('note-new').value;
  if (!text.trim()) return;
  const r = await addNote(text);
  $('note-add-error').hidden = !!r?.ok;
  $('note-add-error').textContent = r?.ok ? '' : (r?.message ?? '');
  if (r?.ok) $('note-new').value = '';
  renderNotes();
});
$('notes-clear').addEventListener('click', async () => {
  if (!confirm(t('settings.notesClearConfirm'))) return;
  await clearNotes();
  renderNotes();
});
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.notes) renderNotes(); });
renderNotes();

// --- Lot 9: Settings › Routines (lib/routines.js) ------------------------------------
async function renderRoutines() {
  const list = await getRoutines();
  $('v-routines').textContent = String(list.length);
  $('routines-empty').hidden = list.length > 0;
  $('routines-list').replaceChildren(...list.map((r) => {
    const li = document.createElement('li');
    const input = document.createElement('input');
    input.type = 'text';
    input.value = r.name;
    input.maxLength = ROUTINE_NAME_MAX;
    input.title = r.request;
    input.setAttribute('aria-label', t('settings.routineRename'));
    input.addEventListener('change', async () => {
      const res = await renameRoutine(r.id, input.value);
      if (!res.ok) input.value = r.name;
      renderRoutines();
    });
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'icon-btn';
    del.textContent = '×';
    del.title = t('settings.routineDelete');
    del.setAttribute('aria-label', t('settings.routineDelete'));
    del.addEventListener('click', async () => { await deleteRoutine(r.id); renderRoutines(); });
    li.append(input, del);
    return li;
  }));
}
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.routines) renderRoutines(); });
renderRoutines();

// --- Lot 10: Settings › My data (lib/files.js) ------------------------------------------
async function renderFiles() {
  const st = await rootState();
  $('files-state').textContent = st.name
    ? t('settings.filesState', { name: st.name, state: st.permission === 'granted' ? t('settings.filesGranted') : t('settings.filesPrompt') })
    : t('settings.filesNone');
  $('v-files').textContent = st.name ?? '';
  $('files-grant').hidden = !st.name || st.permission === 'granted';
  $('files-forget').hidden = !st.name;
}
$('files-pick').addEventListener('click', async () => {
  try {
    const h = await showDirectoryPicker({ id: 'mokal-files', mode: 'read', startIn: 'documents' });
    await saveRoot(h);
  } catch (e) {
    if (e?.name !== 'AbortError') $('files-state').textContent = t('settings.filesRefused', { error: e?.message ?? String(e) });
    return;
  }
  renderFiles();
});
$('files-grant').addEventListener('click', async () => {
  const h = await getRoot();
  try { await h?.requestPermission({ mode: 'read' }); } catch { /* refused: the state says so */ }
  renderFiles();
});
$('files-forget').addEventListener('click', async () => { await clearRoot(); renderFiles(); });
renderFiles();

// --- Security judge (lot 8): a switch in Security (labelled "experimental" until its bench has run) ---
let judgeConsent = null;
async function renderJudge(s) {
  const j = s.judge ?? {};
  $('judge-on').checked = !!j.on;
  $('judge-observe').checked = !!j.observe;
  $('judge-refuse').checked = !!j.refuse;
  $('judge-fold').classList.toggle('open', !!j.on);
  const st = await send({ cmd: 'judge.state' });
  if (!st?.ok) return;
  const editing = document.activeElement === $('judge-slot');
  if (!editing) fillSelect($('judge-slot'), [['', t('settings.judgeAuto')], ...st.slots.map((x) => [x.slot, x.label])], j.slot ?? '');
  if (document.activeElement !== $('judge-model')) {
    $('judge-model').value = j.model ?? '';
    $('judge-model').placeholder = st.pick?.model ?? '';
  }
  judgeConsent = st.error === 'consent_required' ? st.recipient : null;
  $('judge-consent').hidden = !judgeConsent;
  let line;
  if (!j.on && !j.observe) line = t('settings.judgeOff');
  else if (st.error === 'judge_no_service') line = t('settings.judgeNoService');
  else if (st.error === 'judge_no_model') line = t('settings.judgeNoModel', { who: st.label ?? '' });
  else if (st.error === 'consent_required') line = t('settings.judgeConsent', { origin: st.recipient.origin, what: st.recipient.what.join(', ') });
  else line = t('settings.judgeState', { who: st.label, model: st.pick.model, dep: st.pick.independent ? '' : t('settings.judgeNotIndependent') });
  $('judge-line').textContent = line;
  paintJudgeList(j, st).catch(() => {});
  $('v-judge').textContent = st.label ? `${st.label}${st.pick?.model ? ` · ${st.pick.model.replace(/^claude-/, '')}` : ''}` : t('settings.toChoose');
}
// The judge's model, chosen in a list grouped by service (mockup): the services other than
// the brain's first, the brain's last ("second opinion, not independent"); "Automatic" on top.
const JUDGE_LIST_OF = { anthropic: 'anthropic', openai: 'chatgpt', deepseek: 'deepseek' };
const JUDGE_LOOK = { anthropic: ['C', 'var(--logo-claude)'], openai: ['O', 'var(--logo-openai)'], deepseek: ['D', 'var(--logo-deepseek)'], gemini: ['G', 'var(--logo-gemini)'] };
const BRAIN_SLOT_OF = { anthropic: 'anthropic', chatgpt: 'openai', deepseek: 'deepseek' };
const judgeModels = new Map();
async function paintJudgeList(j, st) {
  const brain = BRAIN_SLOT_OF[lastView?.settings?.provider] ?? '';
  const slots = [...st.slots].sort((a, b) => (a.slot === brain) - (b.slot === brain));
  for (const { slot } of slots) {
    if (!JUDGE_LIST_OF[slot] || judgeModels.has(slot)) continue;
    judgeModels.set(slot, []);
    send({ cmd: 'models.list', service: JUDGE_LIST_OF[slot] }).then((r) => { judgeModels.set(slot, r?.ok ? r.models.map((m) => m.id) : []); if (view) renderJudge(view.settings).catch(() => {}); });
  }
  const mk = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls, textContent: text ?? '' });
  const row = (look, name, sub, sel, onPick) => {
    const r = mk('div', `opt${sel ? ' sel' : ''}`);
    r.setAttribute('role', 'option');
    r.setAttribute('aria-selected', String(sel));
    r.tabIndex = 0;
    const lg = mk('span', 'svc-logo', look[0]);
    lg.style.background = look[1];
    lg.setAttribute('aria-hidden', 'true');
    const tx = mk('span', 'otext');
    tx.append(mk('span', 'oname', name));
    if (sub) tx.append(mk('span', 'odesc', sub));
    r.append(lg, mk('span', 'tick', sel ? '✓' : ''), tx);
    r.addEventListener('click', onPick);
    r.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(); } });
    return r;
  };
  const save = (slot, model) => queueSave({ judge: { slot, model } }, 0);
  const groups = [];
  const auto = mk('div', 'gbody');
  auto.append(row(['A', 'var(--logo-custom)'], t('settings.judgeAuto'), st.pick && !j.slot ? `${st.label} · ${st.pick.model}` : '', !j.slot, () => save('', '')));
  const ga = mk('div', 'grp'); ga.append(auto); groups.push(ga);
  for (const { slot, label } of slots) {
    const models = [...new Set([...(judgeModels.get(slot) ?? []), ...(j.slot === slot && j.model ? [j.model] : []), ...(st.pick?.slot === slot ? [st.pick.model] : [])])].filter(Boolean);
    if (!models.length) continue;
    const g = mk('div', 'grp');
    g.append(mk('div', 'ghead', label + (slot === brain ? ` · ${t('settings.judgeSecondOpinion')}` : '')));
    const body = mk('div', 'gbody');
    for (const m of models) body.append(row(JUDGE_LOOK[slot] ?? [label.slice(0, 1).toUpperCase(), 'var(--logo-custom)'], m, '', j.slot === slot && (j.model || st.pick?.model) === m, () => save(slot, m)));
    g.append(body);
    groups.push(g);
  }
  const pop = mk('div', 'pop');
  pop.append(...groups);
  $('judge-list').replaceChildren(pop);
}
// Developers: the MCP details unfold with the switch; the last task's log as a file.
$('mcp-on').addEventListener('change', () => $('mcp-fold').classList.toggle('open', $('mcp-on').checked));
$('dev-journal').addEventListener('click', async () => {
  const r = await send({ cmd: 'journal' });
  if (!r?.ok) { showSaveError(r?.message ?? ''); return; }
  showSaveError(null);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([r.text], { type: 'text/plain;charset=utf-8' }));
  a.download = `mokal-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.txt`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
});
$('judge-on').addEventListener('change', () => $('judge-fold').classList.toggle('open', $('judge-on').checked));
for (const id of ['judge-on', 'judge-observe', 'judge-refuse']) {
  $(id).addEventListener('change', () => queueSave({ judge: { on: $('judge-on').checked, observe: $('judge-observe').checked, refuse: $('judge-refuse').checked } }, 0));
}
$('judge-slot').addEventListener('change', () => queueSave({ judge: { slot: $('judge-slot').value } }, 0));
$('judge-model').addEventListener('change', () => queueSave({ judge: { model: $('judge-model').value.trim() } }, 0));
$('judge-consent').addEventListener('click', async () => {
  if (!judgeConsent) return;
  await send({ cmd: 'consent', origin: judgeConsent.origin, whatId: judgeConsent.whatId, kind: 'juge' });
  if (view) renderSettings(view);
});
