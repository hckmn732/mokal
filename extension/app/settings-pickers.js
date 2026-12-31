// Settings redesign (Dec 19 2026): key ring, grouped model pickers (brain, dictation), the "other OpenAI-compatible service" form, the health line, reset and erase.
//
// Model lists come from the worker (models.list), which reads them at each provider
// with your key only. Nothing here sees a key: they go straight to the worker.

import { t } from '../lib/i18n.js';
import { createConnector } from './settings-connect.js';
import { pricePerMin } from '../lib/stt.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter((k) => k != null && k !== false));
  return n;
};

const BRAINS = ['anthropic', 'chatgpt', 'deepseek'];
const LOOK = {
  anthropic: { letter: 'C', color: 'var(--logo-claude)', name: 'Claude' },
  chatgpt: { letter: 'O', color: 'var(--logo-openai)', name: 'ChatGPT' },
  deepseek: { letter: 'D', color: 'var(--logo-deepseek)', name: 'DeepSeek' },
  gemini: { letter: 'G', color: 'var(--logo-gemini)', name: 'Gemini' },
  fish: { letter: 'F', color: 'var(--logo-fish)', name: 'Fish Audio' },
  openai: { letter: '⌂', color: 'var(--logo-custom)', name: '' },
  demo: { letter: '▶', color: 'var(--logo-demo)', name: 'Démo' },
  chrome: { letter: '◎', color: 'var(--logo-chrome)', name: 'Chrome' },
  stt: { letter: 'O', color: 'var(--logo-openai)', name: 'OpenAI' },
};
// What each service's key serves (one key per service, lot 2).
const KEY_USE = { anthropic: 'settings.useBrain', openai: 'settings.useBrainVoice', deepseek: 'settings.useBrain', gemini: 'settings.useSttJudge', fish: 'settings.useStt' };
// The service of each brain provider ("openai" = a compatible service: its own address).
const BRAIN_SLOT = { anthropic: 'anthropic', chatgpt: 'openai', deepseek: 'deepseek' };
const TAGS = { rec: 'settings.tagRec', top: 'settings.tagTop', fast: 'settings.tagFast', images: 'settings.tagImages' };
const hostOf = (u) => { try { return new URL(u).host; } catch { return ''; } };
const usable = (st) => st && st !== 'absente';
const CHIP = { memoire: 'settings.chipMemory', retenue: 'settings.chipKept' };

// Decorative: the service's name is always written next to it.
const logo = (look, small) => { const x = el('span', { className: `svc-logo${small ? ' sm' : ''}`, textContent: look.letter, style: `background:${look.color}` }); x.setAttribute('aria-hidden', 'true'); return x; };
const tagEls = (tags = []) => tags.map((x) => el('span', { className: `tag ${x}`, textContent: TAGS[x] ? t(TAGS[x]) : x }));

export function createPickers(api) {
  const { send, queueSave, setSaveState, showSaveError, keyStateText } = api;
  const lists = new Map(); // service -> { ok, models, message, at, loading }
  let view = null;
  let open = null; // id of the open picker
  const query = {}; // search text per picker
  const searchOn = {}; // inline pickers: search shown after a click on the (hidden) trigger
  let health = null; // result of the last "Check"
  let micState = 'prompt';
  let suggestedOnce = false;

  // --- connect a provider (Dec 20 2026): brain, dictation --------------------------------
  const sendConnect = (m) => send(m.cmd === 'connect.save'
    ? { ...m, keep: $('key-keep').checked } : m);
  const compat = [['compat:mistral', 'Mistral'], ['compat:openrouter', 'OpenRouter'], ['compat:groq', 'Groq'], ['compat:xai', 'xAI (Grok)'],
    ['compat:together', 'Together AI'], ['compat:fireworks', 'Fireworks'], ['compat:ollama', 'Ollama'], ['compat:lmstudio', 'LM Studio']];
  const LOCAL = new Set(['compat:ollama', 'compat:lmstudio', 'stt-chrome']);
  // A connector choice's service when it is a fixed one; the others ("compatible", "Other")
  // are keyed by the address typed, unknown until then.
  const SLOT = { anthropic: 'anthropic', chatgpt: 'openai', deepseek: 'deepseek', 'stt-openai': 'openai', 'stt-gemini': 'gemini', 'stt-fish': 'fish' };
  const hasSlotKey = (choice) => usable(view?.keys?.[SLOT[choice]]);
  const afterSave = ({ label, model }) => { lists.clear(); setSaveState('ok', null, t('settings.connect.saved', { name: label, model: model || '—' })); showSaveError(null); };
  const brainConn = createConnector($('brain-connect'), {
    send: sendConnect,
    groups: [
      { label: t('settings.connect.groupMain'), items: [['anthropic', 'Claude'], ['chatgpt', 'ChatGPT'], ['deepseek', 'DeepSeek']] },
      { label: t('settings.connect.groupCompat'), items: compat },
      { label: '', items: [['other', t('settings.connect.other')], ['other-anthropic', t('settings.connect.otherAnthropic')]] },
    ],
    detect: { anthropic: 'anthropic', chatgpt: 'chatgpt' },
    needsKey: (c) => !LOCAL.has(c),
    hasKey: hasSlotKey,
    onSaved: afterSave,
    title: t('settings.addService'), sub: t('settings.addServiceSub'),
  });
  const sttConn = createConnector($('stt-connect'), {
    send: sendConnect,
    groups: [{ label: '', items: [['stt-fish', 'Fish Audio'], ['stt-gemini', 'Google (Gemini)'], ['stt-openai', 'OpenAI'], ['stt-other', t('settings.connect.otherStt')], ['stt-chrome', t('settings.connect.chrome')]] }],
    detect: { chatgpt: 'stt-openai', gemini: 'stt-gemini' },
    needsKey: (c) => !LOCAL.has(c),
    hasKey: hasSlotKey,
    onSaved: afterSave,
    title: t('settings.connect.sttConnect'), sub: t('settings.addServiceSub'),
  });
  const openOnly = (c) => { for (const x of [brainConn, sttConn]) if (x !== c) x.close(); };
  $('brain-connect-open').addEventListener('click', () => {
    openOnly(brainConn);
    const s = view?.settings ?? {};
    const p = s.provider === 'demo' || !s.provider ? 'anthropic' : s.provider;
    if (p === 'openai') brainConn.open(s.openai?.format === 'anthropic' ? 'other-anthropic' : 'other', { model: s.openai?.model, baseUrl: s.openai?.baseUrl, name: s.openai?.name });
    else brainConn.open(p, { model: s[p]?.model });
  });
  $('stt-connect-open').addEventListener('click', () => { openOnly(sttConn); sttConn.open({ navigateur: 'stt-chrome', gemini: 'stt-gemini', fish: 'stt-fish' }[view?.settings?.voice?.stt] ?? 'stt-openai'); });

  // --- lists ---------------------------------------------------------------------------
  async function load(service, refresh = false) {
    const cur = lists.get(service);
    if (cur?.loading || (cur && !refresh)) return;
    lists.set(service, { ...(cur ?? {}), loading: true });
    const r = await send({ cmd: 'models.list', service, refresh });
    lists.set(service, { ...r, loading: false });
    if (view) render(view);
  }
  const forget = () => lists.clear();

  // --- generic grouped picker -----------------------------------------------------------
  // "inline" (Settings, mockup): the list is always shown, grouped by service, a radio per
  // model; the trigger stays (hidden) for keyboard users of the older pages and the bench.
  function picker(root, cfg) {
    const inline = root.classList.contains('inline');
    const isOpen = inline || open === cfg.id;
    const hadFocus = root.contains(document.activeElement) && document.activeElement.classList.contains('psearch');
    const trig = el('button', { type: 'button', className: `trigger${isOpen ? ' open' : ''}` });
    trig.setAttribute('aria-expanded', String(isOpen));
    trig.append(
      logo(cfg.trigger.look),
      el('span', { className: 'tname' }, el('span', { className: 'mname', textContent: cfg.trigger.name }), el('span', { className: 'mprov', textContent: cfg.trigger.prov ? ` · ${cfg.trigger.prov}` : '' })),
      el('span', { className: 'tags' }, ...tagEls(cfg.trigger.tags)),
      el('span', { className: 'caret', textContent: '▾', ariaHidden: 'true' }),
    );
    trig.addEventListener('click', () => {
      if (inline) { if (cfg.search) { searchOn[cfg.id] = true; render(view); queueMicrotask(() => root.querySelector('.psearch')?.focus()); } return; }
      open = isOpen ? null : cfg.id; render(view);
    });
    const kids = [trig];
    if (isOpen) {
      const q = (query[cfg.id] ?? '').trim().toLowerCase();
      const pop = el('div', { className: 'pop' });
      const many = cfg.groups.reduce((n, g) => n + (g.options?.length ?? 0), 0) > 8;
      if (cfg.search && (!inline || many || searchOn[cfg.id] || q)) {
        const input = el('input', { className: 'psearch', type: 'search', value: query[cfg.id] ?? '', placeholder: t('settings.searchModel') });
        input.addEventListener('input', () => { query[cfg.id] = input.value; render(view); });
        input.addEventListener('keydown', (e) => {
          if (e.key !== 'Escape') return;
          if (inline && input.value) { e.preventDefault(); e.stopPropagation(); query[cfg.id] = ''; render(view); } else if (!inline) { open = null; render(view); }
        });
        pop.append(el('div', { className: 'search' }, el('span', { textContent: '⌕', ariaHidden: 'true' }), input));
        if (hadFocus) queueMicrotask(() => { const i = root.querySelector('.psearch'); i?.focus(); i?.setSelectionRange(i.value.length, i.value.length); });
      }
      for (const g of cfg.groups) {
        // In the Settings, a service with no key is not listed: "Ajouter un service" adds it.
        if (inline && g.locked) continue;
        const grp = el('div', { className: 'grp' });
        const head = el('div', { className: 'ghead' }, logo(g.look, true), el('span', { textContent: g.label }), el('span', { className: 'meta', textContent: g.meta ?? '' }));
        if (g.onRefresh && (!inline || g.note)) {
          const b = el('button', { type: 'button', className: 'refresh', textContent: '↻', title: t('settings.refresh') });
          b.addEventListener('click', (e) => { e.stopPropagation(); g.onRefresh(); });
          head.append(b);
        }
        if (g.onRemove) {
          const b = el('button', { type: 'button', className: 'refresh', textContent: '✕', title: t('settings.customRemove') });
          b.addEventListener('click', (e) => { e.stopPropagation(); g.onRemove(); });
          head.append(b);
        }
        grp.append(head);
        const body = el('div', { className: 'gbody', role: 'listbox' });
        body.setAttribute('aria-label', g.label);
        grp.append(body);
        if (g.locked) {
          const row = el('div', { className: 'locked' }, el('span', { textContent: g.locked.text }));
          if (g.locked.button) {
            const b = el('button', { type: 'button', textContent: g.locked.button });
            b.addEventListener('click', g.locked.onClick);
            row.append(b);
          }
          body.append(row);
        } else {
          if (g.note) body.append(el('div', { className: 'locked', textContent: g.note }));
          let opts = (g.options ?? []).filter((o) => !q || o.name.toLowerCase().includes(q) || (o.desc ?? '').toLowerCase().includes(q));
          if (q && g.free && !opts.some((o) => o.name.toLowerCase() === q)) opts = [...opts, { value: query[cfg.id].trim(), name: query[cfg.id].trim(), desc: t('settings.useThisName'), tags: [] }];
          for (const o of opts) {
            const sel = g.id === cfg.selected.group && o.value === cfg.selected.value;
            // Inline (mockup): logo, model name, its service under it for one-list pickers, a radio.
            const sub = inline ? (cfg.flat ? (o.via ?? g.label) : null) : o.desc;
            const row = el('div', { className: `opt${sel ? ' sel' : ''}`, role: 'option', tabIndex: 0 },
              inline ? logo(g.look) : null,
              el('span', { className: 'tick', textContent: sel ? '✓' : '' }),
              el('span', { className: 'otext' }, el('span', { className: 'oname', textContent: o.name }), sub ? el('span', { className: 'odesc', textContent: sub }) : null),
              inline ? null : el('span', { className: 'tags' }, ...tagEls(o.tags)));
            if (inline && o.desc) row.title = o.desc;
            row.setAttribute('aria-selected', String(sel));
            const pick = () => { if (!inline) open = null; query[cfg.id] = ''; cfg.onPick(g.id, o.value); render(view); };
            row.addEventListener('click', pick);
            row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
            body.append(row);
          }
          if (!opts.length && !g.note) body.append(el('div', { className: 'locked', textContent: q ? t('settings.noMatch') : t('settings.noModels') }));
        }
        pop.append(grp);
      }
      if (cfg.footer) pop.append(cfg.footer());
      kids.push(pop);
    }
    root.replaceChildren(...kids);
  }

  // Options of a service read at the provider; the current model always shows.
  function optionsOf(service, current) {
    const l = lists.get(service);
    const models = l?.ok ? l.models : [];
    const out = models.map((m) => ({ value: m.id, name: m.id, desc: m.desc, tags: m.tags }));
    if (current && !out.some((o) => o.value === current)) out.unshift({ value: current, name: current, desc: t('settings.currentModel'), tags: [] });
    return out;
  }
  function metaOf(service) {
    const l = lists.get(service);
    if (!l || l.loading) return t('settings.listLoading');
    if (!l.ok) return '';
    return t('settings.listCount', { n: l.models.length });
  }
  const noteOf = (service) => { const l = lists.get(service); return l && !l.loading && !l.ok ? l.message : null; };
  const tagsOf = (service, id) => lists.get(service)?.models?.find((m) => m.id === id)?.tags ?? [];
  // "Add a key" under a service of a list: the connect form of that section, that service chosen.
  const ASK = { anthropic: [() => brainConn, 'anthropic'], chatgpt: [() => brainConn, 'chatgpt'], deepseek: [() => brainConn, 'deepseek'],
    stt: [() => sttConn, 'stt-openai'], gemini: [() => sttConn, 'stt-gemini'], fish: [() => sttConn, 'stt-fish'] };
  function askKey(service) {
    open = null;
    render(view);
    const [conn, choice] = ASK[service] ?? [() => brainConn, 'anthropic'];
    const c = conn();
    // The form lives in its screen (Services or Voice): that screen is shown first.
    const scr = $(c === brainConn ? 'brain-connect' : 'stt-connect').closest('.screen');
    if (scr?.hidden) window.postMessage({ open: scr.dataset.screen }, location.origin);
    openOnly(c);
    c.open(choice);
  }
  const locked = (service) => ({ text: t('settings.noKeyFor', { name: LOOK[service].name }), button: t('settings.addKey'), onClick: () => askKey(service) });

  // --- brain ---------------------------------------------------------------------------
  function customLabel(s) { return s.openai.name || hostOf(s.openai.baseUrl) || t('settings.customService'); }
  function brainPicker(v) {
    const s = v.settings;
    const groups = [];
    for (const p of BRAINS) {
      const has = usable(v.keys[BRAIN_SLOT[p]]);
      if (has) load(p);
      groups.push({
        id: p, look: LOOK[p], label: LOOK[p].name,
        meta: has ? metaOf(p) : '',
        onRefresh: has ? () => load(p, true) : null,
        locked: has ? null : locked(p),
        note: has ? noteOf(p) : null,
        options: has ? optionsOf(p, s[p].model) : [],
        free: has,
      });
    }
    if (s.openai.baseUrl) {
      load('openai');
      groups.push({
        id: 'openai', look: { ...LOOK.openai, letter: customLabel(s).slice(0, 1).toUpperCase() || '⌂' }, label: customLabel(s),
        meta: `${hostOf(s.openai.baseUrl)} · ${usable(v.keys[v.slotOf.custom]) ? t('settings.keyTied') : t('settings.noKeyNeeded')}`,
        onRefresh: () => load('openai', true), onRemove: removeCustom,
        note: noteOf('openai'), options: optionsOf('openai', s.openai.model), free: true,
      });
    }
    if (s.provider === 'demo' && v.providers.demo) groups.push({ id: 'demo', look: LOOK.demo, label: v.providers.demo, options: [{ value: 'demo', name: v.providers.demo, desc: t('settings.demoDesc'), tags: [] }] });
    const p = s.provider;
    const look = p === 'openai' ? { ...LOOK.openai, letter: customLabel(s).slice(0, 1).toUpperCase() } : LOOK[p] ?? LOOK.demo;
    const model = p === 'demo' ? (v.providers.demo ?? '') : s[p]?.model;
    picker($('brain-picker'), {
      id: 'brain', search: true,
      trigger: { look, name: model || t('settings.chooseModel'), prov: p === 'demo' ? '' : p === 'openai' ? customLabel(s) : LOOK[p]?.name, tags: tagsOf(p, model) },
      selected: { group: p, value: p === 'demo' ? 'demo' : model },
      groups,
      onPick: (prov, value) => queueSave(prov === 'demo' ? { provider: 'demo' } : { provider: prov, [prov]: { model: value } }, 0),
    });
    const todo = v.uses?.brain === 'a_choisir';
    $('v-brain').textContent = todo ? t('settings.toChoose') : p === 'demo' ? (v.providers.demo ?? '') : [p === 'openai' ? customLabel(s) : LOOK[p]?.name, String(model ?? '').replace(/^claude-/, '')].filter(Boolean).join(' · ');
    $('v-brain').classList.toggle('todo', todo);
    // ChatGPT with no model yet: the suggested one, once the list is read.
    const l = lists.get('chatgpt');
    if (p === 'chatgpt' && !s.chatgpt.model && l?.ok && l.suggested && !suggestedOnce) { suggestedOnce = true; queueSave({ chatgpt: { model: l.suggested } }, 0); }
  }

  async function removeCustom() {
    if (!confirm(t('settings.customRemoveConfirm'))) return;
    const s = view.settings;
    const patch = { openai: { name: '', baseUrl: '', model: '' } };
    if (s.provider === 'openai') patch.provider = BRAINS.find((p) => usable(view.keys[BRAIN_SLOT[p]])) ?? 'demo';
    const r = await send({ cmd: 'settings.set', patch });
    if (!r?.ok) showSaveError(r?.message);
    lists.delete('openai');
  }

  // --- voice -----------------------------------------------------------------------------
  // One list for the microphone button and Live. The price is the service's own, per hour of sound.
  const hourly = (stt, model) => {
    const perMin = pricePerMin({ voice: { ...view.settings.voice, stt, ...(model ? { model } : {}) } });
    return perMin ? t('settings.perHour', { usd: (perMin * 60).toLocaleString(document.documentElement.lang || 'fr', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }) : '';
  };
  function sttPicker(v) {
    const vs = v.settings.voice;
    const chrome = vs.stt === 'navigateur';
    const own = !v.slotOf.stt || v.slotOf.stt === 'openai'; // OpenAI itself, not another address
    const openaiName = own ? 'OpenAI' : hostOf(vs.baseUrl);
    const service = (id, look) => {
      const has = usable(v.keys[id]);
      if (has) load(`stt-${id}`);
      return { id, look: LOOK[look], label: LOOK[look].name, meta: hourly(id), locked: has ? null : locked(id), options: optionsOf(`stt-${id}`, vs[id].model) };
    };
    const hasKey = usable(v.keys[v.slotOf.stt]);
    if (hasKey) load('stt-openai');
    const picked = chrome ? { look: LOOK.chrome, name: t('settings.sttChrome'), prov: t('settings.sttChromeVia') }
      : vs.stt === 'openai' ? { look: LOOK.stt, name: vs.model, prov: openaiName }
        : { look: LOOK[vs.stt], name: vs[vs.stt].model, prov: LOOK[vs.stt].name };
    picker($('stt-picker'), {
      id: 'stt', flat: true,
      trigger: { ...picked, tags: [] },
      selected: chrome ? { group: 'navigateur', value: 'navigateur' } : { group: vs.stt, value: picked.name },
      groups: [
        service('fish', 'fish'),
        service('gemini', 'gemini'),
        { id: 'openai', look: LOOK.stt, label: openaiName, meta: hourly('openai', vs.model), locked: hasKey ? null : locked('stt'), note: hasKey ? noteOf('stt-openai') : null, options: optionsOf('stt-openai', vs.model), onRefresh: hasKey ? () => load('stt-openai', true) : null },
        { id: 'navigateur', look: LOOK.chrome, label: 'Chrome', meta: t('settings.free'), options: [{ value: 'navigateur', name: t('settings.sttChrome'), desc: t('settings.sttChromeDesc'), via: t('settings.sttChromeVia'), tags: [] }] },
      ],
      onPick: (g, value) => queueSave({ voice: g === 'navigateur' ? { stt: g } : g === 'openai' ? { stt: g, model: value } : { stt: g, [g]: { model: value } } }, 0),
    });
    return chrome ? picked.name : `${picked.name} · ${picked.prov}`;
  }

  // --- key ring: one row per service with a key (lot 2), in the Services screen --------------
  const LOOK_OF = { anthropic: 'anthropic', openai: 'chatgpt', deepseek: 'deepseek', gemini: 'gemini', fish: 'fish' };
  // The uses of each service, as tags (mockup): what its one key serves.
  const USE_TAGS = { anthropic: ['settings.useTagBrain', 'settings.useTagJudge'], openai: ['settings.useTagBrain', 'settings.useTagStt', 'settings.useTagJudge'],
    deepseek: ['settings.useTagBrain'], gemini: ['settings.useTagStt', 'settings.useTagJudge'], fish: ['settings.useTagStt'] };
  // home: a row per service that opens the Services screen; detail: the same with "Forget".
  function ringRows(v, filter, detail = false) {
    return v.services.filter((x) => x.state !== 'absente' && filter(x.slot)).map(({ slot, label, state }) => {
      const look = LOOK[LOOK_OF[slot]] ?? { ...LOOK.openai, letter: label.slice(0, 1).toUpperCase() };
      const use = KEY_USE[slot] ?? 'settings.useCustom';
      const chip = el('span', { className: `chip stat${state === 'memoire' ? ' warn' : ''}`, textContent: t('settings.connect.connected'), title: keyStateText(state) });
      if (!detail) {
        const tags = (USE_TAGS[slot] ?? ['settings.useTagBrain']).map((k) => el('span', { className: 'tag', textContent: t(k) }));
        const b = el('button', { type: 'button', className: 'row tap' },
          logo(look),
          el('span', { className: 'grow' }, el('span', { className: 't', textContent: label }), el('span', { className: 'tags' }, ...tags)),
          chip, el('span', { className: 'chev', textContent: '›', ariaHidden: 'true' }));
        b.dataset.go = 'services';
        b.title = t(use);
        return el('li', { className: 'key' }, b);
      }
      const forget = el('button', { type: 'button', className: 'btn ghost', textContent: t('settings.forgetShort') });
      forget.addEventListener('click', async () => {
        const r = await send({ cmd: 'key.forget', slot });
        if (r?.ok) { lists.clear(); setSaveState('ok', 'settings.keyForgotten'); } else showSaveError(r?.message);
      });
      return el('li', { className: 'key' },
        logo(look),
        el('span', { className: 'grow' }, el('span', { className: 't', textContent: label }), el('span', { className: 's', textContent: `${t(use)} · ${CHIP[state] ? t(CHIP[state]) : keyStateText(state)}` })),
        chip, forget);
    });
  }
  function keyring(v) {
    const rows = ringRows(v, () => true);
    $('keyring').replaceChildren(...rows);
    const detail = ringRows(v, () => true, true);
    $('svc-keyring').replaceChildren(...(detail.length ? detail : [el('li', { className: 'hint', textContent: t('settings.keyringEmpty') })]));
    // The Voice screen recalls the services its uses can take (the same keys, kept once).
    $('voice-keyring').replaceChildren(...ringRows(v, (slot) => ['openai', 'gemini', 'fish'].includes(slot) || slot === v.slotOf.stt, true));
  }

  // --- health line -------------------------------------------------------------------------
  const BRAIN_SERVICE = { anthropic: 'anthropic', chatgpt: 'chatgpt', deepseek: 'deepseek', openai: 'openai' };
  function needsKey(s, v) { return BRAINS.includes(s.provider) || (s.provider === 'openai' && !/^(127\.|localhost|\[::1\])/.test(hostOf(s.openai.baseUrl))) ? (v.keys[v.slotOf.brain] ?? 'absente') : 'ok'; }
  function paintHealth(v) {
    const s = v.settings;
    const box = $('health');
    let state = 'ok'; let text;
    const label = s.provider === 'openai' ? customLabel(s) : LOOK[s.provider]?.name;
    const k = needsKey(s, v);
    if (s.provider === 'demo') { state = 'warn'; text = t('settings.healthDemo'); }
    else if (k === 'absente') { state = 'bad'; text = t('settings.healthNoKey', { name: label }); }
    else if (!s[s.provider]?.model) { state = 'warn'; text = t('settings.healthNoModel'); }
    else if (health && health.provider === s.provider && health.model === s[s.provider].model) { state = health.state; text = health.text; }
    else text = t('settings.healthReady', { name: label, model: s[s.provider].model });
    box.dataset.state = state;
    $('health-text').textContent = text;
    $('health-check').hidden = s.provider === 'demo';
  }
  $('health-check').addEventListener('click', async () => {
    const s = view?.settings;
    if (!s || !BRAIN_SERVICE[s.provider]) return;
    $('health-text').textContent = t('settings.healthChecking');
    $('health').dataset.state = 'wait';
    const r = await send({ cmd: 'models.list', service: BRAIN_SERVICE[s.provider], refresh: true });
    await readMic();
    const label = s.provider === 'openai' ? customLabel(s) : LOOK[s.provider]?.name;
    const mic = micState === 'granted' ? t('settings.micGranted') : t('settings.micNotYet');
    health = r?.ok
      ? { state: 'ok', text: `${t('settings.healthOk', { name: label })} ${mic}` }
      : { state: 'bad', text: r?.message ?? t('settings.refused') };
    health.provider = s.provider;
    health.model = s[s.provider]?.model;
    if (r?.ok) lists.set(BRAIN_SERVICE[s.provider], { ...r, loading: false });
    render(view);
  });

  async function readMic() {
    try { micState = (await navigator.permissions.query({ name: 'microphone' })).state; } catch { micState = 'prompt'; }
  }
  function paintMic() {
    $('mic-state').textContent = micState === 'granted' ? t('settings.micGranted') : t('settings.micNotYet');
    $('mic-page').hidden = micState === 'granted';
  }
  readMic().then(() => view && render(view));
  window.addEventListener('focus', () => readMic().then(() => view && render(view)));

  // --- reset and erase -----------------------------------------------------------------------
  $('reset-settings').addEventListener('click', async () => {
    if (!confirm(t('settings.resetConfirm'))) return;
    const r = await send({ cmd: 'settings.reset' });
    if (r?.ok) { lists.clear(); setSaveState('ok', null, t('settings.resetDone')); } else showSaveError(r?.message);
  });
  $('erase-all').addEventListener('click', async () => {
    if (!confirm(t('settings.eraseConfirm'))) return;
    const r = await send({ cmd: 'data.eraseAll' });
    if (r?.ok) { lists.clear(); setSaveState('ok', null, t('settings.eraseDone')); } else showSaveError(r?.message);
  });

  // Click outside an open picker closes it.
  document.addEventListener('click', (e) => {
    if (open && !e.composedPath().some((n) => n.classList?.contains('picker'))) { open = null; render(view); }
  });

  function render(v) {
    if (!v) return;
    view = v;
    keyring(v);
    brainPicker(v);
    const stt = sttPicker(v);
    const todo = v.uses?.stt === 'a_choisir';
    $('v-voice').textContent = todo ? t('settings.toChoose') : stt;
    $('v-voice').title = stt;
    $('v-voice').classList.toggle('todo', todo);
    paintHealth(v);
    paintMic();
  }
  return { render, forget };
}
