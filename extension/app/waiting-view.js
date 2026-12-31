// Sentences heard by Live while a task runs: they wait their turn, each with its own ✕. Shared by
// the panel and the floating bar.
import { t } from '../lib/i18n.js';

export function showWaiting(ul, items, send) {
  const list = items ?? [];
  ul.hidden = !list.length;
  ul.replaceChildren(...list.map(({ id, text }) => {
    const li = document.createElement('li');
    const words = Object.assign(document.createElement('span'), { className: 'w-text', textContent: text, title: text });
    const x = Object.assign(document.createElement('button'), { type: 'button', className: 'w-remove', textContent: '✕', title: t('panel.liveUnwait') });
    x.setAttribute('aria-label', `${t('panel.liveUnwait')} : ${text}`);
    x.addEventListener('click', () => send({ cmd: 'live.unwait', turnId: id }));
    li.append(words, x);
    return li;
  }));
}
