// The Settings open IN the panel, over the whole Discussion (mockup), instead of a new tab.
// Loaded by layout/boot.js. Self-sufficient: if the page has no toggle or pane yet, the gear
// link of the header (any link to settings.html) becomes the toggle and the pane is created.
import { t, onLangChange } from '../../lib/i18n.js';

function ensureToggle() {
  let b = document.getElementById('settings-toggle');
  if (b) return b;
  const a = document.querySelector('header a[href="settings.html"], a[data-settings]');
  b = document.createElement('button');
  b.type = 'button';
  b.id = 'settings-toggle';
  if (a) {
    b.className = a.className;
    b.innerHTML = a.innerHTML;
    a.replaceWith(b);
  } else {
    b.hidden = true;
    document.body.append(b);
  }
  return b;
}
function ensurePane() {
  let p = document.getElementById('settings-pane');
  if (!p) {
    p = document.createElement('section');
    p.id = 'settings-pane';
    document.body.append(p);
  }
  p.setAttribute('aria-label', t('panel.settings'));
  // Layout only (no colors): the Settings cover the whole panel, header included.
  Object.assign(p.style, { position: 'fixed', inset: '0', zIndex: '40', display: '' });
  return p;
}

const btn = ensureToggle();
const pane = ensurePane();
let frame = null;

function setOpen(open, section = '') {
  if (open && !frame) {
    frame = document.createElement('iframe');
    frame.src = `settings.html?embed=1${section ? `#${section}` : ''}`;
    frame.title = t('panel.settings');
    Object.assign(frame.style, { width: '100%', height: '100%', border: '0', display: 'block' });
    pane.append(frame);
  }
  document.body.dataset.settingsPane = open ? 'on' : 'off';
  pane.hidden = !open;
  btn.setAttribute('aria-pressed', String(open));
  btn.title = open ? t('panel.backToChatShort') : t('panel.settings');
}

btn.addEventListener('click', () => setOpen(document.body.dataset.settingsPane !== 'on'));
// The "settings" links in the help text also open the panel.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href="settings.html"]');
  if (!a) return;
  e.preventDefault();
  setOpen(true);
});
// Escape closes the Settings.
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.dataset.settingsPane === 'on') setOpen(false); });
// "‹ Discussion" in the Settings page.
window.addEventListener('message', (e) => { if (e.origin === location.origin && e.data === 'mokal-settings-close') setOpen(false); });
setOpen(false);
// Open the Settings on one section (first-launch card: the guardrails).
document.addEventListener('mokal-open-settings', (e) => {
  const had = !!frame;
  setOpen(true, e.detail);
  if (had) frame.contentWindow?.postMessage({ open: e.detail }, location.origin);
});
// Language change: the titles follow (the iframe's page translates itself).
onLangChange(() => {
  if (frame) frame.title = t('panel.settings');
  btn.title = document.body.dataset.settingsPane === 'on' ? t('panel.backToChatShort') : t('panel.settings');
});
