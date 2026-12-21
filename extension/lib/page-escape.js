// Injected into the target page (and its accessible frames) at the start of a task.
// Only real keys and real clicks count (isTrusted): those Mokal
// performs by script, or that a page fabricates, are not trusted.
// - Escape twice within one second: stop everything.
// - Takeover: a real click or real key press by
//   the person during a task pauses the agent (the worker decides based on the mode).
// The script reads nothing from the page. Idempotent; takeover is only active
// during a task (the worker sets and removes globalThis.__mokalActive).
(() => {
  if (globalThis.__mokalEscape) return;
  globalThis.__mokalEscape = true;
  let last = 0;
  let lastTakeover = 0;
  const send = (m) => chrome.runtime.sendMessage(m).catch(() => {});
  window.addEventListener('keydown', (e) => {
    if (!e.isTrusted) return;
    // Mokal's keystroke in Drive (act.js): neither takeover nor double Escape.
    if (performance.now() < (globalThis.__mokalKeysUntil ?? 0)) return;
    // Escape×2 always stops, even in the first milliseconds of a task
    // (the worker ignores a stop when nothing is running). Takeover, on the other hand,
    // only makes sense during a task.
    if (e.key !== 'Escape') return globalThis.__mokalActive && !onOverlay(e) && takeover();
    const now = performance.now();
    if (now - last < 1000) {
      last = 0;
      send({ type: 'stop', via: 'echap_page' });
    } else {
      last = now;
      send({ type: 'escape' }); // a single Escape refuses a pending confirmation
    }
  }, true);
  // A click on Mokal's overlay (pills) is not a takeover.
  const onOverlay = (e) => [globalThis.__mokalOverlayHost, globalThis.__mokalBarHost].some((h) => !!h && e.composedPath().includes(h));
  // Drive: the real click Mokal just announced (page-actions.js) is not you.
  const ours = (e) => {
    const x = globalThis.__mokalExpect;
    if (!x || performance.now() > x.until || Math.abs(e.clientX - x.x) > 3 || Math.abs(e.clientY - x.y) > 3) return false;
    globalThis.__mokalExpect = null;
    return true;
  };
  window.addEventListener('pointerdown', (e) => {
    // Mokal's drag and double-click in Drive (act.js, pointer), several presses.
    if (performance.now() < (globalThis.__mokalPointerUntil ?? 0)) return;
    if (e.isTrusted && globalThis.__mokalActive && !onOverlay(e) && !ours(e)) takeover();
  }, true);
  function takeover() {
    const now = performance.now();
    if (now - lastTakeover < 500) return;
    lastTakeover = now;
    send({ type: 'takeover' });
  }
})();
