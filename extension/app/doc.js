// "Open as a document" (lot 5A): an answer on its own page, to copy, save or print.
// The Discussion leaves it in session storage under a random id; it is read once, then
// erased (reloading the page shows "no longer available"). Rendered by lib/markdown.js.
import { t, applyDom, setLang, SPEECH_LOCALE, getLang } from '../lib/i18n.js';
import { renderMarkdown } from '../lib/markdown.js';

const $ = (id) => document.getElementById(id);
let md = '';
let title = '';

function toast(text) {
  const el = $('doc-toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.hidden = true; }, 2200);
}

async function boot() {
  const { settings } = await chrome.storage.local.get('settings').catch(() => ({}));
  if (settings?.lang) setLang(settings.lang);
  applyDom(document);
  const id = location.hash.slice(1);
  const key = `doc:${id}`;
  const got = /^[\w-]{8,64}$/.test(id) ? await chrome.storage.session.get(key) : {};
  const doc = got?.[key];
  if (doc) await chrome.storage.session.remove(key);
  if (!doc || typeof doc.md !== 'string') {
    $('doc-gone').hidden = false;
    for (const b of document.querySelectorAll('.doc-actions button')) b.disabled = true;
    return;
  }
  md = doc.md;
  title = String(doc.title ?? '').trim() || t('panel.docUntitled');
  document.title = `${title} — Mokal`;
  $('doc-title').textContent = title;
  $('doc-meta').textContent = new Date(doc.at ?? Date.now()).toLocaleString(SPEECH_LOCALE[getLang()] ?? 'fr-FR', { dateStyle: 'long', timeStyle: 'short' });
  $('doc-body').replaceChildren(renderMarkdown(md));
}

$('doc-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(md); toast(t('panel.copied')); }
  catch (err) { toast(t('panel.copyFailed', { error: err.message })); }
});
$('doc-download').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([`# ${title}\n\n${md}\n`], { type: 'text/markdown;charset=utf-8' }));
  a.download = `${title.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || 'mokal'}.md`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
});
$('doc-print').addEventListener('click', () => window.print());

boot();
