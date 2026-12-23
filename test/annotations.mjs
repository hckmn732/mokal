// Mokal's own annotations on top of the page (Dec 22 2026):
//   node test/annotations.mjs
// Why: "without the site's drawing tools, show me the next zone on the chart" was refused, Mokal
// could only circle an element. They must never be mixed up with the drawings of a site that has
// its own tools, and all go at once. Dedicated profile, local pages, fake brain.
// Frozen scenario list, written before the code.
//  M1.  On a drawing application, the brain draws a zone, a line, an arrow, a stroke and a text:
//       each lands 2 px from its place at most, and the application receives nothing (no stroke, no
//       click, no key, its drawing unchanged).
//  M2.  They are told apart at a glance: dashed outline, Mokal's logo on each, and one counter with
//       "Tout effacer".
//  M3.  You draw with the site's own pen right through an annotation: the site receives the stroke,
//       the annotations stay, at full strength.
//  M4.  "Tout effacer" (a real click): Mokal's annotations go, all of them; the site's drawing stays
//       and the site receives neither click nor key.
//  M5.  The brain erases one (mark clear 2) or all of them (mark clear); a number that does not exist
//       is refused.
//  M6.  They stay: longer than the 8 s of the other shapes, after the end of the request, and when
//       the next request is stopped.
//  M7.  The image after a drawing shows it and "done" waits for that image. The first image of the next
//       request does not show it: the brain sees the page as it is, and reads the list of
//       Mokal's annotations, said not to be part of the page.
//  M8.  Ultra éco: drawn on a close-up, the annotation lands at the right place on the page (2 px); a
//       point outside the close-up is refused, nothing is drawn.
//  M9.  A chart moved with the wheel, with a drag, or by itself: the annotations fade, "Replacer"
//       shows; the chart back in place: full strength again.
//  M10. "Replacer" (a real click): one request in this tab's chat; the brain reads that they no longer
//       match.
//  M11. The page scrolls: an annotation follows its paragraph; a block that scrolls hides it with its
//       line, then shows it again.
//  M12. The counter never covers a button of the site: it goes to a free corner.
//  M13. Guide mode: annotations allowed, the page receives nothing.
//  M14. Without an image to give coordinates: refused with a reason, and what follows is not run (no
//       "done, I drew it").
//  M15. Said aloud, "efface les annotations": erased at once, without the brain; none on the page:
//       the sentence goes to the brain.
//  M16. "Masquer" then "Afficher" (real clicks): hidden, then back, none lost.
//  M17. Another page in the same tab: none left.
//  Added after the first run, on rereading the code:
//  M18. Mokal itself draws with the site's tools (Drive) and its stroke starts under the counter: the
//       site receives the whole stroke, the counter nothing ("Tout effacer" is not pressed).

import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { openDiscussion } from './discussion.mjs';

const J = JSON.stringify;
const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 1200)}`}`);
}
async function waitFor(fn, ms = 6000, every = 60) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(every);
  }
}
const close = (a, b, d = 2) => !!a && ['x', 'y', 'w', 'h'].every((k) => Math.abs(a[k] - b[k]) <= d);

const dir = buildTestExtension({ name: 'annotations' });
const ctx = await setup({ name: 'annotations', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`, '--window-size=1500,900'] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings()); await t.settings.giveConsent(rec.origin, rec.whatId);
    await t.useDrive(); return true;`);

  // One page under test: its tab, its real mouse, what its annotations look like.
  const openPage = async (name) => {
    const target = await tab(b, server.url(`/pages/${name}`));
    const s = await b.attach(target.targetId);
    await sleep(800);
    const at = await T(`return t.tabByUrl(${J(name)});`);
    const mouse = (type, x, y, more = {}) => s.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', ...more });
    return {
      ...at, targetId: target.targetId, s,
      ev: (expr) => T(`return t.page(${at.id}, ${J(expr)});`),
      marks: () => T(`return (await chrome.scripting.executeScript({ target: { tabId: ${at.id} }, func: () => globalThis.__mokalAnnotations?.debug() ?? { list: [], board: null } }))[0].result;`),
      click: async (p) => { await mouse('mouseMoved', p.x, p.y, { button: 'none' }); await mouse('mousePressed', p.x, p.y, { clickCount: 1 }); await mouse('mouseReleased', p.x, p.y, { clickCount: 1 }); },
      drag: async (a, c) => {
        await mouse('mouseMoved', a.x, a.y, { button: 'none' });
        await mouse('mousePressed', a.x, a.y, { clickCount: 1, buttons: 1 });
        for (let i = 1; i <= 6; i++) await mouse('mouseMoved', a.x + ((c.x - a.x) * i) / 6, a.y + ((c.y - a.y) * i) / 6, { buttons: 1 });
        await mouse('mouseReleased', c.x, c.y, { clickCount: 1 });
      },
      wheel: (x, y, deltaY) => s.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY }),
      image: (p) => T(`const v = t.viewMap.viewPoint(t.vision.getImageSpace(), ${p.x}, ${p.y}, (await chrome.scripting.executeScript({ target: { tabId: ${at.id} }, func: () => innerWidth }))[0].result); return { x: Math.round(v.x), y: Math.round(v.y) };`),
    };
  };
  const state = () => T('return t.tasks.getState();');
  const ended = (x) => x && !['en_cours', 'en_pause'].includes(x.status);
  const run = async (pg, request, replies, { wait = true } = {}) => {
    scripted.replies = [...replies];
    const n0 = scripted.requests.length;
    const id = `an-${Math.random().toString(36).slice(2, 9)}`;
    await T(`return t.tasks.startTask({ id: ${J(id)}, request: ${J(request)}, windowId: ${pg.windowId}, tabId: ${pg.id} });`);
    if (wait) await waitFor(async () => { const x = (await state()).task; return x?.id === id && ended(x); }, 20000);
    const x = (await state()).task;
    return { id, x, lines: (x?.steps ?? []).filter((q) => q.kind === 'line' && q.line !== 'observe').map((q) => ({ line: q.line, ...q.result })), sent: scripted.requests.slice(n0) };
  };
  // Blue dashes of Mokal in an image the brain received, around a page rectangle: number of pixels.
  const blueIn = (pg, im) => pg.s.evaluate(`(async () => { const bmp = await createImageBitmap(await (await fetch('data:${im.media_type};base64,${im.data}')).blob());
    const k = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d'); k.drawImage(bmp, 0, 0); const d = k.getImageData(0, 0, bmp.width, bmp.height).data; let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 150 && d[i + 2] - d[i] > 70 && d[i + 2] - d[i + 1] > 40) n++; return n; })()`);
  // Same drawing, in image coordinates of the moment.
  const zone = (pg, r, text) => async () => {
    const a = await pg.image({ x: r.x, y: r.y });
    const z = await pg.image({ x: r.x + r.w, y: r.y + r.h });
    return `mark zone ${a.x} ${a.y} ${z.x - a.x} ${z.y - a.y} ${J(text)}\n`;
  };
  // The image is smaller than the page: what the brain can point at is that coarse.
  const pxPerPoint = (pg) => T(`return (await chrome.scripting.executeScript({ target: { tabId: ${pg.id} }, func: () => innerWidth }))[0].result / t.vision.getImageSpace().w;`);

  await T("return await t.settings.setSettings({ image: 'standard' });");
  const D = await openPage('dessin.html');
  await openDiscussion(b, ctx.id, D.windowId, D.targetId, { focus: false });
  await b.send('Target.activateTarget', { targetId: D.targetId });
  await D.ev("(window.keys = [], addEventListener('keydown', (e) => window.keys.push(e.key), true), true)");
  // The site's drawing: a real stroke of its own pen first.
  await D.drag({ x: 700, y: 300 }, { x: 900, y: 420 });
  const site = () => D.ev("({ strokes: strokes.length, clicks: clicks.length, keys: keys.length, ink: (() => { const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; })() })");
  const site0 = await site();

  // M1, M2, M7 (first half).
  const m1 = await run(D, 'annote sans les outils du site', [
    async () => {
      const z = await zone(D, { x: 200, y: 200, w: 160, h: 90 }, 'zone une')();
      const [l1, l2, a1, a2, p1, p2, p3, tx] = await Promise.all([[420, 200], [600, 260], [420, 320], [600, 330], [200, 340], [260, 390], [330, 350], [420, 420]].map(([x, y]) => D.image({ x, y })));
      return `${z}mark line ${l1.x} ${l1.y} ${l2.x} ${l2.y} "un niveau"\nmark arrow ${a1.x} ${a1.y} ${a2.x} ${a2.y} "ici"\nmark path ${p1.x} ${p1.y} ${p2.x} ${p2.y} ${p3.x} ${p3.y}\nmark text ${tx.x} ${tx.y} "une note"\nsay "voilà"\ndone\n`;
    }, 'done\n']);
  const k = await pxPerPoint(D);
  const d1 = await D.marks();
  const by = (kind) => d1.list.find((a) => a.kind === kind);
  const tol = 2 + k;
  const site1 = await site();
  check('M1. Zone, ligne, flèche, tracé et texte à leur place ; l\'application ne reçoit rien',
    d1.list.length === 5 && close(by('zone')?.at, { x: 200, y: 200, w: 160, h: 90 }, tol) && close(by('line')?.at, { x: 420, y: 200, w: 180, h: 60 }, tol)
      && close(by('arrow')?.at, { x: 420, y: 320, w: 180, h: 10 }, tol) && close(by('path')?.at, { x: 200, y: 340, w: 130, h: 50 }, tol)
      && close(by('text')?.at, { x: 420, y: 420, w: 0, h: 0 }, tol) && J(site1) === J(site0), { d1, site0, site1, lines: m1.lines });
  check('M2. Trait pointillé, logo Mokal sur chacune, un seul compteur avec « Tout effacer »',
    d1.list.length === 5 && d1.list.every((a) => a.logo && (a.kind === 'text' || a.dashed)) && /5/.test(d1.board?.text ?? '') && /Tout effacer/.test(d1.board?.text ?? '') && !/Replacer/.test(d1.board?.text ?? ''), d1.board);
  const im1 = m1.sent[1]?.images?.[0];
  const seen1 = im1 ? await blueIn(D, im1) : 0;
  const doneHeld = m1.lines.some((l) => l.line === 'done' && l.ok === false);

  // M3.
  await D.drag({ x: 220, y: 180 }, { x: 330, y: 310 });
  await sleep(2200);
  const site3 = await site();
  const d3 = await D.marks();
  check('M3. Le crayon du site traverse une annotation : trait reçu par le site, annotations intactes',
    site3.strokes === site0.strokes + 1 && site3.ink > site0.ink && d3.list.length === 5 && d3.list.every((a) => !a.stale && a.shown), { site3, d3 });

  // M5.
  const m5 = await run(D, 'enlève la ligne', ['mark clear 2\nmark clear 42\n', 'done\n']);
  const d5 = await D.marks();
  check('M5a. mark clear 2 : une seule part ; un numéro inconnu est refusé',
    d5.list.length === 4 && !d5.list.some((a) => a.kind === 'line') && m5.lines[0]?.ok === true && m5.lines.find((l) => l.line === 'mark clear 42')?.ok === false, { d5, lines: m5.lines });

  // M7 (second half): the request above began with an image and a reading.
  const first = m5.sent[0];
  const seen2 = first?.images?.[0] ? await blueIn(D, first.images[0]) : -1;
  check('M7. L\'image après le dessin le montre, « done » l\'attend ; la demande suivante voit la page seule et la liste',
    doneHeld && seen1 > 200 && seen2 >= 0 && seen2 < seen1 / 8 && /zone une/.test(first?.lastText ?? '') && /annotation/i.test(first?.lastText ?? ''), { doneHeld, seen1, seen2, text: first?.lastText?.slice(0, 900) });

  // M6.
  await sleep(6500);
  const slow = await run(D, 'attends', ['wait 8000\n'], { wait: false });
  await sleep(1200);
  await T("return t.tasks.stopTask('bouton');");
  await waitFor(async () => { const x = (await state()).task; return x?.id === slow.id && ended(x); });
  const d6 = await D.marks();
  check('M6. Elles restent : plus de 8 s, après la fin de la demande, et quand la suivante est arrêtée', d6.list.length === 4 && d6.list.every((a) => a.shown && !a.stale), d6);

  // M16.
  await D.click(d6.board?.hide ?? { x: 1, y: 1 });
  await sleep(250);
  const h1 = await D.marks();
  await D.click(h1.board?.hide ?? { x: 1, y: 1 });
  await sleep(250);
  const h2 = await D.marks();
  check('M16. Masquer puis Afficher : cachées, puis de retour, aucune perdue', h1.list.length === 4 && h1.list.every((a) => !a.shown) && h2.list.every((a) => a.shown) && h2.list.length === 4, { h1, h2 });

  // M4.
  const site4a = await site();
  await D.click(h2.board?.erase ?? { x: 1, y: 1 });
  await sleep(300);
  const d4 = await D.marks();
  const site4 = await site();
  check('M4. « Tout effacer » : celles de Mokal partent toutes, le dessin du site reste, le site ne reçoit rien', d6.list.length === 4 && d4.list.length === 0 && !d4.board && J(site4) === J(site4a), { d4, site4a, site4 });

  // M5b.
  await run(D, 'encore', [zone(D, { x: 200, y: 200, w: 100, h: 60 }, 'a'), 'done\n']);
  const one = (await D.marks()).list.length;
  await run(D, 'enlève', ['mark clear\ndone\n']);
  const d5b = await D.marks();
  check('M5b. mark clear : toutes les annotations de Mokal, rien du site', one === 1 && d5b.list.length === 0 && J(await site()) === J(site4), { one, d5b });

  // M14.
  await T(`await t.settings.setSettings({ provider: 'openai', openai: { name: 'Local', baseUrl: ${J(server.url('/openai-local/v1'))}, model: 'mokal-script', images: false, format: 'openai' } });
    const rec = t.settings.recipient(await t.settings.getSettings()); await t.settings.giveConsent(rec.origin, rec.whatId); return true;`);
  const m14 = await run(D, 'annote', ['mark zone 10 10 50 50 "x"\nsay "c\'est dessiné"\ndone\n', 'say "je ne peux pas"\ndone\n']);
  await T("return await t.settings.setSettings({ provider: 'anthropic' });");
  const d14 = await D.marks();
  check('M14. Sans image : refusé avec la raison, la suite de la réponse n\'est pas exécutée',
    m14.lines[0]?.ok === false && /image/i.test(m14.lines[0]?.message ?? '') && !m14.lines.some((l) => /c'est dessiné/.test(l.line) && l.ok) && d14.list.length === 0, m14.lines);

  // M13.
  await T("await t.tasks.setMode('guide'); return true;");
  const m13 = await run(D, 'montre-moi', [zone(D, { x: 240, y: 200, w: 120, h: 60 }, 'regarde ici'), 'done\n']);
  const d13 = await D.marks();
  await T('await t.useDrive(); return true;');
  check('M13. Mode Guide : annotation permise, la page ne reçoit rien', d13.list.length === 1 && J(await site()) === J(site4), { d13, lines: m13.lines });

  // M15.
  const n15 = scripted.requests.length;
  const v1 = await T(`const c = t.instant.match('efface les annotations'); return c ? await t.instant.run(c, { windowId: ${D.windowId} }) : null;`);
  const d15 = await D.marks();
  const v2 = await T(`const c = t.instant.match('efface les annotations'); return c ? await t.instant.run(c, { windowId: ${D.windowId} }) : null;`);
  check('M15. « efface les annotations » : effacées sans le cerveau ; aucune sur la page : la phrase va au cerveau',
    v1?.ok === true && d15.list.length === 0 && v2?.toModel === true && scripted.requests.length === n15, { v1, v2, d15 });

  // M17, M18.
  await run(D, 'une dernière', [zone(D, { x: 200, y: 200, w: 100, h: 60 }, 'avant de partir'), 'done\n']);
  const m18a = await D.marks();
  const had = m18a.list.length;
  // A first real click: Chrome's debugging bar is then there, and the counter has moved up. This drawing
  // site counts that click as a stroke: we count just before the real one.
  let e = null, s18 = null;
  const m18 = await run(D, 'trace avec le crayon du site', [async () => {
    const p = await D.image({ x: 700, y: 640 });
    return `clickxy ${p.x} ${p.y}\nwait 600\nlook\n`;
  }, async () => {
    e = (await D.marks()).board.erase;
    s18 = (await site()).strokes;
    const [p, q] = [await D.image(e), await D.image({ x: e.x + 250, y: e.y - 200 })];
    return `drag ${p.x} ${p.y} ${q.x} ${q.y} 1500\n`;
  }, 'done\n']);
  const last = await D.ev('strokes.at(-1)');
  const m18b = await D.marks();
  check('M18. Tracé de Mokal avec l\'outil du site, parti de sous le compteur : reçu en entier par le site, rien d\'effacé',
    (await site()).strokes === s18 + 1 && Math.abs(last.x1 - e.x) < 4 && Math.abs(last.y1 - e.y) < 4 && last.moves > 2 && m18b.list.length === had, { last, e, m18b, lines: m18.lines });
  await D.s.send('Page.navigate', { url: server.url('/pages/nav-a.html?an=1') });
  await sleep(1200);
  const d17 = await D.marks();
  check('M17. Autre page dans le même onglet : il n\'en reste aucune', had === 1 && d17.list.length === 0 && !d17.board, { had, d17 });

  // --- The chart.
  const G = await openPage('graphique.html');
  await run(G, 'montre la zone', [zone(G, { x: 500, y: 150, w: 200, h: 80 }, 'zone à surveiller'), 'done\n']);
  const g0 = await G.marks();
  // M12: the site's own button is in the bottom left corner.
  const overlap = (a, c) => a && c && a.x < c.x + c.w && c.x < a.x + a.w && a.y < c.y + c.h && c.y < a.y + a.h;
  const aide = await G.ev("(() => { const r = document.getElementById('aide').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()");
  check('M12. Le compteur ne couvre aucun bouton du site', g0.board?.box && !overlap(g0.board.box, aide) && d1.board?.box, { board: g0.board, aide });

  // M9.
  const faded = async (want) => waitFor(async () => { const m = await G.marks(); return m.list.length === 1 && m.list[0].stale === want && m; }, 5000);
  await G.wheel(600, 200, 90);
  const w1 = await faded(true);
  await G.wheel(600, 200, -90);
  const w2 = await faded(false);
  await G.drag({ x: 700, y: 330 }, { x: 610, y: 330 });
  const w3 = await faded(true);
  await G.drag({ x: 610, y: 330 }, { x: 700, y: 330 });
  const w4 = await faded(false);
  await G.ev('window.shift(-80)');
  const w5 = await faded(true);
  check('M9. Graphique déplacé (molette, glisser, tout seul) : estompées et « Replacer » ; revenu en place : comme avant',
    w1 && /Replacer/.test(w1.board.text) && w1.list[0].opacity < 0.6 && w2 && !/Replacer/.test(w2.board.text) && w2.list[0].opacity === 1 && w3 && w4 && w5, { w1, w2, w3: !!w3, w4: !!w4, w5: !!w5, now: await G.marks() });

  // M10.
  scripted.replies = ['done\n'];
  const n10 = scripted.requests.length;
  const before = (await state()).task;
  const b10 = (await G.marks()).board;
  await G.click(b10?.replace ?? { x: 1, y: 1 });
  const t10 = await waitFor(async () => { const x = (await state()).task; return x?.id !== before?.id && ended(x) && x; }, 9000);
  const r10 = scripted.requests.slice(n10);
  check('M10. « Replacer » : une demande dans le chat de l\'onglet, le cerveau lit qu\'elles ne correspondent plus',
    t10 && t10.conv === before.conv && r10.length === 1 && /zone à surveiller/.test(r10[0].lastText) && /(déplac|bougé|moved)/i.test(r10[0].lastText), { t10: t10?.request, conv: [t10?.conv, before?.conv], text: r10[0]?.lastText?.slice(0, 900) });

  // M11.
  await run(G, 'efface', ['mark clear\ndone\n']);
  await G.ev("(window.scrollTo(0, 300), true)");
  await sleep(300);
  const spot = (id) => G.ev(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: 160, h: Math.round(r.height) }; })()`);
  const p0 = await spot('cible');
  const q0 = await spot('dedans');
  await run(G, 'montre', [async () => (await zone(G, p0, 'ce paragraphe')()) + (await zone(G, q0, 'cette ligne')()), 'done\n']);
  const s0 = await G.marks();
  await G.ev('(window.scrollTo(0, 380), true)');
  await sleep(500);
  const s1 = await G.marks();
  const p1 = await spot('cible');
  await G.ev("(document.getElementById('boite').scrollTop = 160, true)");
  await sleep(700);
  const s2 = await G.marks();
  await G.ev("(document.getElementById('boite').scrollTop = 0, true)");
  await sleep(700);
  const s3 = await G.marks();
  const kg = await pxPerPoint(G);
  const of = (m, txt) => m.list.find((a) => a.text === txt);
  check('M11. La page défile : l\'annotation suit son paragraphe ; un bloc qui défile la cache avec sa ligne, puis la remontre',
    s0.list.length === 2 && close(of(s1, 'ce paragraphe')?.at, { ...p1 }, 2 + 2 * kg) && of(s1, 'ce paragraphe')?.shown && of(s2, 'cette ligne')?.shown === false && of(s2, 'ce paragraphe')?.shown && of(s3, 'cette ligne')?.shown === true, { p1, s1, s2, s3 });

  // M8.
  await T("return await t.settings.setSettings({ image: 'ultra' });");
  await G.ev("(window.scrollTo(0, 0), true)");
  await sleep(400);
  const want = { x: 520, y: 160, w: 90, h: 40 };
  const onCloseup = (p) => T(`const v = t.viewMap.viewPoint(t.vision.getCloseup(), ${p.x}, ${p.y}, (await chrome.scripting.executeScript({ target: { tabId: ${G.id} }, func: () => innerWidth }))[0].result); return { x: Math.round(v.x), y: Math.round(v.y) };`);
  const m8 = await run(G, 'précis', [
    async () => { const a = await G.image({ x: 440, y: 100 }); const z = await G.image({ x: 700, y: 240 }); return `mark clear\nzoom ${a.x} ${a.y} ${z.x - a.x} ${z.y - a.y}\n`; },
    async () => { const a = await onCloseup(want); const z = await onCloseup({ x: want.x + want.w, y: want.y + want.h }); return `mark zone ${a.x} ${a.y} ${z.x - a.x} ${z.y - a.y} "précise"\n`; },
    async () => { const c = await T('const c = t.vision.getCloseup(); return c && { w: c.w, h: c.h };'); return `mark zone ${(c?.w ?? 2000) + 50} 10 40 40 "dehors"\nsay "faux"\ndone\n`; },
    'done\n', 'done\n']);
  const d8 = await G.marks();
  check('M8. Ultra éco : dessinée sur un gros plan, à sa place dans la page (2 px) ; hors du gros plan, refusée',
    d8.list.length === 1 && close(d8.list[0].at, want, 2) && m8.lines.find((l) => /dehors/.test(l.line))?.ok === false, { d8, lines: m8.lines });
} catch (e) {
  check('Suite menée à son terme', false, e.stack);
} finally {
  await teardown(ctx);
}
const ok = results.filter((r) => r.ok).length;
console.log(`${ok}/${results.length} réussis`);
process.exit(ok === results.length ? 0 : 1);
