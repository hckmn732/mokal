// First launch in the panel (lot 5A): 1. paste your key (tested at its service), 2. how Mokal
// acts (Drive or Guide), 3. ready, with the guardrails.
// Shown once (settings.welcomed); never in the test build. The key goes straight to the
// worker, like in the Settings: this page keeps no copy of it.

import { t } from '../lib/i18n.js';

const NAMES = { anthropic: 'Claude', chatgpt: 'ChatGPT', deepseek: 'DeepSeek', gemini: 'Gemini', fish: 'Fish Audio' };
const BRAINS = ['anthropic', 'chatgpt', 'deepseek'];
// Each service's "connect" choice (lib/connect.js): tested at the service before it is saved.
const CHOICE = { anthropic: 'anthropic', chatgpt: 'chatgpt', deepseek: 'deepseek', gemini: 'live-gemini', fish: 'live-fish' };

export function initOnboarding({ send, $ }) {
  let detected = null;

  function show(n) {
    for (const s of document.querySelectorAll('#first-run .ob-step')) s.hidden = Number(s.dataset.step) !== n;
    for (const i of document.querySelectorAll('#first-run .ob-steps i')) i.classList.toggle('on', Number(i.dataset.s) <= n);
  }
  function fillServices() {
    const sel = $('ob-service');
    sel.replaceChildren(new Option(t('panel.obServicePick'), ''), ...Object.entries(NAMES).map(([k, v]) => new Option(v, k)));
  }
  async function finish() {
    $('first-run').hidden = true;
    $('first-run').dataset.want = '';
    await send({ cmd: 'settings.set', patch: { welcomed: true } });
  }

  let timer = null;
  $('ob-key').addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const raw = $('ob-key').value.trim();
      if (!raw) { detected = null; $('ob-service').hidden = true; $('ob-detected').textContent = t('panel.obKeyHint'); return; }
      const r = await send({ cmd: 'key.detect', key: raw });
      detected = r?.service ?? null;
      if (detected) {
        $('ob-service').hidden = true;
        $('ob-detected').textContent = t('panel.obRecognized', { name: NAMES[detected] });
      } else if (raw.length >= 8) {
        if (!$('ob-service').options.length) fillServices();
        $('ob-service').hidden = false;
        $('ob-detected').textContent = t('panel.obUnknown');
      }
    }, 200);
  });

  async function saveKey() {
    clearTimeout(timer); // a recognition still pending must not overwrite the result below
    const provider = detected ?? $('ob-service').value;
    const raw = $('ob-key').value;
    if (!raw.trim()) { $('ob-key').focus(); return; }
    if (!provider) { if (!$('ob-service').options.length) fillServices(); $('ob-service').hidden = false; $('ob-detected').textContent = t('panel.obUnknown'); return; }
    // Dec 20 2026: the key is tested at its service first; a key it refuses is not kept.
    $('ob-detected').textContent = t('panel.obChecking');
    const r = await send({ cmd: 'connect.save', choice: CHOICE[provider], key: raw, keep: true });
    if (!r?.ok) { $('ob-detected').textContent = r?.message ?? t('panel.obKeyRefused'); return; }
    $('ob-key').value = '';
    if (!BRAINS.includes(provider)) {
      // A voice key: kept, but a brain key is still needed.
      $('ob-service').hidden = true;
      detected = null;
      $('ob-detected').textContent = t('panel.obVoiceKey', { name: NAMES[provider] });
      return;
    }
    $('ob-detected').textContent = t('panel.obValid', { name: NAMES[provider] });
    show(2);
  }
  $('ob-key-save').addEventListener('click', saveKey);
  $('ob-key').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveKey(); } });
  $('ob-no-key').addEventListener('click', () => show(2));

  // Drive's consent is asked at the first task (M1): choosing Drive here only says so.
  $('ob-mode-next').addEventListener('click', async () => {
    const mode = document.querySelector('#first-run input[name="ob-mode"]:checked')?.value ?? 'drive';
    const r = await send({ cmd: 'mode', mode });
    if (!r?.ok && r?.code !== 'drive_no_consent') { $('ob-mode-note').textContent = r?.message ?? ''; return; }
    show(3);
  });

  $('ob-try').addEventListener('click', async () => {
    await finish();
    const req = $('request');
    req.value = t('panel.obTryText');
    req.dispatchEvent(new Event('input', { bubbles: true }));
    req.focus();
  });
  $('first-run-ok').addEventListener('click', finish);
  $('first-run-guards').addEventListener('click', async () => {
    await finish();
    document.dispatchEvent(new CustomEvent('mokal-open-settings', { detail: 'guards' }));
  });
  show(1);
  // Every button is wired: the panel may now show the first launch (app.js waits for this).
  const root = $('first-run');
  root.dataset.ready = '1';
  if (root.dataset.want) root.hidden = false;
}
