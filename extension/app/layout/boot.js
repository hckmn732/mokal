// Panel layout: the "all guardrails off" banner, then the Settings in the panel.
// Loaded by app.js.
import { t, onLangChange } from '../../lib/i18n.js';

// The displayed state must be true. Guardrails on: their state is in Settings › Security
// ("8 of 8 on"), no banner (mockup, Dec 20 2026). All of them off: a red banner says
// so on every screen, read from the saved settings and followed live.
let current = null;

function addCss() {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./layout.css', import.meta.url).href;
  document.head.append(link);
}

function addBanner() {
  const b = document.createElement('div');
  b.id = 'guards-banner';
  b.setAttribute('role', 'note');
  b.hidden = true;
  const paint = () => {
    const anyOn = Object.values(current ?? {}).some(Boolean);
    b.hidden = !current || anyOn;
    b.style.cssText = 'background:var(--danger);color:var(--accent-ink);font:600 11px/1.7 system-ui,sans-serif;text-align:center;padding:1px 8px;position:relative;z-index:9999';
    b.textContent = t('panel.guardsBannerOff');
  };
  const read = (s) => { current = s?.guards ?? null; paint(); };
  chrome.storage.local.get('settings').then(({ settings }) => read(settings), () => {});
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.settings) read(ch.settings.newValue); });
  onLangChange(paint);
  document.body.prepend(b);
}

export async function bootLayout() {
  addCss();
  addBanner();
  // panel-settings.js turns the gear link into the toggle and wires it in one go: a toggle
  // created here first could be clicked before its listener exists.
  await import('./panel-settings.js');
}
