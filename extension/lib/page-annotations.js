// Mokal's annotations on top of the page (Dec 22 2026). Classic script, isolated world, idempotent;
// injected after shapes.js and page-overlay.js, in whose host it draws.
//
// They are Mokal's, never the page's: a site may have its own drawing tools, and the two must not
// be mixed up. So:
// - nothing is written in the page, and no click, key or stroke of the person is taken from it;
// - they are told apart at a glance: dashed outline, Mokal's logo on each, one counter;
// - "Tout effacer" only knows Mokal's own.
//
// They stay until erased or until the page changes, and follow what they were drawn on (scroll,
// resized image). On a drawing area (canvas) the page says nothing of what moves inside: a small
// picture of it is kept, and compared now and then. When most of what was drawn there has moved,
// the annotations no longer match: they fade, and "Replacer" asks the brain to draw them again.
(() => {
  if (globalThis.__mokalAnnotations) return;
  const S = globalThis.__mokalShapes;
  const O = globalThis.__mokalOverlay;
  const T = (key, params) => { const s = globalThis.__mokalText?.[key] ?? key; return params ? s.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m)) : s; };
  const MAX = 40; // the oldest goes
  const CHECK_MS = 1200;
  const MOVED = 0.35; // share of the ink gone from its place: the content moved
  const BACK = 0.2; // under this share, it is back in place
  const MARGIN = 14;
  const TAG_GAP = 4;

  let ui = null; // { box, svg, tags, board, el, C, … }
  const list = []; // { n, kind, text, pts, anchor, from, scales, areas, before, g, tag, … }
  let lastN = 0;
  let hiddenByYou = false;
  let version = 0; // changes that the brain did not make itself (page-actions.js: the page is read again)
  let timer = 0;
  let raf = 0;
  let url = '';

  function build() {
    const L = O.layer();
    if (ui) return;
    const { C, rgba, el } = L;
    const style = document.createElement('style');
    style.textContent = `
      .an { position: fixed; inset: 0; pointer-events: none; }
      .an g { transition: opacity .25s; }
      .an .under { fill: none; stroke: ${C.white}; stroke-width: 5; stroke-opacity: .92; stroke-linejoin: round; stroke-linecap: round; }
      .an .line { fill: none; stroke: ${C.accent}; stroke-width: 2.5; stroke-dasharray: 8 5; stroke-linejoin: round; }
      .an .area { fill: ${C.glow}; fill-opacity: .2; }
      .an .tip { fill: ${C.accent}; stroke: ${C.white}; stroke-width: 1.5; }
      .an .tag { position: fixed; display: flex; align-items: center; gap: 6px; max-width: 260px; padding: 3px 9px 3px 5px; border-radius: 9px; background: ${C.white}; color: ${C.text};
        border: 1.5px dashed ${C.accent}; font-size: 12px; line-height: 16px; font-weight: 600; overflow-wrap: anywhere; transition: opacity .25s; }
      .an .tag.bare { padding: 3px; }
      .an .logo, .board .logo { flex: none; width: 18px; height: 18px; border-radius: 6px; background: ${C.accent}; color: ${C.white}; display: inline-flex; align-items: center; justify-content: center; }
      .an .logo svg, .board .logo svg { position: static; width: 13px; height: 11px; }
      .board { position: fixed; pointer-events: auto; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; max-width: min(400px, calc(100vw - 28px)); padding: 6px 6px 6px 8px; border-radius: 16px;
        background: ${C.white}; color: ${C.text}; border: 1px solid ${rgba(C.shadowRgb, .2)}; }
      .board b { font-weight: 650; } .board .moved { flex-basis: 100%; display: flex; align-items: center; justify-content: space-between; gap: 10px; color: ${C.warnInk}; font-weight: 600; }
      .board button { padding: 5px 11px; background: ${C.surface2}; color: ${C.text}; }
      .board button.main { background: ${C.accent}; color: ${C.white}; }`;
    const box = document.createElement('div');
    box.className = 'an';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const tags = document.createElement('div');
    box.append(svg, tags);
    // Under everything else of Mokal's: a confirmation is never covered.
    L.root.prepend(style, box);
    ui = { ...L, box, svg, tags, board: null };
  }

  // --- What an annotation is drawn on -----------------------------------------
  const own = (e) => e === globalThis.__mokalOverlayHost || e === globalThis.__mokalBarHost;
  // Everything of the page at this point, top first, open shadow roots included.
  function at(x, y) {
    const px = Math.max(0, Math.min(innerWidth - 1, x));
    const py = Math.max(0, Math.min(innerHeight - 1, y));
    let all = document.elementsFromPoint(px, py).filter((e) => !own(e));
    for (let top = all[0]; top?.shadowRoot;) {
      const inner = top.shadowRoot.elementsFromPoint(px, py).filter((e) => !all.includes(e) && !own(e));
      if (!inner.length) break;
      all = [...inner, ...all];
      top = inner[0];
    }
    return all;
  }
  const rectOf = (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
  const RESIZED = new Set(['CANVAS', 'IMG', 'VIDEO', 'IFRAME', 'svg']); // what is drawn inside grows with it
  const seeThrough = (e) => {
    if ([...e.childNodes].some((c) => c.nodeType === 3 && c.data.trim()) || RESIZED.has(e.tagName)) return false;
    const cs = getComputedStyle(e);
    return cs.backgroundImage === 'none' && /^(transparent|rgba\(.*,\s*0\))$/.test(cs.backgroundColor);
  };
  // The drawing areas shown at this point (a chart often stacks two), if nothing covers them.
  function canvases(stack) {
    const out = [];
    for (const e of stack) {
      if (e.tagName === 'CANVAS') { const r = rectOf(e); if (r.w * r.h >= 0.04 * innerWidth * innerHeight) out.push(e); }
      else if (!out.length && !seeThrough(e)) break;
    }
    return out;
  }
  function attach(a) {
    const mid = { x: (Math.min(...a.pts.map((p) => p.x)) + Math.max(...a.pts.map((p) => p.x))) / 2, y: (Math.min(...a.pts.map((p) => p.y)) + Math.max(...a.pts.map((p) => p.y))) / 2 };
    const stack = at(mid.x, mid.y);
    const areas = canvases(stack);
    const e = areas[0] ?? stack[0] ?? document.documentElement;
    a.io?.disconnect();
    a.anchor = new WeakRef(e);
    a.from = rectOf(e);
    a.scales = RESIZED.has(e.tagName);
    a.areas = areas.map((c) => new WeakRef(c));
    a.before = areas.length ? picture(a.areas) : null;
    a.inView = true;
    // Scrolled out of a block: hidden with what it was drawn on.
    a.io = new IntersectionObserver((es) => { a.inView = es.at(-1).isIntersecting; soon(); });
    a.io.observe(e);
  }

  // A small picture of the drawing areas, or null if the page does not let them be read.
  function picture(refs) {
    const areas = refs.map((r) => r.deref()).filter((c) => c?.isConnected && c.width && c.height);
    if (!areas.length) return null;
    const b = rectOf(areas[0]);
    if (!b.w || !b.h) return null;
    const W = 240;
    const H = Math.max(8, Math.min(240, Math.round((W * b.h) / b.w)));
    try {
      const g = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true });
      for (const c of [...areas].reverse()) {
        const r = rectOf(c);
        g.drawImage(c, ((r.x - b.x) * W) / b.w, ((r.y - b.y) * H) / b.h, (r.w * W) / b.w, (r.h * H) / b.h);
      }
      return { W, H, data: g.getImageData(0, 0, W, H).data };
    } catch { return null; } // drawn with images of another site: Chrome refuses
  }

  // --- Drawing ----------------------------------------------------------------
  const place = (a, now) => a.pts.map((p) => S.follow(p, a.from, now, a.scales));
  function bounds(pts) {
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }
  function render(a, pts) {
    const { el } = ui;
    a.now = pts;
    a.g.replaceChildren();
    const b = bounds(pts);
    if (a.kind === 'zone') {
      const r = { x: b.x, y: b.y, width: b.w, height: b.h, rx: 4 };
      el('rect', { ...r, class: 'under' }, a.g);
      el('rect', { ...r, class: 'line area' }, a.g);
    } else if (a.kind !== 'text') {
      const last = pts.at(-1);
      const prev = pts.at(-2);
      const turn = Math.atan2(last.y - prev.y, last.x - prev.x);
      const end = a.kind === 'arrow' ? { x: last.x - 12 * Math.cos(turn), y: last.y - 12 * Math.sin(turn) } : last;
      const points = [...pts.slice(0, -1), end].map((p) => `${p.x},${p.y}`).join(' ');
      el('polyline', { points, class: 'under' }, a.g);
      el('polyline', { points, class: 'line' }, a.g);
      if (a.kind === 'arrow') {
        const side = (d) => `${last.x - 16 * Math.cos(turn + d)},${last.y - 16 * Math.sin(turn + d)}`;
        el('polygon', { points: `${last.x},${last.y} ${side(0.5)} ${side(-0.5)}`, class: 'tip' }, a.g);
      }
    }
    // The tag: above the drawing, inside the screen.
    const t = a.tag.getBoundingClientRect();
    const start = a.kind === 'zone' ? b : pts[0];
    a.tagAt = { x: Math.max(TAG_GAP, Math.min(innerWidth - t.width - TAG_GAP, start.x)), y: a.kind === 'text' ? start.y : start.y - t.height - TAG_GAP, w: t.width, h: t.height };
    if (a.tagAt.y < TAG_GAP && b.y + b.h > 0) a.tagAt.y = Math.min(innerHeight - t.height - TAG_GAP, a.kind === 'zone' ? Math.max(TAG_GAP, b.y + TAG_GAP) : start.y + TAG_GAP);
  }
  // Two tags never on top of each other.
  function spread() {
    const done = [];
    for (const a of list) {
      if (!a.shown) continue;
      const r = { ...a.tagAt };
      for (let i = 0; i < done.length; i++) {
        const o = done[i];
        if (r.x < o.x + o.w && o.x < r.x + r.w && r.y < o.y + o.h && o.y < r.y + r.h) { r.y = o.y + o.h + 2; i = -1; }
      }
      done.push(r);
      Object.assign(a.tag.style, { left: `${r.x}px`, top: `${r.y}px` });
    }
  }

  // Places everything where its content is now.
  function update() {
    for (const a of [...list]) {
      let e = a.anchor.deref();
      if (!e?.isConnected) {
        // The page rebuilt it: the same thing at the same place, or the annotation goes with it.
        const again = at(a.last.x + a.last.w / 2, a.last.y + a.last.h / 2).find((x) => { const r = rectOf(x); return x.tagName === a.tagName && Math.abs(r.x - a.last.x) < 3 && Math.abs(r.y - a.last.y) < 3 && Math.abs(r.w - a.last.w) < 3; });
        if (!again) { drop(a); version++; continue; }
        a.pts = a.now;
        attach(a);
        e = a.anchor.deref();
      }
      const now = rectOf(e);
      a.last = now;
      a.tagName = e.tagName;
      a.shown = !hiddenByYou && a.inView && now.w > 0 && now.h > 0;
      for (const node of [a.g, a.tag]) { node.style.display = a.shown ? '' : 'none'; node.style.opacity = a.stale ? '.35' : '1'; }
      if (a.shown) render(a, place(a, now));
    }
    spread();
    board();
  }
  // Follows a scroll frame by frame, then stops: nothing runs on a page that does not move.
  let until = 0;
  function soon() {
    until = performance.now() + 250;
    raf ||= requestAnimationFrame(function step() {
      raf = 0;
      if (!list.length) return;
      update();
      if (performance.now() < until) raf = requestAnimationFrame(step);
    });
  }

  // Has what is drawn in the areas moved?
  function verify() {
    if (!list.length || document.visibilityState !== 'visible') return;
    const here = location.pathname + location.search;
    // Another page of the same site, without a reload: what was shown is gone.
    if (here !== url) { url = here; for (const a of [...list]) if (!a.areas.length) { drop(a); version++; } }
    const seen = new Map();
    for (const a of list) {
      if (!a.areas.length) continue;
      const key = a.areas[0].deref();
      if (!seen.has(key)) seen.set(key, picture(a.areas));
      const now = seen.get(key);
      a.before ??= now; // an empty area, or one that could not be read yet
      if (!now || !a.before || now.H !== a.before.H) continue;
      const lost = S.inkLost(a.before.data, now.data);
      if (lost === null) { a.before = now; continue; } // still empty
      setStale(a, a.stale ? lost > BACK : lost > MOVED);
    }
    update();
  }
  function setStale(a, stale) {
    if (!!a.stale === stale) return;
    a.stale = stale;
    version++;
  }
  // An area that cannot be read: the gesture tells. The wheel only if the site takes it for itself,
  // a drag only where the site shows a hand (a map): elsewhere it may be its pen.
  const unread = (a) => a.areas.length && (!a.before || S.inkLost(a.before.data, a.before.data) === null);
  const onArea = ({ last: b }, e) => b && e.clientX >= b.x && e.clientX <= b.x + b.w && e.clientY >= b.y && e.clientY <= b.y + b.h && !own(e.composedPath()[0]);
  function gestureMoved(e) {
    for (const a of list) if (unread(a) && onArea(a, e)) setStale(a, true);
    soon();
  }
  let press = null;
  function listen(on) {
    const f = on ? addEventListener : removeEventListener;
    const o = { capture: true, passive: true };
    f('scroll', soon, o);
    f('resize', soon, o);
    f('wheel', onWheel, o);
    f('pointerdown', onDown, o);
    f('pointerup', onUp, o);
    clearInterval(timer);
    if (on) timer = setInterval(verify, CHECK_MS);
  }
  function onWheel(e) { if (!e.isTrusted) return; setTimeout(() => { if (e.defaultPrevented) gestureMoved(e); verify(); }, 200); }
  function onDown(e) {
    const on = e.composedPath()[0];
    press = e.isTrusted && on instanceof Element ? { x: e.clientX, y: e.clientY, hand: /grab|move|all-scroll|hand/.test(getComputedStyle(on).cursor) } : null;
  }
  function onUp(e) {
    const p = press;
    press = null;
    if (!p) return;
    const far = Math.hypot(e.clientX - p.x, e.clientY - p.y) > 6;
    if (far && p.hand) gestureMoved(e);
    if (far) setTimeout(verify, 200);
  }

  // --- The counter ------------------------------------------------------------
  const CONTROLS = 'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=slider],[onclick],[contenteditable=""],[contenteditable=true]';
  let boardKey = '';
  function board() {
    const moved = list.some((a) => a.stale);
    if (!list.length) { ui?.board?.remove(); if (ui) ui.board = null; boardKey = ''; return; }
    const key = `${list.length} ${hiddenByYou} ${moved} ${innerWidth} ${innerHeight}`;
    if (key === boardKey && ui.board?.isConnected) return;
    boardKey = key;
    ui.board?.remove();
    const n = document.createElement('div');
    n.className = 'board';
    const logo = document.createElement('span');
    logo.className = 'logo';
    logo.innerHTML = ui.logo;
    const name = document.createElement('b');
    name.textContent = T('page.annotations', { n: list.length });
    const button = (cls, label, act) => {
      const x = document.createElement('button');
      x.className = cls;
      x.textContent = label;
      x.addEventListener('click', (e) => { if (e.isTrusted) act(); });
      return x;
    };
    n.append(logo, name,
      button('hide', T(hiddenByYou ? 'page.annotationsShow' : 'page.annotationsHide'), () => { hiddenByYou = !hiddenByYou; update(); }),
      button('erase', T('page.annotationsErase'), () => { clear(); version++; }));
    if (moved) {
      const why = document.createElement('span');
      why.className = 'moved';
      why.append(T('page.annotationsMoved'), button('replace main', T('page.annotationsReplace'), () => ui.send({ type: 'annotations.replace' })));
      n.append(why);
    }
    ui.root.append(n);
    ui.board = n;
    corner(n);
  }
  // In a corner where the page has nothing to click; the bottom right one, Mokal's own, comes last.
  function corner(n) {
    const { width: w, height: h } = n.getBoundingClientRect();
    const right = document.documentElement.clientWidth - w - MARGIN;
    const bottom = innerHeight - h - MARGIN;
    const spots = [[MARGIN, bottom], [MARGIN, MARGIN], [right, MARGIN], [right, bottom]].map(([x, y], i) => {
      let taken = 0;
      for (let k = 0; k <= 8; k++) for (const dy of [2, h / 2, h - 2]) if (at(x + (w * k) / 8, y + dy)[0]?.closest(CONTROLS)) taken++;
      return { x, y, taken: taken + (i === 3 ? 100 : 0) };
    });
    const best = spots.reduce((a, b) => (b.taken < a.taken ? b : a));
    Object.assign(n.style, { left: `${best.x}px`, top: `${best.y}px` });
  }

  // --- What the worker calls ---------------------------------------------------
  // points: shares of the width of the tab (view-map.js), both ways.
  function add({ kind, points, text = '' }) {
    build();
    while (list.length >= MAX) drop(list[0]);
    if (!list.length) { lastN = 0; url = location.pathname + location.search; listen(true); }
    hiddenByYou = false;
    const a = { n: ++lastN, kind, text, pts: points.map((p) => ({ x: p.x * innerWidth, y: p.y * innerWidth })), stale: false, shown: true };
    a.g = ui.el('g', {}, ui.svg);
    a.tag = document.createElement('div');
    a.tag.className = text ? 'tag' : 'tag bare';
    const logo = document.createElement('span');
    logo.className = 'logo';
    logo.innerHTML = ui.logo;
    a.tag.append(logo);
    if (text) a.tag.append(Object.assign(document.createElement('span'), { textContent: text }));
    ui.tags.append(a.tag);
    attach(a);
    list.push(a);
    update();
    return { ok: true, n: a.n, count: list.length };
  }
  function drop(a) {
    a.io?.disconnect();
    a.g.remove();
    a.tag.remove();
    list.splice(list.indexOf(a), 1);
    if (!list.length) { listen(false); hiddenByYou = false; }
  }
  // n: one of them, or null for all.
  function clear(n = null) {
    const gone = n === null ? [...list] : list.filter((a) => a.n === n);
    gone.forEach(drop);
    board();
    if (list.length) spread();
    return { ok: true, count: gone.length, left: list.map((a) => a.n) };
  }

  const round = (b) => ({ x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) });
  const box = (n) => { const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
  globalThis.__mokalAnnotations = {
    add,
    clear,
    count: () => list.length,
    version: () => version,
    // For the reading of the page (page-actions.js).
    read: () => list.map((a) => { const b = round(bounds(a.now ?? a.pts)); return { n: a.n, kind: a.kind, text: a.text, r: [b.x, b.y, b.w, b.h], ...(a.stale ? { stale: true } : {}) }; }),
    // An image that must show them: they alone stay while the layer is hidden (page-overlay.js).
    keep: (on) => { if (ui) ui.box.style.visibility = on ? 'visible' : ''; },
    // Tests: what is really on screen.
    debug: () => ({
      list: list.map((a) => ({
        n: a.n, kind: a.kind, text: a.text, stale: !!a.stale, at: round(bounds(a.now ?? a.pts)), opacity: Number(a.g.style.opacity || 1),
        shown: getComputedStyle(a.tag).display !== 'none' && getComputedStyle(a.tag).visibility === 'visible',
        logo: !!a.tag.querySelector('.logo svg'), dashed: getComputedStyle(a.g.querySelector('.line') ?? a.tag).strokeDasharray !== 'none', tag: box(a.tag),
      })),
      board: ui?.board ? { text: ui.board.textContent, box: box(ui.board), ...Object.fromEntries(['hide', 'erase', 'replace'].map((k) => { const x = ui.board.querySelector(`.${k}`); const r = x && box(x); return [k, r && { x: r.x + r.w / 2, y: r.y + r.h / 2 }]; })) } : null,
    }),
  };
})();
