// "Ultra thrifty" images (Dec 22 2026):
//   node test/ultra-eco.mjs
// Why: a page image of 200 tokens at most (322 in Thrifty), in which small texts stay readable
// because they are drawn larger than their surroundings. Its coordinates no longer follow one
// scale: every point goes through a map. A click by coordinates outside a listed element is first
// shown to the brain on a close-up of the page at its real size. Dedicated profile, local page,
// fake brain. Frozen scenario list, written before the code.
//  U1.  Settings: three sizes, "Ultra éco", "Économe", "Standard", in this order; Économe stays the
//       default; choosing Ultra éco is kept.
//  U2.  The image sent: 200 tokens at most, no grid; its size is given with it; the brain's
//       instructions no longer speak of a grid and explain aim.
//  U3.  clickxy on a listed button, at its place on the image: the click lands on it at once.
//  U4.  clickxy on a mark of a drawing area: nothing is clicked, the brain receives a close-up of
//       200 tokens at most, the point marked by a cross; the rest of its answer is not run.
//  U5.  Then aim X Y in the close-up: a real click, 2 px from the mark at most.
//  U6.  clickxy written again with the same point: it is a yes, the click is done there.
//  U7.  Three other points in a row without aim: refused with a reason, nothing was clicked.
//  U8.  aim without a close-up: refused with a reason, nothing clicked.
//  U9.  path: its points land on the page 3 px from the marks at most, without a check; a clickxy
//       after it is done at once (drawing).
//  U10. A page that never stops moving (a game): clickxy at once.
//  U11. zoom: 200 tokens at most, the place asked for in its middle, a visible secret field
//       blacked out; aim works in it.
//  U12. Économe and Standard: the zoom blacks out a visible secret field too (it did not), and a
//       sensitive page asks for your agreement first, as look does.
//  U13. film: the place it gives for what lit up, given to clickxy then aim, is the right one.
//  U14. reflex zone: written in image coordinates, it covers the same place on the page: one press
//       when the block enters it.
//  U15. Screen unchanged: no image sent again, and the coordinates of the previous one still hold.
//  U16. Économe and Standard: as before (640 and 1024 px wide, clickxy at once, no aim taught).
//  U17. say with a value one letter away from the page's ("719.3 KB" for "719.3 MB"): kept back
//       once, the brain is told what the page says; written again as is, it goes through. A right
//       value, a value of your request, a rewritten number ("1 245,30" for "1,245.30"): at once.
//  U18. The new image cannot be made: the Économe one goes instead, and its coordinates hold.
//  U19. Chrome's debugger photo (stream refused) gives the same image and the same coordinates.
//  U20. Task log: "Ultra éco", and tokens that match the images sent.
//  U21. An image taken in advance (thinking ahead): clickxy then aim still land right.
//  Added on Dec 22 2026, after the freeze (the first version stretched the shapes):
//  U23. An almost empty board: a circle drawn on the image is round on the page, first try.
//  U25. A close-up no longer serves once the page was scrolled: aim is refused, nothing clicked.
//  U26. A question, answered from the image: one turn, one image, nothing else asked.
//  U27. Thrifty and Standard: a value one character off is held back once too, then the right one is said.
//  U24. A page full of marks: the same circle is asked again on an image at one scale, then round;
//       a line of 3 points is drawn at once (U9).
//  U22. Preparation of the image: under 300 ms each time in this suite.

import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { openDiscussion } from './discussion.mjs';

const J = JSON.stringify;
const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 1100)}`}`);
}
async function waitFor(fn, ms = 10000, every = 40) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(every);
  }
}
const tokens = (w, h) => Math.ceil(w / 28) * Math.ceil(h / 28);
const near = (a, b, d) => !!a && !!b && Math.hypot(a.x - b.x, a.y - b.y) <= d;

const dir = buildTestExtension({ name: 'ultra-eco' });
const ctx = await setup({ name: 'ultra-eco', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`, '--window-size=1700,900'] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  const base = { provider: 'anthropic', anthropic: { baseUrl: server.url('/anthropic'), model: 'mokal-script' } };
  const first = await T('return (await t.settings.getSettings()).image;');
  await T(`await t.settings.setSettings(${J(base)});
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings()); await t.settings.giveConsent(rec.origin, rec.whatId);
    await t.useDrive(); return true;`);
  const size = (image) => T(`return await t.settings.setSettings({ image: ${J(image)} });`);

  // U1: the Settings page itself.
  {
    const s = await tab(b, `chrome-extension://${ctx.id}/app/settings.html`);
    const st = await b.attach(s.targetId);
    await waitFor(() => st.evaluate("document.documentElement.lang === 'fr' && document.getElementById('image-size')?.selectedOptions[0]?.textContent === 'Économe'"), 5000);
    const opts = await st.evaluate("[...document.getElementById('image-size').options].map((o) => [o.value, o.textContent.trim()])");
    await st.evaluate("(() => { const e = document.getElementById('image-size'); e.value = 'ultra'; e.dispatchEvent(new Event('change')); return 1; })()");
    const kept = await waitFor(async () => (await T('return (await t.settings.getSettings()).image;')) === 'ultra', 4000);
    check('U1. Réglage : Ultra éco, Économe, Standard ; Économe par défaut ; Ultra éco gardé', first === 'econome' && J(opts) === J([['ultra', 'Ultra éco'], ['econome', 'Économe'], ['standard', 'Standard']]) && kept, { first, opts, kept });
    await b.send('Target.closeTarget', { targetId: s.targetId });
  }

  const page = await tab(b, server.url('/pages/ultra.html?u=1'));
  const pg = await b.attach(page.targetId);
  await sleep(800);
  const A = await T("return t.tabByUrl('ultra.html');");
  await openDiscussion(b, ctx.id, A.windowId, page.targetId, { focus: false });
  await b.send('Target.activateTarget', { targetId: page.targetId });
  const inPage = (expr) => T(`return t.page(${A.id}, ${J(expr)});`);
  const mark = (name) => inPage(`window.marks.find((m) => m.name === ${J(name)})`);
  const log = (type) => inPage(`window.log.filter((e) => e.type === ${J(type)})`);
  const clear = () => inPage('(window.log = [], window.scrollTo(0, 0), true)');
  // A page point on the image the brain has now (what a perfect brain would answer).
  const onImage = (p) => T(`const s = t.vision.getImageSpace(); const v = t.viewMap.viewPoint(s, ${p.x}, ${p.y}, (await chrome.scripting.executeScript({ target: { tabId: ${A.id} }, func: () => innerWidth }))[0].result); return { x: Math.round(v.x), y: Math.round(v.y) };`);
  const onCloseup = (p) => T(`const s = t.vision.getCloseup(); const v = t.viewMap.viewPoint(s, ${p.x}, ${p.y}, (await chrome.scripting.executeScript({ target: { tabId: ${A.id} }, func: () => innerWidth }))[0].result); return { x: Math.round(v.x), y: Math.round(v.y) };`);
  // Pixels of an image sent, read in the page: size, and colours at some points.
  const pixels = (im, pts = []) => pg.evaluate(`(async () => { const bmp = await createImageBitmap(await (await fetch('data:${im.media_type};base64,${im.data}')).blob()); const c = new OffscreenCanvas(bmp.width, bmp.height); const g = c.getContext('2d'); g.drawImage(bmp, 0, 0); const d = g.getImageData(0, 0, bmp.width, bmp.height).data; let pink = 0, black = 0, redText = 0; for (let i = 0; i < d.length; i += 4) { if (d[i] > 170 && d[i + 1] < 110 && d[i + 2] > 130) pink++; if (d[i] < 14 && d[i + 1] < 14 && d[i + 2] < 14) black++; } return { w: bmp.width, h: bmp.height, pink, black, at: ${J(pts)}.map(([x, y]) => [...d.slice((y * bmp.width + x) * 4, (y * bmp.width + x) * 4 + 3)]) }; })()`);
  let k = 0;
  async function run(replies, { request = 'essai', wait = 20000, during = null } = {}) {
    scripted.replies = replies.map((f) => (typeof f === 'function' ? async (q) => { try { return await f(q); } catch (e) { console.log(`     réponse impossible : ${String(e.message).slice(0, 160)}`); return 'done\n'; } } : f));
    const n0 = scripted.requests.length;
    const id = `u-${++k}`;
    const go = await T(`return t.tasks.startTask(${J({ id, request, windowId: A.windowId, tabId: A.id })});`);
    if (!go?.ok) console.log(`     tâche non lancée : ${J(go)}`);
    const x = await waitFor(async () => { const v = await T('return t.tasks.getState().task;'); if (during) await during(v); if (v?.id === id && v.status === 'en_pause' && v.pause?.code === 'user_took_over') { console.log('     une vraie touche ou un vrai clic est arrivé dans la fenêtre du banc : tâche reprise'); await T('return t.tasks.resumeTask();'); } return v?.id === id && !['en_cours', 'en_pause'].includes(v.status) && v; }, wait);
    const reqs = scripted.requests.slice(n0);
    return { task: x, status: x?.status, says: (x?.steps ?? []).filter((s) => s.result?.say && s.result.ok).map((s) => s.result.message), images: x?.images ?? [], sent: reqs.map((q) => q.images), texts: reqs.map((q) => q.lastText), systems: reqs.map((q) => J(q.body?.system ?? '')), steps: (x?.steps ?? []).filter((s) => s.kind === 'line').map((s) => ({ line: s.line, ok: s.result?.ok, code: s.result?.code, message: s.result?.message })) };
  }
  const short = (r) => ({ status: r.status, steps: r.steps, sent: r.sent.map((l) => l.length), texts: r.texts.map((x) => String(x).slice(-350)) });
  const prep = [];
  let r24 = null;

  // Chrome's debugging bar opens at the first capture and resizes the page.
  await run(['wait 100\n', 'done\n']);
  await sleep(500);

  // U2, U3.
  await clear();
  const btn = await inPage("(() => { const r = document.getElementById('valider').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
  let r = await run([async () => { const p = await onImage(btn); return `clickxy ${p.x} ${p.y}\n`; }, 'done\n']);
  prep.push(...r.images);
  let im = r.sent[0]?.[0] && await pixels(r.sent[0][0]);
  check('U2. Image envoyée : 200 tokens au plus, sans grille, taille donnée ; consigne sans grille, avec aim',
    im && tokens(im.w, im.h) <= 200 && im.pink === 0 && r.texts[0].includes(`${im.w} × ${im.h}`) && !/carry a grid/.test(r.systems[0]) && /close-up/.test(r.systems[0]), { im, system: r.systems[0]?.match(/.{60}grid.{60}/)?.[0], ...short(r) });
  let c = await log('click');
  check('U3. clickxy sur un bouton de la liste : clic tout de suite, sur lui', c.length === 1 && c[0].on === 'valider' && c[0].trusted && r.sent.length === 2, { c, ...short(r) });

  // U4, U5.
  await clear();
  const m = await mark('P35');
  let seen4 = null;
  r = await run([async () => { const p = await onImage(m); return `clickxy ${p.x} ${p.y}\nkeys "non"\n`; }, async () => { seen4 = await log('pointerdown'); const p = await onCloseup(m); return `aim ${p.x} ${p.y}\n`; }, 'done\n']);
  prep.push(...r.images);
  im = r.sent[1]?.[0] && await pixels(r.sent[1][0]);
  check('U4. clickxy hors élément : rien de cliqué, un gros plan de 200 tokens au plus avec la croix, le reste non exécuté',
    seen4?.length === 0 && r.sent[1]?.length === 1 && im && tokens(im.w, im.h) <= 200 && im.pink > 20 && /aim/.test(r.texts[1]) && (await log('keydown')).length === 0, { seen4, im, ...short(r) });
  c = await log('pointerdown');
  check('U5. aim dans le gros plan : vrai clic à 2 px du repère au plus', c.length === 1 && c[0].trusted && near(c[0], m, 2), { c, m, ...short(r) });

  // U6.
  await clear();
  let again = '';
  r = await run([async () => { const p = await onImage(m); again = `clickxy ${p.x} ${p.y}\n`; return again; }, () => again, 'done\n']);
  c = await log('pointerdown');
  check('U6. Même clickxy réécrit : c\'est un oui, clic à cet endroit', c.length === 1 && near(c[0], m, 4) && r.sent.length === 3, { c, m, ...short(r) });

  // U7.
  await clear();
  const four = await Promise.all(['P11', 'P22', 'P33', 'P44'].map(mark));
  const ask = (p) => async () => { const v = await onImage(p); return `clickxy ${v.x} ${v.y}\n`; };
  r = await run([...four.map(ask), 'done\n']);
  check('U7. Trois autres points de suite sans aim : refus expliqué, rien de cliqué', (await log('pointerdown')).length === 0 && r.steps.filter((s) => /^clickxy/.test(s.line)).at(-1)?.code === 'aim_lost', short(r));

  // U28 (Dec 22 2026, code review): the count is of close-ups in a row. An action that succeeds in
  // between starts it again.
  await clear();
  r = await run([ask(four[0]), ask(four[1]), ask(four[2]), 'press "Escape"\n', ask(four[3]), 'done\n']);
  check('U28. Trois gros plans, une touche envoyée, puis un autre point : gros plan, pas de refus', r.steps.filter((s) => /^clickxy/.test(s.line)).length === 4 && !r.steps.some((s) => s.code === 'aim_lost') && r.steps.some((s) => /^press/.test(s.line) && s.ok), { steps: r.steps.map((s) => [s.line, s.ok, s.code, String(s.message).slice(0, 70)]) });

  // U8.
  await clear();
  r = await run(['aim 100 100\n', 'done\n']);
  check('U8. aim sans gros plan : refus expliqué, rien de cliqué', (await log('pointerdown')).length === 0 && r.steps.find((s) => /^aim/.test(s.line))?.code === 'aim_no_closeup' && r.steps.find((s) => /^aim/.test(s.line)).message.length > 20, short(r));

  // U9.
  await clear();
  const [d1, d2, d3, d4] = await Promise.all(['P21', 'P24', 'P54', 'P57'].map(mark));
  r = await run([async () => { const q = await Promise.all([d1, d2, d3].map(onImage)); return `path ${q.map((p) => `${p.x} ${p.y}`).join(' ')}\n`; }, async () => { const p = await onImage(d4); return `clickxy ${p.x} ${p.y}\n`; }, 'look\n', 'done\n']);
  const down = await log('pointerdown');
  const up = await log('pointerup');
  check('U9. path : départ et arrivée à 3 px des repères au plus, sans vérification ; clickxy ensuite sans vérification',
    near(down[0], d1, 3) && near(up[0], d3, 3) && down.length === 2 && near(down[1], d4, 4), { down, up, d1, d3, d4, ...short(r) });

  // U10. 12 px: the marks slide, so the place aimed at may lie under an enlarged label.
  await clear();
  await inPage('window.move(true)');
  r = await run(['wait 200\n', 'look\n', async () => { const p = await onImage(d2); return `clickxy ${p.x} ${p.y}\n`; }, 'done\n']);
  c = await log('pointerdown');
  await inPage('window.move(false)');
  check('U10. Page qui bouge sans arrêt : clickxy tout de suite', c.length === 1 && near(c[0], d2, 12), { c, d2, ...short(r) });

  // U11.
  await clear();
  await inPage("(document.getElementById('mdp').style.display = 'block', true)");
  await T('t.autoAllowSensitive(true); return true;');
  const sec = await inPage("(() => { const q = document.getElementById('mdp').getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()");
  const seven = await mark('P62');
  let zoomAt = null;
  r = await run(['look\n', async () => { const p = await onImage(sec); return `zoom ${Math.max(0, p.x - 20)} ${Math.max(0, p.y - 10)} 40 20\n`; }, async () => { zoomAt = await onCloseup(sec); return 'done\n'; }], { wait: 25000 });
  const zi = r.sent.findIndex((l, i) => i > 0 && /[Gg]ros plan/.test(r.texts[i] ?? '') && l.length);
  im = zi > 0 && await pixels(r.sent[zi].at(-1), [[Math.min(500, zoomAt?.x ?? 0), Math.min(300, zoomAt?.y ?? 0)]]);
  check('U11a. zoom : 200 tokens au plus, champ secret noirci', im && tokens(im.w, im.h) <= 200 && im.at[0].every((v) => v < 16) && im.black > 3000, { zi, zoomAt, im, ...short(r) });
  await inPage("(document.getElementById('mdp').style.display = 'none', true)");
  await clear();
  r = await run(['look\n', async () => { const p = await onImage(seven); return `zoom ${Math.max(0, p.x - 15)} ${Math.max(0, p.y - 10)} 30 20\n`; }, async () => { const p = await onCloseup(seven); return `aim ${p.x} ${p.y}\n`; }, 'done\n']);
  c = await log('pointerdown');
  check('U11b. aim dans un zoom : clic à 2 px du repère au plus', c.length === 1 && near(c[0], seven, 2), { c, seven, ...short(r) });

  // U12.
  await inPage("(document.getElementById('mdp').style.display = 'block', true)");
  for (const mode of ['econome', 'standard']) {
    await size(mode);
    r = await run(['look\n', async () => { const p = await onImage(sec); return `zoom ${p.x - 40} ${p.y - 15} 80 30\n`; }, 'done\n'], { wait: 25000 });
    const last = r.sent.flat().at(-1);
    im = last && await pixels(last, [[Math.round((await pixels(last)).w / 2), Math.round((await pixels(last)).h / 2)]]);
    check(`U12. ${mode} : le zoom noircit le champ secret`, r.steps.some((s) => /^zoom/.test(s.line) && s.ok) && im?.at[0].every((v) => v < 16), { im, ...short(r) });
  }
  await T('t.autoAllowSensitive(false); return true;');
  let paused = null;
  r = await run(['zoom 10 10 100 50\n', 'done\n'], { wait: 8000, during: async (v) => { if (v?.pause?.code === 'sensitive_site') { paused ??= v.steps?.filter((s) => s.kind === 'line').length ?? 0; await T('return t.tasks.stopTask();'); } } });
  check('U12. Page sensible : ton accord est demandé avant toute image', paused !== null && r.sent.flat().length === 0, { paused, ...short(r) });
  await inPage("(document.getElementById('mdp').style.display = 'none', true)");
  await size('ultra');

  // U13.
  await clear();
  const fl = await mark('P48');
  let said = null;
  // The film may also hold Mokal's own overlay going away: the place nearest to the flash, which
  // must be within 16 px of it on the image (the film's own squares are 10 px of 640 wide).
  const litNear = async (text, p) => { const o = await onImage(p); return [...String(text).matchAll(/s'(?:allume|éteint) en \((\d+), (\d+)\)/g)].map((q) => ({ x: +q[1], y: +q[2], off: Math.round(Math.hypot(q[1] - o.x, q[2] - o.y)) })).sort((a, z) => a.off - z.off)[0] ?? null; };
  r = await run(['look\n', () => { setTimeout(() => inPage(`(() => { const q = document.getElementById('plan').getBoundingClientRect(); return window.flash(${fl.x} - q.left - 1, ${fl.y} - q.top - 1); })()`), 900); return 'film 2\n'; }, async ({ last }) => { said = await litNear(last, fl); return said ? `clickxy ${said.x} ${said.y}\n` : 'done\n'; }, async () => { const p = await onCloseup(fl); return `aim ${p.x} ${p.y}\n`; }, 'done\n']);
  c = await log('pointerdown');
  check('U13. film : l\'endroit donné, repris par clickxy puis aim, est le bon', said?.off <= 16 && c.length === 1 && near(c[0], fl, 3), { said, c, fl, ...short(r) });

  // U14.
  await clear();
  r = await run(['look\n', async () => { const p = await onImage({ x: 200, y: 290 }); const q = await onImage({ x: 260, y: 350 }); setTimeout(() => inPage('(window.blockAt = window.block(), true)'), 1500); return `reflex zone ${p.x} ${p.y} ${q.x - p.x} ${q.y - p.y} key "a" for 4\n`; }, 'done\n'], { wait: 25000 });
  const press = await log('keydown');
  const t0 = await inPage('window.blockAt');
  // The block's front edge enters the zone (260) after 20 steps of 16 ms, and leaves it (170) after 35.
  check('U14. reflex zone : une seule touche, quand le bloc entre dans la zone de la page', press.length === 1 && press[0].at - t0 > 250 && press[0].at - t0 < 800, { press, t0, ...short(r) });

  // U15.
  await clear();
  await sleep(800); // the block of U14 is gone from the stream too
  r = await run(['wait 300\n', async () => { const p = await onImage(m); return `clickxy ${p.x} ${p.y}\n`; }, async () => { const p = await onCloseup(m); return `aim ${p.x} ${p.y}\n`; }, 'done\n']);
  c = await log('pointerdown');
  check('U15. Écran inchangé : aucune image renvoyée, les coordonnées de la précédente valent encore', r.sent[1]?.length === 0 && r.sent[2]?.length === 1 && c.length === 1 && near(c[0], m, 2), { c, ...short(r) });

  // U16.
  for (const [mode, w] of [['econome', 640], ['standard', 1024]]) {
    await size(mode);
    await clear();
    r = await run([async () => { const p = await onImage(m); return `clickxy ${p.x} ${p.y}\n`; }, 'done\n']);
    im = r.sent[0]?.[0] && await pixels(r.sent[0][0]);
    c = await log('pointerdown');
    check(`U16. ${mode} : comme avant (${w} px, grille, clickxy tout de suite, aim non enseigné)`, im?.w === w && im.pink > 30 && c.length === 1 && near(c[0], m, 3) && /carry a grid/.test(r.systems[0]) && !/aim X Y/.test(r.systems[0]), { im, c, m, ...short(r) });
  }
  await size('ultra');

  // U17.
  const wrong = 'say "Le fichier walnut-748e.docx pèse 719.3 KB."\ndone\n';
  r = await run([wrong, 'say "Le fichier walnut-748e.docx pèse 719.3 MB."\ndone\n']);
  check('U17a. Valeur à une lettre près : retenue une fois, la page est citée au cerveau, la bonne phrase passe', r.sent.length === 2 && /719\.3 MB/.test(r.texts[1]) && J(r.says) === J(['Le fichier walnut-748e.docx pèse 719.3 MB.']) && r.status === 'terminee', { says: r.says, ...short(r) });
  r = await run([wrong, wrong]);
  check('U17b. Réécrite telle quelle : elle passe', r.sent.length === 2 && r.says.length === 1 && /719\.3 KB/.test(r.says[0]) && r.status === 'terminee', { says: r.says, ...short(r) });
  r = await run(['say "La référence est ZB-421M0 et willow-235g.png pèse 997,3 KB, thistle-941g.pdf 929.5 MB."\ndone\n']);
  check('U17c. Valeurs justes, nombre réécrit à la française : dites tout de suite', r.sent.length === 1 && r.says.length === 1, { says: r.says, ...short(r) });
  r = await run(['say "Je ne trouve pas walnut-748f.docx."\ndone\n'], { request: 'trouve walnut-748f.docx' });
  check('U17d. Valeur de ta demande : dite tout de suite', r.sent.length === 1 && r.says.length === 1, { says: r.says, ...short(r) });

  // U18.
  await clear();
  await T('globalThis.__mokalUltraFails = true; return true;');
  r = await run([async () => { const p = await onImage(m); return `clickxy ${p.x} ${p.y}\n`; }, 'done\n']);
  await T('globalThis.__mokalUltraFails = false; return true;');
  im = r.sent[0]?.[0] && await pixels(r.sent[0][0]);
  c = await log('pointerdown');
  check('U18. Nouvelle image impossible : l\'image Économe part à la place, ses coordonnées valent', im?.w === 640 && c.length === 1 && near(c[0], m, 3), { im, c, m, ...short(r) });

  // U19.
  await clear();
  await T('t.capture.testHooks.noStream = true; await t.capture.stopStream(); return true;');
  r = await run([async () => { const p = await onImage(m); return `clickxy ${p.x} ${p.y}\n`; }, async () => { const p = await onCloseup(m); return `aim ${p.x} ${p.y}\n`; }, 'done\n']);
  await T('t.capture.testHooks.noStream = false; return true;');
  prep.push(...r.images);
  im = r.sent[0]?.[0] && await pixels(r.sent[0][0]);
  c = await log('pointerdown');
  check('U19. Photo du débogueur : même image, mêmes coordonnées', r.images[0]?.via === 'debugger' && im && tokens(im.w, im.h) <= 200 && c.length === 1 && near(c[0], m, 2), { via: r.images.map((i) => i.via), im, c, m, ...short(r) });

  // U20.
  const text = await T(`return t.journal(${J(r.task)});`);
  const expected = r.images.filter((i) => i.kind !== 'same').reduce((n, i) => n + tokens(i.w, i.h), 0);
  check('U20. Journal : « Ultra éco » et les tokens des images envoyées', /Ultra éco/.test(text) && r.images.length >= 2 && new RegExp(`≈ ?${expected}\\b`).test(text.replace(/[\s\u202f\u00a0](?=\d{3})/g, '')), { expected, line: text.split('\n').filter((l) => /Images|×/.test(l)) });

  // U21.
  await clear();
  await T(`await t.settings.setSettings({ anticipate: { preRead: true, thinkAhead: true } }); return true;`);
  scripted.replies = [async () => { const p = await onImage(m); return `clickxy ${p.x} ${p.y}\n`; }];
  const n21 = scripted.requests.length;
  for (let i = 0; i < 2; i++) { await T(`return await t.anticipate.signal({ tabId: ${A.id}, windowId: ${A.windowId}, text: 'clique le repère' });`); await sleep(900); }
  await waitFor(() => scripted.requests.length > n21, 6000);
  await sleep(600);
  const early = scripted.requests.length - n21;
  r = await run([async () => { const p = await onCloseup(m); return `aim ${p.x} ${p.y}\n`; }, 'done\n'], { request: 'clique le repère' });
  c = await log('pointerdown');
  check('U21. Image prise en avance : clickxy puis aim tombent juste', early === 1 && r.task?.anticipated?.think === 'used' && c.length === 1 && near(c[0], m, 2), { early, anticipated: r.task?.anticipated, c, m, ...short(r) });

  // U23, U24: a circle of 24 points, as a brain draws it on the image it has.
  await T(`await t.settings.setSettings({ anticipate: { preRead: true, thinkAhead: false } }); return true;`);
  const circle = async (p) => { const c0 = await onImage(p); return `path ${Array.from({ length: 25 }, (_, i) => `${Math.round(c0.x + 40 * Math.cos((i * Math.PI) / 12))} ${Math.round(c0.y + 40 * Math.sin((i * Math.PI) / 12))}`).join(' ')}\n`; };
  const roundness = (l) => { const w = Math.max(...l.map((e) => e.x)) - Math.min(...l.map((e) => e.x)); const h = Math.max(...l.map((e) => e.y)) - Math.min(...l.map((e) => e.y)); return { n: l.length, w, h, ratio: w / h }; };
  const track = "(window.track = [], window.tracking ??= (window.addEventListener('pointermove', (e) => { if (e.buttons) window.track.push({ x: e.clientX, y: e.clientY }); }, true), 1), true)";
  await inPage(`(document.body.dataset.old = '1', document.querySelectorAll('header, table').forEach((e) => { e.style.display = 'none'; }), document.getElementById('plan').getContext('2d').clearRect(0, 0, 700, 440), true)`);
  await inPage(track);
  r = await run([() => circle({ x: 770, y: 280 }), 'done\n']);
  let round = roundness(await inPage('window.track'));
  check('U23. Page presque vide : un rond tracé sur l’image est rond sur la page, du premier coup', round.ratio > 0.9 && round.ratio < 1.1 && round.n > 10 && r.images.every((i) => i.kind === 'same' || tokens(i.w, i.h) <= 200), { round, ...short(r) });
  await inPage(`(document.querySelectorAll('header, table').forEach((e) => { e.style.display = ''; }), window.move(false), true)`);
  await inPage(track);
  r = await run([() => circle({ x: 770, y: 280 }), async () => { r24 = (await inPage('window.track')).length; return circle({ x: 770, y: 280 }); }, 'done\n']);
  round = roundness(await inPage('window.track'));
  check('U24. Page chargée : le tracé est redemandé sur une image à la même échelle partout, puis rond', r24 === 0 && round.ratio > 0.9 && round.ratio < 1.1 && round.n > 10 && r.images.every((i) => i.kind === 'same' || tokens(i.w, i.h) <= 200), { r24, round, ...short(r) });

  // U25.
  await clear();
  await inPage("(document.body.style.height = '3000px', true)");
  r = await run([async () => { const p = await onImage(m); return `clickxy ${p.x} ${p.y}\n`; }, async () => { const p = await onCloseup(m); return `scroll down\naim ${p.x} ${p.y}\n`; }, 'done\n']);
  check('U25. Gros plan périmé (page défilée depuis) : aim refusé, rien de cliqué', (await log('pointerdown')).length === 0 && r.steps.find((s) => /^aim/.test(s.line))?.code === 'aim_no_closeup', short(r));

  // U26, U27.
  await clear();
  await inPage("(document.body.style.height = '', true)");
  scripted.requests = [];
  r = await run(['say "La page montre un plan avec des repères."\ndone\n'], { request: 'il se passe quoi sur cette page ?' });
  check('U26. Question sur ce qui est à l’écran : un seul tour, une seule image', r.status === 'terminee' && scripted.requests.length === 1 && r.sent.length === 1 && r.sent[0].length === 1, short(r));
  for (const mode of ['econome', 'standard']) {
    await size(mode);
    r = await run([wrong, 'say "Le fichier walnut-748e.docx pèse 719.3 MB."\ndone\n'], { request: 'quelle est la référence ?' });
    const says = r.steps.filter((s) => /^say/.test(s.line));
    check(`U27. ${mode} : valeur à une lettre près retenue une fois, puis la bonne est dite`, says.length === 2 && says[0].code === 'say_doubtful' && says[1].ok, short(r));
  }
  // U29: a sentence kept back is a note for the brain: never read aloud.
  await T(`const any = (await t.tts.localVoices())[0]; await t.settings.setSettings({ voice: { reply: 'toujours', voiceName: any?.name ?? '' } });
    globalThis.__said = []; globalThis.__speak = chrome.tts.speak.bind(chrome.tts);
    chrome.tts.speak = (text, o, cb) => { globalThis.__said.push(String(text)); return globalThis.__speak(text, o, cb); }; return true;`);
  r = await run([wrong, 'say "Le fichier walnut-748e.docx pèse 719.3 MB."\ndone\n'], { request: 'quelle est la référence ?' });
  const aloud = await waitFor(async () => { const l = await T('return globalThis.__said;'); return l.some((x) => /719\.3/.test(x)) && l; }, 3000);
  check('U29. Phrase retenue : jamais lue à voix haute, seule la bonne l\'est', r.steps.some((s) => s.code === 'say_doubtful') && J(aloud) === J(['Le fichier walnut-748e.docx pèse 719.3 MB.']), { aloud: await T('return globalThis.__said;'), ...short(r) });
  await T("chrome.tts.speak = globalThis.__speak; await t.settings.setSettings({ voice: { reply: 'jamais' } }); return true;");
  // U30: a page that does not scroll, whose content does, inside a block.
  await size('econome');
  await clear();
  await inPage("(() => { const d = document.createElement('div'); d.id = 'boite'; d.style.cssText = 'position:fixed;inset:0;overflow:auto;background:#fff;z-index:9'; d.innerHTML = '<p>Message</p>'.repeat(200); document.body.append(d); document.documentElement.style.overflow = 'hidden'; document.body.style.height = '100px'; document.body.style.overflow = 'hidden'; return true; })()");
  r = await run(['done\n'], { request: 'résume la conversation' });
  check('U30. Liste qui défile dans un bloc : « la page continue », pas « toute la page est à l\'écran »', /continue hors de l'écran/i.test(r.texts[0]) && !/toute la page est à l'écran/i.test(r.texts[0]), short(r));
  await inPage("(document.getElementById('boite').remove(), document.documentElement.style.overflow = '', document.body.style.overflow = '', document.body.style.height = '', true)");
  await size('ultra');

  // U22.
  const ms = prep.filter((i) => i.kind === 'full' && i.taille === 'ultra').map((i) => i.prepMs);
  console.log(`     relevé U22 : ${prep.filter((i) => i.kind === 'full').map((i) => `${Math.round(i.prepMs)} (${i.via}, ${i.page ?? ''})`).join(', ')} ms`);
  check('U22. Préparation de chaque image : moins de 300 ms', ms.length >= 3 && ms.every((v) => v < 300), ms);
} catch (e) {
  check('Suite sans erreur', false, String(e?.stack ?? e));
} finally {
  await teardown(ctx);
}
const ko = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - ko} réussis, ${ko} en échec`);
process.exit(ko ? 1 : 0);
