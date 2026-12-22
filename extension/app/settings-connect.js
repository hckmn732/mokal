// "Connect a provider" (Dec 20 2026), the same form for the brain, dictation and Live:
// the key, then the provider (detected from the key when its form says so), then for "Other"
// its name and address; "Test the connection" reads the model list; only after a test that
// answered can it be saved (the worker tests once more before saving: lib/connect.js).
// No key ever stays in this page: the field is emptied once saved.

import { t } from '../lib/i18n.js';

const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter((k) => k != null && k !== false));
  return n;
};

// How each choice shows in the styled list (mockup): initial, brand color, a few words.
const LOOKS = {
  anthropic: ['C', 'var(--logo-claude)', 'Anthropic'], chatgpt: ['O', 'var(--logo-openai)', 'OpenAI'], deepseek: ['D', 'var(--logo-deepseek)', ''],
  'compat:mistral': ['M', 'var(--logo-custom)', 'api.mistral.ai'], 'compat:openrouter': ['R', 'var(--logo-custom)', 'openrouter.ai'], 'compat:groq': ['Q', 'var(--logo-custom)', 'api.groq.com'],
  'compat:xai': ['X', 'var(--logo-custom)', 'api.x.ai'], 'compat:together': ['T', 'var(--logo-custom)', 'api.together.xyz'], 'compat:fireworks': ['F', 'var(--logo-custom)', 'api.fireworks.ai'],
  'compat:ollama': ['L', 'var(--logo-custom)', 'localhost:11434'], 'compat:lmstudio': ['S', 'var(--logo-custom)', 'localhost:1234'],
  other: ['+', 'var(--logo-custom)', ''], 'other-anthropic': ['+', 'var(--logo-custom)', ''],
  'stt-openai': ['O', 'var(--logo-openai)', 'OpenAI'], 'stt-other': ['+', 'var(--logo-custom)', ''], 'stt-chrome': ['◎', 'var(--logo-chrome)', ''],
  'live-openai': ['O', 'var(--logo-openai)', 'OpenAI'], 'live-gemini': ['G', 'var(--logo-gemini)', 'Google'], 'live-fish': ['F', 'var(--logo-fish)', ''],
};
const logoOf = (choice, label) => {
  const [letter, color] = LOOKS[choice] ?? [String(label ?? '?').slice(0, 1).toUpperCase(), 'var(--logo-custom)'];
  const x = el('span', { className: 'svc-logo', textContent: letter });
  x.style.background = color;
  x.setAttribute('aria-hidden', 'true');
  return x;
};

// groups: [{ label, items: [[choiceId, label]] }]; detect: key service -> choiceId.
// title / sub: the sheet's heading and its line under it.
export function createConnector(root, { send, groups, detect = {}, onSaved, needsKey = () => true, hasKey = () => false, title = '', sub = '' }) {
  let state = { open: false, testedSig: null, models: [], status: '', bad: false, busy: false };

  const keyIn = el('input', { type: 'password', autocomplete: 'off', spellcheck: false, placeholder: t('settings.connect.keyPh') });
  const sel = el('select');
  for (const g of groups) {
    if (g.label) {
      const og = el('optgroup', { label: g.label });
      for (const [v, label] of g.items) og.append(new Option(label, v));
      sel.append(og);
    } else for (const [v, label] of g.items) sel.append(new Option(label, v));
  }
  const nameIn = el('input', { type: 'text', autocomplete: 'off', placeholder: 'Mon serveur' });
  const urlIn = el('input', { type: 'text', autocomplete: 'off', spellcheck: false, placeholder: 'https://api.exemple.com/v1' });
  const modelIn = el('input', { type: 'text', autocomplete: 'off', spellcheck: false, placeholder: t('settings.connect.modelPh') });
  const modelSel = el('select');
  const testBtn = el('button', { type: 'button', textContent: t('settings.connect.test') });
  const saveBtn = el('button', { type: 'button', className: 'primary', textContent: t('settings.connect.save') });
  const cancelBtn = el('button', { type: 'button', className: 'lnk', textContent: t('settings.connect.cancel') });
  const status = el('span', { className: 'cstatus', role: 'status' });
  // The service list, drawn over the hidden <select> (which stays the value of record).
  const dd = el('div', { className: 'dd' });
  const ddBtn = el('button', { type: 'button', className: 'dd-btn' });
  ddBtn.setAttribute('aria-haspopup', 'listbox');
  const ddList = el('div', { className: 'dd-list', role: 'listbox' });
  dd.append(ddBtn, ddList);
  function ddRender() {
    const cur = sel.selectedOptions[0];
    const desc = LOOKS[sel.value]?.[2];
    ddBtn.replaceChildren(logoOf(sel.value, cur?.textContent), el('span', { className: 'grow', textContent: (cur?.textContent ?? '') + (desc ? ` · ${desc}` : '') }), el('span', { className: 'car', textContent: '▾', ariaHidden: 'true' }));
    ddBtn.setAttribute('aria-expanded', String(dd.classList.contains('open')));
    const kids = [];
    for (const g of groups) {
      if (g.label) kids.push(el('div', { className: 'dd-grp', textContent: g.label }));
      for (const [v, label] of g.items) {
        const o = el('div', { className: `dd-opt${v === sel.value ? ' sel' : ''}`, role: 'option' },
          logoOf(v, label), el('div', {}, el('span', { className: 't', textContent: label }), LOOKS[v]?.[2] ? el('span', { className: 's', textContent: LOOKS[v][2] }) : null),
          el('span', { className: 'chk', textContent: '✓', ariaHidden: 'true' }));
        o.setAttribute('aria-selected', String(v === sel.value));
        o.addEventListener('click', (e) => {
          e.stopPropagation();
          dd.classList.remove('open');
          if (sel.value !== v) { sel.value = v; sel.dispatchEvent(new Event('change')); }
          ddRender();
          ddBtn.focus();
        });
        kids.push(o);
      }
    }
    ddList.replaceChildren(...kids);
  }
  ddBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!dd.classList.contains('open')) {
      root.classList.toggle('fits', root.scrollHeight <= root.clientHeight);
      ddList.style.maxHeight = `${Math.max(120, Math.min(260, innerHeight - ddBtn.getBoundingClientRect().bottom - 12))}px`;
    }
    dd.classList.toggle('open');
    ddRender();
  });
  document.addEventListener('click', (e) => { if (!dd.contains(e.target)) dd.classList.remove('open'); });
  // The models found by the test: radio rows over the hidden <select>.
  const mlist = el('div', { className: 'mlist', role: 'listbox' });
  function mlistRender() {
    mlist.replaceChildren(...[...modelSel.options].map((o) => {
      const r = el('div', { className: `mrow${o.value === modelSel.value ? ' sel' : ''}`, role: 'option' }, el('span', { className: 'grow', textContent: o.textContent }), el('span', { className: 'chk', textContent: '✓', ariaHidden: 'true' }));
      r.setAttribute('aria-selected', String(o.value === modelSel.value));
      r.addEventListener('click', () => { modelSel.value = o.value; modelSel.dispatchEvent(new Event('change')); mlistRender(); });
      return r;
    }));
  }
  const row = (label, input, cls = '') => el('label', { className: `crow ${cls}` }, el('span', { className: 'clabel', textContent: label }), input);
  const keyRow = row(t('settings.connect.key'), keyIn, 'ckey');
  const otherRows = [row(t('settings.connect.name'), nameIn, 'cother'), row(t('settings.connect.address'), urlIn, 'cother'), row(t('settings.connect.model'), modelIn, 'cother')];
  const modelRow = el('div', { className: 'crow cmodel' }, el('span', { className: 'clabel', textContent: t('settings.connect.model') }), modelSel, mlist);
  const provRow = el('div', { className: 'crow cprov' }, el('span', { className: 'clabel', textContent: t('settings.connect.provider') }), sel, dd);
  // The test button comes first among the actions; then Cancel and Save (mockup's sheet).
  const form = el('div', { className: 'cform' },
    title ? el('h3', { textContent: title }) : null,
    sub ? el('p', { className: 'csub', textContent: sub }) : null,
    keyRow, provRow, ...otherRows,
    status,
    modelRow,
    el('div', { className: 'cact ctest' }, testBtn),
    el('div', { className: 'cact cfoot' }, cancelBtn, saveBtn));
  root.replaceChildren(form);

  const isOther = () => /(^|-)other(-anthropic)?$/.test(sel.value);
  const sig = () => JSON.stringify([sel.value, keyIn.value.trim(), nameIn.value.trim(), urlIn.value.trim(), isOther() ? modelIn.value.trim() : '']);
  const input = () => ({ key: keyIn.value, baseUrl: urlIn.value, name: nameIn.value, model: isOther() && !state.models.length ? modelIn.value : modelSel.value });

  function paint() {
    root.hidden = !state.open;
    const other = isOther();
    for (const r of otherRows) r.hidden = !other;
    const needs = needsKey(sel.value);
    keyRow.hidden = !needs;
    keyIn.placeholder = hasKey(sel.value) ? t('settings.connect.keyKeepPh') : t('settings.connect.keyPh');
    const tested = state.testedSig === sig();
    modelRow.hidden = !tested || !state.models.length;
    saveBtn.disabled = !tested || state.busy;
    testBtn.disabled = state.busy;
    status.textContent = state.status;
    status.classList.toggle('bad', state.bad);
    status.classList.toggle('wait', state.busy && !state.bad);
    ddRender();
    if (!modelRow.hidden) mlistRender();
  }

  async function test() {
    state = { ...state, busy: true, status: t('settings.connect.testing'), bad: false };
    paint();
    const s0 = sig();
    const r = await send({ cmd: 'connect.test', choice: sel.value, ...input() });
    state.busy = false;
    if (sig() !== s0) { state.status = ''; paint(); return; } // fields changed meanwhile
    if (!r?.ok) { state = { ...state, testedSig: null, models: [], status: r?.message ?? t('settings.refused'), bad: true }; paint(); return; }
    state = { ...state, testedSig: s0, models: r.models ?? [], status: t('settings.connect.ok', { n: (r.models ?? []).length }), bad: false };
    modelSel.replaceChildren(...state.models.map((id) => new Option(id, id)));
    if (state.preferModel && state.models.includes(state.preferModel)) modelSel.value = state.preferModel;
    paint();
  }

  async function save() {
    if (state.testedSig !== sig()) { state.status = t('settings.connect.testFirst'); state.bad = true; paint(); return; }
    state.busy = true;
    paint();
    const choice = sel.value;
    const r = await send({ cmd: 'connect.save', choice, ...input() });
    state.busy = false;
    if (!r?.ok) { state = { ...state, testedSig: null, status: r?.message ?? t('settings.refused'), bad: true }; paint(); return; }
    keyIn.value = '';
    const label = sel.selectedOptions[0]?.textContent ?? choice;
    close();
    onSaved?.({ choice, label, model: r.model });
  }

  function openWith(choice, { model, baseUrl, name } = {}) {
    if (choice && [...sel.options].some((o) => o.value === choice)) sel.value = choice;
    urlIn.value = baseUrl ?? '';
    nameIn.value = name ?? '';
    modelIn.value = '';
    state = { open: true, testedSig: null, models: [], status: '', bad: false, busy: false, preferModel: model ?? null };
    paint();
    requestAnimationFrame(() => { (keyRow.hidden ? testBtn : keyIn).focus({ preventScroll: true }); root.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
  }
  function close() {
    keyIn.value = '';
    state = { open: false, testedSig: null, models: [], status: '', bad: false, busy: false };
    paint();
  }

  let detectTimer = null;
  keyIn.addEventListener('input', () => {
    paint();
    clearTimeout(detectTimer);
    detectTimer = setTimeout(async () => {
      const raw = keyIn.value.trim();
      if (raw.length < 8) return;
      const r = await send({ cmd: 'key.detect', key: raw });
      const choice = detect[r?.service];
      if (choice && keyIn.value.trim() === raw && sel.value !== choice) {
        sel.value = choice;
        state.status = t('settings.connect.recognized', { name: sel.selectedOptions[0]?.textContent ?? choice });
        state.bad = false;
        paint();
      }
    }, 150);
  });
  for (const n of [sel, nameIn, urlIn, modelIn]) n.addEventListener('input', paint);
  sel.addEventListener('change', () => { state.status = ''; paint(); });
  testBtn.addEventListener('click', test);
  saveBtn.addEventListener('click', save);
  cancelBtn.addEventListener('click', close);
  form.addEventListener('keydown', (e) => {
    // Escape closes the sheet (not the screen behind it).
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (dd.classList.contains('open')) { dd.classList.remove('open'); ddRender(); } else close(); return; }
    if (e.key !== 'Enter' || e.target.tagName === 'SELECT' || e.target.tagName === 'BUTTON') return;
    e.preventDefault();
    if (state.testedSig === sig()) save(); else test();
  });
  paint();
  return { open: openWith, close, isOpen: () => state.open };
}
