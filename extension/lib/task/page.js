// Mokal's listener in the target page: double Escape and takeover
// (lib/page-escape.js), re-armed after each read.

import * as overlay from '../overlay.js';
import { dispatch, syncPills } from './core.js';
import { injectFiles } from '../page-text.js';
import { t } from '../i18n.js';
import { scopedExec } from '../scope.js';

// Listener in the target page (and its accessible frames): Escape×2 and
// takeover. Without access, the task says so (no false promise). Re-armed
// after each read: a navigation takes the listener away with the old page.
export async function armPage(tabId, first = false) {
  try {
    await injectFiles({ tabId, allFrames: true }, ['lib/page-escape.js']);
    await setPageActive(tabId, true);
    overlay.forget(tabId); // a navigation may have taken the pills away
    syncPills();
  } catch {
    if (first) dispatch({ type: 'task.note', code: 'page_escape_unavailable', message: t('task.pageEscapeUnavailable') });
  }
}

export function setPageActive(tabId, on) {
  return scopedExec({
    target: { tabId, allFrames: true },
    func: (v) => { globalThis.__mokalActive = v; },
    args: [on],
  }).catch(() => {});
}
