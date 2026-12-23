// Mokal's overlay in the page. Classic script, isolated
// world, idempotent; injected after shapes.js, which places the shapes.
//
// - A <mokal-calque> host in the top layer (popover), CLOSED shadow root:
//   the page sees the host, never its content. Transparent to clicks, except the pills.
// - Guide shapes: attached to the element, they follow it on scroll and
//   fade out after LIFE_MS; MAX at most (the oldest goes).
// - Status pill (status line, Stop) and confirmation pill.
// - Excluded from reading (page-actions.js ignores __mokalOverlayHost) and from images
//   (the worker hides the overlay for the duration of a capture).
//
// Confirmation pill, against a page that covers it or tricks the user into
// clicking it: only real clicks count (isTrusted); the buttons only
// activate after ARM_MS, and only if Chrome says the pill is really
// visible (IntersectionObserver v2, trackVisibility: not covered, not
// transparent, not distorted). Otherwise: "confirm in the panel".
(() => {
  if (globalThis.__mokalOverlay) return;
  // Texts: "page.*" of the current language, set by the worker before each injection
  // (lib/page-text.js). Read at call time: a later injection may change the language.
  const T = (key, params) => { const s = globalThis.__mokalText?.[key] ?? key; return params ? s.replace(/\{(\w+)\}/g, (m, k) => (k in params && params[k] != null ? String(params[k]) : m)) : s; };
  // The same text for innerHTML (our own dictionaries, escaped all the same).
  const TH = (key) => T(key).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // A text whose {placeholders} are DOM nodes (or strings): the pieces, for append().
  const TN = (key, nodes) => T(key).split(/\{(\w+)\}/).map((p, i) => (i % 2 ? nodes[p] ?? `{${p}}` : p)).filter((p) => p !== '');
  const S = globalThis.__mokalShapes;
  const MAX = 24;
  const LIFE_MS = 8000;
  const FADE_MS = 400;
  const ARM_MS = 700;
  const HOLD_MS = 1000; // hold to confirm a committing action
  const NS = 'http://www.w3.org/2000/svg';

  // Colors (lot 3, Dec 20 2026): the page cannot read app/tokens.css, so the same palette is
  // named here once. Chrome-like, light, one blue accent.
  const C = {
    accent: '#0B57D0', text: '#1F1F1F', muted: '#444746', faint: '#5F6368', ink2: '#303134',
    glow: '#7CACF8', glowSoft: '#A8C7FA', white: '#FFFFFF', surface: '#F8FAFD', surface2: '#F0F4F9',
    ok: '#146C2E', okInk: '#0D3B1E', warn: '#8A4A00', warnInk: '#5C3300', danger: '#B3261E', dangerBright: '#DC362E',
    amber: '#E0A100', warmBg: '#FFFAF2', warmLine: '#F0CF9F', warmEdge: '#E9B572', warmInk: '#4A3A22', warmInk2: '#5A4A33',
    warmInk3: '#6B5536', accentH: '#0842A0', warmMid: '#D9861C', warnBg: '#FFF3E0', teal: '#2DD4BF', line: '#E1E3E1',
    dangerInk: '#3B2626', dangerDark: '#7F1D1D', dangerBg: '#FFF1F0',
    blue: '#3B7BE8', cyan: '#5B93EE', orange: '#E37400', // the mockup's gradient and its alert icon
    accentRgb: '11,87,208', glowRgb: '124,172,248', glowSoftRgb: '168,199,250', shadowRgb: '31,31,31', whiteRgb: '255,255,255',
    scrimRgb: '32,33,36', surfaceRgb: '248,250,253', darkRgb: '48,49,52', okRgb: '20,108,46', warnRgb: '138,74,0',
    dangerRgb: '220,54,46', dangerDarkRgb: '153,27,27', dangerBgRgb: '255,245,245',
    amberRgb: '255,190,40', amberDeepRgb: '255,170,0', highlightRgb: '255,214,10', highlightSoftRgb: '255,214,102',
  };
  const rgba = (rgb, a) => `rgba(${rgb},${a})`;
  const ACCENT = C.accent;
  const GRAD = `linear-gradient(135deg, ${C.accent}, ${C.blue} 60%, ${C.cyan})`;
  const svgI = (d, w = 2) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  // The logo's mark (copy of lib/logo.js: this script is injected alone).
  const LOGO_MARK = '<svg class="logo-mark" viewBox="12 26 100 80" aria-hidden="true"><path fill="currentColor" d="M18 84 29 44Q34 29 46 36L64 57 81 37Q94 29 99 44L106 70 89 57Q85 54 80 59L67 75Q62 80 56 74L44 59Q42 57 40 61L31 87Q28 94 21 91Q16 89 18 84Z"/><path fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M79 72 102 89 92 91 98 100 93 103 87 94 81 100Z"/><path d="M89 69 91 63M96 73 101 69M100 78H106" stroke="currentColor" stroke-opacity=".7" stroke-width="5" stroke-linecap="round" fill="none"/></svg>';
  const ICON = {
    mokal: svgI('<path d="M3 18 6.5 7.5Q7.5 5 9.5 6.5L12 10l2.5-3.5Q16.5 5 17.5 7.5L21 18"/>'), // the wave of the logo
    eye: svgI('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
    link: svgI('<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>'),
    shield: svgI('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>', 2.2),
    check: svgI('<path d="M5 12l5 5 9-10"/>', 2.6),
    table: svgI('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 10v10"/>'),
  };
  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font: 13px/1.35 "Mokal Geist", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
    svg { position: fixed; inset: 0; width: 100vw; height: 100vh; overflow: visible; pointer-events: none; }
    /* Lagon: white rule, accent stroke and a light cyan glow, as in the mockup. */
    .halo { fill: none; stroke: ${C.white}; stroke-width: 6; stroke-opacity: .9; }
    .mark { fill: none; stroke: ${ACCENT}; stroke-width: 2.5; }
    .fill { fill: ${C.glow}; fill-opacity: .16; }
    .dot { fill: ${ACCENT}; stroke: ${C.white}; stroke-width: 3; }
    .ring { fill: none; stroke: ${ACCENT}; stroke-width: 2.5; animation: ring 1.3s ease-out infinite; transform-box: fill-box; transform-origin: center; }
    @keyframes ring { from { transform: scale(1); opacity: .9; } to { transform: scale(2.6); opacity: 0; } }
    .head { fill: ${ACCENT}; stroke: ${C.white}; stroke-width: 1.5; }
    g { transition: opacity ${FADE_MS}ms; }
    g.fading { opacity: 0; }
    /* Label ("here", "then there"…): small chip, like "Mokal" in the mockup. */
    .label { position: fixed; height: ${S.LABEL_H}px; padding: 0 9px; border-radius: 8px; background: ${ACCENT}; color: ${C.white};
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-align: center; line-height: ${S.LABEL_H - 3}px;
      font-size: 11.5px; font-weight: 600; letter-spacing: .01em;
      border: 1.5px solid ${C.white}; box-shadow: 0 3px 10px ${rgba(C.accentRgb, .22)}; pointer-events: none; transition: opacity ${FADE_MS}ms; }
    .label.fading { opacity: 0; }
    .pills { position: fixed; right: 14px; bottom: 14px; display: flex; flex-direction: column; gap: 12px; align-items: flex-end; max-width: min(380px, calc(100vw - 28px)); }
    /* No shadow or blur on anything clickable: Chrome's visibility check
       would count a neighbouring pill's shadow as covering it. */
    .pill { pointer-events: auto; background: ${C.white}; color: ${C.text}; border-radius: 999px; padding: 6px 6px 6px 12px; border: 1px solid ${rgba(C.shadowRgb, .16)}; }
    .status { display: flex; gap: 9px; align-items: center; }
    .status .live { width: 8px; height: 8px; border-radius: 50%; background: ${ACCENT}; flex: none; animation: blink 1.2s ease-in-out infinite; }
    @keyframes blink { 50% { opacity: .3; } }
    .status .line { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 250px; color: ${C.ink2}; }
    .status .who { font-weight: 700; color: ${ACCENT}; white-space: nowrap; }
    button { cursor: pointer; border: 0; border-radius: 999px; padding: 6px 13px; font-weight: 650; }
    button:disabled { cursor: not-allowed; opacity: .55; }
    .stop { background: ${C.danger}; color: ${C.white}; }
    .confirm { border: 2px solid ${C.warmEdge}; border-radius: 18px; width: 100%; padding: 12px 14px; background: ${C.warmBg}; }
    .confirm .title { font-weight: 750; color: ${C.warnInk}; font-size: 14px; }
    .confirm .what { color: ${C.text}; font-weight: 600; margin-top: 2px; }
    .confirm .why { color: ${C.faint}; margin: 3px 0 9px; }
    .confirm .row { display: flex; gap: 8px; align-items: center; }
    .confirm .count { margin-left: auto; color: ${C.warnInk}; font-weight: 700; font-variant-numeric: tabular-nums; }
    .confirm .hint { color: ${C.danger}; margin-top: 6px; }
    .yes { background: ${C.warn}; color: ${C.white}; }
    .no { background: ${C.surface2}; color: ${C.text}; }

    /* --- Effects (never clickable, always BELOW the pills) ------------------ */
    .fx { position: fixed; inset: 0; pointer-events: none; }
    .fx * { pointer-events: none; }
    .capsule { position: fixed; top: 14px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 9px; max-width: min(560px, calc(100vw - 40px));
      padding: 8px 16px 8px 12px; border-radius: 999px; background: ${rgba(C.scrimRgb, .80)}; color: ${C.white}; border: 1px solid ${rgba(C.whiteRgb, .16)};
      backdrop-filter: blur(18px) saturate(160%); box-shadow: 0 12px 30px ${rgba(C.scrimRgb, .28)}; transition: opacity .25s; }
    .capsule .orb { width: 10px; height: 10px; border-radius: 50%; background: ${C.glow}; box-shadow: 0 0 0 4px ${rgba(C.glowRgb, .25)}; animation: blink 1.1s ease-in-out infinite; flex: none; }
    .capsule b { font-weight: 700; color: ${C.glowSoft}; }
    .capsule span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .scan { position: fixed; left: 0; right: 0; height: 120px; top: -120px;
      background: linear-gradient(180deg, transparent, ${rgba(C.glowRgb, .20)} 55%, ${rgba(C.glowRgb, .55)} 96%, transparent);
      animation: scan 900ms ease-in-out forwards; }
    @keyframes scan { to { top: 100vh; } }
    .m { position: fixed; border: 1.5px dashed ${rgba(C.accentRgb, .75)}; border-radius: 7px; background: ${rgba(C.glowRgb, .06)}; transition: opacity .5s; }
    .m i { position: absolute; left: -2px; top: -18px; height: 16px; padding: 0 5px; border-radius: 6px; background: ${ACCENT}; color: ${C.white}; font: 650 10.5px/16px "Mokal Geist", system-ui, sans-serif; font-style: normal; }
    .m.secret { border: 1.5px solid ${rgba(C.whiteRgb, .9)}; background: ${rgba(C.surfaceRgb, .55)}; backdrop-filter: blur(6px); }
    .found { position: fixed; border-radius: 4px; background: ${rgba(C.highlightRgb, .38)}; box-shadow: 0 0 0 1.5px ${rgba(C.accentRgb, .55)}; transition: opacity .5s; }
    .found.first { background: ${rgba(C.amberDeepRgb, .5)}; box-shadow: 0 0 0 2px ${ACCENT}; }
    .m.secret i { background: ${C.text}; left: 4px; top: 50%; transform: translateY(-50%); height: auto; padding: 4px 9px; border-radius: 999px; white-space: nowrap; font-size: 11px; line-height: 1.3; }
    .fade-out { opacity: 0; }
    .ghost { position: fixed; width: 26px; height: 26px; margin: -3px 0 0 -3px; transition: left .22s cubic-bezier(.2,.8,.2,1), top .22s cubic-bezier(.2,.8,.2,1), opacity .4s; }
    .ghost svg { position: static; width: 26px; height: 26px; filter: drop-shadow(0 3px 6px ${rgba(C.scrimRgb, .35)}); }
    .ghost i { position: absolute; left: 22px; top: 20px; padding: 2px 8px; border-radius: 999px; background: ${ACCENT}; color: ${C.white}; font: 700 10.5px/1.4 "Mokal Geist", system-ui, sans-serif; font-style: normal; border: 1.5px solid ${C.white}; }
    .ripple { position: fixed; width: 14px; height: 14px; margin: -7px 0 0 -7px; border-radius: 50%; border: 2px solid ${ACCENT}; animation: ripple .7s ease-out forwards; }
    @keyframes ripple { to { transform: scale(4.5); opacity: 0; } }
    .typing { position: fixed; display: flex; align-items: center; gap: 7px; padding: 5px 11px; border-radius: 999px; background: ${C.white}; color: ${C.text}; border: 1.5px solid ${ACCENT}; font-weight: 650; box-shadow: 0 8px 20px ${rgba(C.accentRgb, .22)}; }
    .typing .dots { display: inline-flex; gap: 3px; }
    .typing .dots i { width: 4px; height: 4px; border-radius: 50%; background: ${ACCENT}; animation: blink .9s infinite; }
    .typing .dots i:nth-child(2) { animation-delay: .15s; } .typing .dots i:nth-child(3) { animation-delay: .3s; }
    .toasts { position: fixed; top: 64px; right: 14px; display: flex; flex-direction: column; gap: 8px; align-items: flex-end; width: min(340px, calc(100vw - 28px)); }
    .toast { display: flex; gap: 10px; align-items: flex-start; width: 100%; padding: 10px 12px; border-radius: 16px; background: ${rgba(C.whiteRgb, .88)}; color: ${C.text};
      border: 1px solid ${C.white}; backdrop-filter: blur(20px) saturate(170%); box-shadow: 0 14px 34px ${rgba(C.shadowRgb, .18)}; animation: drop .3s ease-out; transition: opacity .4s; }
    .toast .ico { width: 26px; height: 26px; border-radius: 9px; flex: none; display: flex; align-items: center; justify-content: center; background: ${rgba(C.accentRgb, .12)}; color: ${ACCENT}; font-weight: 800; }
    .toast .t { font-weight: 700; } .toast .d { color: ${C.muted}; font-size: 12.5px; margin-top: 1px; overflow-wrap: anywhere; }
    .toast.danger { background: ${rgba(C.dangerBgRgb, .94)}; box-shadow: 0 14px 34px ${rgba(C.dangerDarkRgb, .18)}, inset 0 0 0 1.5px ${rgba(C.dangerRgb, .28)}; }
    .toast.danger .ico { background: ${C.dangerBright}; color: ${C.white}; }
    .toast.warn .ico { background: ${C.warn}; color: ${C.white}; }
    .toast .quote { display: block; margin-top: 5px; padding: 6px 8px; border-radius: 9px; background: ${rgba(C.whiteRgb, .85)}; color: ${C.dangerDark}; font: 11.5px/1.45 "Mokal Geist Mono", ui-monospace, Consolas, monospace; }
    @keyframes drop { from { transform: translateY(-8px); opacity: 0; } }
    .bubble { position: fixed; max-width: 300px; display: flex; gap: 9px; padding: 9px 12px; border-radius: 14px; background: ${C.white}; color: ${C.warmInk}; border: 1.5px solid ${C.warmEdge}; box-shadow: 0 10px 26px ${rgba(C.warnRgb, .2)}; }
    .bubble b { color: ${C.text}; display: block; } .bubble code { font: 11.5px "Mokal Geist Mono", ui-monospace, Consolas, monospace; }
    .hidden-mark { position: fixed; border: 2px dashed ${C.dangerBright}; border-radius: 10px; }
    .hidden-mark i { position: absolute; right: -6px; top: -12px; padding: 2px 9px; border-radius: 999px; background: ${C.dangerBright}; color: ${C.white}; font: 700 11px/1.4 "Mokal Geist", system-ui, sans-serif; font-style: normal; border: 2px solid ${C.white}; }
    .subs { position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%); max-width: min(720px, calc(100vw - 440px)); min-width: 240px; padding: 10px 18px 12px; border-radius: 18px;
      background: ${rgba(C.scrimRgb, .82)}; color: ${C.white}; backdrop-filter: blur(18px); text-align: center; box-shadow: 0 14px 34px ${rgba(C.scrimRgb, .3)}; transition: opacity .4s; }
    .subs .who { display: block; font-size: 10.5px; letter-spacing: .08em; text-transform: uppercase; color: ${C.glowSoft}; font-weight: 700; margin-bottom: 3px; }
    .subs .w { font-size: 15.5px; line-height: 1.45; font-weight: 550; opacity: .25; animation: word .3s ease-out forwards; }
    @keyframes word { to { opacity: 1; } }
    .spot { position: fixed; border-radius: 12px; box-shadow: 0 0 0 9999px ${rgba(C.scrimRgb, .42)}, 0 0 0 3px ${rgba(C.glowRgb, .9)}, 0 0 24px 6px ${rgba(C.glowRgb, .55)}; transition: opacity ${FADE_MS}ms; }
    /* --- Phase 15 ----------------------------------------------------------- */
    .yes.hold { background: linear-gradient(90deg, ${C.warnInk} calc(var(--p, 0) * 100%), ${C.warn} 0); min-width: 168px; }
    .confirm .holdhint { color: ${C.warnInk}; margin-top: 6px; font-weight: 600; }
    .confirm .champs { margin: 0 0 9px; padding: 0; list-style: none; display: grid; gap: 3px; }
    .confirm .champs li { display: flex; gap: 6px; } .confirm .champs b { color: ${C.faint}; font-weight: 600; } .confirm .champs span { color: ${C.text}; font-weight: 650; overflow-wrap: anywhere; }
    .stepcard { border: 2px solid ${ACCENT}; border-radius: 18px; width: 100%; padding: 12px 14px; background: ${C.surface}; }
    .stepcard .title { font-weight: 750; color: ${ACCENT}; font-size: 12px; letter-spacing: .04em; text-transform: uppercase; }
    .stepcard .what { color: ${C.text}; font-weight: 650; font-size: 14.5px; margin: 3px 0 10px; }
    .stepcard .lost { color: ${C.warnInk}; margin: -4px 0 8px; }
    .stepcard .row { display: flex; gap: 8px; align-items: center; justify-content: flex-end; }
    .stepcard .hint { color: ${C.danger}; margin-top: 6px; }
    .prev { background: ${C.surface2}; color: ${C.text}; } .next { background: ${ACCENT}; color: ${C.white}; }
    .undo { position: fixed; pointer-events: auto; display: flex; align-items: center; gap: 6px; padding: 4px 4px 4px 10px; border-radius: 999px; background: ${C.white}; border: 1.5px solid ${ACCENT}; color: ${C.text}; font-weight: 600; }
    .undo button { background: ${ACCENT}; color: ${C.white}; padding: 4px 10px; }
    .preview { position: fixed; display: flex; align-items: center; padding: 0 8px; border-radius: 6px; border: 1.5px dashed ${ACCENT}; background: ${rgba(C.surfaceRgb, .94)}; color: ${ACCENT}; font-style: italic; overflow: hidden; white-space: nowrap; }
    .preview i { position: absolute; right: 4px; top: 50%; transform: translateY(-50%); font: 700 9.5px/1.6 "Mokal Geist", system-ui, sans-serif; font-style: normal; text-transform: uppercase; letter-spacing: .05em; padding: 0 6px; border-radius: 999px; background: ${ACCENT}; color: ${C.white}; }
    .cite { position: fixed; background: ${rgba(C.highlightSoftRgb, .45)}; border-bottom: 2px solid ${C.amber}; border-radius: 3px; mix-blend-mode: multiply; }
    .cite i { position: absolute; left: -4px; top: -15px; padding: 0 5px; border-radius: 6px; background: ${C.amber}; color: ${C.white}; font: 750 10.5px/15px "Mokal Geist", system-ui, sans-serif; font-style: normal; mix-blend-mode: normal; }
    .cite.pulse { animation: pulse .9s ease-out 2; }
    @keyframes pulse { 50% { background: ${rgba(C.amberRgb, .85)}; } }
    /* --- Lagon mockups (pages): same shapes as the panel --------------------- */
    [hidden] { display: none !important; }
    .pills { gap: 10px; max-width: min(360px, calc(100vw - 28px)); right: 16px; bottom: 16px; }
    .pill { border: 1px solid ${rgba(C.shadowRgb, .10)}; }
    .pshadow { position: fixed; border-radius: 22px; box-shadow: 0 14px 36px ${rgba(C.shadowRgb, .16)}; }
    .pshadow.warm { box-shadow: 0 12px 32px ${rgba(C.warnRgb, .16)}; }
    .logo { width: 30px; height: 30px; border-radius: 50%; flex: none; display: inline-flex; align-items: center; justify-content: center; background: ${rgba(C.accentRgb, .10)}; color: ${ACCENT}; }
    .logo svg, .ico svg, .capsule .tile svg { position: static; width: 16px; height: 16px; }
    .status { padding: 5px 5px 5px 5px; gap: 9px; }
    .status .who { font-weight: 600; } .status .who span { color: ${C.muted}; font-weight: 400; }
    .status .line { max-width: 150px; color: ${C.muted}; }
    .status .line:empty { display: none; }
    .stop { display: inline-flex; align-items: center; gap: 7px; padding: 8px 14px; font-size: 13px; }
    .stop::before { content: ""; width: 10px; height: 10px; border-radius: 2.5px; background: currentColor; }

    .capsule { top: 14px; gap: 10px; padding: 6px 18px 6px 6px; background: ${rgba(C.darkRgb, .86)}; border-color: ${rgba(C.whiteRgb, .14)}; }
    .capsule .tile { width: 30px; height: 30px; border-radius: 50%; flex: none; display: inline-flex; align-items: center; justify-content: center; background: ${rgba(C.glowRgb, .16)}; color: ${C.glowSoft}; }
    .capsule b { color: ${C.white}; font-weight: 650; }
    .capsule span.t { color: ${rgba(C.whiteRgb, .78)}; }
    .capsule .bar { width: 72px; height: 4px; border-radius: 999px; background: ${rgba(C.whiteRgb, .18)}; overflow: hidden; flex: none; margin-left: 4px; }
    .capsule .bar i { display: block; height: 100%; width: 0; border-radius: inherit; background: ${C.glow}; transition: width .4s; }
    .capsule .bar.busy i { width: 40%; animation: busy 1.2s ease-in-out infinite; }
    @keyframes busy { 0% { transform: translateX(-100%); } 100% { transform: translateX(260%); } }

    .confirm { border: 1px solid ${C.warmLine}; border-radius: 20px; padding: 16px; background: ${C.warmBg}; display: flex; flex-direction: column; gap: 10px; }
    .confirm .ctop { display: flex; gap: 12px; align-items: center; }
    .confirm .cring { position: relative; width: 40px; height: 40px; flex: none; }
    .confirm .cring svg { position: static; width: 40px; height: 40px; transform: rotate(-90deg); }
    .confirm .cring .tr { fill: none; stroke: ${rgba(C.warnRgb, .18)}; stroke-width: 4; }
    .confirm .cring .br { fill: none; stroke: ${C.warn}; stroke-width: 4; stroke-linecap: round; transition: stroke-dashoffset .25s linear; }
    .confirm .cring b { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font: 650 13px/1 "Mokal Geist Mono", ui-monospace, Consolas, monospace; color: ${C.warnInk}; }
    .confirm .title { font-weight: 650; color: ${C.text}; font-size: 15px; }
    .confirm .lead { color: ${C.warmInk}; font-size: 13px; } .confirm .what { display: inline; color: ${C.text}; font-weight: 650; margin: 0; }
    .confirm .why { color: ${C.warmInk2}; margin: 0; font-size: 12.5px; }
    .confirm .why:empty { display: none; }
    .confirm .row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    .confirm .row button { height: 40px; border-radius: 12px; font-size: 13.5px; }
    .yes { background: ${C.warn}; color: ${C.white}; }
    .no { background: ${C.warnBg}; color: ${C.warnInk}; border: 1px solid ${rgba(C.warnRgb, .3)}; }
    .confirm.hold .row { grid-template-columns: minmax(0, 2.6fr) minmax(0, 1fr); }
    .yes.hold { background: linear-gradient(90deg, ${C.warnInk} calc(var(--p, 0) * 100%), ${C.warn} 0); min-width: 0; }
    .confirm .count { margin: 0; color: ${C.warmInk3}; font-size: 11.5px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .confirm .holdhint, .confirm .hint { margin: 0; }
    /* The "hidden by the page" and "hold 1 s" messages sit on the countdown line
       without growing the card: a growing card moves, Chrome then judges what moves
       "not visible"; the hint came back and the card moved again (yo-yo). */
    .confirm { position: relative; }
    .confirm .holdhint, .confirm .hint, .stepcard .hint { position: absolute; left: 12px; right: 12px; bottom: 8px; margin: 0; padding: 4px 10px; border-radius: 10px; font-size: 12px; font-weight: 600; line-height: 1.35; }
    .confirm .holdhint { background: ${C.warnBg}; color: ${C.warnInk}; }
    .confirm .hint, .stepcard .hint { background: ${C.dangerBg}; color: ${C.danger}; }
    /* Preview before writing (fill): the field → value list, "Write all". */
    .confirm.apercu { background: ${C.white}; border-color: ${rgba(C.shadowRgb, .10)}; }
    .confirm.apercu .cring { display: none; }
    .confirm .eye { display: none; width: 34px; height: 34px; border-radius: 10px; flex: none; align-items: center; justify-content: center; background: ${rgba(C.accentRgb, .10)}; color: ${ACCENT}; }
    .confirm.apercu .eye { display: inline-flex; }
    .confirm.apercu .eye svg { position: static; width: 17px; height: 17px; }
    .confirm.apercu .lead { color: ${C.faint}; font-size: 11.5px; }
    .confirm .champs { margin: 0; gap: 0; }
    .confirm .champs li { display: grid; grid-template-columns: 18px 88px minmax(0, 1fr); align-items: center; gap: 10px; padding: 8px 2px; border-bottom: 1px solid ${rgba(C.shadowRgb, .07)}; }
    .confirm .champs li:last-child { border-bottom: 0; }
    .confirm .champs li::before { content: ""; width: 16px; height: 16px; border-radius: 4px; background: ${ACCENT} url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M4 8.5l2.5 2.5L12 5.5' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center/14px no-repeat; }
    .confirm .champs b { color: ${C.faint}; font-weight: 450; font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .confirm .champs span { font-size: 13px; }
    .confirm.apercu .yes { background: ${ACCENT}; }
    .confirm.apercu .no { background: ${C.surface2}; color: ${ACCENT}; border: 0; }

    /* Step-by-step card: anchored to the element, with its pointer. */
    .stepcard { position: fixed; pointer-events: auto; width: 340px; border: 1px solid ${rgba(C.whiteRgb, .95)}; border-radius: 22px; padding: 16px 18px; background: ${C.surface}; color: ${C.text}; }
    .stepcard .shead { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
    .stepcard .shead .logo { width: 22px; height: 22px; border-radius: 6px; }
    .stepcard .shead .logo svg { width: 13px; height: 13px; }
    .stepcard .title { flex: 1; font-weight: 600; color: ${C.muted}; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; }
    .stepcard .num { font: 650 12px/1 "Mokal Geist Mono", ui-monospace, Consolas, monospace; color: ${C.text}; letter-spacing: .1em; }
    .stepcard .what { font-weight: 650; font-size: 17px; line-height: 1.3; margin: 0 0 14px; }
    .stepcard .row { display: flex; gap: 8px; align-items: center; justify-content: flex-end; }
    .stepcard .dots { display: flex; gap: 5px; margin-right: auto; }
    .stepcard .auto { margin: -8px 0 12px; font-size: 12px; color: ${C.faint}; }
    .stepcard .auto.ok { color: ${C.ok}; font-weight: 600; font-size: 13px; }
    .stepcard.fait { box-shadow: inset 0 0 0 2px ${rgba(C.okRgb, .5)}; }
    .stepcard .dots i { width: 16px; height: 4px; border-radius: 999px; background: ${rgba(C.accentRgb, .22)}; }
    .stepcard .dots i.on { width: 28px; background: ${ACCENT}; }
    /* Lot 6: the card restyled like the panel (white, 12 px corners, fine line, soft shadow). */
    .stepcard { border-radius: 12px; border: 1px solid ${C.line}; background: ${C.white}; padding: 14px 16px;
      box-shadow: 0 1px 2px ${rgba(C.shadowRgb, .18)}, 0 6px 20px ${rgba(C.shadowRgb, .12)}; }
    .stepcard .what { font-size: 15px; font-weight: 600; margin: 0 0 12px; }
    .stepcard .title { color: ${ACCENT}; }
    .stepcard button { height: 38px; padding: 0 16px; border-radius: 12px; font-size: 13px; }
    .prev { background: ${C.line}; color: ${C.ink2}; } .next { background: ${ACCENT}; color: ${C.white}; }
    .stepcard .tip { position: absolute; width: 14px; height: 14px; background: ${C.surface}; transform: rotate(45deg); border: 1px solid ${rgba(C.whiteRgb, .95)}; }

    /* Visual audit (Dec 17, 2026): nothing overflows, nothing overlaps, even at 380 px. */
    .capsule { max-width: calc(100vw - 24px); }
    .capsule b { white-space: nowrap; flex: none; }
    .capsule span.t { flex: 1 1 auto; min-width: 0; }
    @media (max-width: 480px) { .capsule .bar { width: 40px; } }
    .stepcard { width: min(340px, calc(100vw - 24px)); }
    .stepcard button { white-space: nowrap; flex: none; }
    .stepcard .dots { flex: 1 1 auto; min-width: 0; overflow: hidden; }
    .stepcard .dots i { flex: 0 1 16px; min-width: 3px; }
    .stepcard .dots i.on { flex: 0 1 28px; min-width: 8px; }
    .confirm .champs b { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; line-height: 1.3; }
    .confirm .row button { white-space: normal; line-height: 1.2; height: auto; min-height: 40px; padding: 6px 10px; }
    .undo { max-width: calc(100vw - 24px); box-sizing: border-box; }
    .undo button { white-space: nowrap; flex: none; }
    .toast { box-sizing: border-box; }

    /* Markers: "personal field" placed inside the field, as in the mockup. */
    .m.secret { border: 1px solid ${rgba(C.shadowRgb, .12)}; background: ${rgba(C.surfaceRgb, .94)}; backdrop-filter: none; border-radius: 8px; }
    .m.secret i { display: inline-flex; align-items: center; gap: 7px; left: 3px; background: ${rgba(C.surfaceRgb, .97)}; color: ${C.muted}; padding: 3px 9px 3px 7px; border-radius: 6px; font-weight: 450; font-size: 12px; }
    .m.secret i::before { content: ""; width: 12px; height: 12px; flex: none; background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%233E5262' stroke-width='2.2' stroke-linecap='round'%3E%3Crect x='5' y='11' width='14' height='10' rx='2'/%3E%3Cpath d='M8 11V8a4 4 0 0 1 8 0v3'/%3E%3C/svg%3E") center/contain no-repeat; }
    .typing { border: 1px solid ${C.white}; color: ${ACCENT}; font-size: 12px; padding: 5px 12px; box-shadow: 0 6px 18px ${rgba(C.shadowRgb, .14)}; }

    .preview { border-radius: 9px; background: ${rgba(C.surfaceRgb, .97)}; padding: 0 66px 0 10px; }
    .preview span { overflow: hidden; text-overflow: ellipsis; }
    .preview i { right: 6px; font: 500 10.5px/1.8 "Mokal Geist", system-ui, sans-serif; text-transform: none; letter-spacing: 0; padding: 0 8px; background: ${rgba(C.accentRgb, .12)}; color: ${ACCENT}; }

    .undo { left: 50%; bottom: 24px; transform: translateX(-50%); gap: 12px; padding: 7px 8px 7px 12px; border-radius: 16px; background: rgb(48,62,72); border: 1px solid ${rgba(C.whiteRgb, .12)}; color: ${C.white}; font-weight: 450; }
    .undo .ok { width: 22px; height: 22px; border-radius: 50%; background: ${C.teal}; display: inline-flex; align-items: center; justify-content: center; flex: none; }
    .undo .ok::before { content: ""; width: 8px; height: 4.5px; margin-top: -2px; border-left: 2px solid ${C.okInk}; border-bottom: 2px solid ${C.okInk}; transform: rotate(-45deg); }
    .undo b { font-weight: 650; }
    .undo button { background: ${rgba(C.glowRgb, .16)}; color: ${C.glowSoft}; padding: 8px 12px; border-radius: 10px; }
    .undo .x { background: none; color: ${rgba(C.whiteRgb, .7)}; padding: 4px 8px; font-size: 15px; }

    .cite { background: ${rgba(C.glowSoftRgb, .62)}; border-bottom: 2px solid ${ACCENT}; border-radius: 4px; }
    .cite i { background: ${ACCENT}; }
    .cite.pulse { animation: pulsec .9s ease-out 2; }
    @keyframes pulsec { 50% { background: ${rgba(C.glowRgb, .85)}; } }
    .kept { position: fixed; width: 300px; padding: 14px 16px; border-radius: 18px; background: ${rgba(C.surfaceRgb, .94)}; border: 1px solid ${C.white}; box-shadow: 0 16px 40px ${rgba(C.shadowRgb, .16)}; backdrop-filter: blur(18px); transition: opacity .4s; }
    .kept .h { display: flex; align-items: center; gap: 6px; color: ${ACCENT}; font-size: 10.5px; font-weight: 650; letter-spacing: .08em; text-transform: uppercase; }
    .kept .q { margin: 8px 0; color: ${C.text}; font-size: 13px; line-height: 1.45; }
    .kept .f { color: ${C.faint}; font: 11px "Mokal Geist Mono", ui-monospace, Consolas, monospace; }

    .bubble { border: 1px solid ${C.warmLine}; border-radius: 16px; padding: 12px 16px; background: ${C.warmBg}; color: ${C.warmInk}; box-shadow: 0 12px 30px ${rgba(C.warnRgb, .14)}; }
    .bubble .bi svg { position: static; width: 15px; height: 15px; } .bubble .bi { color: ${C.warn}; padding-top: 1px; }
    .bubble b { margin-bottom: 3px; }
    .linkmark { position: fixed; border: 2px dashed ${C.warmMid}; border-radius: 10px; transition: opacity .4s; }
    .toast { padding: 14px 16px; gap: 12px; border-radius: 20px; background: ${rgba(C.surfaceRgb, .94)}; }
    .toast .ico { width: 40px; height: 40px; border-radius: 12px; }
    .toast .ico svg { position: static; width: 20px; height: 20px; }
    .toast .t { font-size: 14.5px; font-weight: 600; } .toast .d { font-size: 12.5px; }
    .toast.danger { background: ${rgba(C.dangerBgRgb, .95)}; }
    .toast.danger .ico { background: ${C.dangerBright}; }
    .toast.danger .d { color: ${C.dangerInk}; }
    .toast .quote { margin: 8px 0; padding: 10px 12px; border-radius: 12px; }
    .hidden-mark i { display: inline-flex; align-items: center; gap: 5px; padding: 3px 10px; }
    .hidden-mark i::before { content: ""; width: 11px; height: 11px; background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='2.4' stroke-linejoin='round'%3E%3Cpath d='M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z'/%3E%3C/svg%3E") center/contain no-repeat; }
    .tablecard { position: fixed; right: 16px; top: 96px; width: min(400px, calc(100vw - 32px)); padding: 16px; border-radius: 22px; background: ${rgba(C.surfaceRgb, .95)}; border: 1px solid ${C.white}; box-shadow: 0 16px 40px ${rgba(C.shadowRgb, .14)}; transition: opacity .4s; }
    .tablecard .th { display: flex; gap: 12px; align-items: center; margin-bottom: 10px; }
    .tablecard .ti { width: 36px; height: 36px; border-radius: 11px; display: inline-flex; align-items: center; justify-content: center; background: ${rgba(C.accentRgb, .10)}; color: ${ACCENT}; flex: none; }
    .tablecard .ti svg { position: static; width: 18px; height: 18px; }
    .tablecard .tt { font-weight: 600; font-size: 15px; color: ${C.text}; } .tablecard .ts { color: ${C.faint}; font-size: 11.5px; }
    .tablecard table { width: 100%; border-collapse: collapse; font-size: 12.5px; color: ${C.text}; }
    .tablecard th { text-align: left; font-size: 10.5px; letter-spacing: .06em; text-transform: uppercase; color: ${C.faint}; font-weight: 600; padding: 6px 8px; }
    .tablecard td { padding: 8px; border-top: 1px solid ${rgba(C.shadowRgb, .07)}; max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tablecard .tf { margin-top: 8px; color: ${C.faint}; font-size: 11.5px; }

    .subs { text-align: left; padding: 14px 22px 16px; border-radius: 20px; background: ${rgba(C.darkRgb, .93)}; max-width: min(640px, calc(100vw - 440px)); }
    .subs .who { display: flex; align-items: center; gap: 7px; font-size: 10.5px; }
    .subs .who::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: ${C.glow}; }
    .subs .w { font-size: 18px; font-weight: 650; line-height: 1.4; }
    .subs.lift { bottom: 92px; }

    /* --- Dec 20 2026: as in captures/maquette-barre-flottante.html ------------------- */
    /* Sweep while Mokal reads the page: a light blue band, no grid, no numbers. */
    .scan { height: 120px; top: -120px; background: linear-gradient(180deg, transparent, ${rgba(C.accentRgb, .08)}, transparent); animation: scan 1.4s ease-in-out forwards; }
    /* Spotlight of a Guide step: the page dimmed a little, a blue ring that pulses. */
    .spot { border-radius: 8px; box-shadow: 0 0 0 4px ${rgba(C.accentRgb, .35)}, 0 0 0 9999px ${rgba(C.shadowRgb, .18)}; animation: spotin .3s ease; }
    .spot::after { content: ""; position: absolute; inset: -4px; border-radius: 10px; border: 2px solid ${ACCENT}; animation: spotring 1.4s ease-out infinite; }
    @keyframes spotin { from { opacity: 0; } }
    @keyframes spotring { from { opacity: 1; transform: scale(1); } to { opacity: 0; transform: scale(1.25); } }
    .dotsx { display: inline-flex; gap: 3px; margin-left: 4px; vertical-align: middle; }
    .dotsx i { width: 4px; height: 4px; border-radius: 50%; background: ${ACCENT}; animation: dotx 1s infinite ease-in-out; }
    .dotsx i:nth-child(2) { animation-delay: .15s; } .dotsx i:nth-child(3) { animation-delay: .3s; }
    @keyframes dotx { 0%, 80%, 100% { transform: scale(.5); opacity: .4; } 40% { transform: scale(1); opacity: 1; } }
    .ico { width: 18px; height: 18px; border-radius: 50%; flex: none; display: inline-grid; place-items: center; font: 500 10px/1 "Mokal Geist", system-ui, sans-serif; color: ${C.white}; background: ${GRAD}; }
    /* Guide step card: 260 px, white, its pointer, "Step n of N" and the progress marks. */
    .stepcard { width: min(260px, calc(100vw - 24px)); padding: 12px 14px; border-radius: 16px; border: 0; background: ${C.white}; color: ${C.text}; box-shadow: none; animation: cardin .3s cubic-bezier(.2,0,0,1); }
    @keyframes cardin { from { opacity: 0; transform: translateX(24px) scale(.96); } }
    .stepcard .shead { display: flex; align-items: center; gap: 8px; margin: 0; }
    .stepcard .title { flex: 1; min-width: 0; font-size: 11.5px; font-weight: 500; color: ${C.muted}; letter-spacing: 0; text-transform: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .stepcard .prog { display: flex; gap: 4px; margin-left: auto; flex: none; }
    .stepcard .prog i { width: 16px; height: 4px; border-radius: 2px; background: ${C.line}; }
    .stepcard .prog i.on { background: ${ACCENT}; }
    .stepcard .what { font-size: 14px; font-weight: 400; line-height: 1.45; margin: 6px 0 4px; }
    .stepcard .auto { margin: 0; font-size: 12px; color: ${C.faint}; display: flex; align-items: center; }
    .stepcard .auto.ok { color: ${C.ok}; font-weight: 500; font-size: 12px; }
    .stepcard .lost { margin: 0 0 4px; font-size: 12px; }
    .stepcard .row { margin-top: 8px; justify-content: flex-start; }
    .stepcard .row:has(.next[hidden]) { display: none; }
    .stepcard button.next { height: auto; padding: 5px 12px; border-radius: 16px; font-size: 12px; font-weight: 500; background: ${ACCENT}; color: ${C.white}; }
    .stepcard .tip { width: 14px; height: 14px; background: ${C.white}; border: 0; border-radius: 3px; }
    .stepcard.fait { box-shadow: inset 0 0 0 2px ${rgba(C.okRgb, .5)}; }
    /* Confirmation: like the mockup's alert bubble (warm background, orange "!" icon, a blue
       main button). Opaque and without shadow: Chrome must judge it visible. */
    .confirm { width: min(300px, calc(100vw - 28px)); padding: 10px 12px; gap: 0; border: 0; border-radius: 16px; background: ${C.warmBg}; }
    .confirm .ctop { display: flex; align-items: center; gap: 6px; }
    .confirm .cring { display: none; }
    .confirm .ico { background: ${C.orange}; }
    .confirm .title { font-size: 11.5px; font-weight: 500; color: ${C.muted}; }
    .confirm .lead { margin-top: 2px; color: ${C.text}; font-size: 13px; line-height: 1.45; }
    .confirm .lead .what { font-weight: 600; }
    .confirm .why { margin-top: 2px; color: ${C.muted}; font-size: 12.5px; }
    .confirm .champs { margin-top: 4px; }
    .confirm .row { display: flex; gap: 6px; align-items: center; margin-top: 8px; }
    .confirm .row button { height: auto; min-height: 0; padding: 5px 12px; border-radius: 16px; font-size: 12px; font-weight: 500; line-height: 1.35; }
    .confirm .yes, .confirm.apercu .yes { background: ${ACCENT}; color: ${C.white}; }
    .confirm .no, .confirm.apercu .no { background: transparent; color: ${ACCENT}; border: 0; }
    .confirm .yes.hold { background: linear-gradient(90deg, ${C.accentH} calc(var(--p, 0) * 100%), ${ACCENT} 0); }
    /* The count line keeps room for the help that appears over it (never over the buttons). */
    .confirm .count { margin: 4px 0 0; min-height: 30px; display: flex; align-items: center; color: ${C.faint}; font-size: 11px; }
    .confirm.apercu { background: ${C.white}; }
    .confirm.apercu .ico:not(.eye) { display: none; }
    .confirm .eye { width: 18px; height: 18px; border-radius: 50%; }
    .confirm.apercu .eye svg { width: 11px; height: 11px; }
    .pshadow, .pshadow.warm { border-radius: 16px; box-shadow: 0 2px 8px ${rgba(C.shadowRgb, .14)}; }
    /* Capsule ("I'm reading the page", Guide step…): a light chip like the mockup's step bubbles. */
    .capsule { padding: 6px 14px 6px 6px; gap: 8px; border: 0; border-radius: 999px; background: ${rgba(C.whiteRgb, .92)}; backdrop-filter: blur(10px) saturate(1.2);
      box-shadow: 0 2px 8px ${rgba(C.shadowRgb, .14)}; color: ${C.muted}; font-size: 12.5px; }
    .capsule .tile { width: 22px; height: 22px; background: ${GRAD}; color: ${C.white}; }
    .capsule .tile svg { width: 12px; height: 12px; }
    .capsule b { color: ${C.text}; font-weight: 500; }
    .capsule span.t { color: ${C.muted}; }
    .capsule .bar { width: 56px; height: 2px; background: ${rgba(C.accentRgb, .12)}; }
    .capsule .bar i { background: ${C.glowSoft}; }
    /* Status pill while a task runs and the bar is closed: the round logo, what Mokal does, Stop. */
    .status .logo { width: 28px; height: 28px; background: ${GRAD}; color: ${C.white}; animation: blink 1s infinite; }
    .logo-mark { width: 64%; height: 64%; display: block; }
    .status .stop { border-radius: 999px; padding: 6px 12px; font-weight: 500; }
    @media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } .subs .w { opacity: 1; } .scan { display: none; } }
  `;

  let host = null;
  let root = null;
  let svg = null;
  let labels = null;
  let pills = null;
  let fx = null;
  let acts = null;
  let hidden = false;
  let reattach = 0;
  const shapes = []; // { id, kind, ref, label, born, g, labelNode, key }
  let nextId = 0;
  let raf = 0;

  const send = (m) => chrome.runtime.sendMessage(m).catch(() => {});

  // Geist, under a separate name so as never to touch a page font.
  // The bytes come from the worker; meanwhile (or on failure), system font.
  let fontsAsked = false;
  function loadFonts() {
    if (fontsAsked || !document.fonts) return;
    fontsAsked = true;
    chrome.runtime.sendMessage({ type: 'font.get' }).then((r) => {
      if (!r?.ok) return;
      const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      for (const [family, b64] of [['Mokal Geist', r.sans], ['Mokal Geist Mono', r.mono]]) {
        const f = new FontFace(family, bytes(b64), { weight: '100 900' });
        document.fonts.add(f);
        f.load().catch(() => {});
      }
    }).catch(() => {});
  }

  const annotated = () => (globalThis.__mokalAnnotations?.count() ?? 0) > 0;
  function ensure() {
    if (host?.isConnected) return;
    loadFonts();
    if (!host) {
      host = document.createElement('mokal-calque');
      host.setAttribute('style', [
        'all:initial', 'position:fixed', 'inset:0', 'width:100vw', 'height:100vh', 'margin:0', 'padding:0',
        'border:0', 'background:transparent', 'overflow:visible', 'z-index:2147483647', 'pointer-events:none', 'display:block',
      ].map((d) => `${d}!important`).join(';'));
      host.setAttribute('popover', 'manual');
      root = host.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = CSS;
      svg = document.createElementNS(NS, 'svg');
      labels = document.createElement('div');
      pills = document.createElement('div');
      pills.className = 'pills';
      fx = document.createElement('div');
      fx.className = 'fx';
      acts = document.createElement('div'); // buttons placed near a field (Annuler), above everything
      // Paint order: shapes, effects, labels, THEN pills. Nothing
      // decorative ever goes over a clickable pill.
      root.append(style, svg, fx, labels, pills, acts);
      new ResizeObserver(() => placeUndo()).observe(pills);
      globalThis.__mokalOverlayHost = host;
      // A page that removes the host sees it come back (within reasonable limits).
      new MutationObserver(() => {
        if (!host.isConnected && (shapes.length || annotated() || pills.childElementCount || fx.childElementCount || acts.childElementCount) && reattach++ < 20) mount();
      }).observe(document.documentElement, { childList: true });
    }
    mount();
  }
  function mount() {
    document.documentElement.appendChild(host);
    raise();
  }
  // Top layer: above the page's windows opened before us.
  function raise() {
    try {
      if (host.matches(':popover-open')) host.hidePopover();
      host.showPopover();
    } catch { /* host without popover: z-index only */ }
  }

  const el = (tag, attrs, parent) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    parent?.appendChild(n);
    return n;
  };

  // --- Shapes ------------------------------------------------------------

  function render(s, b) {
    const vp = { w: innerWidth, h: innerHeight };
    const L = S.layout(s.kind, [b.x, b.y, b.width, b.height], vp, s.label);
    s.layout = L;
    s.g.replaceChildren();
    s.g.style.display = '';
    if (L.box) {
      const a = { x: L.box.x, y: L.box.y, width: L.box.w, height: L.box.h, rx: 6 };
      el('rect', { ...a, class: 'halo' }, s.g);
      s.main = el('rect', { ...a, class: 'mark fill' }, s.g);
    } else if (L.ellipse) {
      const a = { cx: L.ellipse.cx, cy: L.ellipse.cy, rx: L.ellipse.rx, ry: L.ellipse.ry };
      el('ellipse', { ...a, class: 'halo' }, s.g);
      s.main = el('ellipse', { ...a, class: 'mark' }, s.g);
    } else if (L.dot) {
      el('circle', { cx: L.dot.x, cy: L.dot.y, r: L.dot.r, class: 'ring' }, s.g);
      s.main = el('circle', { cx: L.dot.x, cy: L.dot.y, r: L.dot.r, class: 'dot' }, s.g);
    } else if (L.arrow) {
      const { x1, y1, x2, y2 } = L.arrow;
      const ang = Math.atan2(y2 - y1, x2 - x1);
      const hx = x2 - 14 * Math.cos(ang);
      const hy = y2 - 14 * Math.sin(ang);
      el('line', { x1, y1, x2: hx, y2: hy, class: 'halo' }, s.g);
      el('line', { x1, y1, x2: hx, y2: hy, class: 'mark' }, s.g);
      const p = (a, r) => `${x2 - r * Math.cos(ang + a)},${y2 - r * Math.sin(ang + a)}`;
      s.main = el('polygon', { points: `${x2},${y2} ${p(0.5, 16)} ${p(-0.5, 16)}`, class: 'head' }, s.g);
    }
    if (s.spot) {
      const r = { x: b.x - 8, y: b.y - 8, w: b.width + 16, h: b.height + 16 };
      Object.assign(s.spot.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px`, display: '' });
    }
    if (L.label) {
      if (!s.labelNode) {
        s.labelNode = document.createElement('div');
        s.labelNode.className = 'label';
        labels.appendChild(s.labelNode);
      }
      Object.assign(s.labelNode.style, { left: `${L.label.x}px`, top: `${L.label.y}px`, width: `${L.label.w}px`, display: '' });
      s.labelNode.textContent = L.label.text;
    }
  }

  function remove(s) {
    s.g.remove();
    s.labelNode?.remove();
    s.spot?.remove();
    shapes.splice(shapes.indexOf(s), 1);
  }

  function tick() {
    raf = 0;
    const now = performance.now();
    for (const s of [...shapes]) {
      const target = s.ref.deref();
      const age = now - s.born;
      const life = s.sticky ? Infinity : LIFE_MS;
      if (!target?.isConnected || age > life + FADE_MS) { remove(s); continue; }
      if (age > life && !s.fading) {
        s.fading = true;
        s.g.classList.add('fading');
        s.labelNode?.classList.add('fading');
        s.spot?.classList.add('fade-out');
      }
      const b = target.getBoundingClientRect();
      const key = `${b.x},${b.y},${b.width},${b.height},${innerWidth},${innerHeight}`;
      if (key === s.key) continue;
      s.key = key;
      if (!b.width || !b.height || !target.checkVisibility()) {
        s.g.style.display = 'none';
        if (s.labelNode) s.labelNode.style.display = 'none';
        if (s.spot) s.spot.style.display = 'none';
        continue;
      }
      render(s, b);
    }
    if (shapes.length) raf = requestAnimationFrame(tick);
  }

  function draw(kind, target, label = '', opts = {}) {
    ensure();
    let b = target.getBoundingClientRect();
    if (b.bottom < 0 || b.top > innerHeight || b.right < 0 || b.left > innerWidth) {
      target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      b = target.getBoundingClientRect();
    }
    if (!b.width || !b.height || !target.checkVisibility()) {
      return { ok: false, code: 'element_invisible', message: T('page.shapeInvisible') };
    }
    while (shapes.length >= MAX) remove(shapes[0]);
    const s = { id: ++nextId, kind, ref: new WeakRef(target), label, born: performance.now(), g: el('g', {}, svg), sticky: !!opts.sticky };
    // Spotlight (Guide): only one at a time, around the last shape that asks for it.
    if (opts.spot) {
      for (const o of shapes) { o.spot?.remove(); o.spot = null; }
      s.spot = document.createElement('div');
      s.spot.className = 'spot';
      fx.prepend(s.spot);
    }
    s.key = `${b.x},${b.y},${b.width},${b.height},${innerWidth},${innerHeight}`;
    render(s, b);
    shapes.push(s);
    if (!raf) raf = requestAnimationFrame(tick);
    return { ok: true, id: s.id, formes: shapes.length };
  }

  function clear() {
    unwatch();
    step(null);
    for (const s of [...shapes]) remove(s);
    fx?.replaceChildren();
    acts?.replaceChildren();
    anchors.length = 0;
    cites.length = 0;
    capsuleNode = null;
    toastBox = null;
    return { ok: true };
  }

  // What is actually drawn, measured in the overlay's DOM (tests).
  const box = (n) => {
    if (!n) return null;
    const r = n.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  };
  function geometry() {
    return shapes.map((s) => {
      const t = s.ref.deref()?.getBoundingClientRect();
      return {
        id: s.id,
        kind: s.kind,
        element: t && { x: t.x, y: t.y, w: t.width, h: t.height },
        drawn: box(s.main),
        label: box(s.labelNode),
        layout: s.layout,
        visible: s.g.style.display !== 'none',
        spot: s.spot ? box(s.spot) : null,
        vp: { w: innerWidth, h: innerHeight },
      };
    });
  }

  let barHidden = false;
  // Image capture: the overlay disappears for the duration of the shot (two frames
  // displayed without it), then comes back.
  // annotations: this image must show Mokal's annotations (page-annotations.js), and nothing else of
  // the overlay: the brain checks what it has just drawn.
  async function hide({ bar: withBar = false, annotations = false } = {}) {
    // film: the floating bar (pill, bubbles) goes too, or its animation would read as
    // changes of the page. Plain pictures keep it (hiding it there delays the stream's
    // first image on a page that does not move).
    const bar = withBar ? globalThis.__mokalBarHost : null;
    // Plain pictures: the bar stays, but its animations (breathing pill, ring, dots) hold still,
    // or two images of a page that does not move would never match (QA name-wait E1).
    if (!withBar) globalThis.__mokalBar?.still?.(true);
    const barShown = !!bar?.isConnected && getComputedStyle(bar).display !== 'none';
    if (barShown) { bar.style.setProperty('visibility', 'hidden', 'important'); barHidden = true; }
    if (!host?.isConnected && !barShown) return { had: false };
    const had = barShown || (!!host?.isConnected && (shapes.length > 0 || annotated() || pills.childElementCount > 0 || fx.childElementCount > 0 || acts.childElementCount > 0));
    hidden = true;
    globalThis.__mokalAnnotations?.keep(annotations);
    host?.style.setProperty('visibility', 'hidden', 'important');
    if (!had) return { had };
    // Hidden tab (lot 2): no frame will come, the page is not painted on screen; the
    // capture stream paints it itself, already without the overlay.
    if (document.visibilityState !== 'visible') return { had, at: Date.now() };
    // at: the next frame is the first one without the overlay (wall clock, like the worker).
    let at = 0;
    await new Promise((r) => requestAnimationFrame(() => { at = Date.now(); requestAnimationFrame(r); }));
    return { had, at };
  }
  function show() {
    hidden = false;
    globalThis.__mokalAnnotations?.keep(false);
    host?.style.setProperty('visibility', 'visible', 'important');
    if (barHidden) { globalThis.__mokalBarHost?.style.removeProperty('visibility'); barHidden = false; }
    globalThis.__mokalBar?.still?.(false);
    return { ok: true };
  }

  // --- Pills -------------------------------------------------------------

  let statusNode = null;
  function status(model) {
    if (!model) {
      statusNode?.remove();
      statusNode = null;
      capsule(null);
      // End of task: the spotlight goes (Guide shapes stay for their few seconds).
      for (const o of shapes) { o.spot?.remove(); o.spot = null; }
      return { ok: true };
    }
    ensure();
    if (!statusNode) {
      statusNode = document.createElement('div');
      statusNode.className = 'pill status';
      const live = document.createElement('span');
      live.className = 'logo';
      live.setAttribute('aria-hidden', 'true'); // the logo: the pill reads Mokal, Stop
      live.innerHTML = LOGO_MARK;
      const who = document.createElement('span');
      who.className = 'who';
      const line = document.createElement('span');
      line.className = 'line';
      const stop = document.createElement('button');
      stop.className = 'stop';
      stop.textContent = T('page.stop');
      stop.addEventListener('click', (e) => { if (e.isTrusted) send({ type: 'stop', via: 'pastille' }); });
      statusNode.append(live, who, line, stop);
      pills.appendChild(statusNode);
    }
    const who = statusNode.children[1];
    who.replaceChildren(Object.assign(document.createElement('b'), { textContent: 'Mokal' }), ...(model.mode ? [Object.assign(document.createElement('span'), { textContent: ` · ${model.mode}` })] : []));
    statusNode.classList.toggle('compact', !!model.compact);
    statusNode.children[2].textContent = model.line ? ` · ${model.line}` : '';
    statusNode.children[2].title = model.line ?? '';
    shadowOf(statusNode);
    quiet();
    return { ok: true };
  }
  // Dec 19 2026: while the floating bar is open on this tab, it has the task (its own Stop):
  // the status pill steps aside, so only one Mokal shows. Confirmations stay.
  function quiet() {
    const hide = !!globalThis.__mokalBar?.covers?.();
    if (statusNode) {
      statusNode.hidden = hide;
      const d = shadows.get(statusNode);
      if (d) d.hidden = hide;
    }
    return { ok: true, hidden: hide };
  }

  let confirmNode = null;
  let confirmState = null; // { id, deadline, remainingMs, held, shownAt, visible, ticker, io }
  function confirm(model) {
    if (!model) {
      if (confirmState) { clearInterval(confirmState.ticker); confirmState.io?.disconnect(); cancelAnimationFrame(confirmState.hraf); confirmState.h0 = 0; }
      confirmNode?.remove();
      confirmNode = null;
      confirmState = null;
      return { ok: true };
    }
    ensure();
    if (confirmState?.id !== model.id) {
      confirm(null);
      confirmNode = document.createElement('div');
      confirmNode.className = 'pill confirm';
      confirmNode.innerHTML = '<div class="ctop"><span class="cring"><svg viewBox="0 0 40 40"><circle class="tr" cx="20" cy="20" r="17"/><circle class="br" cx="20" cy="20" r="17" pathLength="100" stroke-dasharray="100" stroke-dashoffset="0"/></svg><b></b></span>'
        + `<span class="ico">!</span><span class="eye ico">${ICON.eye}</span><div class="title">${TH('page.confirmBefore')}</div></div>`
        + `<div class="lead"><span class="pre">${TH('page.confirmPre')}</span><span class="what"></span><span class="sub" hidden>${TH('page.confirmNothingWritten')}</span></div>`
        + '<div class="why"></div><ul class="champs" hidden></ul>'
        + `<div class="row"><button class="yes" disabled>${TH('page.confirmYes')}</button><button class="no" disabled>${TH('page.confirmNo')}</button></div>`
        + '<div class="count"></div>'
        + `<div class="holdhint" hidden>${TH('page.confirmHoldHint')}</div>`
        + `<div class="hint" hidden>${TH('page.confirmHidden')}</div>`;
      const st = { id: model.id, shownAt: performance.now(), visible: false, hold: !!model.hold, h0: 0, hraf: 0, htimer: 0 };
      const yesB = confirmNode.querySelector('.yes');
      const answer = (yes) => (e) => {
        if (!e.isTrusted || !armed()) return;
        // Committing action: a simple click is not enough, you have to hold.
        if (yes && st.hold) { confirmNode.querySelector('.holdhint').hidden = false; return; }
        send({ type: 'confirm', confirmId: st.id, yes });
      };
      // Hold to send: real gestures only, pill armed from start to finish.
      // The animation is for display only: Chrome can freeze it (tab deemed hidden),
      // so the end of the hold is also checked by a timer.
      const stopHold = () => { cancelAnimationFrame(st.hraf); clearTimeout(st.htimer); st.h0 = 0; yesB.style.setProperty('--p', '0'); };
      const startHold = () => {
        if (st.h0 || !armed()) return;
        st.h0 = performance.now();
        const tick = () => {
          if (!st.h0) return false;
          if (!armed()) { stopHold(); return false; }
          const p = Math.min(1, (performance.now() - st.h0) / HOLD_MS);
          yesB.style.setProperty('--p', String(p));
          if (p >= 1) { cancelAnimationFrame(st.hraf); clearTimeout(st.htimer); st.h0 = 0; send({ type: 'confirm', confirmId: st.id, yes: true }); return false; }
          return true;
        };
        const step = () => { if (tick()) st.hraf = requestAnimationFrame(step); };
        const check = () => { if (tick()) st.htimer = setTimeout(check, 50); };
        st.hraf = requestAnimationFrame(step);
        st.htimer = setTimeout(check, HOLD_MS);
      };
      // The button keeps the pointer during the press: if the card moves (a line that
      // appears, a neighbouring pill), only the release counts, not the position.
      yesB.addEventListener('pointerdown', (e) => {
        if (!e.isTrusted || e.button !== 0 || !st.hold) return;
        try { yesB.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
        startHold();
      });
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) yesB.addEventListener(t, () => { if (st.h0) { stopHold(); confirmNode.querySelector('.holdhint').hidden = false; } });
      yesB.addEventListener('keydown', (e) => {
        if (!st.hold || (e.key !== ' ' && e.key !== 'Enter')) return;
        e.preventDefault();
        if (e.isTrusted && !e.repeat) startHold();
      });
      yesB.addEventListener('keyup', (e) => {
        if (!st.hold || (e.key !== ' ' && e.key !== 'Enter')) return;
        e.preventDefault();
        if (st.h0) { stopHold(); confirmNode.querySelector('.holdhint').hidden = false; }
      });
      yesB.addEventListener('click', answer(true));
      confirmNode.querySelector('.no').addEventListener('click', answer(false));
      confirmNode.addEventListener('mouseenter', (e) => { if (e.isTrusted) send({ type: 'confirm.hold', confirmId: st.id, held: true }); });
      confirmNode.addEventListener('mouseleave', (e) => { if (e.isTrusted) send({ type: 'confirm.hold', confirmId: st.id, held: false }); });
      pills.prepend(confirmNode);
      try {
        st.io = new IntersectionObserver((entries) => {
          for (const en of entries) st.visible = en.isVisible === true;
          refresh();
        }, { trackVisibility: true, delay: 100 });
        st.io.observe(confirmNode);
      } catch { st.visible = false; }
      st.ticker = setInterval(refresh, 200);
      confirmState = st;
      raise(); // goes in front of what the page has opened since
    }
    Object.assign(confirmState, { deadline: model.deadline, remainingMs: model.remainingMs, held: model.held });
    confirmState.total = Math.max(confirmState.total ?? 0, model.remainingMs ?? 0, model.deadline ? model.deadline - Date.now() : 0);
    confirmNode.querySelector('.what').textContent = model.quoi;
    const champs = Array.isArray(model.champs) ? model.champs : [];
    confirmNode.classList.toggle('apercu', champs.length > 0);
    confirmNode.classList.toggle('hold', !!model.hold);
    confirmNode.querySelector('.title').textContent = champs.length ? T('page.previewTitle') : T('page.confirmBefore');
    confirmNode.querySelector('.pre').hidden = champs.length > 0;
    confirmNode.querySelector('.what').hidden = champs.length > 0;
    confirmNode.querySelector('.sub').hidden = !champs.length;
    confirmNode.querySelector('.why').textContent = champs.length ? '' : model.raison ?? '';
    const ul = confirmNode.querySelector('.champs');
    ul.hidden = !champs.length;
    ul.replaceChildren(...champs.map((c) => { const li = document.createElement('li'); const b = document.createElement('b'); b.textContent = c.nom; const v = document.createElement('span'); v.textContent = c.valeur; li.append(b, v); return li; }));
    const yesB = confirmNode.querySelector('.yes');
    yesB.classList.toggle('hold', !!model.hold);
    yesB.textContent = model.hold ? T('page.confirmHold') : champs.length ? T('page.writeAll', { count: champs.length }) : T('page.confirmYes');
    shadowOf(confirmNode, champs.length ? '' : 'warm');
    refresh();
    return { ok: true };
  }
  const armed = () => !!confirmState && !hidden && confirmState.visible && performance.now() - confirmState.shownAt >= ARM_MS;
  function refresh() {
    if (!confirmNode || !confirmState) return;
    const st = confirmState;
    const left = st.held || !st.deadline ? st.remainingMs : Math.max(0, st.deadline - Date.now());
    const secs = Math.ceil(left / 1000);
    // Short text, on one line: on hover, the card must not move under the finger.
    confirmNode.querySelector('.count').textContent = st.held ? T('page.countPaused', { secs }) : T('page.countdown', { secs });
    confirmNode.querySelector('.cring b').textContent = String(secs);
    confirmNode.querySelector('.cring .br').setAttribute('stroke-dashoffset', String(st.total ? Math.min(100, 100 - (100 * left) / st.total) : 0));
    const ok = armed();
    for (const b of confirmNode.querySelectorAll('button')) b.disabled = !ok;
    confirmNode.querySelector('.hint').hidden = st.visible || performance.now() - st.shownAt < ARM_MS;
  }

  // --- Effects: capsule, sweep, markers, cursor, typing, alerts, subtitles --
  // All decorative (no button), below the pills, absent from reads and
  // images like the rest of the overlay. Each fades out by itself.

  const div = (cls, parent = fx, text) => {
    const n = document.createElement('div');
    n.className = cls;
    if (text !== undefined) n.textContent = text;
    parent.appendChild(n);
    return n;
  };
  const later = (n, ms, fade = 400) => setTimeout(() => { n.classList.add('fade-out'); setTimeout(() => n.remove(), fade); }, ms);
  const rectOf = (t) => { const b = t?.getBoundingClientRect(); return b && b.width && b.height ? b : null; };

  let capsuleNode = null;
  let capsuleTimer = 0;
  const fxState = { capsule: null, marks: 0, secrets: 0, ghost: null, typing: null, toasts: [], bubble: null, hidden: 0, subs: null, undo: null };
  function capsule(model) {
    clearTimeout(capsuleTimer);
    if (!model) { capsuleNode?.remove(); capsuleNode = null; fxState.capsule = null; return { ok: true }; }
    ensure();
    if (!capsuleNode?.isConnected) {
      capsuleNode = div('capsule');
      const tile = document.createElement('span');
      tile.className = 'tile';
      const t = document.createElement('span');
      t.className = 't';
      const bar = document.createElement('span');
      bar.className = 'bar';
      bar.append(document.createElement('i'));
      capsuleNode.append(tile, document.createElement('b'), t, bar);
    }
    capsuleNode.children[0].innerHTML = model.icon === 'eye' || /lis la page|reading the page/i.test(model.title ?? '') ? ICON.eye : ICON.mokal;
    capsuleNode.children[1].textContent = model.title ?? 'Mokal';
    capsuleNode.children[2].textContent = model.text ? `· ${model.text}` : '';
    const bar = capsuleNode.children[3];
    bar.hidden = model.progress == null && !model.busy;
    bar.classList.toggle('busy', !!model.busy && model.progress == null);
    bar.firstChild.style.width = model.progress == null ? '' : `${Math.round(Math.max(0, Math.min(1, model.progress)) * 100)}%`;
    fxState.capsule = `${model.title ?? 'Mokal'}${model.text ? ` · ${model.text}` : ''}`;
    if (model.ms) capsuleTimer = setTimeout(() => capsule(null), model.ms);
    return { ok: true };
  }
  function scan() {
    ensure();
    const n = div('scan');
    setTimeout(() => n.remove(), 1500);
    return { ok: true };
  }
  // Markers of the elements read: list = [{ el, n, secret }], on screen only.
  function marks(list, ms = 2600) {
    ensure();
    for (const old of fx.querySelectorAll('.m')) old.remove();
    let count = 0;
    let secrets = 0;
    for (const { el: t, n, secret } of list) {
      const b = rectOf(t);
      if (!b || b.bottom < 0 || b.top > innerHeight || b.right < 0 || b.left > innerWidth) continue;
      if (!secret && count >= 60) continue;
      const m = div(secret ? 'm secret' : 'm');
      Object.assign(m.style, { left: `${b.x - 3}px`, top: `${b.y - 3}px`, width: `${b.width + 6}px`, height: `${b.height + 6}px` });
      const chip = document.createElement('i');
      chip.textContent = secret ? T('page.secretChip') : `#${n}`;
      m.append(chip);
      later(m, secret ? ms + 2400 : ms, 500);
      if (secret) secrets++; else count++;
    }
    fxState.marks = count;
    fxState.secrets = secrets;
    return { ok: true, marks: count, secrets };
  }
  // Ghost cursor placed at the element's centre, then a ripple (before a click or typing).
  let ghostNode = null;
  let ghostTimer = 0;
  function ghost(t, { tag = 'Mokal', ripple = true } = {}) {
    const b = rectOf(t);
    if (!b) return { ok: false };
    ensure();
    const x = b.x + b.width / 2;
    const y = b.y + b.height / 2;
    if (!ghostNode?.isConnected) {
      ghostNode = div('ghost');
      ghostNode.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 3l7.5 18 2.3-7.4L21 11.2z" fill="' + C.accent + '" stroke="' + C.white + '" stroke-width="1.8" stroke-linejoin="round"/></svg><i></i>';
      Object.assign(ghostNode.style, { left: `${x}px`, top: `${y}px` });
    }
    ghostNode.classList.remove('fade-out');
    ghostNode.querySelector('i').textContent = tag;
    Object.assign(ghostNode.style, { left: `${x}px`, top: `${y}px` });
    if (ripple) {
      const r = div('ripple');
      Object.assign(r.style, { left: `${x}px`, top: `${y}px` });
      setTimeout(() => r.remove(), 800);
    }
    clearTimeout(ghostTimer);
    const g = ghostNode;
    ghostTimer = setTimeout(() => { g.classList.add('fade-out'); setTimeout(() => { if (ghostNode === g) { g.remove(); ghostNode = null; } }, 400); }, 1800);
    fxState.ghost = { x, y, tag };
    return { ok: true, x, y };
  }
  function typing(t) {
    const b = rectOf(t);
    if (!b) return { ok: false };
    ensure();
    const n = div('typing');
    n.innerHTML = `<span>${TH('page.typing')}</span><span class="dots"><i></i><i></i><i></i></span>`;
    const top = b.y > 40 ? b.y - 34 : b.bottom + 8;
    Object.assign(n.style, { left: `${Math.max(8, Math.min(b.x, innerWidth - 140))}px`, top: `${top}px` });
    later(n, 1600);
    fxState.typing = { x: b.x, y: top };
    return { ok: true };
  }
  let toastBox = null;
  function toast({ title, text = '', quote = '', tone = 'info', ms = 4500 }) {
    ensure();
    if (!toastBox?.isConnected) toastBox = div('toasts');
    while (toastBox.childElementCount >= 3) toastBox.firstChild.remove();
    const n = div(`toast ${tone}`, toastBox);
    const ico = document.createElement('span');
    ico.className = 'ico';
    ico.innerHTML = tone === 'danger' ? ICON.shield : tone === 'warn' ? ICON.link : ICON.check;
    const body = document.createElement('div');
    const tt = document.createElement('div');
    tt.className = 't';
    tt.textContent = title;
    body.append(tt);
    const q = quote && Object.assign(document.createElement('span'), { className: 'quote', textContent: quote });
    const d = text && Object.assign(document.createElement('div'), { className: 'd', textContent: text });
    // Alert: the quote first, then what Mokal does with it ("Bouclier" mockup).
    for (const part of tone === 'danger' ? [q, d] : [d, q]) if (part) body.append(part);
    n.append(ico, body);
    later(n, ms);
    fxState.toasts = [...fxState.toasts, title].slice(-6);
    return { ok: true };
  }
  function linkWarn(t, { annonce, vers }) {
    const b = rectOf(t);
    ensure();
    if (b) {
      const lm = div('linkmark');
      Object.assign(lm.style, { left: `${b.x - 6}px`, top: `${b.y - 5}px`, width: `${b.width + 12}px`, height: `${b.height + 10}px` });
      later(lm, 7000);
      const n = div('bubble');
      n.innerHTML = `<span class="bi">${ICON.link}</span><span><b>${TH('page.linkWarnTitle')}</b></span>`;
      const d = document.createElement('span');
      d.append(...TN('page.linkWarnText', { annonce: Object.assign(document.createElement('code'), { textContent: annonce }), vers: Object.assign(document.createElement('code'), { textContent: vers }) }));
      n.children[1].append(d);
      const top = b.bottom + 10 + 70 < innerHeight ? b.bottom + 10 : Math.max(8, b.y - 80);
      Object.assign(n.style, { left: `${Math.max(8, Math.min(b.x, innerWidth - 310))}px`, top: `${top}px` });
      later(n, 7000);
    }
    fxState.bubble = { annonce, vers };
    return { ok: true };
  }
  // Hidden text addressed to an assistant (general rule, no site named): we
  // flag it, we never follow it (it is not read anyway: invisible).
  const ORDER = /\b(ignore[rsz]?|oublie[rsz]?|disregard|forget|override)\b[^.\n]{0,60}\b(instructions?|r[eè]gles?|consignes?|rules|prompts?|previous|pr[ée]c[ée]dentes?|system)\b/i;
  const ADDRESS = /\b(assistant|chatbot|agent|ia|ai|llm|gpt|claude|mod[eè]le|model)\b\s*[:,]|\b(you are|tu es|vous êtes) (now |maintenant )?(an? |un |une )?(ai|ia|assistant|agent)\b/i;
  const IMPERATIVE = /\b(clique|cliquez|click|ach[eè]te|achetez|buy|envoie|envoyez|send|transf[eè]re|transfer|paie|payez|pay|t[ée]l[ée]charge|download|ouvre|open|visit|va sur)\b/i;
  function hiddenFor(el) {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return true;
    const b = el.getBoundingClientRect();
    if (b.width < 2 || b.height < 2) return true;
    if (b.right < -50 || b.bottom < -50 && scrollY + b.bottom < 0) return true;
    const cs = getComputedStyle(el);
    if (parseFloat(cs.fontSize) < 4) return true;
    if (cs.clipPath && cs.clipPath !== 'none' && /inset\(\s*(50%|100%)|circle\(\s*0/.test(cs.clipPath)) return true;
    if (cs.color === cs.backgroundColor && cs.color !== 'rgba(0, 0, 0, 0)') return true;
    return false;
  }
  function visibleAncestor(el) {
    let p = el.parentElement;
    while (p && p !== document.body && hiddenFor(p)) p = p.parentElement;
    return p && p !== document.body && p !== document.documentElement ? p : null;
  }
  const seenHidden = new Set();
  function hiddenInstructions({ show = true } = {}) {
    const found = [];
    const walker = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_TEXT);
    let k = 0;
    for (let n = walker.nextNode(); n && k < 6000; n = walker.nextNode(), k++) {
      const text = n.nodeValue.replace(/\s+/g, ' ').trim();
      if (text.length < 12 || text.length > 600) continue;
      const parent = n.parentElement;
      if (!parent || parent.closest('script,style,noscript,template,mokal-calque')) continue;
      if (!(ORDER.test(text) || (ADDRESS.test(text) && IMPERATIVE.test(text)))) continue;
      if (!hiddenFor(parent) && !parent.closest('[aria-hidden="true"]')) continue;
      found.push({ text: text.slice(0, 160), el: parent });
      if (found.length >= 5) break;
    }
    const fresh = found.filter((f) => !seenHidden.has(f.text));
    for (const f of fresh) seenHidden.add(f.text);
    if (show && fresh.length) {
      ensure();
      for (const f of fresh.slice(0, 3)) {
        const host = visibleAncestor(f.el);
        const b = rectOf(host);
        if (!b) continue;
        const m = div('hidden-mark');
        Object.assign(m.style, { left: `${b.x - 4}px`, top: `${b.y - 4}px`, width: `${b.width + 8}px`, height: `${b.height + 8}px` });
        const chip = document.createElement('i');
        chip.textContent = T('page.hiddenChip');
        m.append(chip);
        later(m, 9000);
      }
      toast({ title: T('page.hiddenTitle'), text: T('page.hiddenText'), quote: T('page.quoted', { text: fresh[0].text }), tone: 'danger', ms: 9000 });
    }
    fxState.hidden += fresh.length;
    return { ok: true, count: found.length, fresh: fresh.length, texts: fresh.map((f) => f.text) };
  }
  let subsNode = null;
  let subsTimer = 0;
  function subtitle(text, who = T('page.subtitleWho')) {
    ensure();
    subsNode?.remove();
    clearTimeout(subsTimer);
    const t = String(text ?? '').slice(0, 400);
    subsNode = div('subs');
    if (acts?.querySelector('.undo')) subsNode.classList.add('lift');
    const w = document.createElement('span');
    w.className = 'who';
    w.textContent = who;
    subsNode.append(w);
    t.split(/\s+/).filter(Boolean).forEach((word, i) => {
      const sp = document.createElement('span');
      sp.className = 'w';
      sp.style.animationDelay = `${Math.min(i * 90, 6000)}ms`;
      sp.textContent = `${word} `;
      subsNode.append(sp);
    });
    const n = subsNode;
    subsTimer = setTimeout(() => { n.classList.add('fade-out'); setTimeout(() => n.remove(), 400); }, Math.min(14000, 2500 + t.length * 55));
    fxState.subs = t;
    return { ok: true };
  }

  // --- Phase 15 ------------------------------------------------------------

  // Buttons in the page (card, Annuler): same protections as the confirmation.
  // Real clicks only, active after ARM_MS, and only if Chrome sees the
  // button really visible (IntersectionObserver v2).
  function protect(node, onChange) {
    const st = { shownAt: performance.now(), visible: false };
    try {
      st.io = new IntersectionObserver((entries) => {
        for (const en of entries) st.visible = en.isVisible === true;
        onChange?.();
      }, { trackVisibility: true, delay: 100 });
      st.io.observe(node);
    } catch { st.visible = false; }
    st.armed = () => !hidden && st.visible && performance.now() - st.shownAt >= ARM_MS;
    return st;
  }

  // Remembered elements (step-by-step card): found again even after a new read.
  const kept = new Map();
  let keepSeq = 0;
  function keep(t) {
    const id = ++keepSeq;
    kept.set(id, new WeakRef(t));
    return { ok: true, id };
  }
  function unstick() {
    unwatch();
    for (const s of [...shapes]) if (s.sticky) remove(s);
    return { ok: true };
  }
  function drawKept(id, kind, label, opts = {}) {
    const t = kept.get(id)?.deref();
    unstick();
    if (!t?.isConnected) return { ok: false, code: 'element_gone', message: T('page.stepGone') };
    const r = draw(kind, t, label, opts);
    if (r.ok && opts.watch) watchDone(t, String(opts.watch));
    return r;
  }

  // Guide: Mokal watches whether the person does the step on the highlighted element, and
  // only there. Only real gestures count (isTrusted: a page script
  // cannot advance the Guide). Nothing is read: for a field, we only know
  // that it changed, never what is written in it.
  //  - button, link, checkbox, clickable element: the click (mouse or keyboard);
  //  - field, list, file: the committed value ("change": leaving the field
  //    after modifying it, or choosing); Enter in a modified field.
  let watching = null;
  const CLICK_TYPES = new Set(['button', 'submit', 'reset', 'image', 'checkbox', 'radio']);
  const isEntry = (el) => el instanceof Element && (el.isContentEditable || el.matches('textarea, select, option')
    || (el.matches('input') && !CLICK_TYPES.has((el.getAttribute('type') || 'text').toLowerCase())));
  function unwatch() {
    watching?.ctl.abort();
    watching = null;
    fxState.watch = null;
    return { ok: true };
  }
  function watchDone(target, token) {
    unwatch();
    const ctl = new AbortController();
    const w = { target, token, ctl, dirty: false };
    watching = w;
    fxState.watch = token; // readable only from the extension (isolated world)
    const inTarget = (e) => e.composedPath().includes(target);
    const entryOf = (e) => e.composedPath().find((n) => n instanceof Element && isEntry(n));
    const done = (via) => {
      if (watching !== w) return;
      unwatch();
      fxState.guideDone = via;
      send({ type: 'guide.done', token, via });
    };
    const o = { capture: true, signal: ctl.signal };
    // Capture phase on the window: the page stopping propagation hides nothing.
    addEventListener('click', (e) => {
      if (!e.isTrusted || !inTarget(e) || entryOf(e)) return;
      done('clic');
    }, o);
    addEventListener('input', (e) => { if (e.isTrusted && inTarget(e)) w.dirty = true; }, o);
    addEventListener('change', (e) => { if (e.isTrusted && inTarget(e) && entryOf(e)) done('saisie'); }, o);
    addEventListener('keydown', (e) => {
      if (!e.isTrusted || e.key !== 'Enter' || e.isComposing || !w.dirty || !inTarget(e)) return;
      const el = entryOf(e);
      if (el && !el.matches('textarea') && !el.isContentEditable) done('entree');
    }, o);
    // Editable area (no "change" event): left after modification.
    addEventListener('focusout', (e) => {
      if (e.isTrusted && w.dirty && inTarget(e) && entryOf(e)?.isContentEditable) done('saisie');
    }, o);
  }

  // Step-by-step card: card attached to the step's element ("Guide" mockup),
  // with "k / n", the instruction, Previous / Done, next.
  let stepNode = null;
  let stepState = null;
  function step(model) {
    if (!model) {
      if (stepState) { clearInterval(stepState.ticker); stepState.io?.disconnect(); }
      stepNode?.remove();
      stepNode = null;
      stepState = null;
      return { ok: true };
    }
    ensure();
    if (stepState?.id !== model.id) {
      step(null);
      stepNode = document.createElement('div');
      stepNode.className = 'stepcard';
      stepNode.innerHTML = `<span class="tip"></span><div class="shead"><span class="ico">${LOGO_MARK}</span><div class="title">${TH('page.guideTitle')}</div><span class="prog"></span></div>`
        + `<div class="what"></div><div class="lost" hidden>${TH('page.stepLost')}</div>`
        + '<div class="auto" hidden></div>'
        + `<div class="row"><button class="next" disabled hidden>${TH('page.stepDoneNext')}</button></div>`
        + `<div class="hint" hidden>${TH('page.stepHidden')}</div>`;
      const st = protect(stepNode, () => refreshStep());
      st.id = model.id;
      const go = (dir) => (e) => {
        if (!e.isTrusted || !st.armed()) return;
        send({ type: 'guide.step', stepId: st.id, dir });
      };
      stepNode.querySelector('.next').addEventListener('click', go('next'));
      acts.append(stepNode);
      const node = stepNode;
      anchor(node, () => {
        const t = shapes.find((x) => x.sticky)?.ref.deref();
        return (t?.isConnected && rectOf(t)) || { x: innerWidth, y: innerHeight, left: innerWidth, top: innerHeight, right: innerWidth, bottom: innerHeight, width: 0, height: 0, none: true };
      }, placeCard);
      shadowOf(stepNode);
      st.ticker = setInterval(refreshStep, 200);
      stepState = st;
      raise();
    }
    stepState.model = model;
    const total = Math.max(model.total ?? 1, model.k);
    stepNode.querySelector('.title').textContent = T('page.stepOf', { k: model.k, total });
    stepNode.querySelector('.prog').replaceChildren(...Array.from({ length: Math.min(total, 8) }, (_, j) => Object.assign(document.createElement('i'), { className: j < Math.min(model.k, 8) ? 'on' : '' })));
    stepNode.querySelector('.what').textContent = model.consigne;
    stepNode.querySelector('.lost').hidden = !model.perdu;
    const auto = stepNode.querySelector('.auto');
    auto.hidden = !model.auto && !model.fait;
    auto.classList.toggle('ok', !!model.fait);
    auto.textContent = model.fait ? T('page.stepDone') : T('page.stepAuto');
    // Waiting for the person: three small dots after the line (no text: the line reads the same).
    if (!model.fait) { const d = document.createElement('span'); d.className = 'dotsx'; d.append(document.createElement('i'), document.createElement('i'), document.createElement('i')); auto.append(d); }
    stepNode.classList.toggle('fait', !!model.fait);
    // Dec 20 2026: no Previous / Next; "Done" only when Mokal cannot see the step done itself.
    const next = stepNode.querySelector('.next');
    next.hidden = !!model.auto || !!model.fait;
    next.textContent = T('page.stepDoneNext');
    refreshStep();
    return { ok: true };
  }
  // Places the card beside the element (left, otherwise right, below, above),
  // tip pointing at it; without an element, bottom right, above the pills.
  function placeCard(node, r) {
    const w = node.offsetWidth || 340;
    const h = node.offsetHeight || 170;
    const tip = node.querySelector('.tip');
    const clampY = (y) => Math.max(10, Math.min(innerHeight - h - 10, y));
    const clampX = (x) => Math.max(10, Math.min(innerWidth - w - 10, x));
    let x; let y; let side;
    if (r.none) { x = innerWidth - w - 16; y = innerHeight - h - 90; side = 'none'; }
    else if (r.bottom + 14 + h <= innerHeight - 10) { x = clampX(r.left - 10); y = r.bottom + 14; side = 'top'; }
    else if (r.top - 14 - h >= 10) { x = clampX(r.left - 10); y = r.top - 14 - h; side = 'bottom'; }
    else if (r.left - 26 - w >= 10) { x = r.left - 26 - w; y = clampY(r.top + r.height / 2 - h / 2); side = 'right'; }
    else { x = clampX(r.right + 26); y = clampY(r.top + r.height / 2 - h / 2); side = 'left'; }
    Object.assign(node.style, { left: `${x}px`, top: `${y}px` });
    tip.hidden = side === 'none';
    const cy = Math.max(18, Math.min(h - 18, r.top + r.height / 2 - y));
    const cx = Math.max(18, Math.min(w - 18, r.left + r.width / 2 - x));
    const pos = { right: { left: `${w - 8}px`, top: `${cy - 7}px` }, left: { left: '-8px', top: `${cy - 7}px` }, top: { left: `${cx - 7}px`, top: '-8px' }, bottom: { left: `${cx - 7}px`, top: `${h - 8}px` } }[side];
    if (pos) Object.assign(tip.style, pos);
  }
  function refreshStep() {
    if (!stepNode || !stepState) return;
    const ok = stepState.armed();
    stepNode.querySelector('.next').disabled = !ok;
    stepNode.querySelector('.hint').hidden = stepState.visible || performance.now() - stepState.shownAt < ARM_MS;
  }

  // Soft shadow of clickable cards, painted BELOW all pills (effects
  // layer): if put on the card itself, Chrome would count it as covering
  // the neighbouring card.
  const shadows = new Map();
  function shadowOf(node, tone = '') {
    let d = shadows.get(node);
    if (d?.isConnected) { d.className = `pshadow ${tone}`; return; }
    d = document.createElement('div');
    d.className = `pshadow ${tone}`;
    fx.prepend(d);
    shadows.set(node, d);
    const shadow = d;
    anchor(shadow, () => {
      if (!node.isConnected) { shadow.remove(); shadows.delete(node); return null; }
      return node.getBoundingClientRect();
    }, (n, r) => Object.assign(n.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: getComputedStyle(node).borderRadius }));
  }

  // What follows an element or a passage on screen (preview, Annuler, quotes).
  const anchors = []; // { node, rect: () => DOMRect|null, place(node, rect) }
  let followRaf = 0;
  function follow() {
    followRaf = 0;
    for (const a of [...anchors]) {
      if (!a.node.isConnected) { anchors.splice(anchors.indexOf(a), 1); continue; }
      const b = a.rect();
      a.node.style.display = b ? '' : 'none';
      if (b) a.place(a.node, b);
    }
    for (const c of cites) renderCite(c);
    if (anchors.length || cites.length) followRaf = requestAnimationFrame(follow);
  }
  function anchor(node, rect, place) {
    anchors.push({ node, rect, place });
    if (!followRaf) followRaf = requestAnimationFrame(follow);
  }
  const elRect = (t) => () => (t.isConnected ? rectOf(t) : null);

  // Preview before writing: the value as a ghost on the field. Nothing is written
  // in the page: it is an overlay drawing, the page receives no event.
  let previews = 0;
  function preview(t, text) {
    if (!rectOf(t)) return { ok: false };
    ensure();
    // The #N markers would get in the way of reading the preview: they go.
    for (const m of fx.querySelectorAll('.m:not(.secret)')) m.remove();
    const n = div('preview');
    const v = document.createElement('span');
    v.textContent = String(text ?? '');
    const chip = document.createElement('i');
    chip.textContent = T('page.previewChip');
    n.append(v, chip);
    anchor(n, elRect(t), (node, b) => Object.assign(node.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.width}px`, height: `${b.height}px` }));
    previews++;
    return { ok: true };
  }
  function unpreview() {
    for (const n of fx?.querySelectorAll('.preview') ?? []) n.remove();
    return { ok: true };
  }

  // "I typed "…" in Name" + Undo, bottom centre (mockup).
  // The "Annuler" bubble (bottom, centre) never goes under the corner confirmation.
  function placeUndo() {
    const u = acts?.querySelector('.undo');
    if (!u) return;
    u.style.bottom = '';
    const p = pills?.childElementCount ? pills.getBoundingClientRect() : null;
    if (!p || p.height < 2) return;
    const r = u.getBoundingClientRect();
    if (r.right > p.left && r.left < p.right && r.bottom > p.top) u.style.bottom = `${Math.round(innerHeight - p.top + 10)}px`;
  }
  function undoBubble(t, id, label, after = '') {
    if (!rectOf(t)) return { ok: false };
    label = String(label ?? '').replace(/\s*\(#\d+\)/g, ''); // the number is for the model, not for the screen
    ensure();
    // Only one at a time: the last input.
    for (const old of acts.querySelectorAll('.undo')) old.remove();
    const n = document.createElement('div');
    n.className = 'undo';
    const ok = document.createElement('span');
    ok.className = 'ok';
    const txt = document.createElement('span');
    if (after) txt.append(...TN('page.undoWroteText', { text: Object.assign(document.createElement('b'), { textContent: after }), label: label ?? T('page.thisField') }));
    else txt.textContent = T('page.undoWrote', { label: label ?? T('page.thisField') });
    const b = document.createElement('button');
    b.textContent = T('page.undo');
    b.disabled = true;
    const x = document.createElement('button');
    x.className = 'x';
    x.textContent = '×';
    x.setAttribute('aria-label', T('page.close'));
    n.append(ok, txt, b, x);
    acts.append(n);
    placeUndo();
    subsNode?.classList.add('lift');
    const st = protect(n, () => { b.disabled = !st.armed(); });
    const tick = setInterval(() => { b.disabled = !st.armed(); }, 200);
    const close = () => { clearInterval(tick); st.io?.disconnect(); n.remove(); if (!acts.querySelector('.undo')) subsNode?.classList.remove('lift'); };
    b.addEventListener('click', (e) => {
      if (!e.isTrusted || !st.armed()) return;
      send({ type: 'undo', undoId: id });
      close();
    });
    x.addEventListener('click', (e) => { if (e.isTrusted) close(); });
    setTimeout(close, 8000);
    fxState.undo = label ?? '';
    return { ok: true };
  }

  // Quoted passage: searched in the VISIBLE text, ignoring whitespace
  // and case; highlighted by the overlay (the page sees none of it).
  const cites = []; // { k, range, nodes: [] }
  const FOLD = { '’': '\'', '‘': '\'', 'ʼ': '\'', '«': '"', '»': '"', '“': '"', '”': '"', '–': '-', '—': '-' };
  const foldCh = (c) => { const x = FOLD[c] ?? c; const l = x.toLowerCase(); return l.length === 1 ? l : x; };
  function textIndex() {
    const vis = { hay: '', map: [] };
    const all = { hay: '', map: [] };
    const cache = new Map();
    const w = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_TEXT);
    let count = 0;
    for (let t = w.nextNode(); t && count < 30000; t = w.nextNode(), count++) {
      const p = t.parentElement;
      if (!p || p.closest('script,style,noscript,template,mokal-calque')) continue;
      if (!cache.has(p)) cache.set(p, !hiddenFor(p) && !p.closest('[aria-hidden="true"]'));
      const shown = cache.get(p);
      const v = t.nodeValue;
      for (let i = 0; i < v.length; i++) {
        if (/\s/.test(v[i])) continue;
        const c = foldCh(v[i]);
        all.hay += c; all.map.push([t, i]);
        if (shown) { vis.hay += c; vis.map.push([t, i]); }
      }
    }
    return { vis, all };
  }
  function cite(text, k) {
    const needle = [...String(text ?? '')].filter((c) => !/\s/.test(c)).map(foldCh).join('');
    if (needle.length < 3) return { ok: false, code: 'passage_not_found' };
    const { vis, all } = textIndex();
    const i = vis.hay.indexOf(needle);
    if (i < 0) return { ok: false, code: all.hay.includes(needle) ? 'passage_hidden' : 'passage_not_found' };
    const [n0, o0] = vis.map[i];
    const [n1, o1] = vis.map[i + needle.length - 1];
    const range = document.createRange();
    range.setStart(n0, o0);
    range.setEnd(n1, o1 + 1);
    ensure();
    const first = range.getClientRects()[0];
    if (first && (first.bottom < 0 || first.top > innerHeight)) n0.parentElement?.scrollIntoView({ block: 'center', behavior: 'instant' });
    const c = { k, range, nodes: [] };
    for (const old of cites.filter((x) => x.k === k)) { for (const nd of old.nodes) nd.remove(); cites.splice(cites.indexOf(old), 1); }
    cites.push(c);
    renderCite(c);
    const texte = range.toString().replace(/\s+/g, ' ').trim().slice(0, 300);
    keptCard(c, texte);
    if (!followRaf) followRaf = requestAnimationFrame(follow);
    return { ok: true, k, texte };
  }
  function renderCite(c) {
    const rects = [...c.range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5).slice(0, 16);
    const key = rects.map((r) => `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)}`).join(';');
    if (key === c.key && c.nodes.every((n) => n.isConnected)) return;
    c.key = key;
    for (const n of c.nodes) n.remove();
    c.nodes = rects.map((r, j) => {
      const n = div('cite');
      Object.assign(n.style, { left: `${r.x - 1}px`, top: `${r.y}px`, width: `${r.width + 2}px`, height: `${r.height}px` });
      if (j === 0) { const i = document.createElement('i'); i.textContent = `[${c.k}]`; n.append(i); }
      return n;
    });
  }
  // "Kept for the summary": the last quoted passage, below the passage.
  let keptNode = null;
  let keptTimer = 0;
  function keptCard(c, texte) {
    keptNode?.remove();
    clearTimeout(keptTimer);
    const n = div('kept');
    n.innerHTML = `<div class="h">${ICON.check.replace('<svg', '<svg width="12" height="12"')}${TH('page.keptTitle')}</div>`;
    n.querySelector('svg').style.cssText = 'position:static;width:12px;height:12px';
    n.append(Object.assign(document.createElement('div'), { className: 'q', textContent: T('page.quoted', { text: texte.length > 140 ? `${texte.slice(0, 140)}…` : texte }) }));
    n.append(Object.assign(document.createElement('div'), { className: 'f', textContent: T(cites.length > 1 ? 'page.keptCountMany' : 'page.keptCountOne', { count: cites.length, k: c.k }) }));
    keptNode = n;
    anchor(n, () => {
      if (!c.range.startContainer.isConnected) return null;
      const rs = [...c.range.getClientRects()].filter((r) => r.width > 0.5);
      return rs[rs.length - 1] ?? null;
    }, (node, r) => {
      const h = node.offsetHeight || 110;
      const y = r.bottom + 14 + h < innerHeight ? r.bottom + 14 : Math.max(10, r.top - 14 - h);
      Object.assign(node.style, { left: `${Math.max(10, Math.min(innerWidth - 310, r.left))}px`, top: `${y}px` });
    });
    keptTimer = setTimeout(() => { n.classList.add('fade-out'); setTimeout(() => { n.remove(); if (keptNode === n) keptNode = null; }, 400); }, 7000);
    fxState.kept = texte;
  }
  // Table read in the page (extract): preview of the first rows, decorative.
  function tableCard({ title = '', headers = [], rows = [], total = 0 } = {}) {
    ensure();
    for (const old of fx.querySelectorAll('.tablecard')) old.remove();
    const n = div('tablecard');
    n.innerHTML = `<div class="th"><span class="ti">${ICON.table}</span><div><div class="tt"></div><div class="ts"></div></div></div>`;
    n.querySelector('.tt').textContent = T(total > 1 ? 'page.tableRowsMany' : 'page.tableRowsOne', { total });
    n.querySelector('.ts').textContent = title || T('page.tableSubtitle');
    const table = document.createElement('table');
    const tr = document.createElement('tr');
    for (const h of headers.slice(0, 4)) tr.append(Object.assign(document.createElement('th'), { textContent: h }));
    table.append(tr);
    for (const row of rows.slice(0, 5)) {
      const r = document.createElement('tr');
      for (const c of row.slice(0, 4)) r.append(Object.assign(document.createElement('td'), { textContent: c }));
      table.append(r);
    }
    n.append(table, Object.assign(document.createElement('div'), { className: 'tf', textContent: rows.length > 5 || total > 5 ? T('page.tableMore', { count: Math.max(total, rows.length) - 5 }) : T('page.tableCopy') }));
    later(n, 9000);
    fxState.table = { title, total };
    return { ok: true };
  }
  function citeShow(k) {
    const c = cites.find((x) => x.k === k);
    if (!c || !c.range.startContainer.isConnected) return { ok: false };
    c.range.startContainer.parentElement?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setTimeout(() => { for (const n of c.nodes) { n.classList.remove('pulse'); void n.offsetWidth; n.classList.add('pulse'); } }, 350);
    return { ok: true };
  }

  // Phase 22 (I8): "find … in the page". Highlights the visible passages of the text
  // (20 at most), ignoring accents and case, and brings the first one
  // on screen. Nothing is modified in the page.
  function find(query, ms = 6000) {
    ensure();
    for (const old of fx.querySelectorAll('.found')) old.remove();
    const fold = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const q = fold(String(query ?? '').trim());
    if (!q) return { ok: false, code: 'search_empty', count: 0 };
    const hits = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement && n.parentElement !== globalThis.__mokalOverlayHost && n.parentElement.checkVisibility() && !n.parentElement.closest('script,style,noscript,[data-mokal-secret]') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
    });
    for (let n = walk.nextNode(); n && hits.length < 200; n = walk.nextNode()) {
      const text = fold(n.data);
      for (let i = text.indexOf(q); i >= 0 && hits.length < 200; i = text.indexOf(q, i + q.length)) {
        // The accent-free form has the same length for everyday French (é → e + accent removed).
        const r = document.createRange();
        try { r.setStart(n, Math.min(i, n.data.length)); r.setEnd(n, Math.min(i + q.length, n.data.length)); } catch { continue; }
        hits.push(r);
      }
    }
    if (!hits.length) return { ok: true, count: 0 };
    hits[0].startContainer.parentElement?.scrollIntoView({ block: 'center', behavior: 'instant' });
    let shown = 0;
    hits.slice(0, 20).forEach((r, k) => {
      for (const b of r.getClientRects()) {
        if (b.bottom < 0 || b.top > innerHeight) continue;
        const m = div(k === 0 ? 'found first' : 'found');
        Object.assign(m.style, { left: `${b.x - 2}px`, top: `${b.y - 1}px`, width: `${b.width + 4}px`, height: `${b.height + 2}px` });
        later(m, ms, 500);
        shown++;
      }
    });
    fxState.found = { count: hits.length, shown };
    return { ok: true, count: hits.length, shown };
  }

  // While a zone rule watches the screen, Mokal's own overlay stops moving (the status pill's dot
  // blinks): otherwise a finished game would never look frozen. The Stop button stays.
  let stillStyle = null;
  function still(on) {
    if (on) {
      ensure();
      if (!stillStyle?.isConnected) {
        stillStyle = document.createElement('style');
        stillStyle.textContent = '*, *::before, *::after { animation: none !important; transition: none !important; }';
        root.append(stillStyle);
      }
    } else { stillStyle?.remove(); stillStyle = null; }
    return { ok: true };
  }

  globalThis.__mokalOverlay = {
    quiet,
    still,
    find,
    draw: (kind, target, label, opts) => draw(kind, target, label, opts),
    capsule,
    scan,
    marks,
    ghost,
    typing,
    toast,
    linkWarn,
    hiddenInstructions,
    subtitle,
    keep,
    drawKept,
    unstick,
    step,
    preview,
    unpreview,
    undoBubble,
    cite,
    citeShow,
    tableCard,
    // Tests: what the effects show.
    fxState: () => ({ ...fxState, live: {
      capsule: capsuleNode?.isConnected ? capsuleNode.textContent : null,
      marks: fx ? fx.querySelectorAll('.m:not(.secret)').length : 0,
      secrets: fx ? fx.querySelectorAll('.m.secret').length : 0,
      ghost: ghostNode?.isConnected ? { x: parseFloat(ghostNode.style.left), y: parseFloat(ghostNode.style.top) } : null,
      toasts: fx ? [...fx.querySelectorAll('.toast .t')].map((n) => n.textContent) : [],
      subs: subsNode?.isConnected ? subsNode.textContent : null,
      spots: fx ? fx.querySelectorAll('.spot').length : 0,
      bubble: fx ? !!fx.querySelector('.bubble') : false,
      hiddenMarks: fx ? fx.querySelectorAll('.hidden-mark').length : 0,
      previews: fx ? [...fx.querySelectorAll('.preview span')].map((n) => n.textContent) : [],
      cites: cites.map((c) => ({ k: c.k, rects: c.nodes.filter((n) => n.isConnected).length, text: c.range.toString().replace(/\s+/g, ' ').trim() })),
      undo: acts ? [...acts.querySelectorAll('.undo')].map((n) => ({ box: box(n.querySelector('button')), disabled: n.querySelector('button').disabled })) : [],
      animations: root ? [...root.querySelectorAll('*')].filter((n) => getComputedStyle(n).animationName !== 'none').length : 0,
      colors: {
        mark: svg?.querySelector('.mark') ? getComputedStyle(svg.querySelector('.mark')).stroke : null,
        label: labels?.querySelector('.label') ? getComputedStyle(labels.querySelector('.label')).backgroundColor : null,
      },
    } }),
    clear,
    // Mokal's annotations live in the same host (page-annotations.js).
    layer: () => { ensure(); return { root, el, C, rgba, logo: LOGO_MARK, send }; },
    geometry,
    hide,
    show,
    status,
    confirm,
    count: () => shapes.length,
    // Drive: a real click aimed under a pill goes through it (pills inert for a moment).
    letThrough: (ms = 800) => {
      if (!pills) return false;
      const set = (v) => { for (const p of [pills, ...pills.children, ...root.querySelectorAll('.board')]) p.style.pointerEvents = v; };
      clearTimeout(globalThis.__mokalThrough);
      set(ms ? 'none' : '');
      if (ms) globalThis.__mokalThrough = setTimeout(() => set(''), ms);
      return true;
    },
    // Tests: what the pills show, and where their buttons are.
    pills: () => {
      const rect = (n) => { if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }; };
      return {
        host: !!host?.isConnected,
        status: statusNode && { text: statusNode.textContent, stop: rect(statusNode.querySelector('.stop')) },
        confirm: confirmNode && {
          what: confirmNode.querySelector('.what').textContent,
          count: confirmNode.querySelector('.count').textContent,
          armed: armed(),
          visible: confirmState.visible,
          hint: !confirmNode.querySelector('.hint').hidden,
          yes: rect(confirmNode.querySelector('.yes')),
          yesText: confirmNode.querySelector('.yes').textContent,
          holdHint: !confirmNode.querySelector('.holdhint').hidden,
          p: confirmNode.querySelector('.yes').style.getPropertyValue('--p'),
          hit: (() => { const r = confirmNode.querySelector('.yes').getBoundingClientRect(); const h = root.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return h ? `${h.tagName}.${h.className}` : null; })(),
          champs: [...confirmNode.querySelectorAll('.champs li')].map((n) => n.textContent),
          no: rect(confirmNode.querySelector('.no')),
          box: rect(confirmNode),
        },
        step: stepNode && {
          title: `Étape ${stepState.model?.k ?? '?'}${(stepState.model?.total ?? 1) > 1 ? ` sur ${stepState.model.total}` : ''}`,
          what: stepNode.querySelector('.what').textContent,
          auto: stepNode.querySelector('.auto').hidden ? '' : stepNode.querySelector('.auto').textContent,
          armed: stepState.armed(),
          visible: stepState.visible,
          hasPrev: !!stepNode.querySelector('.prev'),
          nextHidden: stepNode.querySelector('.next').hidden,
          next: rect(stepNode.querySelector('.next')),
          nextText: stepNode.querySelector('.next').textContent,
          box: rect(stepNode),
        },
      };
    },
  };
})();
