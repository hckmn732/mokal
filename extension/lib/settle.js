// Wait for the page to be ready before reading it again, after an action.
//
// Without this, the read that follows a click or an Enter fires 20 ms later: the
// new page is not there yet, Mokal reads the old one ("Nothing changed")
// and the model wastes a turn writing wait then observe.
//
// Ready = document parsed (no need to wait for images), then QUIET_MS
// without DOM changes.
// Never more than maxMs: a page that keeps moving (clock, carousel) is
// read anyway at the deadline.

import { sleep } from './util.js';
import { scopedExec } from './scope.js';

// 200 ms of calm (300 before the speed plan): the reading that follows an observe that
// finds nothing changed still waits and retries (task/loop.js).
export const QUIET_MS = 200;
export const SETTLE_MAX_MS = 4000;

// In the page: "calm" after quietMs without mutation, "agitated" at the deadline,
// "gone" if the page goes away (navigation).
function quietInPage(quietMs, maxMs) {
  return new Promise((resolve) => {
    let timer = null;
    const end = (why) => { clearTimeout(timer); clearTimeout(cap); mo.disconnect(); removeEventListener('pagehide', onLeave, true); resolve(why); };
    const onLeave = () => end('partie');
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => end('calme'), quietMs); };
    const mo = new MutationObserver(arm);
    // Additions, removals, text: not attributes alone (animations, classes that keep
    // toggling on a results page: calm never arrived).
    mo.observe(document, { subtree: true, childList: true, characterData: true });
    addEventListener('pagehide', onLeave, true);
    const cap = setTimeout(() => end('agitee'), maxMs);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arm, { once: true });
    else arm();
  });
}

// Returns { ms, etat }: etat = calme | agitee | delai (deadline before calm).
export async function settlePage(tabId, { maxMs = SETTLE_MAX_MS, quietMs = QUIET_MS, signal } = {}) {
  const t0 = performance.now();
  const msLeft = () => maxMs - (performance.now() - t0);
  let etat = 'delai';
  while (msLeft() > 0 && !signal?.aborted) {
    let why;
    try {
      const [res] = await scopedExec({ target: { tabId }, func: quietInPage, args: [quietMs, Math.max(50, msLeft())], injectImmediately: true });
      why = res?.result ?? 'partie';
    } catch {
      why = 'partie'; // the page was replaced during the wait
    }
    if (why === 'calme' || why === 'agitee') { etat = why; break; }
    await sleep(50, signal); // new page on its way: start over with it
  }
  return { ms: Math.round(performance.now() - t0), etat };
}
