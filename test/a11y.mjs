// Lot 7: accessibility, narrow panel and English. Frozen scenario list, written before running:
//  1. English, 320 px: no element overflows or leaves the screen in the Discussion and in every
//     Settings screen ("Advanced" open).
//  2. Keyboard, Discussion: Tab from the input reaches the paperclip, the microphone, Live and
//     Send, each with a visible focus mark.
//  3. Keyboard, Settings: Tab reaches a home row, Enter opens its screen, Escape comes back home.
//  4. Announced regions: the status, the conversation, the voice line, the attachment message and
//     the bubbles have aria-live (or role=status).
//  5. Contrast: every visible text of the Discussion and the Settings home reaches 4.5:1 against
//     its background (3:1 for large or bold text of 18.66 px and more).
//  6. Zero hard-coded color in app/ and bar/ (tools/check.mjs ceiling 0).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, ROOT, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { openDiscussion, openSettings } from './discussion.mjs';

const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 1200)}`}`); };
const J = JSON.stringify;

// Overflow detector (same rules as the visual audit, compact).
function overflow(root, vw) {
  const out = [];
  const scrolls = (o) => o === 'auto' || o === 'scroll';
  const clipped = (el) => { for (let p = el.parentElement; p && p !== root; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') return true; return false; };
  for (const el of root.querySelectorAll('*')) {
    if (el instanceof SVGElement || ['INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'STYLE', 'SCRIPT', 'BR', 'IMG', 'TEMPLATE'].includes(el.tagName)) continue;
    if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true })) continue;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || (cs.position === 'absolute' && cs.clip !== 'auto')) continue;
    const txt = (el.innerText || '').trim().slice(0, 50);
    if (!scrolls(cs.overflowX) && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2 && txt && !(cs.textOverflow === 'ellipsis')) out.push({ el: el.id || el.className || el.tagName, txt, w: el.clientWidth, need: el.scrollWidth });
    if ((r.right > vw + 1 || r.left < -1) && !clipped(el)) out.push({ el: el.id || el.className || el.tagName, txt, right: Math.round(r.right), vw });
  }
  return out;
}

// Contrast of every visible text node's element against the first opaque background up the tree.
function contrast(root) {
  const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; };
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const mix = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  const bgOf = (el) => {
    const layers = [];
    for (let p = el; p; p = p.parentElement) {
      const c = parse(getComputedStyle(p).backgroundColor);
      if (getComputedStyle(p).backgroundImage !== 'none') return null; // gradient or image: not measured
      if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; }
    }
    let bg = { r: 255, g: 255, b: 255, a: 1 };
    for (const l of layers.reverse()) bg = mix(l, bg);
    return bg;
  };
  const low = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const el = n.parentElement;
    if (!el || seen.has(el) || !n.textContent.trim()) continue;
    seen.add(el);
    if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
    if (el.closest('[aria-hidden="true"], [disabled], .svc-logo')) continue;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const fg = parse(cs.color);
    const bg = bgOf(el);
    if (!fg || !bg) continue;
    const c = mix(fg, bg);
    const L1 = lum(c); const L2 = lum(bg);
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const size = parseFloat(cs.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
    if (ratio < (large ? 3 : 4.5)) low.push({ el: el.id || el.className || el.tagName, txt: n.textContent.trim().slice(0, 40), ratio: Math.round(ratio * 100) / 100, color: cs.color });
  }
  return low;
}

const dir = buildTestExtension({ name: 'a11y', lang: 'en' });
const ctx = await setup({ name: 'a11y', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  for (let i = 0; i < 100 && (await sw.evaluate('typeof globalThis.mokalTest')) !== 'object'; i++) await sleep(100);
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T("await t.settings.setSettings({ lang: 'en' }); return true;");
  const pageT = await tab(b, server.url('/pages/judge-a.html'));
  await sleep(800);
  const P0 = await T("return t.tabByUrl('judge-a.html');");
  const { A, app } = await openDiscussion(b, ctx.id, P0.windowId, pageT.targetId, { focus: true });

  // 1. English at 320 px.
  await app.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 760, deviceScaleFactor: 1, mobile: false });
  await sleep(400);
  const o1 = await A(`return (${overflow.toString()})(document.body, innerWidth);`);
  const { s: st, S } = await openSettings(b, ctx.id);
  await st.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 900, deviceScaleFactor: 1, mobile: false });
  await S("document.querySelectorAll('details').forEach((d) => { d.open = true; }); return true;");
  const screens = await S("return [...document.querySelectorAll('#scr-home [data-go]')].map((r) => r.dataset.go);");
  const o1s = {};
  for (const scr of ['home', ...screens]) {
    await S(`window.postMessage({ open: ${J(scr)} }, location.origin); return true;`);
    await sleep(300);
    const found = await S(`return (${overflow.toString()})(document.body, innerWidth);`);
    if (found.length) o1s[scr] = found.slice(0, 4);
  }
  const lang1 = await S('return document.documentElement.lang;');
  check('1. Anglais à 320 px : rien ne déborde dans la Discussion ni dans les écrans des Réglages', !o1.length && !Object.keys(o1s).length && lang1 === 'en', { discussion: o1.slice(0, 5), settings: o1s, lang1 });

  // 2. Keyboard, Discussion.
  await app.send('Emulation.setDeviceMetricsOverride', { width: 400, height: 760, deviceScaleFactor: 1, mobile: false });
  // The paperclip sits left of the text (mockup): start one Shift+Tab before the input.
  await A("$('request').focus(); return true;");
  await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 });
  await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 });
  const order = [];
  for (let i = 0; i < 9; i++) {
    if (i) {
      await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    }
    order.push(await A(`const e = document.activeElement; const cs = getComputedStyle(e); return { id: e.id || e.className, mark: (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || cs.boxShadow !== 'none' };`));
  }
  const want2 = ['attach', 'mic', 'live', 'run'];
  const reached = want2.filter((id) => order.some((x) => x.id === id));
  const unmarked = order.filter((x) => want2.includes(x.id) && !x.mark).map((x) => x.id);
  check('2. Clavier, Discussion : Tab atteint trombone, micro, Live et Envoyer, focus visible', reached.length === want2.length && !unmarked.length, { order, reached, unmarked });

  // 3. Keyboard, Settings.
  await st.send('Emulation.setDeviceMetricsOverride', { width: 400, height: 900, deviceScaleFactor: 1, mobile: false });
  await st.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await S("window.postMessage({ open: 'home' }, location.origin); return true;");
  await sleep(350); // the screen changes on a message: the home row must be shown before it can take focus
  await S("document.querySelector('#scr-home [data-go]').focus(); return true;");
  await sleep(100);
  const row = await S('return document.activeElement?.dataset?.go ?? null;');
  await st.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await st.send('Input.dispatchKeyEvent', { type: 'char', text: '\r', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await st.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await sleep(350);
  const opened = await S('return document.body.dataset.screen;');
  await st.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await st.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(350);
  const back = await S('return document.body.dataset.screen;');
  check('3. Clavier, Réglages : Entrée ouvre l\'écran de la rangée, Échap revient à l\'accueil', !!row && opened === row && back === 'home', { row, opened, back });

  // 4. Announced regions.
  const live4 = await A("return ['status', 'conversation', 'voice-line', 'attach-msg'].map((id) => { const e = $(id); return [id, !!e && (e.hasAttribute('aria-live') || e.getAttribute('role') === 'status')]; });");
  const bubblesLive = /id="bubbles"[^>]*aria-live=/.test(readFileSync(join(ROOT, 'extension', 'bar', 'bar.html'), 'utf8'));
  check('4. Zones annoncées : statut, conversation, ligne vocale, message des pièces jointes, bulles', live4.every(([, ok]) => ok) && bubblesLive, { live4, bubblesLive });

  // 5. Contrast.
  const low5 = await A(`return (${contrast.toString()})(document.body);`);
  await S("window.postMessage({ open: 'home' }, location.origin); return true;");
  await sleep(300);
  const low5s = await S(`return (${contrast.toString()})(document.body);`);
  check('5. Contrastes : au moins 4,5:1 (3:1 pour le grand texte) dans la Discussion et l\'accueil des Réglages', !low5.length && !low5s.length, { discussion: low5.slice(0, 8), settings: low5s.slice(0, 8) });

  // 6. Hard-coded colors.
  const src = readFileSync(join(ROOT, 'tools', 'check.mjs'), 'utf8');
  check('6. Zéro couleur en dur dans app/ et bar/ (plafond 0 du contrôle)', /'extension\/app': 0, 'extension\/bar': 0/.test(src), src.match(/COLOR_CEILING = [^;]+/)?.[0]);
} catch (e) {
  console.log(`ÉCHEC exception : ${e.stack}`);
  results.push(false);
} finally {
  await teardown(ctx);
}
const failed = results.filter((v) => !v).length;
console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
process.exit(failed ? 1 : 0);
