// Lot 4: Mokal in the page while the side panel is closed. Classic script, isolated
// world, idempotent, small: it reads nothing in the page.
//
// - A round pill (bottom right) on every web page (Dec 19 2026; or only where you have
//   already called Mokal, as chosen in the Settings). It breathes softly to show it is
//   there, and spins while Mokal works. A click opens the floating bar; it can be dragged
//   up and down (the height is remembered for the site, R12). On hover, a small × closes
//   Mokal everywhere until it is called again.
// - The bar and the bubbles are extension pages in frames (bar/bar.html): the site
//   sees neither what you type nor the answers. Their address changes every session
//   (use_dynamic_url) and sits in a CLOSED shadow root. The frames take exactly the room
//   of what they show: an empty part of a frame would catch the page's clicks.
// - While a task runs on this tab with the bar open, the bar has it (compact, its own
//   Stop): the task's status pill steps aside, so only one Mokal shows.
// - Hidden in full screen; removed when the side panel opens (the worker says so).
(() => {
  if (globalThis.__mokalBar) return;
  const T = (key) => globalThis.__mokalText?.[key] ?? key;
  // Colors of the mockup (captures/maquette-barre-flottante.html), written once: this page
  // script cannot read app/tokens.css.
  // The Mokal logo's mark (tools/mokal.svg, without its square), white on the pill.
  const LOGO = '<svg class="logo-mark" viewBox="12 26 100 80" aria-hidden="true">'
    + '<path fill="currentColor" d="M18 84 29 44Q34 29 46 36L64 57 81 37Q94 29 99 44L106 70 89 57Q85 54 80 59L67 75Q62 80 56 74L44 59Q42 57 40 61L31 87Q28 94 21 91Q16 89 18 84Z"/>'
    + '<path fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M79 72 102 89 92 91 98 100 93 103 87 94 81 100Z"/>'
    + '<path d="M89 69 91 63M96 73 101 69M100 78H106" stroke="currentColor" stroke-opacity=".7" stroke-width="5" stroke-linecap="round"/></svg>';
  const C = { accent: '#0B57D0', blue: '#3B7BE8', cyan: '#5B93EE', glow: '#A8C7FA', white: '#FFFFFF', muted: '#444746', danger: '#B3261E' };
  const rgba = (rgb, a) => `rgba(${rgb}, ${a})`;
  const ACCENT_RGB = '11,87,208';
  const BLACK_RGB = '0,0,0';
  const GRAD = `linear-gradient(135deg, ${C.accent}, ${C.blue} 60%, ${C.cyan})`;
  const X = '<svg viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2 2l6 6M8 2l-6 6"/></svg>';
  const CSS = `
    :host { all: initial; }
    .dock { position: fixed; right: 16px; width: 48px; height: 48px; pointer-events: auto; }
    /* The pill: the Mokal logo, white on the blue gradient, that breathes, its gradient drifting slowly. */
    .pill { position: absolute; inset: 0; border-radius: 50%; border: 0; padding: 0; cursor: grab; color: ${C.white};
      display: grid; place-items: center; touch-action: none; user-select: none;
      font: 500 18px/1 "Mokal Geist", "Google Sans", Roboto, "Segoe UI", system-ui, sans-serif;
      background: ${GRAD}; background-size: 200% 200%;
      box-shadow: 0 4px 14px ${rgba(ACCENT_RGB, 0.35)}, 0 1px 3px ${rgba(BLACK_RGB, 0.2)};
      transition: transform .2s cubic-bezier(.2,0,0,1), opacity .2s; animation: mokal-breathe 3.2s ease-in-out infinite, mokal-grad 6s ease infinite; }
    .dock:hover .pill { transform: scale(1.08); }
    .pill:focus-visible { outline: none; box-shadow: 0 0 0 3px ${C.glow}, 0 4px 14px ${rgba(ACCENT_RGB, 0.35)}; }
    .pill.drag { cursor: grabbing; }
    .pill .logo-mark { width: 30px; height: 30px; display: block; pointer-events: none; }
    /* Working: a thin ring turns around the pill. */
    .dock.busy .pill::after { content: ""; position: absolute; inset: -4px; border-radius: 50%; border: 2.5px solid transparent;
      border-top-color: ${C.glow}; border-right-color: ${C.white}; animation: mokal-rot 1s linear infinite; }
    .x { position: absolute; top: -6px; right: -6px; width: 20px; height: 20px; border-radius: 50%; border: 0; padding: 0; cursor: pointer;
      display: grid; place-items: center; background: ${C.white}; color: ${C.muted}; box-shadow: 0 1px 3px ${rgba(BLACK_RGB, 0.25)};
      opacity: 0; transform: scale(.7); transition: opacity .15s, transform .15s; pointer-events: none; }
    .x svg { width: 9px; height: 9px; }
    .dock:hover .x, .x:focus-visible { opacity: 1; transform: none; pointer-events: auto; }
    .x:hover { color: ${C.danger}; }
    /* The bar's ×: shown while the mouse is on the bar (its frame says so) or on the × itself. */
    .barx { position: fixed; z-index: 2; width: 24px; height: 24px; border-radius: 50%; border: 0; padding: 0; cursor: pointer; pointer-events: auto;
      display: grid; place-items: center; background: ${C.white}; color: ${C.muted}; box-shadow: 0 1px 4px ${rgba(BLACK_RGB, 0.25)};
      opacity: 0; transition: opacity .15s; }
    .barx svg { width: 10px; height: 10px; }
    .barx.show, .barx:hover, .barx:focus-visible { opacity: 1; outline: none; }
    .barx:hover { color: ${C.danger}; }
    iframe { position: fixed; border: 0; outline: 0; background: transparent; color-scheme: light; pointer-events: auto; box-shadow: none; }
    .bar { right: 4px; bottom: 4px; width: min(476px, calc(100vw - 8px)); height: 96px; }
    .bubbles { top: 6px; right: 6px; width: min(316px, calc(100vw - 12px)); height: 0; }
    @keyframes mokal-breathe { 50% { box-shadow: 0 4px 20px ${rgba(ACCENT_RGB, 0.5)}, 0 0 0 6px ${rgba(ACCENT_RGB, 0.08)}; } }
    @keyframes mokal-grad { 0%, 100% { background-position: 0% 50%; } 50% { background-position: 100% 50%; } }
    @keyframes mokal-rot { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .pill, .pill::after { animation: none !important; } }
    /* A page reading in progress (page-overlay.js hide/show): everything holds still, nothing is hidden. */
    :host([data-still]) *, :host([data-still]) *::before, :host([data-still]) *::after { animation-play-state: paused !important; transition: none !important; }
    [hidden] { display: none !important; }`;
  let host = null;
  let root = null;
  let dock = null;
  let pill = null;
  let bar = null;
  let barx = null;
  let bubbles = null;
  let opts = { show: false, busy: false, tab: null, win: null, y: null };
  let opened = false;

  const frameUrl = (part) => `${chrome.runtime.getURL('bar/bar.html')}?part=${part}&tab=${opts.tab}&win=${opts.win}`;

  // After the extension is reloaded or updated, the old copy of this script stays in the open
  // tabs with its pill, dead (Dec 20 2026: "the pill stays when the bar opens"). The new copy
  // removes it; a dead copy removes itself and never draws again.
  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  function ensure() {
    if (host?.isConnected) return;
    for (const old of document.querySelectorAll('mokal-barre')) old.remove();
    host = document.createElement('mokal-barre');
    globalThis.__mokalBarHost = host; // page-actions.js never reads it
    // Not in the top layer: the task's own layer (lib/page-overlay.js, Stop and the
    // confirmation pills) is there, and must stay above us. A top-layer element above it
    // makes Chrome report its confirmation pill as covered, which then never arms.
    host.style.cssText = 'all: initial !important; position: fixed !important; inset: 0 !important; width: 0 !important; height: 0 !important; overflow: visible !important; margin: 0 !important; padding: 0 !important; border: 0 !important; background: transparent !important; pointer-events: none !important; z-index: 2147483646 !important;';
    root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = CSS;
    dock = document.createElement('div');
    dock.className = 'dock';
    pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'pill';
    // Its mark is the Mokal logo (white on the pill's gradient): the pill's name is its label.
    pill.innerHTML = LOGO;
    pill.title = T('page.barPill');
    pill.setAttribute('aria-label', T('page.barPill'));
    drag(pill);
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'x';
    x.innerHTML = X;
    x.title = T('page.barClose');
    x.setAttribute('aria-label', T('page.barClose'));
    x.addEventListener('click', (e) => { if (e.isTrusted) quit(); });
    dock.append(pill, x);
    // The bar's own ×, outside the bar (Dec 20 2026): inside its frame it was cut off.
    barx = document.createElement('button');
    barx.type = 'button';
    barx.className = 'barx';
    barx.hidden = true;
    barx.innerHTML = X;
    barx.title = T('page.barClose');
    barx.setAttribute('aria-label', T('page.barClose'));
    barx.addEventListener('click', (e) => { if (e.isTrusted) quit(); });
    bubbles = document.createElement('iframe');
    bubbles.className = 'bubbles';
    bubbles.hidden = true;
    bubbles.setAttribute('title', 'Mokal');
    bar = document.createElement('iframe');
    bar.className = 'bar';
    bar.hidden = true;
    bar.setAttribute('title', 'Mokal');
    bar.setAttribute('allow', 'microphone');
    // The frames join the page only with their address: an empty frame would be read
    // as part of the page (about:blank).
    root.append(style, dock, barx);
    (document.body ?? document.documentElement).append(host);
    unzoom();
    setInterval(unzoom, 1000); // the page can change its zoom at any time
  }
  // Lot 6: a page that zooms its elements (zoom on html, body or every element) must not
  // resize Mokal: our host takes the inverse of its parent's zoom (inline !important beats the
  // page's rules, even its own !important ones).
  function unzoom() {
    if (!host?.isConnected) return;
    const z = host.parentElement?.currentCSSZoom ?? 1;
    const want = z > 0 && Math.abs(z - 1) > 0.001 ? String(1 / z) : '1';
    if (host.style.getPropertyValue('zoom') !== want) {
      host.style.setProperty('zoom', want, 'important');
      place();
      placeBar();
      placeBarX();
    }
  }

  function place() {
    if (!dock) return;
    const y = Number.isFinite(opts.y) ? Math.max(8, Math.min(innerHeight - 56, opts.y)) : 24;
    const x = Number.isFinite(opts.x) ? Math.max(8, Math.min(innerWidth - 56, opts.x)) : 16;
    dock.style.bottom = `${y}px`;
    dock.style.right = `${x}px`;
    placeBarX();
  }
  // The bar frame's own margins around the visible bar (bar/bar.css, body.part-bar).
  const PAD = { top: 14, right: 18, bottom: 26, left: 18 };
  const PILL = 48;
  // The bar opens where the pill is (Dec 20 2026: it opened in the corner even after the pill
  // was moved), on the pill's side of the screen, and stays inside the screen.
  // The page's visible area, scrollbars excluded: a fixed element's right: 16px counts from
  // there, not from innerWidth (the bar would end under the scrollbar, cut off).
  const vw = () => document.documentElement.clientWidth || innerWidth;
  const vh = () => document.documentElement.clientHeight || innerHeight;
  function placeBar() {
    if (!bar || bar.hidden) return;
    const innerWidth = vw();
    const innerHeight = vh();
    const w = bar.getBoundingClientRect().width || Math.min(476, innerWidth - 8);
    const h = bar.getBoundingClientRect().height || 96;
    const x = Number.isFinite(opts.x) ? opts.x : 16; // pill: distance from the right
    const y = Number.isFinite(opts.y) ? opts.y : 24; // pill: distance from the bottom
    const pillLeft = innerWidth - x - PILL;
    const pillTop = innerHeight - y - PILL;
    const clampX = (v) => Math.max(4, Math.min(innerWidth - w - 4, v));
    const clampY = (v) => Math.max(4, Math.min(innerHeight - h - 4, v));
    // Left half: the bar starts at the pill's left edge; right half: it ends at its right edge.
    const left = pillLeft + PILL / 2 < innerWidth / 2 ? clampX(pillLeft - PAD.left) : clampX(innerWidth - x + PAD.right - w);
    bar.style.setProperty('left', `${left}px`);
    bar.style.setProperty('right', 'auto');
    // Lower half: anchored by its bottom (it grows upwards); upper half: by its top.
    if (pillTop + PILL / 2 >= innerHeight / 2) {
      bar.style.setProperty('bottom', `${Math.max(4, Math.min(innerHeight - h - 4, y - PAD.bottom))}px`);
      bar.style.setProperty('top', 'auto');
    } else {
      bar.style.setProperty('top', `${clampY(pillTop - PAD.top)}px`);
      bar.style.setProperty('bottom', 'auto');
    }
  }
  // The bar's ×: on its top-right corner, mostly outside (Dec 20 2026: it was far too high).
  // Above the bar's frame (z-index): the frame's transparent margin would catch its clicks.
  function placeBarX() {
    if (!barx) return;
    barx.hidden = !opened || !bar || bar.hidden;
    if (barx.hidden) return;
    const r = bar.getBoundingClientRect();
    barx.style.left = `${Math.max(4, Math.min(vw() - 28, r.right - PAD.right - 14))}px`;
    barx.style.top = `${Math.max(4, r.top + PAD.top - 19)}px`;
  }

  // Drag anywhere on the screen (Dec 20 2026; it was vertical only): over 4 px it is a move,
  // otherwise a click. Kept per site, like the height before.
  function drag(el) {
    let start = null;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !e.isTrusted) return;
      start = { x: e.clientX, y: e.clientY, bottom: parseFloat(dock.style.bottom) || 24, right: parseFloat(dock.style.right) || 16, moved: false };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!start) return;
      const dy = start.y - e.clientY;
      const dx = start.x - e.clientX;
      if (!start.moved && Math.abs(dy) < 4 && Math.abs(dx) < 4) return;
      start.moved = true;
      el.classList.add('drag');
      opts.y = start.bottom + dy;
      opts.x = start.right + dx;
      place();
    });
    el.addEventListener('pointerup', (e) => {
      if (!start) return;
      const moved = start.moved;
      start = null;
      el.classList.remove('drag');
      if (moved) chrome.runtime.sendMessage({ type: 'bar.pos', y: Math.round(opts.y), x: Math.round(opts.x) }).catch(() => {});
      else if (e.isTrusted) open();
    });
  }

  function render() {
    if (!alive()) { host?.remove(); return; }
    // The host's inline style (all: initial !important) beats the hidden attribute:
    // display is set with !important too.
    if (!opts.show || document.fullscreenElement) {
      if (host) { host.hidden = true; host.style.setProperty('display', 'none', 'important'); }
      globalThis.__mokalOverlay?.quiet?.();
      return;
    }
    ensure();
    host.hidden = false;
    host.style.setProperty('display', 'block', 'important');
    place();
    if (!bubbles.src) { bubbles.src = frameUrl('bubbles'); root.append(bubbles); }
    // Bar closed during a task: the task's status pill (with Stop) shows alone.
    dock.hidden = opened || !!opts.busy;
    dock.classList.toggle('busy', !!opts.busy);
    bar.hidden = !opened;
    if (opened && !bar.src) { bar.src = frameUrl('bar'); root.append(bar); }
    placeBar();
    placeBarX();
    globalThis.__mokalOverlay?.quiet?.();
  }

  function open() { opened = true; render(); setTimeout(() => bar?.contentWindow?.postMessage({ mokalBar: 'focus' }, '*'), 60); }
  function close() { opened = false; render(); if (!dock?.hidden) pill?.focus({ preventScroll: true }); }
  function quit() {
    opened = false;
    opts.show = false;
    render();
    chrome.runtime.sendMessage({ type: 'bar.close' }).catch(() => {});
  }

  // Sizes and requests from our two frames only, and only while they still show Mokal's page
  // (review S5: the page can send one of our frames elsewhere, then post from there).
  const EXT_ORIGIN = new URL(chrome.runtime.getURL('')).origin;
  addEventListener('message', (e) => {
    const d = e.data;
    if (!d || typeof d !== 'object' || !d.mokalBar || e.origin !== EXT_ORIGIN) return;
    const from = e.source === bar?.contentWindow ? bar : e.source === bubbles?.contentWindow ? bubbles : null;
    if (!from) return;
    if (d.mokalBar === 'h' && Number.isFinite(d.h)) {
      const h = Math.max(0, Math.min(innerHeight - 8, d.h));
      from.style.height = `${h}px`;
      if (from === bubbles) bubbles.hidden = h === 0;
      if (from === bar) { bar.style.width = Number.isFinite(d.w) ? `${Math.min(innerWidth - 8, d.w)}px` : ''; placeBar(); placeBarX(); }
    }
    if (d.mokalBar === 'close' && from === bar) close();
    // The mouse on the bar shows its × (mockup: the × appears on hover).
    if (d.mokalBar === 'hover' && from === bar) barx?.classList.toggle('show', !!d.on);
    // The bar already told the worker through its own port: here, only fold up.
    if (d.mokalBar === 'quit' && from === bar) { opened = false; opts.show = false; render(); }
    if (d.mokalBar === 'hide') { opts.show = false; render(); }
  });
  // A click outside the bar folds it back into the pill (not during a task: the bar has it).
  addEventListener('pointerdown', (e) => { if (opened && !opts.busy && e.isTrusted && !e.composedPath().includes(host)) close(); }, true);
  document.addEventListener('fullscreenchange', render);
  addEventListener('resize', () => { place(); placeBar(); placeBarX(); });

  globalThis.__mokalBar = {
    set(o) {
      opts = { ...opts, ...o };
      if (!opts.show) opened = false;
      render();
      return { ok: true };
    },
    toggle() { if (!opts.show) return { ok: false }; if (opened) close(); else open(); return { ok: true, opened }; },
    open() { open(); return { ok: true }; },
    close() { close(); return { ok: true }; },
    // A page reading (page-overlay.js): the pill, its ring and both frames hold still, so two
    // images of an unchanged page match (QA name-wait E1, Dec 20 2026). Nothing is hidden.
    still(on) {
      host?.toggleAttribute('data-still', !!on);
      for (const f of [bar, bubbles]) f?.contentWindow?.postMessage({ mokalBar: 'still', on: !!on }, '*');
      return { ok: true };
    },
    // The task's overlay asks: is the bar showing the task here?
    covers: () => !!(opts.show && opened && opts.busy && host?.isConnected && !document.fullscreenElement),
    // For the bench (same isolated world as the extension's own scripts).
    debug() {
      const shown = !!host?.isConnected && getComputedStyle(host).display !== 'none';
      return { show: !!opts.show && shown, pill: !!dock && !dock.hidden && shown, opened, busy: !!opts.busy, bar: bar?.src ?? '', bubbles: bubbles?.src ?? '', bubblesH: bubbles?.style.height ?? '', barW: bar?.style.width ?? '', barH: bar?.style.height ?? '', barCss: bar ? `${getComputedStyle(bar).width} x ${getComputedStyle(bar).height} r=${getComputedStyle(bar).right}` : '', y: opts.y, bottom: dock?.style.bottom ?? '',
        barRect: bar ? (({ left, top, right, bottom }) => ({ left, top, right, bottom }))(bar.getBoundingClientRect()) : null,
        pillRect: dock ? (({ left, top, right, bottom }) => ({ left, top, right, bottom }))(dock.getBoundingClientRect()) : null,
        view: { w: innerWidth, h: innerHeight } };
    },
  };
})();
