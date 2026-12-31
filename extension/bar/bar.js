// Mokal — floating bar and bubbles (lot 4; drawn as in captures/maquette-barre-flottante.html),
// shown in frames of the page while the side panel is closed. One page, two parts (?part=bar | bubbles), one port to the worker
// ("bar"): it only acts on the tab the frame sits in (checked by the worker).
import { BRAIN_NOTES } from '../lib/lines.js';
import { t, setLang, getLang, applyDom, SPEECH_LOCALE } from '../lib/i18n.js';
import { tk } from '../lib/util.js';
import { LOGO_MARK } from '../lib/logo.js';
import { plainText } from '../lib/markdown.js';
import { attachUi, bindAttachInputs } from '../app/attach-ui.js';
import { fitInput } from '../app/fit-input.js';
import { dictatedText, heardNow } from '../app/dictated-text.js';
import { showWaiting } from '../app/waiting-view.js';

const $ = (id) => document.getElementById(id);
const q = new URLSearchParams(location.search);
const part = q.get('part') === 'bubbles' ? 'bubbles' : 'bar';

const tabId = Number(q.get('tab'));
const windowId = Number(q.get('win'));
try { setLang((await chrome.storage.local.get('settings')).settings?.lang ?? 'auto'); } catch { /* Chrome's language */ }
applyDom();
document.body.classList.add(`part-${part}`);

// --- Height: our frame takes exactly the room of its content ---------------------
let lastH = -1;
let lastW = null;
function postHeight() {
  const box = part === 'bar' ? $('fbar') : $('bubbles');
  let h;
  let w = null;
  if (part === 'bar') {
    // Our whole page (padding for the shadow included); compact during a task: its width too.
    const cs = getComputedStyle(document.body);
    const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    h = box.hidden ? 0 : Math.ceil(box.getBoundingClientRect().height + padY);
    // Folded during a task, unless Live has words or waiting sentences to show under it.
    if ($('ask').classList.contains('busy') && $('heard').hidden && $('live-waiting').hidden) w = Math.ceil($('ask').getBoundingClientRect().width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + 2);
  } else h = box.hidden ? 0 : Math.ceil(box.getBoundingClientRect().height + 4);
  if (h === lastH && w === lastW) return;
  lastH = h;
  lastW = w;
  parent.postMessage({ mokalBar: 'h', h, w }, '*');
}
new ResizeObserver(postHeight).observe(document.body);

// --- Port --------------------------------------------------------------------------
let port = null;
let state = null;
let voiceState = null;
let liveState = null;
const pending = new Map();
function connect() {
  port = chrome.runtime.connect({ name: 'bar' });
  port.onMessage.addListener((m) => {
    if (m.type === 'state') { state = m.state; (part === 'bar' ? renderBar : renderBubbles)(); }
    if (m.type === 'voice') { voiceState = m.voice; if (part === 'bar') { renderDictated(); renderBar(); } }
    if (m.type === 'live') {
      const before = liveState;
      liveState = m.live;
      if (part === 'bar') {
        // What Live has to say (no key, silence, answer on screen…), once.
        if (before && liveState.error && liveState.message !== before.message) showErr(liveState.message);
        renderDictated();
        renderBar();
      }
    }
    if (m.type === 'reply') { pending.get(m.id)?.(m.result); pending.delete(m.id); }
    if (m.type === 'hide') parent.postMessage({ mokalBar: 'hide' }, '*');
  });
  port.onDisconnect.addListener(() => { port = null; setTimeout(connect, 200); });
}
// A page reading in progress: the page script asks both frames to hold their animations still.
addEventListener('message', (e) => { if (e.source === parent && e.data?.mokalBar === 'still') document.documentElement.toggleAttribute('data-still', !!e.data.on); });
const send = (message) => new Promise((resolve) => {
  const id = crypto.randomUUID();
  pending.set(id, resolve);
  port?.postMessage({ ...message, id });
});
connect();

// The task of this tab (lot 3: one discussion per tab).
function tabTask() {
  const task = state?.task;
  if (!task) return null;
  const conv = state.convs?.[tabId];
  return task.target?.tabId === tabId || (conv && task.conv === conv) ? task : null;
}
const active = (task) => task && (task.status === 'en_cours' || task.status === 'en_pause');

async function openPanel() {
  try { await chrome.sidePanel.open({ windowId }); } catch { /* no gesture: the icon still opens it */ }
}

// --- Bar -----------------------------------------------------------------------------
// One line of text: on the buttons' line, no scrollbar; more: the input takes its own row and
// the buttons go under it (app/fit-input.js, shared with the panel).
function grow() {
  const ta = $('q');
  $('send').disabled = !ta.value.trim();
  // Folded during a task (the input is not shown): measure it when it is back.
  if (!ta.getClientRects().length) { postHeight(); return; }
  fitInput(ta, $('ask'), 120);
  postHeight();
}
function showErr(text) {
  $('err').textContent = text ?? '';
  $('err').hidden = !text;
  document.body.classList.toggle('has-err', !!text);
  postHeight();
}
const STATUS_KEYS = { observe: 'panel.doObserve', look: 'panel.doObserve', click: 'panel.doClick', type: 'panel.doType', fill: 'panel.doFill', press: 'panel.doPress', scroll: 'panel.doScroll', open: 'panel.doOpen', back: 'panel.doBack', forward: 'panel.doForward', extract: 'panel.doExtract', help: 'panel.doHelp' };
// What Mokal is doing, in a few words: the line running, otherwise "thinking".
function doing(task) {
  if (task.status === 'en_pause') return t('panel.barPaused');
  const last = [...task.steps].reverse().find((x) => x.kind === 'line');
  if (last && !last.endedAt) {
    const verb = String(last.line).split(/\s/)[0];
    if (STATUS_KEYS[verb]) return t(STATUS_KEYS[verb]);
  }
  return t('panel.barThinking');
}
// What you are saying is written in the bar's box (the visible tab of the window only). A request
// that could not start stays there, with the reason.
const dictated = part === 'bar' ? dictatedText($('q'), { send, changed: () => grow() }) : null;
function renderDictated() {
  const v = heardNow(voiceState, liveState);
  if (!v) return;
  const had = dictated.active();
  dictated.render(v, v.windowId === windowId && document.visibilityState === 'visible');
  const from = v.live ? liveState : v;
  if (had && !v.partial && from.pending?.text && !$('q').value) { $('q').value = from.pending.text; grow(); showErr(from.message); }
}
let wasBusy = false;
// Lot 5B: the same attachments as the panel (the port knows the tab).
let attachments = null;
let lastConv;
function renderAttach() {
  if (!attachments) {
    attachments = attachUi({ send, list: $('attach-list'), msg: $('err'), onChange: (items) => $('ask').classList.toggle('has-attach', items.length > 0) });
    bindAttachInputs(attachments, { button: $('attach'), input: $('attach-input'), pasteTarget: $('q'), dropRoot: document, dropZone: $('ask') });
  }
  const conv = `${state?.convs?.[tabId] ?? ''}:${state?.attachRev ?? 0}`;
  if (conv !== lastConv) { lastConv = conv; attachments.refresh(); }
}

function renderBar() {
  renderAttach();
  const task = tabTask();
  const running = active(task);
  const form = $('ask');
  form.classList.toggle('busy', !!running);
  $('fbar').classList.toggle('busy', !!running);
  $('stop').hidden = !running;
  if (running) {
    const st = $('status');
    st.hidden = false;
    st.replaceChildren(Object.assign(document.createElement('b'), { textContent: 'Mokal' }), document.createTextNode(` · ${doing(task)}`));
    if (task.status !== 'en_pause') {
      const dots = document.createElement('span');
      dots.className = 'dots';
      dots.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
      st.append(dots);
    }
  } else {
    $('status').hidden = true;
    if (wasBusy) { grow(); setTimeout(() => $('q').focus(), 30); } // the task is over: ready for the next request
  }
  wasBusy = !!running;
  // This tab already has a discussion: the next request continues it, and the bar says so.
  const follow = !!state?.convs?.[tabId];
  const ph = t(follow ? 'panel.barPlaceholderFollow' : 'panel.barPlaceholder');
  if ($('q').placeholder !== ph) $('q').placeholder = ph;
  const micOn = !!voiceState?.takeId && ['ouverture', 'ecoute', 'sans_son'].includes(voiceState.status);
  $('mic').classList.toggle('on', micOn);
  $('mic').setAttribute('aria-pressed', String(micOn));
  const liveOn = !!liveState?.sessionId;
  $('live').classList.toggle('on', liveOn);
  $('live').setAttribute('aria-pressed', String(liveOn));
  const mine = liveOn && liveState.windowId === windowId;
  showWaiting($('live-waiting'), mine ? liveState.waiting : [], send);
  // The box is folded away during a task: the words are shown under it.
  $('heard').hidden = !(running && mine && liveState.partial);
  $('heard').textContent = liveState?.partial ?? '';
  postHeight();
}
if (part === 'bar') {
  $('fbar').hidden = false;
  $('ask').hidden = false;
  addEventListener('resize', () => { if ($('q').value) grow(); }); // the frame got its new width
  // The mouse on the bar: the page shows the bar's × (it sits outside our frame).
  document.body.addEventListener('mouseenter', () => parent.postMessage({ mokalBar: 'hover', on: true }, '*'));
  document.body.addEventListener('mouseleave', () => parent.postMessage({ mokalBar: 'hover', on: false }, '*'));
  const ta = $('q');
  ta.addEventListener('input', () => { grow(); showErr(''); });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('ask').requestSubmit(); }
    if (e.key === 'Escape') { e.preventDefault(); parent.postMessage({ mokalBar: 'close' }, '*'); }
  });
  $('ask').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (dictated.submit(heardNow(voiceState, liveState))) return;
    const request = ta.value.trim();
    if (!request) return;
    $('send').disabled = true;
    const r = await send({ cmd: 'run', request });
    $('send').disabled = false;
    if (r?.ok) { ta.value = ''; showErr(''); } else showErr(r?.message ?? t('panel.barFailed'));
    grow();
  });
  $('stop').addEventListener('click', () => send({ cmd: 'stop' }));
  $('quit').addEventListener('click', () => { send({ cmd: 'quit' }); parent.postMessage({ mokalBar: 'quit' }, '*'); });
  // Dictation and Live: the same commands as in the panel. A missing consent is asked in the panel.
  for (const id of ['mic', 'live']) {
    $(id).addEventListener('click', async () => {
      // Review S1: no second command while the first has not answered (a double click
      // started Live twice).
      if ($(id).disabled) return;
      showErr('');
      $(id).disabled = true;
      const r = await send({ cmd: id }).finally(() => { $(id).disabled = false; });
      if (r && r.ok === false && r.message) showErr(/consent_required$/.test(r.code ?? '') ? `${r.message} ${t('panel.barConsentInPanel')}` : r.message);
    });
  }
  addEventListener('message', (e) => { if (e.source === parent && e.data?.mokalBar === 'focus') ta.focus(); });
  ta.focus();
  grow();
}
// A soft ripple under the finger, on the round buttons and the bubbles' buttons.
document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest?.('.ib, .send, .bubble .acts button');
  if (!el || el.disabled) return;
  const r = el.getBoundingClientRect();
  const d = Math.max(r.width, r.height);
  const s = document.createElement('span');
  s.className = 'rip';
  s.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
  el.append(s);
  setTimeout(() => s.remove(), 520);
});

// --- Bubbles (Q4) ------------------------------------------------------------------
// At most 3, the newest at the bottom; each one fades after its reading time
// (230 words a minute + 1.5 s, between 2.5 and 15 s), paused while the mouse is on it.
// A pause that waits for you stays until it is lifted. Tokens under the last bubble.
const MAX = 3;
const STEP_KEYS = { observe: 'panel.doObserve', click: 'panel.doClick', type: 'panel.doType', fill: 'panel.doFill', press: 'panel.doPress', scroll: 'panel.doScroll', open: 'panel.doOpen', back: 'panel.doBack', forward: 'panel.doForward', extract: 'panel.doExtract', look: 'panel.doObserve', help: 'panel.doHelp' };
let seen = { taskId: null, steps: 0, paused: null, ended: false };
const readMs = (text) => Math.max(2500, Math.min(15000, (String(text).split(/\s+/).filter(Boolean).length / 230) * 60000 + 1500));

// A bubble: a header (round icon, title), the text, a life line that shrinks for its
// reading time. `actions`: [[label, fn], …] (the first one is the main one).
function bubble(text, kind = 'reply', { sticky = false, title = '', icon = null, actions = null, dots = false } = {}) {
  if (!text) return null;
  const box = $('bubbles');
  // The same step twice in a row (reading the page, then again): one bubble is enough.
  const prev = [...box.querySelectorAll('.bubble:not(.out)')].at(-1);
  if (kind === 'step' && prev?.classList.contains('step') && prev.querySelector('.btext')?.textContent === text) return prev;
  const n = document.createElement('div');
  n.className = `bubble ${kind}`;
  const hd = document.createElement('div');
  hd.className = 'hd';
  const ico = Object.assign(document.createElement('span'), { className: 'ico', textContent: icon ?? '' });
  if (icon == null) ico.innerHTML = LOGO_MARK; // no symbol given: the logo
  ico.setAttribute('aria-hidden', 'true');
  const head = title || text;
  hd.append(ico, document.createTextNode(head.charAt(0).toUpperCase() + head.slice(1)));
  if (dots) {
    const d = document.createElement('span');
    d.className = 'dots';
    d.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
    hd.append(d);
  }
  const body = document.createElement('span');
  body.className = 'btext';
  body.textContent = text;
  n.append(hd, body);
  if (actions?.length) {
    const acts = document.createElement('div');
    acts.className = 'acts';
    actions.forEach(([label, fn], i) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: i ? 'no' : 'yes', textContent: label });
      b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
      acts.append(b);
    });
    n.append(acts);
  }
  // Lot 6: a × on each bubble (a pause that waits for you keeps its place: it has none).
  if (!sticky) {
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'bx';
    x.textContent = '✕';
    x.title = t('panel.bubbleClose');
    x.setAttribute('aria-label', t('panel.bubbleClose'));
    x.addEventListener('click', (e) => { e.stopPropagation(); drop(n); });
    n.append(x);
  }
  n.addEventListener('click', openPanel);
  box.append(n);
  const all = [...box.querySelectorAll('.bubble:not(.out)')];
  for (const old of all.slice(0, Math.max(0, all.length - MAX))) drop(old);
  if (!sticky) {
    let left = kind === 'step' ? 2600 : readMs(text);
    let since = Date.now();
    const life = document.createElement('span');
    life.className = 'life';
    life.style.animation = `shrink ${left}ms linear forwards`;
    n.append(life);
    let timer = setTimeout(() => drop(n), left);
    n.addEventListener('mouseenter', () => { clearTimeout(timer); left -= Date.now() - since; life.style.animationPlayState = 'paused'; });
    n.addEventListener('mouseleave', () => { since = Date.now(); life.style.animationPlayState = 'running'; timer = setTimeout(() => drop(n), Math.max(800, left)); });
  }
  box.hidden = false;
  tokLine();
  postHeight();
  return n;
}
function drop(n) {
  if (!n?.isConnected || n.classList.contains('out')) return;
  n.classList.add('out');
  setTimeout(() => { n.remove(); tidy(); }, 260);
}
function tidy() {
  const box = $('bubbles');
  box.hidden = !box.querySelector('.bubble');
  tokLine();
  postHeight();
}
const fmt = (n) => tk(n, SPEECH_LOCALE[getLang()] ?? 'fr-FR');
let tokText = '';
// The tokens of the task, in the last bubble.
function tokLine() {
  const box = $('bubbles');
  box.querySelectorAll('.tokens').forEach((x) => x.remove());
  const last = [...box.querySelectorAll('.bubble:not(.out)')].at(-1);
  if (!last || !tokText) return;
  const line = Object.assign(document.createElement('div'), { className: 'tok tokens', textContent: tokText });
  const life = last.querySelector('.life');
  last.insertBefore(line, life?.parentNode === last ? life : null);
}
function tokens(task) {
  const u = task?.usage;
  if (!u) return;
  const text = t('panel.barTokensLine', { in: fmt(u.entree), out: fmt((u.sortie ?? 0) + (u.enCours ?? 0)) });
  if (text === tokText) return;
  tokText = text;
  tokLine();
  postHeight();
}

let thinkNode = null;
let pauseNode = null;
function renderBubbles() {
  const task = tabTask();
  if (!task) return;
  if (seen.taskId !== task.id) {
    // First state for this task: on connection, the past is not replayed.
    const fresh = seen.taskId !== null || Date.now() - (task.startedAt ?? 0) < 3000;
    seen = { taskId: task.id, steps: fresh ? 0 : task.steps.length, paused: null, ended: !active(task) && !fresh };
  }
  for (const s of task.steps.slice(seen.steps)) {
    // Turn separators and notes are skipped; a line still running waits for its result.
    if (s.kind === 'line' && (!s.endedAt || !s.result)) break;
    seen.steps++;
    if (s.kind !== 'line') continue;
    const verb = String(s.line).split(/\s/)[0];
    const r = s.result;
    if (verb === 'say' && r.ok) bubble(plainText(r.message), 'reply', { title: 'Mokal' }); // small bubbles: plain text
    else if (!r.ok && !BRAIN_NOTES.has(r.code)) bubble(r.message, 'alert err', { title: t('panel.bubImpossible'), icon: '✕' });
    else if (r.ok && STEP_KEYS[verb]) bubble(t(STEP_KEYS[verb]), 'step', { icon: '✓' });
  }
  const pauseKey = task.status === 'en_pause' ? `${task.pause?.code}` : null;
  if (pauseKey !== seen.paused) {
    seen.paused = pauseKey;
    drop(pauseNode);
    // A pause takes the place of "looking at the page" (it comes back when Mokal resumes).
    if (pauseKey) { drop(thinkNode); thinkNode = null; }
    seen.thought = !!pauseKey;
    pauseNode = pauseKey ? bubble(task.pause?.message ?? '', 'alert pause', { sticky: true, title: t('panel.bubPaused'), icon: '⏸', actions: [[t('panel.bubStop'), () => send({ cmd: 'stop' })]] }) : null;
  }
  // While Mokal works: a quiet "looking at the page" bubble, until the end.
  if (active(task) && !seen.ended && !thinkNode?.isConnected && !seen.thought) {
    seen.thought = true;
    thinkNode = bubble(t('panel.bubThinking'), 'step think', { sticky: true, icon: '…', dots: true });
  }
  if (!active(task) && !seen.ended) {
    seen.ended = true;
    drop(pauseNode);
    drop(thinkNode);
    pauseNode = null;
    thinkNode = null;
    if (task.status !== 'terminee' || !task.steps.some((s) => String(s.line).startsWith('say'))) {
      const how = task.status === 'terminee' ? ['reply end', t('panel.bubDone'), '✓'] : task.status === 'arretee' ? ['reply', t('panel.bubStopped'), '■'] : ['alert err', t('panel.failed'), '✕'];
      bubble(task.outcome?.message ?? '', how[0], { title: how[1], icon: how[2] });
    }
  }
  tokens(task);
}
if (part === 'bubbles') postHeight();
