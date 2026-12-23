// Injected into the page (isolated world) by chrome.scripting.executeScript({ files }).
// Classic, idempotent script: it defines globalThis.__mokal only once.
//
// Role: read the on-screen elements (table #N), check that an action is
// possible BEFORE doing it (visible, not covered, enabled, not a secret field),
// and verify AFTER that it actually reached the element (events received, value).
// Nothing here reads the value of a secret field.

(() => {
  if (globalThis.__mokal) return;
  // Texts: "page.*" of the current language, set by the worker before each injection
  // (lib/page-text.js). Read at call time: a later injection may change the language.
  const T = (key, params) => { const s = globalThis.__mokalText?.[key] ?? key; return params ? s.replace(/\{(\w+)\}/g, (m, k) => (k in params && params[k] != null ? String(params[k]) : m)) : s; };
  // Mokal's overlay (page-overlay.js) and its floating bar (page-bar.js), same isolated
  // world: never read, never counted.
  const isOverlay = (node) => !!node && (node === globalThis.__mokalOverlayHost || node === globalThis.__mokalBarHost);
  // Mutation caused only by the overlay (its host added, removed, restyled): does not count.
  const ours = (m) => isOverlay(m.target)
    || (m.type === 'childList' && m.addedNodes.length + m.removedNodes.length > 0
      && [...m.addedNodes, ...m.removedNodes].every(isOverlay));

  const NATIVE = 'a[href],button,input,select,textarea,summary,[contenteditable="true"],[contenteditable=""]';
  // Roles we drive (or that indicate an open dialog). Structural
  // roles (presentation, main, img, list, region…) are not controls:
  // listing them drowned the model (657 elements on ag-grid, phase 11).
  const WIDGET_ROLES = new Set(['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio',
    'option', 'combobox', 'listbox', 'textbox', 'searchbox', 'slider', 'spinbutton', 'treeitem', 'gridcell', 'columnheader', 'rowheader',
    'scrollbar', 'separator', 'dialog', 'alertdialog']);
  const elements = new Map(); // n -> WeakRef(element)
  const pointerEls = new WeakSet(); // clickables without a role (hand cursor), seen while reading
  let receipt = null;

  const isSecret = (el) => {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    return el.type === 'password' || /(^|\s)cc-/.test(ac) || /password|one-time-code/.test(ac) || el.dataset.mokalSecret !== undefined;
  };
  // A field once seen as secret stays secret, even if switched to text.
  const secrets = new WeakMap(); // element -> kind
  const kindOf = (el) => {
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (el.type === 'password' || /password/.test(ac)) return 'mot_de_passe';
    if (/(^|\s)cc-/.test(ac)) return 'carte';
    if (/one-time-code/.test(ac)) return 'code';
    return 'marque'; // data-mokal-secret: the page says it is secret
  };
  const secret = (el) => {
    if (!secrets.has(el) && isSecret(el)) secrets.set(el, kindOf(el));
    return secrets.has(el);
  };
  const secretKind = (el) => (secret(el) ? secrets.get(el) : undefined);
  // Kinds of secret fields visible in this frame (restricted sites, gate.js).
  const pageSecrets = () => {
    const kinds = new Set();
    for (const el of document.querySelectorAll('input,textarea')) {
      if (secret(el) && el.checkVisibility()) kinds.add(secrets.get(el));
    }
    kinds.delete('marque');
    return [...kinds];
  };

  const describe = (el) => {
    const label = (el.getAttribute?.('aria-label') || el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return label ? T('page.describeLabeled', { tag: el.tagName.toLowerCase(), label }) : el.tagName.toLowerCase();
  };

  // Phase 23: a video's player = its largest ancestor of the same size, roughly
  // (control bar included). The video itself if nothing fits.
  const playerOf = (el) => {
    const b = el.getBoundingClientRect();
    let box = el;
    for (let p = el.parentElement ?? el.getRootNode()?.host, i = 0; p && p !== document.body && p !== document.documentElement && i < 8; p = p.parentElement ?? p.getRootNode()?.host, i++) {
      const r = p.getBoundingClientRect();
      if (r.width > b.width * 1.3 + 40 || r.height > b.height * 1.4 + 60) break;
      box = p;
    }
    return box;
  };

  // --- Observation ---------------------------------------------------------
  //
  // Only the screen (plus half a screen height above and below). Walks open and
  // closed shadow DOMs. Never reads the value of a secret field, nor the
  // text of a textarea, a script or an element marked data-mokal-secret.

  const clean = (s, max = 80) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  // chrome.dom.openOrClosedShadowRoot only accepts an HTML element: on an
  // SVG icon it throws (seen on google.com, first real-world test: the whole
  // read failed, "nothing readable").
  const shadowOf = (el) => {
    if (el.shadowRoot) return el.shadowRoot;
    if (!(el instanceof HTMLElement)) return null;
    try { return globalThis.chrome?.dom?.openOrClosedShadowRoot?.(el) ?? null; } catch { return null; }
  };

  // Proxy field: an invisible input (size 0) placed under a visible area
  // it serves (Desmos's MathQuill, CodeMirror, Ace…). We read it and
  // target it through that area. Never behind a button or an option (virtual
  // keyboard), nor an area that covers almost the whole page.
  const EDIT_NOT_TEXT = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'file', 'range', 'color', 'hidden']);
  function proxyOf(el) {
    const editable = el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !EDIT_NOT_TEXT.has(el.type));
    if (!editable) return null;
    const b = el.getBoundingClientRect();
    if (b.width >= 2 && b.height >= 2) return null;
    let a = el.parentElement ?? el.getRootNode()?.host;
    for (let i = 0; a && i < 6; i++, a = a.parentElement ?? a.getRootNode()?.host) {
      if (a.matches('button,a[href],[role="button"],[role="option"],[role="menuitem"],[role="gridcell"],[role="link"]')) return null;
      const r = a.getBoundingClientRect();
      if (r.width >= 8 && r.height >= 8) return r.width < innerWidth * 0.9 && r.height < innerHeight * 0.5 ? a : null;
    }
    return null;
  }

  // Element hit at (x, y), descending into shadow DOMs (open and closed):
  // without this, a web component's host "covered" its own buttons.
  function deepHit(x, y) {
    // elementFromPoint is almost always enough (much cheaper); the full
    // stack only if a Mokal pill is on top.
    let h = document.elementFromPoint(x, y);
    if (h && isOverlay(h)) h = document.elementsFromPoint(x, y).find((e) => !isOverlay(e)) ?? null;
    for (let i = 0; h && i < 12; i++) {
      const sr = shadowOf(h);
      if (!sr?.elementFromPoint) break;
      const inner = sr.elementFromPoint(x, y);
      if (!inner || inner === h) break;
      h = inner;
    }
    return h;
  }
  const composedContains = (el, node) => {
    for (let n = node; n; n = n.parentNode ?? n.host) if (n === el) return true;
    return false;
  };
  // Is the hit point really the element (or its label, or one of its parts)?
  function hits(el, hit) {
    if (!hit) return false;
    if (composedContains(el, hit)) return true;
    const px = proxyOf(el);
    if (px && composedContains(px, hit)) return true;
    if (el.labels && [...el.labels].some((l) => composedContains(l, hit))) return true;
    const lab = hit.closest?.('label');
    return !!lab && lab.control === el;
  }

  const IMPLICIT = {
    A: 'link', BUTTON: 'button', SELECT: 'combobox', TEXTAREA: 'textbox', SUMMARY: 'button',
  };
  const INPUT_ROLES = {
    checkbox: 'checkbox', radio: 'radio', button: 'button', submit: 'button', reset: 'button', image: 'button',
    range: 'slider', search: 'searchbox', file: 'button', color: 'button',
  };
  function roleOf(el) {
    const explicit = (el.getAttribute('role') || '').split(/\s+/)[0];
    // role="presentation" or "none" on a native control: the browser ignores it.
    if (explicit && !(['presentation', 'none'].includes(explicit) && el.matches(NATIVE))) return explicit;
    if (el instanceof HTMLInputElement) return INPUT_ROLES[el.type] ?? 'textbox';
    if (el.isContentEditable) return 'textbox';
    if (pointerEls.has(el)) return 'cliquable';
    if (el instanceof HTMLVideoElement) return 'vidéo'; // phase 23
    if (el instanceof HTMLAudioElement) return 'audio';
    return IMPLICIT[el.tagName] ?? el.tagName.toLowerCase();
  }

  function nameOf(el) {
    const root = el.getRootNode();
    const ids = el.getAttribute('aria-labelledby');
    if (ids) {
      const t = ids.split(/\s+/).map((id) => root.getElementById?.(id)?.textContent ?? '').join(' ');
      if (clean(t)) return clean(t);
    }
    const aria = el.getAttribute('aria-label');
    if (clean(aria)) return clean(aria);
    if (el.labels?.length) {
      const t = [...el.labels].map(labelText).join(' ');
      if (clean(t)) return clean(t);
    }
    if (el instanceof HTMLInputElement) {
      if (['submit', 'button', 'reset'].includes(el.type) && el.value) return clean(el.value);
      if (el.type === 'image' && el.alt) return clean(el.alt);
      if (el.placeholder) return clean(el.placeholder);
    } else if (el instanceof HTMLTextAreaElement) {
      if (el.placeholder) return clean(el.placeholder);
    } else if (!(el instanceof HTMLSelectElement)) {
      const t = clean(el.innerText);
      if (t) return t;
      // Text inside a shadow DOM (web components: innerText does not see it).
      const st = clean(shadowText(el));
      if (st) return st;
      const alt = el.querySelector?.('img[alt]')?.alt;
      if (clean(alt)) return clean(alt);
      // Named icon: aria-label or <title> of a descendant (SVG).
      const inner = el.querySelector?.('[aria-label]')?.getAttribute('aria-label') ?? el.querySelector?.('svg title')?.textContent;
      if (clean(inner)) return clean(inner);
    }
    const title = clean(el.getAttribute('title'));
    if (title) return title;
    // Linked tooltip (aria-describedby), as a last resort.
    const desc = el.getAttribute('aria-describedby');
    if (desc) return clean(desc.split(/\s+/).map((id) => root.getElementById?.(id)?.textContent ?? '').join(' '));
    // Proxy field: the name of the area it serves.
    if (proxyOf(el)) return clean(el.closest('[aria-label]')?.getAttribute('aria-label'));
    return '';
  }
  function shadowText(el, depth = 0) {
    const sr = shadowOf(el);
    if (!sr || depth > 2) return '';
    let s = '';
    for (const c of sr.children) {
      if (SKIP_SUBTREE.has(c.tagName) || c.tagName === 'SLOT') continue;
      s += ` ${c.innerText ?? c.textContent ?? ''} ${shadowText(c, depth + 1)}`;
    }
    return s;
  }
  // Text of a label, without the content of the lists and text areas it wraps.
  function labelText(label) {
    let t = '';
    const walk = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.parentElement?.closest('select,textarea,option')) t += ` ${n.data}`;
    }
    return t;
  }

  // Phase 23: actual state of a video or audio element (playing, position, duration, sound).
  function mediaState(el) {
    const d = Number.isFinite(el.duration) ? Math.round(el.duration * 10) / 10 : null;
    return { lecture: !el.paused && !el.ended, fini: el.ended || undefined, pos: Math.round(el.currentTime * 10) / 10, duree: d, muet: el.muted || el.volume === 0 };
  }
  function stateOf(el, hide) {
    const s = {};
    if (el instanceof HTMLMediaElement) return Object.assign(s, mediaState(el));
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') s.inactif = true;
    if (el.required || el.getAttribute('aria-required') === 'true') s.requis = true;
    if (el.readOnly) s.lectureSeule = true;
    if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) s.coche = el.checked;
    else if (el.getAttribute('aria-checked')) s.coche = el.getAttribute('aria-checked') === 'true';
    if (el.getAttribute('aria-expanded')) s.deplie = el.getAttribute('aria-expanded') === 'true';
    if (el.getAttribute('aria-selected') === 'true') s.selectionne = true;
    const pressed = el.getAttribute('aria-pressed');
    if (pressed === 'true' || pressed === 'false') s.enfonce = pressed === 'true';
    const sort = el.getAttribute('aria-sort');
    if (sort && sort !== 'none') s.tri = sort;
    const cur = el.getAttribute('aria-current');
    if (cur && cur !== 'false') s.courant = true;
    const vt = el.getAttribute('aria-valuetext') ?? el.getAttribute('aria-valuenow');
    if (vt !== null && !hide) s.valeur = clean(vt);
    if (hide) return s; // never a value for a secret field
    if (el instanceof HTMLSelectElement) s.valeur = clean(el.selectedOptions[0]?.textContent);
    else if (el instanceof HTMLInputElement && (el.type === 'range' || el.type === 'search')) { if (el.value) s.valeur = clean(el.value); }
    else if (proxyOf(el)) { const v = clean(proxyOf(el).innerText, 200); if (v) s.valeur = v; } // custom editor: what it displays
    else if ((el instanceof HTMLInputElement && !INPUT_ROLES[el.type] && el.type !== 'hidden') || el instanceof HTMLTextAreaElement) {
      if (el.value) s.valeur = clean(el.value);
    }
    if (el instanceof HTMLAnchorElement && el.href) {
      try {
        const u = new URL(el.href);
        s.lien = (u.origin === location.origin ? u.pathname : u.origin + u.pathname).slice(0, 120); // neither query nor anchor: they sometimes carry tokens
      } catch { /* invalid link */ }
    }
    return s;
  }

  // What changed since this frame's last observation.
  let mutations = 0;
  let observer = null;
  let last = null; // { href, scrollX, scrollY, w, h }
  function watch() {
    if (observer) return;
    observer = new MutationObserver((list) => { for (const m of list) if (!ours(m)) mutations++; });
    observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  }
  // annotations: those of Mokal that you erased, or that no longer match (page-annotations.js).
  const snapshotKey = () => ({ href: location.href, scrollX, scrollY, w: innerWidth, h: innerHeight, annotations: globalThis.__mokalAnnotations?.version() ?? 0 });
  function changed() {
    if (!last || mutations > 0) return true;
    const k = snapshotKey();
    return Object.keys(k).some((key) => k[key] !== last[key]);
  }

  const inBand = (b, vw, vh) => b.width > 0 && b.height > 0
    && b.bottom >= -vh * 0.5 && b.top <= vh * 1.5 && b.right >= 0 && b.left <= vw;

  const SKIP_SUBTREE = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD']);
  const NO_TEXT = new Set(['TEXTAREA', 'OPTION', 'SELECT', 'IFRAME', 'FRAME']);
  const TEXT_MAX = 4000;
  // Safety net: dialogs, wherever they sit in the tree.
  // (Probing a grid of points with elementsFromPoint cost 1.3 s on a page
  // of 600,000 nodes: rejected.)
  const WINDOWS = ':modal, :popover-open, dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]';

  // A single tree walk, which skips any block entirely outside the screen
  // band: the cost mostly follows what is on screen, not the page size.
  // A zero-size block is not skipped (display: contents, absolutely positioned
  // menu container). Limitation: a fixed-position element, sitting in a block
  // off screen and not declaring itself as a dialog, is missed.
  // A tenth of the screen at least, counting only what shows on it.
  const LARGE = 0.1;
  const isLarge = (b, vw, vh) => {
    const w = Math.min(b.right, vw) - Math.max(b.left, 0);
    const h = Math.min(b.bottom, vh) - Math.max(b.top, 0);
    return w > 0 && h > 0 && w * h >= LARGE * vw * vh;
  };
  // A large area that handles its own drags (a map, a board made of plain elements): it tells the
  // browser so (touch-action: none) or calls itself an application. Looked for at nine points.
  function ownGestures(vw, vh) {
    let found = 0;
    const seen = new Map();
    const own = (el) => {
      if (!seen.has(el)) seen.set(el, (el.getAttribute('role') === 'application' || getComputedStyle(el).touchAction === 'none') && isLarge(el.getBoundingClientRect(), vw, vh));
      return seen.get(el);
    };
    for (const fy of [0.2, 0.5, 0.8]) {
      for (const fx of [0.2, 0.5, 0.8]) {
        let el = deepHit(vw * fx, vh * fy);
        for (let i = 0; el && i < 8; i++, el = el.parentElement) if (own(el)) { found++; break; }
      }
    }
    return found >= 2;
  }

  function scan(vw, vh, { withState = false, withText = false } = {}) {
    elements.clear();
    const items = [];
    const iframes = [];
    const parts = [];
    let size = 0;
    let truncated = false;
    let surface; // a large area without readable elements (observation.js)
    const rects = new Map();
    const done = new WeakSet();
    const shown = new Map(); // parent of a text node -> readable?

    const rectOf = (el) => {
      let b = rects.get(el);
      if (!b) rects.set(el, (b = (proxyOf(el) ?? el).getBoundingClientRect()));
      return b;
    };
    const outside = (top, bottom, left, right) => !(bottom >= -vh * 0.5 && top <= vh * 1.5 && right >= 0 && left <= vw);
    const filter = (node) => {
      if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      if (SKIP_SUBTREE.has(node.tagName) || isOverlay(node)) return NodeFilter.FILTER_REJECT;
      const b = rectOf(node);
      if ((b.width > 0 || b.height > 0) && outside(b.top, b.bottom, b.left, b.right)) {
        // A block can be smaller than its content, which overflows and stays
        // visible (cloud.google.com: <html> one screen tall, page of 10,000 px).
        // We only skip it if the overflow is outside the band too.
        if (node === document.documentElement || node === document.body) return NodeFilter.FILTER_ACCEPT;
        if (node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1) {
          const cs = getComputedStyle(node);
          if ((cs.overflowY === 'visible' || cs.overflowX === 'visible')
            && !outside(b.top, b.top + node.scrollHeight, b.left, b.left + node.scrollWidth)) return NodeFilter.FILTER_ACCEPT;
        }
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    };
    const textAllowed = (el) => {
      if (shown.has(el)) return shown.get(el);
      const ok = !NO_TEXT.has(el.tagName) && !el.closest('[data-mokal-secret],[aria-hidden="true"]')
        && inBand(rectOf(el), vw, vh) && el.checkVisibility();
      shown.set(el, ok);
      return ok;
    };
    let covers = 0;
    let pointers = 0;
    // Control? 'native', 'role' (control role), 'focus' (tabindex ≥ 0),
    // 'pointeur' (hand cursor set by the page, no role: clickable div of an
    // application). null otherwise.
    const cursorOf = new Map();
    const pointerCursor = (e) => {
      if (!e || e.nodeType !== 1) return false;
      let c = cursorOf.get(e);
      if (c === undefined) cursorOf.set(e, (c = getComputedStyle(e).cursor === 'pointer'));
      return c;
    };
    const commandKind = (el, vw2, vh2) => {
      if (el instanceof HTMLMediaElement) return 'media'; // phase 23: video or audio, with its state
      if (el.matches(NATIVE)) return el instanceof HTMLInputElement && el.type === 'hidden' ? null : 'native';
      const role = (el.getAttribute('role') || '').split(/\s+/)[0];
      if (role) return WIDGET_ROLES.has(role) ? 'role' : null;
      const ti = el.getAttribute('tabindex');
      if (ti !== null && Number(ti) >= 0) return 'focus';
      // Root of a hand cursor (its parent does not have it), of reasonable size,
      // with no control inside: it is the clickable element, not its parts.
      if (pointers >= 80 || !pointerCursor(el)) return null;
      const parent = el.parentElement ?? el.getRootNode()?.host;
      if (pointerCursor(parent)) return null;
      const b = rectOf(el);
      if (b.width < 8 || b.height < 8 || b.width > vw2 * 0.9 || b.height > vh2 * 0.6) return null;
      if (el.querySelector(`${NATIVE},[role],[tabindex]`)) return null;
      if (el.closest(`${NATIVE},[role="button"],[role="link"]`)) return null;
      pointers++;
      pointerEls.add(el);
      return 'pointeur';
    };
    // Visible to a person: not visibility:hidden (closed menus), not inert,
    // not shrunk to 1 px (screen-reader text), not transparent without being
    // hittable (a transparent input laid over a drawn checkbox does count).
    const reallyVisible = (el, b) => {
      if (!el.checkVisibility({ visibilityProperty: true })) return false;
      if ((b.width < 2 || b.height < 2) && document.activeElement !== el) return false;
      if (el.closest('[inert]')) return false;
      if (!el.checkVisibility({ opacityProperty: true })) {
        const x = b.x + b.width / 2;
        const y = b.y + b.height / 2;
        if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return false;
        return hits(el, deepHit(x, y));
      }
      return true;
    };
    // Phase 23: player controls, transparent while the mouse is not
    // over them. They stay out of the list (safeguard against invisible traps);
    // the video only says how many there are, so the model knows to hover.
    const hiddenControls = (media) => {
      const box = playerOf(media);
      if (box === media) return 0;
      let k = 0;
      for (const c of box.querySelectorAll(`${NATIVE},[role="button"],[role="slider"],[role="menuitem"],[tabindex]`)) {
        if (c instanceof HTMLMediaElement || isOverlay(c) || !c.checkVisibility()) continue;
        const r = rectOf(c);
        if (r.width < 2 || r.height < 2) continue;
        if (!reallyVisible(c, r) || !c.checkVisibility({ opacityProperty: true })) k++;
      }
      return k;
    };
    const element = (el, inShadow) => {
      if (done.has(el) || isOverlay(el)) return;
      done.add(el);
      if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') iframes.push(el);
      if (withState && el.tagName === 'CANVAS' && !surface && isLarge(rectOf(el), vw, vh) && el.checkVisibility() && getComputedStyle(el).pointerEvents !== 'none') surface = 'canvas';
      const how = commandKind(el, vw, vh);
      if (how) {
        const b = rectOf(el);
        // Clickable area with no name at all: the model would not know what it does.
        if (inBand(b, vw, vh) && reallyVisible(el, b) && !(how === 'pointeur' && !nameOf(el))) {
          const n = items.length + 1;
          elements.set(n, new WeakRef(el));
          const hide = secret(el);
          const item = {
            n,
            role: roleOf(el),
            name: nameOf(el),
            tag: el.tagName.toLowerCase(),
            type: el instanceof HTMLInputElement ? el.type : undefined,
            r: [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)],
            ...(withState ? stateOf(el, hide) : {}),
          };
          if (hide) { item.secret = true; item.secretKind = secrets.get(el); }
          if (inShadow) item.shadow = true;
          if (how === 'media') { const k = hiddenControls(el); if (k) item.auSurvol = k; }
          // On screen but under something else (dialog, banner): reported, not hidden.
          // A video is almost always under its player's overlay: not reported.
          if (withState && how !== 'media' && covers < 150 && b.top >= 0 && b.bottom <= vh && b.left >= 0 && b.right <= vw) {
            covers++;
            const hit = deepHit(b.x + b.width / 2, b.y + b.height / 2);
            if (hit && !hits(el, hit) && !composedContains(hit, el)) item.recouvert = true;
          }
          items.push(item);
        }
      }
      const sr = shadowOf(el);
      if (sr) walk(sr, true);
    };
    const text = (node) => {
      if (!withText || truncated || done.has(node)) return;
      done.add(node);
      const t = clean(node.data, 500);
      if (!t || !node.parentElement || !textAllowed(node.parentElement)) return;
      if (size + t.length > TEXT_MAX) { truncated = true; return; }
      parts.push(t);
      size += t.length + 1;
    };
    function walk(root, inShadow) {
      const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, filter);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        // An unexpected element must never make the whole read fail.
        try {
          if (n.nodeType === Node.TEXT_NODE) text(n);
          else element(n, inShadow);
        } catch { /* element skipped */ }
      }
    }

    walk(document, false);
    for (const el of document.querySelectorAll(WINDOWS)) {
      if (done.has(el) || isOverlay(el)) continue;
      element(el, false);
      walk(el, false);
    }
    if (withState && !surface && ownGestures(vw, vh)) surface = 'gestures';
    return { items, iframes, text: parts.join(' '), truncated, surface };
  }

  // This frame's token, given to its parent so it knows which iframe it is.
  const token = crypto.randomUUID();
  const childTokens = new Map(); // iframe's WindowProxy -> token
  const hello = () => { if (window !== top) parent.postMessage({ __mokalFrame: token }, '*'); };
  window.addEventListener('message', (e) => {
    const t = e.data?.__mokalFrame;
    if (typeof t !== 'string' || !e.source || e.source === window) return;
    childTokens.set(e.source, t);
  });

  function frames(list, vw, vh) {
    const out = [];
    for (const f of list) {
      const b = f.getBoundingClientRect();
      if (!inBand(b, vw, vh) || !f.checkVisibility()) continue;
      let origin = null;
      try { origin = new URL(f.src, location.href).origin; } catch { /* invalid src */ }
      out.push({
        token: f.contentWindow ? childTokens.get(f.contentWindow) ?? null : null,
        origin,
        // Box of the iframe's content (without its border), in this frame's coordinates.
        r: [Math.round(b.x + f.clientLeft), Math.round(b.y + f.clientTop), f.clientWidth, f.clientHeight],
      });
    }
    return out;
  }

  // Observation of a frame. Returns null if nothing changed and force is false.
  async function observe({ force = true } = {}) {
    const t0 = performance.now();
    watch();
    hello();
    if (!force && !changed()) return { token, inchange: true, ms: performance.now() - t0 };
    // Gives visible iframes time to report in (50 ms at most).
    const iframes = [...document.querySelectorAll('iframe,frame')].filter((f) => f.contentWindow);
    if (iframes.some((f) => !childTokens.has(f.contentWindow))) {
      const end = performance.now() + 50;
      while (performance.now() < end && iframes.some((f) => !childTokens.has(f.contentWindow))) {
        await new Promise((r) => setTimeout(r, 5));
      }
    }
    const vw = innerWidth;
    const vh = innerHeight;
    const { items, iframes: frameList, text, truncated, surface } = scan(vw, vh, { withState: true, withText: true });
    mutations = 0;
    last = snapshotKey();
    return {
      token,
      top: window === top,
      origin: location.origin,
      path: location.pathname,
      title: clean(document.title, 120),
      viewport: { w: vw, h: vh, scrollY: Math.round(scrollY), scrollHeight: document.documentElement.scrollHeight },
      innerScroll: innerScroll(vw, vh) || undefined,
      items,
      text,
      textTruncated: truncated || undefined,
      surface,
      annotations: globalThis.__mokalAnnotations?.read(),
      frames: frames(frameList, vw, vh),
      ms: performance.now() - t0,
    };
  }

  // The current frame alone, without waiting or text (actions and tests).
  function table() {
    const { items, iframes } = scan(innerWidth, innerHeight);
    return { items, cadresNonLus: iframes.length };
  }

  hello();

  const fail = (code, message, extra = {}) => ({ ok: false, code, message, ...extra });

  function resolve(n) {
    const el = elements.get(n)?.deref();
    if (!el || !el.isConnected) return [null, fail('element_gone', T('page.elementGone', { n }))];
    return [el, null];
  }

  // Checks before an action. Scrolls the element to the center if needed.
  // allowSecret: guardrail "secret fields" off (Settings), passed by the worker on each call.
  function precheck(n, { forTyping = false, allowSecret = false } = {}) {
    const [el, err] = resolve(n);
    if (err) return [null, err];
    if (forTyping && secret(el) && allowSecret !== true) {
      return [null, fail('secret_field', T('page.secretField', { n }))];
    }
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') {
      return [null, fail('element_disabled', T('page.elementDisabled', { what: describe(el), n }))];
    }
    const box = proxyOf(el) ?? el; // proxy field: targeted through its area
    let b = box.getBoundingClientRect();
    if (b.top < 0 || b.bottom > innerHeight || b.left < 0 || b.right > innerWidth) {
      box.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      b = box.getBoundingClientRect();
    }
    if (b.width === 0 || b.height === 0 || !el.checkVisibility()) {
      return [null, fail('element_invisible', T('page.elementInvisible', { what: describe(el), n }))];
    }
    const x = b.x + b.width / 2;
    const y = b.y + b.height / 2;
    // The overlay does not block clicks, except its pills: we look underneath.
    const hit = deepHit(x, y);
    if (!hits(el, hit)) {
      return [null, fail('element_covered', T('page.elementCovered', { what: describe(el), n, by: hit ? describe(hit) : T('page.somethingElse') }))];
    }
    return [el, { x, y }];
  }

  // Receipt: what the page really receives, capture phase on window.
  const KINDS = ['pointerdown', 'mousedown', 'mouseup', 'click', 'keydown', 'beforeinput', 'input'];
  function arm(el) {
    disarm();
    const events = [];
    const seen = new WeakMap();
    const rec = (e) => {
      const entry = { type: e.type, trusted: e.isTrusted, surLaCible: e.target === el || el.contains(e.target) || e.composedPath().includes(el) };
      seen.set(e, entry);
      events.push(entry);
    };
    // Inside a closed shadow DOM, the window only sees the host: the element
    // itself confirms that the event really reached it.
    const onEl = (e) => {
      const entry = seen.get(e);
      if (entry) entry.surLaCible = true;
      else events.push({ type: e.type, trusted: e.isTrusted, surLaCible: true });
    };
    for (const k of KINDS) { window.addEventListener(k, rec, true); el.addEventListener(k, onEl, true); }
    receipt = { el, events, rec, onEl };
  }
  function disarm() {
    if (!receipt) return;
    for (const k of KINDS) { window.removeEventListener(k, receipt.rec, true); receipt.el.removeEventListener(k, receipt.onEl, true); }
  }
  function readReceipt() {
    const events = receipt?.events ?? [];
    disarm();
    receipt = null;
    return events;
  }

  // --- Facts re-read at action time (gate, gate.js) ------------------------
  //
  // The gate classifies the element as it is now, not as the model
  // describes it: role, name, destination of a link or form, secret field.

  const originOfUrl = (u) => { try { return new URL(u, location.href).origin; } catch { return null; } };
  function isSubmit(el) {
    if (el instanceof HTMLButtonElement) return el.type === 'submit' && !!el.form;
    if (el instanceof HTMLInputElement) return (el.type === 'submit' || el.type === 'image') && !!el.form;
    return false;
  }
  const CLEAR_NAME = /^\s*(effacer|vider|clear|effacer la recherche|effacer le texte|vider la recherche|clear search|clear text|clear query)\s*$/i;
  const SEARCH_FIELD = 'input[type="search"],[role="searchbox"],input[role="combobox"],textarea[role="combobox"],input[name="q"],textarea[name="q"]';
  // A search field (single line or search box): typing replaces
  // the text, as the model expects. Elsewhere (text area, editor), we
  // insert at the cursor: never erase a draft of the person's.
  function replacesText(el) {
    if (el instanceof HTMLInputElement) return true;
    return el instanceof HTMLTextAreaElement && (el.matches(SEARCH_FIELD) || !!el.closest('[role="search"],search'));
  }
  // Names of the buttons next to a field: the closest parent block containing some
  // (5 levels at most; a block with more than 40 buttons is too wide to call "next to").
  function nearButtons(el) {
    const SEL = 'button,[role="button"],input[type="submit"],input[type="button"]';
    let box = el.parentElement;
    for (let i = 0; box && i < 5; i++, box = box.parentElement) {
      const all = box.querySelectorAll(SEL);
      if (all.length > 40) return [];
      if (all.length) return [...all].slice(0, 8).map((b) => nameOf(b)).filter(Boolean);
    }
    return [];
  }
  function facts(el) {
    const f = {
      role: roleOf(el),
      tag: el.tagName.toLowerCase(),
      type: el instanceof HTMLInputElement ? el.type : undefined,
      name: nameOf(el),
      frameOrigin: location.origin,
    };
    const kind = secretKind(el);
    if (kind) f.secretKind = kind;
    const a = el.closest('a[href],area[href]');
    if (a) {
      f.href = a.href;
      f.hrefOrigin = originOfUrl(a.href);
      f.download = a.hasAttribute('download');
    }
    // Form field: Enter inside it submits the form (press, phase 11).
    if ((el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'file'].includes(el.type)) && el.form) {
      const form = el.form;
      f.fieldForm = true;
      f.formOrigin = originOfUrl(form.getAttribute('action') || location.href);
      f.formMethod = (form.getAttribute('method') || 'get').toLowerCase();
      f.formSearch = form.getAttribute('role') === 'search' || !!form.closest('[role="search"],search') || el.type === 'search';
    }
    if (isSubmit(el)) {
      const form = el.form;
      f.submit = true;
      f.formOrigin = originOfUrl(el.getAttribute('formaction') || form.getAttribute('action') || location.href);
      f.formMethod = (el.getAttribute('formmethod') || form.getAttribute('method') || 'get').toLowerCase();
      f.formSearch = form.getAttribute('role') === 'search' || !!form.closest('[role="search"],search') || !!form.querySelector('input[type="search"]');
    }
    // Editable field outside a form (phase 22, flaw F1): in a messaging app,
    // Enter often sends the message there. The gate decides based on these facts.
    const textLike = el instanceof HTMLInputElement && ['text', 'search', 'email', 'url', 'tel'].includes(el.type);
    if (!f.fieldForm && (textLike || el instanceof HTMLTextAreaElement || el.isContentEditable || f.role === 'textbox')) {
      f.editable = true;
      f.multiline = el instanceof HTMLTextAreaElement || (!textLike && el.getAttribute('aria-multiline') !== 'false');
      f.searchField = el.matches(SEARCH_FIELD) || !!el.closest('[role="search"],search');
      f.nearButtons = nearButtons(el);
    }
    // "Effacer" (clear) button of a search field: it empties the field, nothing else.
    if (!f.submit && CLEAR_NAME.test(f.name ?? '')) {
      const ctl = el.getAttribute('aria-controls');
      const target = ctl ? document.getElementById(ctl) : null;
      const scope = el.closest('form,[role="search"],search') ?? el.parentElement?.parentElement?.parentElement;
      if ((target && target.matches(SEARCH_FIELD)) || (scope && (scope.matches('[role="search"],search') || scope.querySelector(SEARCH_FIELD)))) f.clearsSearch = true;
    }
    return f;
  }
  function inspect(n) {
    const [el, err] = resolve(n);
    if (err) return err;
    return { ok: true, facts: facts(el), pageSecrets: pageSecrets() };
  }

  // press with no #N: the key goes to whatever has focus, so the gate judges that element
  // (review D1). Nothing focused: null. A focused frame: opaque, judged like a text field.
  function inspectFocused() {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    if (!el || el === document.body || el === document.documentElement) return { ok: true, facts: null };
    if (el instanceof HTMLIFrameElement || el.tagName === 'FRAME') {
      return { ok: true, facts: { role: 'iframe', tag: 'iframe', name: '', frameOrigin: location.origin, editable: true, opaque: true } };
    }
    return { ok: true, facts: facts(el), pageSecrets: pageSecrets() };
  }

  // --- Page reaction after a click ("Verify" clock) ----------------------
  //
  // A site may ignore a scripted click (it requires a trusted click). We
  // do not guess: we check whether the page reacted (DOM change, submission,
  // navigation, URL, checkbox, focus). Nothing at all = we say so, without claiming success.

  let watching = null;
  function startReaction(el) {
    stopReaction();
    const s = {
      el, mut: 0, submitted: false, left: false, href: location.href,
      checked: el.checked, open: el.open, active: document.activeElement,
    };
    s.mo = new MutationObserver((l) => { for (const m of l) if (!ours(m)) s.mut++; });
    s.mo.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    s.onSubmit = () => { s.submitted = true; };
    s.onLeave = () => { s.left = true; };
    window.addEventListener('submit', s.onSubmit, true);
    for (const t of ['pagehide', 'beforeunload', 'hashchange', 'popstate']) window.addEventListener(t, s.onLeave, true);
    watching = s;
  }
  function stopReaction() {
    const s = watching;
    if (!s) return;
    s.mo.disconnect();
    window.removeEventListener('submit', s.onSubmit, true);
    for (const t of ['pagehide', 'beforeunload', 'hashchange', 'popstate']) window.removeEventListener(t, s.onLeave, true);
    watching = null;
  }
  function reacted(s) {
    if (s.left || location.href !== s.href) return T('page.reactionNavigation');
    if (s.submitted) return T('page.reactionSubmitted');
    if (s.mut) return T('page.reactionChanged');
    if (s.el.checked !== s.checked) return T('page.reactionChecked');
    if (s.el.open !== s.open) return T('page.reactionExpanded');
    if (document.activeElement !== s.active) return T('page.reactionFocus');
    return null;
  }
  async function reaction(ms) {
    const s = watching;
    if (!s) return { reagi: null };
    const t0 = performance.now();
    let why = reacted(s);
    while (!why && performance.now() - t0 < ms) {
      await new Promise((r) => setTimeout(r, 15));
      why = reacted(s);
    }
    stopReaction();
    return { reagi: !!why, comment: why, ms: performance.now() - t0 };
  }

  // --- Film, read in the page too (Dec 20 2026: read the state, not the pixels) ---
  //
  // While the screen is filmed, the page's own changes are noted with the time: which element
  // took or lost a class, a style, an aria- or data- attribute. A numbered element is named by
  // its #N (the brain clicks it without coordinates); another one by its area. An element that
  // keeps changing (clock, animation) is one line, marked as continuous. A canvas changes
  // nothing here: the luminance film stays for it.
  const FILM_ATTR = /^(class|style|hidden|disabled|src|open|aria-.+|data-(?!mokal).+)$/;
  const FILM_MAX = 400;
  const FILM_NOISY = 8;
  let filming = null;
  function filmDomStart() {
    filmDomStop();
    const byEl = new Map();
    for (const [n, ref] of elements) { const el = ref.deref(); if (el?.isConnected) byEl.set(el, n); }
    const f = { t0: Date.now(), byEl, events: [] };
    const owner = (el) => {
      for (let e = el, d = 0; e && d < 4; e = e.parentElement, d++) if (byEl.has(e)) return e;
      return el;
    };
    f.mo = new MutationObserver((list) => {
      const at = Date.now();
      for (const m of list) {
        if (f.events.length >= FILM_MAX) break;
        if (m.type !== 'attributes' || ours(m) || !FILM_ATTR.test(m.attributeName) || !(m.target instanceof Element)) continue;
        const now = m.target.getAttribute(m.attributeName);
        if (now === m.oldValue) continue;
        f.events.push({ at, el: owner(m.target), attr: m.attributeName, before: m.oldValue ?? '', after: now ?? '' });
      }
    });
    f.mo.observe(document, { subtree: true, attributes: true, attributeOldValue: true });
    filming = f;
    return { ok: true, t0: f.t0 };
  }
  // What changed for a person: classes added (+) or removed (−), otherwise the attribute's name.
  function filmChange(e) {
    if (e.attr !== 'class') return e.attr;
    const a = new Set(e.before.split(/\s+/).filter(Boolean));
    const b = new Set(e.after.split(/\s+/).filter(Boolean));
    const out = [...[...b].filter((c) => !a.has(c)).map((c) => `+${c}`), ...[...a].filter((c) => !b.has(c)).map((c) => `−${c}`)];
    return out.join(' ').slice(0, 60) || 'class';
  }
  function filmDomStop() {
    const f = filming;
    if (!f) return { ok: true, events: [] };
    f.mo.disconnect();
    filming = null;
    const count = new Map();
    for (const e of f.events) count.set(e.el, (count.get(e.el) ?? 0) + 1);
    const out = [];
    const noisy = new Set();
    for (const e of f.events) {
      const el = e.el;
      if (!el.isConnected) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || !el.checkVisibility({ visibilityProperty: true, opacityProperty: false })) continue;
      const n = f.byEl.get(el) ?? null;
      const base = { n, name: n ? nameOf(el).slice(0, 60) : '', x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
      if (count.get(el) > FILM_NOISY) {
        if (noisy.has(el)) continue;
        noisy.add(el);
        out.push({ ...base, at: e.at - f.t0, continuous: count.get(el) });
        continue;
      }
      const change = filmChange(e);
      const prev = out.at(-1);
      // Several attributes of one element in the same instant: one line.
      if (prev && prev.el === el && e.at - f.t0 - prev.at < 30 && !prev.continuous) { if (!prev.change.includes(change)) prev.change += `, ${change}`; continue; }
      out.push({ ...base, el, at: e.at - f.t0, change });
    }
    return { ok: true, vw: innerWidth, t0: f.t0, events: out.map(({ el, ...rest }) => rest) };
  }

  // --- Phase 23: videos and hover -----------------------------------------------

  const CONTROLS = `${NATIVE},[role="button"],[role="slider"],[role="menuitem"],[tabindex]`;
  const clockOf = (sec) => { const t = Math.max(0, Math.floor(sec ?? 0)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
  const mediaWordsOf = (m) => T('page.mediaWords', { state: m.lecture ? T('page.mediaPlaying') : m.fini ? T('page.mediaEnded') : T('page.mediaPaused'), pos: clockOf(m.pos), duration: m.duree == null ? T('page.mediaLive') : clockOf(m.duree), sound: m.muet ? T('page.mediaMuted') : T('page.mediaSound') });
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));

  // Acts directly on the video, whatever the player's controls,
  // then re-reads its state: "playing" is only reported if it really plays.
  async function mediaAct(n, op, arg) {
    const [el, err] = resolve(n);
    return err || mediaOn(el, n, op, arg);
  }
  async function mediaOn(el, n, op, arg) {
    if (!(el instanceof HTMLMediaElement)) {
      return fail('not_a_media', T('page.notAMedia', { what: describe(el), n }));
    }
    const video = el instanceof HTMLVideoElement;
    const kindKey = (base) => `${base}${video ? 'Video' : 'Audio'}`; // page.<base>Video / page.<base>Audio
    const wasPlaying = !el.paused && !el.ended;
    let target = null;
    if (op === 'pause') el.pause();
    else if (op === 'mute') el.muted = true;
    else if (op === 'unmute') { el.muted = false; if (el.volume === 0) el.volume = 1; }
    else if (op === 'play') {
      if (el.ended) el.currentTime = 0;
      try {
        await Promise.race([el.play(), pause(4000).then(() => { throw Object.assign(new Error(T('page.mediaNoAnswer')), { name: 'TimeoutError' }); })]);
      } catch (e) {
        if (e?.name === 'NotAllowedError') {
          return fail('read_refused', T(kindKey('page.readRefused'), { n }));
        }
        return fail('play_failed', T(kindKey('page.playFailed'), { n, reason: e?.message || e?.name || T('page.unknownReason') }));
      }
    } else if (op === 'seek') {
      if (!el.seekable?.length) return fail('seek_failed', T(kindKey('page.seekFailed'), { n }));
      const d = Number.isFinite(el.duration) ? el.duration : Infinity;
      target = Math.max(0, Math.min(arg, d));
      const seeked = new Promise((r) => el.addEventListener('seeked', r, { once: true }));
      el.currentTime = target;
      await Promise.race([seeked, pause(3000)]);
    }
    await pause(150);
    const st = mediaState(el);
    const held = { pause: !st.lecture, play: st.lecture, mute: st.muet, unmute: !st.muet, seek: target !== null && Math.abs(st.pos - target) < 1.5 }[op];
    if (!held) return fail('media_no_effect', T(kindKey('page.mediaNoEffect'), { op, n, state: mediaWordsOf(st) }));
    const stopped = op === 'unmute' && wasPlaying && !st.lecture ? T('page.mediaUnmutePaused') : '';
    return { ok: true, media: st, message: T(kindKey('page.mediaState'), { n, state: mediaWordsOf(st), extra: stopped }) };
  }

  // Live gestures (Dec 22 2026, lib/instant.js): the videos and sounds of this frame, with what
  // tells which one "the video" is. Nothing about the page's content.
  let gestureMedia = [];
  function mediaFacts() {
    const found = [];
    const walk = (root) => {
      found.push(...root.querySelectorAll('video,audio'));
      for (const e of root.querySelectorAll('*')) if (e.shadowRoot) walk(e.shadowRoot);
    };
    walk(document);
    gestureMedia = found;
    return found.map((el, i) => {
      const r = el.getBoundingClientRect();
      const shown = r.width >= 80 && r.height >= 45 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      const st = mediaState(el);
      return { i, playing: st.lecture, muted: st.muet, shown, inView: shown && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth };
    });
  }
  async function mediaGesture(i, op) {
    const el = gestureMedia[i];
    return el?.isConnected ? mediaOn(el, i + 1, op, null) : fail('element_gone', T('page.elementGone', { n: i + 1 }));
  }

  // Hover: targets the element's center (for a video, its whole player counts).
  let hoverBox = null;
  const visibleControls = (box) => [...box.querySelectorAll(CONTROLS)].filter((c) => {
    if (c instanceof HTMLMediaElement || isOverlay(c)) return false;
    const r = c.getBoundingClientRect();
    return r.width >= 2 && r.height >= 2 && c.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  }).length;
  function hoverPrep(n) {
    const [el, err] = resolve(n);
    if (err) return err;
    let b = el.getBoundingClientRect();
    if (b.top < 0 || b.bottom > innerHeight || b.left < 0 || b.right > innerWidth) {
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      b = el.getBoundingClientRect();
    }
    if (b.width === 0 || b.height === 0 || !el.checkVisibility()) return fail('element_invisible', T('page.hoverInvisible', { what: describe(el), n }));
    const box = el instanceof HTMLMediaElement ? playerOf(el) : el;
    hoverBox = { box, before: visibleControls(box), n, el };
    return { ok: true, x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }
  // Without the debugger: scripted mouse events. They trigger
  // players written in JavaScript, never CSS :hover (Chrome limitation).
  function hoverScript(n) {
    const p = hoverPrep(n);
    if (!p.ok) return p;
    const target = deepHit(p.x, p.y) ?? hoverBox.el;
    const init = { bubbles: true, cancelable: true, composed: true, view: window, clientX: p.x, clientY: p.y, screenX: p.x, screenY: p.y, button: 0, buttons: 0 };
    const ptr = { pointerId: 1, pointerType: 'mouse', isPrimary: true, width: 1, height: 1 };
    target.dispatchEvent(new PointerEvent('pointerover', { ...init, ...ptr }));
    target.dispatchEvent(new MouseEvent('mouseover', init));
    // "enter" does not bubble: each ancestor the mouse enters receives it.
    for (let e = target; e; e = e.parentElement ?? e.getRootNode()?.host) {
      e.dispatchEvent(new PointerEvent('pointerenter', { ...init, ...ptr, bubbles: false }));
      e.dispatchEvent(new MouseEvent('mouseenter', { ...init, bubbles: false }));
    }
    for (const dx of [-2, 0]) {
      target.dispatchEvent(new PointerEvent('pointermove', { ...init, ...ptr, clientX: p.x + dx }));
      target.dispatchEvent(new MouseEvent('mousemove', { ...init, clientX: p.x + dx }));
    }
    return p;
  }
  async function hoverAfter() {
    await pause(350);
    const h = hoverBox;
    if (!h?.box.isConnected) return { ok: true, apparues: 0, message: T('page.hoverGone') };
    const k = Math.max(0, visibleControls(h.box) - h.before);
    return { ok: true, apparues: k, message: k ? T(k > 1 ? 'page.hoverAppearedMany' : 'page.hoverAppearedOne', { n: h.n, count: k }) : T('page.hoverNone', { n: h.n }) };
  }

  // --- Scripted helpers (select options, fields Drive cannot type into) -------

  const nativeSetter = (el) => Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
  const NOT_TEXT = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'file', 'range', 'color', 'hidden']);
  const foldText = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

  // Dropdown list: 'type #N "France"' picks the option that carries this text.
  function chooseOption(el, n, text) {
    const want = foldText(text);
    const opts = [...el.options];
    const opt = opts.find((o) => foldText(o.label) === want || foldText(o.value) === want)
      ?? opts.find((o) => foldText(o.label).includes(want));
    if (!opt || opt.disabled) {
      const list = opts.slice(0, 8).map((o) => T('page.quoted', { text: clean(o.label, 40) })).join(', ');
      return fail('option_not_found', T('page.optionNotFound', { text, what: describe(el), n, list, more: opts.length > 8 ? '…' : '' }));
    }
    el.focus();
    el.selectedIndex = opt.index;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    if (el.value !== opt.value) return fail('typing_refused', T('page.optionRefused', { option: opt.label, what: describe(el), n }));
    return { ok: true, via: 'script', deConfiance: false, option: clean(opt.label, 60) };
  }

  // After a scripted input: the key of the last character, pressed then
  // released. Many suggestion lists only listen to the keyboard.
  function keysOf(el, text) {
    const last = [...text].pop();
    if (!last) return;
    const ki = { key: last, bubbles: true, cancelable: true, composed: true, view: window };
    el.dispatchEvent(new KeyboardEvent('keydown', ki));
    el.dispatchEvent(new KeyboardEvent('keyup', ki));
  }
  function typeScript(n, text, { allowSecret = false } = {}) {
    const [el, pt] = precheck(n, { forTyping: true, allowSecret });
    if (!el) return pt;
    if (el instanceof HTMLSelectElement) return chooseOption(el, n, text);
    if (el instanceof HTMLInputElement && NOT_TEXT.has(el.type)) {
      return fail('not_a_field', T('page.notTextField', { what: describe(el), n }));
    }
    // Proxy field: the editor only activates on a click in its visible area.
    const px = proxyOf(el);
    if (px) {
      const init = { bubbles: true, cancelable: true, composed: true, view: window, clientX: pt.x, clientY: pt.y, button: 0, detail: 1 };
      const at = document.elementFromPoint(pt.x, pt.y) ?? px;
      at.dispatchEvent(new MouseEvent('mousedown', { ...init, buttons: 1 }));
      at.dispatchEvent(new MouseEvent('mouseup', init));
      at.dispatchEvent(new MouseEvent('click', init));
    }
    el.focus();
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const before = el.value;
      const replace = replacesText(el) && before.length > 0;
      const start = replace ? 0 : el.selectionStart ?? before.length;
      const end = replace ? before.length : el.selectionEnd ?? before.length;
      const expected = before.slice(0, start) + text + before.slice(end);
      el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: text }));
      nativeSetter(el)?.call(el, expected); // goes through the native setter: seen by React and the like
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      if (el.value !== expected && !proxyOf(el)) {
        return fail('typing_refused', T('page.typingRefused', { what: describe(el), n }));
      }
      keysOf(el, text);
      return { ok: true, via: 'script', deConfiance: false, ...(replace ? { remplace: true } : {}) };
    }
    if (el.isContentEditable) {
      const before = el.textContent;
      document.execCommand('insertText', false, text);
      if (!el.textContent.includes(text) || el.textContent === before) {
        return fail('typing_refused', T('page.textNotInserted', { what: describe(el), n }));
      }
      keysOf(el, text);
      return { ok: true, via: 'script', deConfiance: false };
    }
    return fail('not_a_field', T('page.notInputField', { what: describe(el), n }));
  }

  // --- Scrolling (scroll, phase 11) -----------------------------------------

  const canScroll = (e) => {
    if (!e || e.nodeType !== 1) return false;
    const cs = getComputedStyle(e);
    return /(auto|scroll|overlay)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 4;
  };
  // A large block of the page that scrolls on its own (mail, chat, dashboard): looked for under the
  // center of the screen and of its four quarters, without going through the whole page.
  function innerScroll(vw, vh) {
    for (const [x, y] of [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
      for (let e = deepHit(vw * x, vh * y); e; e = e.parentNode ?? e.host) {
        if (e === document.body || e === document.documentElement) break;
        if (e.clientWidth * e.clientHeight >= LARGE * vw * vh && canScroll(e)) return true;
      }
    }
    return false;
  }
  // The scrolling area: the page, otherwise the area under the center of the screen
  // (applications whose page does not scroll, but an inner panel does).
  function scroller() {
    const se = document.scrollingElement ?? document.documentElement;
    const pageCan = se.scrollHeight > innerHeight + 4 && getComputedStyle(document.body).overflowY !== 'hidden' && getComputedStyle(se).overflowY !== 'hidden';
    if (pageCan) return { box: se, page: true };
    for (let e = deepHit(innerWidth / 2, innerHeight / 2); e; e = e.parentNode ?? e.host) {
      if (canScroll(e)) return { box: e, page: false };
    }
    let best = null;
    for (const e of document.querySelectorAll('div,main,section,ul,ol')) {
      if (canScroll(e) && (!best || e.clientHeight * e.clientWidth > best.clientHeight * best.clientWidth)) best = e;
    }
    return best ? { box: best, page: false } : { box: se, page: true };
  }
  async function scrollPage(dir) {
    const { box, page } = scroller();
    const before = box.scrollTop;
    const h = page ? innerHeight : box.clientHeight;
    const max = box.scrollHeight - h;
    const to = dir === 'top' ? 0 : dir === 'bottom' ? max : before + (dir === 'down' ? 1 : -1) * h * 0.85;
    box.scrollTo({ top: Math.max(0, Math.min(max, to)), behavior: 'instant' });
    await new Promise((r) => setTimeout(r, 150)); // load on scroll: a moment
    const after = box.scrollTop;
    const zone = page ? T('page.thePage') : describe(box);
    if (Math.abs(after - before) < 2) {
      const end = (dir === 'down' || dir === 'bottom') ? T('page.atBottom') : T('page.atTop');
      return fail('scroll_failed', T('page.scrollNothing', { zone, end }), { room: Math.round(max) });
    }
    return { ok: true, zone, avant: Math.round(before), apres: Math.round(after), hauteur: Math.round(box.scrollHeight) };
  }
  function scrollToItem(n) {
    const [el, err] = resolve(n);
    if (err) return err;
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    return { ok: true, zone: describe(el) };
  }

  // --- Drive mode: preparation and verification around debugger input

  // Before a debugger input: checks, target point (this frame's coordinates),
  // receipt armed. For a click, the page's reaction is tracked, and the point is
  // announced to page-escape.js: that real click is ours, not a takeover.
  function prepareDrive(n, { forTyping = false, forKey = false, allowSecret = false } = {}) {
    const [el, pt] = precheck(n, { forTyping, allowSecret });
    if (!el) return pt;
    if (forTyping && el instanceof HTMLSelectElement) return { ok: true, select: true };
    if (forKey) {
      el.focus({ preventScroll: true });
      startReaction(el);
      arm(el);
      return { ok: true, x: pt.x, y: pt.y };
    }
    if (forTyping && el instanceof HTMLInputElement && NOT_TEXT.has(el.type)) {
      return fail('not_a_field', T('page.notTextField', { what: describe(el), n }));
    }
    let expectedPrefix = null;
    const proxy = forTyping && !!proxyOf(el);
    if (proxy) globalThis.__mokalExpect = { x: pt.x, y: pt.y, until: performance.now() + 2000 }; // click in the area, then type
    let remplace = false;
    if (forTyping) {
      el.focus();
      if ('value' in el && replacesText(el) && el.value.length > 0) { el.select(); remplace = true; }
      if ('value' in el) expectedPrefix = remplace ? '' : el.value.slice(0, el.selectionStart ?? el.value.length);
    } else {
      startReaction(el);
      globalThis.__mokalExpect = { x: pt.x, y: pt.y, until: performance.now() + 2000 };
    }
    arm(el);
    // Plain field: one real key per character (suggestion lists).
    // Rich editor (contenteditable): one block, which it handles better.
    const keys = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
    return { ok: true, x: pt.x, y: pt.y, expectedPrefix, keys, proxy, remplace };
  }

  // This frame's token, and the position of the child frame carrying that token (in
  // this frame's coordinates). The target point in the child (px, py) must land on the iframe here
  // too: otherwise a trusted click would land on whatever covers it.
  function childRect(tok, px, py) {
    let frame = null;
    for (const f of document.querySelectorAll('iframe,frame')) {
      if (f.contentWindow && childTokens.get(f.contentWindow) === tok) { frame = f; break; }
    }
    if (!frame) return null;
    let b = frame.getBoundingClientRect();
    const inView = (r) => r.top + frame.clientTop + py >= 0 && r.top + frame.clientTop + py <= innerHeight
      && r.left + frame.clientLeft + px >= 0 && r.left + frame.clientLeft + px <= innerWidth;
    if (!inView(b)) {
      frame.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      b = frame.getBoundingClientRect();
    }
    const x = b.left + frame.clientLeft;
    const y = b.top + frame.clientTop;
    const hit = document.elementsFromPoint(x + px, y + py).find((e) => !isOverlay(e));
    if (hit !== frame) {
      return { ok: false, code: 'element_covered', message: T('page.frameCovered', { by: hit ? describe(hit) : T('page.somethingElse') }) };
    }
    return { ok: true, x, y };
  }

  function verifyDrive(n, kind, text = '') {
    const el = receipt?.el;
    const events = readReceipt();
    if (!el) return fail('verify_failed', T('page.cannotVerify', { n }));
    if (kind === 'click') {
      const click = events.find((e) => e.type === 'click');
      if (!click) {
        // Many games and menus act on the press and take the button away at once: the
        // final "click" then has no target left. A trusted press on the button, followed by
        // the button leaving (or the page changing), is a click that arrived.
        const pressed = events.some((e) => (e.type === 'pointerdown' || e.type === 'mousedown') && e.surLaCible && e.trusted);
        const gone = !el.isConnected || !el.getClientRects().length;
        if (pressed && (gone || (watching?.el === el && watching.mut > 0))) return { ok: true, via: 'debugger', deConfiance: true, surAppui: true, parti: gone };
        return fail('click_not_received', T('page.clickNotInPage', { what: describe(el), n }));
      }
      if (!click.surLaCible) return fail('click_missed', T('page.clickMissed', { what: describe(el), n }));
      if (!click.trusted) return fail('click_untrusted', T('page.clickUntrusted', { n }));
      return { ok: true, via: 'debugger', deConfiance: true };
    }
    if (kind === 'key') {
      if (!events.some((e) => e.type === 'keydown')) return fail('key_not_received', T('page.keyNotInElement', { what: describe(el), n }));
      return { ok: true, via: 'debugger', deConfiance: true };
    }
    if (kind === 'type') {
      const inputs = events.filter((e) => e.type === 'input' && e.surLaCible);
      const value = 'value' in el ? el.value : el.textContent;
      // Proxy field (custom editor): it empties its hidden field on every
      // keystroke. The text arrived if the keystrokes were received; what
      // is displayed, only a re-read can tell.
      if (inputs.length && proxyOf(el)) return { ok: true, via: 'debugger', deConfiance: inputs.every((e) => e.trusted), mandataire: true };
      if (!inputs.length || !value.includes(text)) {
        return fail('typing_not_received', T('page.textNotReceived', { what: describe(el), n }));
      }
      return { ok: true, via: 'debugger', deConfiance: inputs.every((e) => e.trusted) };
    }
    return fail('unknown_action', T('page.unknownAction', { kind }));
  }

  // --- Phase 15: undo an input, read a table --------------------------------

  // Before writing: the field's value is kept here (weak reference to the
  // field), never elsewhere. Only fields with a value (input, textarea, select)
  // can be undone; a rich editor cannot.
  const undoBook = new Map();
  let undoSeq = 0;
  const valueOf = (el) => (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement ? el.value : null);
  function undoMark(n) {
    const el = globalThis.__mokal.element(n);
    const v = el ? valueOf(el) : null;
    if (v === null) return { ok: false };
    const id = ++undoSeq;
    undoBook.set(id, { ref: new WeakRef(el), before: v, after: null });
    return { ok: true, id, before: v };
  }
  function undoSeal(id) {
    const u = undoBook.get(id);
    const el = u?.ref.deref();
    if (!el?.isConnected) return { ok: false };
    u.after = valueOf(el);
    if (u.after === u.before) { undoBook.delete(id); return { ok: false }; }
    return { ok: true, after: u.after };
  }
  function undoRestore(id) {
    const u = undoBook.get(id);
    const el = u?.ref.deref();
    if (!u || !el?.isConnected) return fail('field_gone', T('page.fieldGone'));
    if (valueOf(el) !== u.after) return fail('field_changed', T('page.fieldChanged', { what: describe(el) }));
    if (el instanceof HTMLSelectElement) el.value = u.before;
    else nativeSetter(el)?.call(el, u.before);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContent' }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    if (valueOf(el) !== u.before) return fail('undo_refused', T('page.undoRefused', { what: describe(el) }));
    undoBook.delete(id);
    return { ok: true };
  }

  // Visible text of an element, piece by piece (hidden text is not read).
  const shownText = (el) => {
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
    const b = el.getBoundingClientRect();
    if (b.width < 2 || b.height < 2) return false;
    if (b.right < 0 || b.left > document.documentElement.scrollWidth || b.bottom + scrollY < 0) return false;
    return true;
  };
  function cellsOf(root, maxCells) {
    const out = [];
    const seen = new Map();
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(), i = 0; t && i < 3000; t = w.nextNode(), i++) {
      const txt = t.nodeValue.replace(/\s+/g, ' ').trim();
      const p = t.parentElement;
      if (!txt || !p || p.closest('script,style,noscript,template,mokal-calque')) continue;
      if (!seen.has(p)) seen.set(p, shownText(p));
      if (!seen.get(p)) continue;
      // Pieces of the same inline element go into the same cell.
      const host = p.closest('a,button,label,li,td,th,p,h1,h2,h3,h4,h5,h6,dt,dd,span,div') ?? p;
      const last = out[out.length - 1];
      if (last && last.host === host) last.text = clean(`${last.text} ${txt}`, 100);
      else out.push({ host, text: clean(txt, 100) });
    }
    return out.map((c) => c.text).filter(Boolean).slice(0, maxCells);
  }
  const MAX_ROWS = 60;
  const MAX_COLS = 8;
  function extractTable(n) {
    const el = globalThis.__mokal.element(n);
    if (!el) return fail('element_gone', T('page.itemGone', { n }));
    const table = el.closest('table') ?? el.querySelector?.('table');
    let headers = [];
    let rows = [];
    let total = 0;
    let kind = 'tableau';
    let title = '';
    if (table && shownText(table)) {
      title = clean(table.caption?.textContent ?? '', 80);
      const trs = [...table.rows].filter(shownText);
      const cellText = (c) => (shownText(c) ? cellsOf(c, 4).join(' ') : '');
      const first = trs[0];
      if (first && [...first.cells].every((c) => c.tagName === 'TH')) { headers = [...first.cells].map(cellText); trs.shift(); }
      total = trs.length;
      rows = trs.slice(0, MAX_ROWS).map((tr) => [...tr.cells].map(cellText));
    } else {
      // Repeated list: the element, or one of its ancestors, whose children look
      // alike (same tag, same class); one child = one row.
      const sig = (c) => `${c.tagName}.${[...c.classList].sort().join('.')}`;
      let items = null;
      for (let c = el, d = 0; c && c !== document.body && d < 6; c = c.parentElement, d++) {
        const kids = [...c.children].filter(shownText);
        if (kids.length < 2) continue;
        const groups = new Map();
        for (const k of kids) groups.set(sig(k), [...(groups.get(sig(k)) ?? []), k]);
        const best = [...groups.values()].sort((a, b) => b.length - a.length)[0];
        if (best.length >= 2 && best.length * 2 >= kids.length) { items = best; break; }
      }
      if (!items) return fail('not_a_table', T('page.notATable', { what: describe(el), n }));
      kind = 'liste';
      total = items.length;
      rows = items.slice(0, MAX_ROWS).map((it) => cellsOf(it, MAX_COLS));
    }
    rows = rows.filter((r) => r.some(Boolean));
    if (rows.length < (kind === 'liste' ? 2 : 1)) return fail('not_a_table', T('page.tooFewRows', { what: describe(el), n }));
    const cols = Math.min(MAX_COLS, Math.max(headers.length, ...rows.map((r) => r.length)));
    const pad = (r) => Array.from({ length: cols }, (_, i) => r[i] ?? '');
    headers = headers.length ? pad(headers) : Array.from({ length: cols }, (_, i) => T('page.column', { n: i + 1 }));
    return { ok: true, kind, title, headers, rows: rows.map(pad), total: Math.max(total, rows.length) };
  }

  // Phase 22 (I5): rectangles of visible secret fields (and of areas marked
  // data-mokal-secret), in window pixels, to black them out on the frame before
  // it is sent. A field once seen as secret stays secret ("show" toggle).
  function secretRects() {
    const vw = innerWidth, vh = innerHeight;
    const rects = [];
    const seen = new Set([...document.querySelectorAll('input,textarea')].filter((el) => secret(el)));
    for (const el of document.querySelectorAll('[data-mokal-secret]')) seen.add(el);
    for (const el of seen) {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || r.bottom <= 0 || r.right <= 0 || r.top >= vh || r.left >= vw || !el.checkVisibility()) continue;
      rects.push({ x: r.left, y: r.top, w: r.width, h: r.height });
    }
    return { vw, vh, rects };
  }

  globalThis.__mokal = {
    secretRects,
    observe,
    table,
    inspect,
    inspectFocused,
    pageSecrets,
    element: (n) => { const el = elements.get(n)?.deref(); return el?.isConnected ? el : null; },
    reaction,
    token: () => token,
    childRect,
    typeScript,
    scrollPage,
    scrollToItem,
    prepareDrive,
    verifyDrive,
    mediaAct,
    mediaFacts,
    mediaGesture,
    hoverPrep,
    hoverScript,
    hoverAfter,
    visible: () => document.visibilityState === 'visible',
    undoMark,
    undoSeal,
    undoRestore,
    extractTable,
    filmDomStart,
    filmDomStop,
  };
})();
