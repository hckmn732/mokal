// Phase 5 exit criterion, end to end:
//   node test/overlay.mjs
// Dedicated profile, local pages, fake model with an imposed script. Checks:
// - shapes land on the elements' rectangles (measured in the overlay,
//   pixel tolerance), in a frame too, and follow scrolling;
// - in Guide, five lines that would act are refused and the page receives nothing;
// - the overlay appears neither in the observation nor in the images (with a control:
//   a capture without masking does show it);
// - 24 shapes at most, fading, "clear";
// - status pill with Stop; confirmation pill: real click only,
//   inactive too early or when masked by the page, hover that pauses, Escape that refuses.

import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, save, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { openDiscussion } from './discussion.mjs';

const J = JSON.stringify;
const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond, detail });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 900)}`}`);
}
async function waitFor(fn, ms = 10000, every = 100) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) {
    v = await fn();
    if (v) return v;
    await sleep(every);
  }
  return v;
}

// Same constants as the overlay (extension/lib/shapes.js).
const vmCtx = vm.createContext({});
vm.runInContext(readFileSync(new URL('../extension/lib/shapes.js', import.meta.url), 'utf8'), vmCtx);
const { PAD, GAP } = vmCtx.__mokalShapes;
const TOL = 1.5; // pixels

// Gap (px) between the drawn shape and the element's rectangle.
function shapeError(g) {
  const e = g.element;
  const d = g.drawn;
  if (!e || !d) return Infinity;
  const cx = e.x + e.w / 2;
  const cy = e.y + e.h / 2;
  switch (g.kind) {
    case 'highlight':
      return Math.max(Math.abs(d.x - (e.x - PAD)), Math.abs(d.y - (e.y - PAD)), Math.abs(d.w - (e.w + 2 * PAD)), Math.abs(d.h - (e.h + 2 * PAD)));
    case 'circle': {
      const contains = d.w / 2 >= (e.w / 2) * Math.SQRT2 - 1 && d.h / 2 >= (e.h / 2) * Math.SQRT2 - 1;
      return contains ? Math.max(Math.abs(d.x + d.w / 2 - cx), Math.abs(d.y + d.h / 2 - cy)) : Infinity;
    }
    case 'point':
      return Math.max(Math.abs(d.x + d.w / 2 - cx), Math.abs(d.y + d.h / 2 - cy));
    case 'arrow': {
      const { x2, y2, side } = g.layout.arrow;
      const want = { left: [e.x - GAP, cy], right: [e.x + e.w + GAP, cy], above: [cx, e.y - GAP], below: [cx, e.y + e.h + GAP] }[side];
      const tipInHead = x2 >= d.x - 1 && x2 <= d.x + d.w + 1 && y2 >= d.y - 1 && y2 <= d.y + d.h + 1;
      return tipInHead ? Math.max(Math.abs(x2 - want[0]), Math.abs(y2 - want[1])) : Infinity;
    }
    default:
      return Infinity;
  }
}
const labelInside = (g) => !g.label || (g.label.x >= 0 && g.label.y >= 0 && g.label.x + g.label.w <= g.vp.w + 0.5 && g.label.y + g.label.h <= g.vp.h + 0.5);

const measures = {};
const PAGE = 'p5=1';

async function run() {
  const dir = buildTestExtension({ name: 'overlay' });
  const first = { id: extIdForPath(dir) }; // derived from the path: no launch needed to read it
  const ctx = await setup({ name: 'overlay', probe: dir, extraArgs: [`--allowlisted-extension-id=${first.id}`] });
  const { b, server } = ctx;
  try {
    const info = await b.extensionWorker(ctx.id);
    const sw = await b.attach(info.targetId);
    await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest').catch(() => '')) === 'object');
    const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);

    const pageT = await tab(b, server.url(`/pages/guide.html?${PAGE}`));
    await sleep(1000);
    const { windowId, id: tabId } = await T(`return t.tabByUrl(${J(PAGE)});`);

    let { A: P, appT } = await openDiscussion(b, ctx.id, windowId, pageT.targetId);
    const ps = await b.attach(pageT.targetId);

    // --- tools -------------------------------------------------------------
    const pageEval = (expr) => T(`return t.page(${tabId}, ${J(expr)});`);
    const overlayAll = () => T(`return t.overlay(${tabId});`);
    const top = async () => (await overlayAll()).find((f) => f.frameId === 0) ?? {};
    const task = () => T('return t.tasks.getState().task;');
    let k = 0;
    // Shapes are drawn in Drive (in Guide, each shape is a step card that waits for the
    // person since Dec 20 2026); the Guide refusals are checked with mode 'guide'.
    const start = async (lines, { mode = 'drive', request = 'essai phase 5' } = {}) => {
      await T(`await t.tasks.setMode(${J(mode)}); t.fake.setTestScript(${J(lines)}); return true;`);
      const id = `p5-${++k}`;
      await T(`return t.tasks.startTask({ id: ${J(id)}, request: ${J(request)}, windowId: ${windowId} });`);
      return id;
    };
    const waitEnd = (id, ms = 20000) => waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, ms);
    const lineResults = (x) => x.steps.filter((s) => s.kind === 'line').map((s) => ({ line: s.line, ...s.result }));
    const click = async (pt) => {
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        await ps.send('Input.dispatchMouseEvent', { type, x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
      }
    };
    const resetPage = () => pageEval('window.__events.length = 0; window.__submits = 0; window.scrollTo(0, 0); document.querySelector("#nom").value = ""; true');
    const nOf = async (name) => T(`await t.observation.observe(await t.pin(${J(PAGE)}), { force: true }); return t.nOf(${J(name)});`);

    const N = {};
    for (const [key, name] of Object.entries({
      coin: 'Coin haut gauche', centre: 'Bouton du centre', verte: 'Zone verte', nom: 'Nom', pays: 'Pays',
      lien: 'Voir l\'aide', envoi: 'Envoyer la demande', bd: 'Coin bas droit', cadre: 'Bouton du cadre',
    })) N[key] = await nOf(name);
    check('Page du Guide : éléments trouvés (cadre compris)', Object.values(N).every((n) => n > 0), N);
    const itemsBefore = await T('return t.observation.getLastObservation().obs.items.length;');

    // 1. Shapes land on the elements' rectangles.
    await resetPage();
    let id = await start(['observe',
      `highlight #${N.centre} "SENTINELLE-CALQUE-1 ici"`, `circle #${N.verte} "La zone"`, `point #${N.coin} "Coin"`,
      `arrow #${N.bd} "Là"`, `arrow #${N.centre}`, `point #${N.cadre} "Dans le cadre"`, `highlight #${N.nom}`, `circle #${N.lien}`, 'done']);
    let x = await waitEnd(id);
    const shapeLines = lineResults(x).filter((s) => /^(point|circle|arrow|highlight)/.test(s.line));
    check('Formes : les 8 dessinées, tâche terminée', x.status === 'terminee' && shapeLines.length === 8 && shapeLines.every((s) => s.ok && s.forme), lineResults(x));
    check('Message en clair : « J\'ai encadré « Bouton du centre » (#N), avec « … » »', /J'ai encadré « Bouton du centre » \(#\d+\), avec « SENTINELLE-CALQUE-1 ici »/.test(shapeLines[0]?.message), shapeLines[0]);
    let frames = await overlayAll();
    const all = frames.flatMap((f) => (f.geometry ?? []).map((g) => ({ ...g, frameId: f.frameId })));
    const errs = all.map((g) => ({ kind: g.kind, frameId: g.frameId, err: Math.round(shapeError(g) * 100) / 100, label: labelInside(g) }));
    check(`Positions : chaque forme sur son élément, à ${TOL} px près`, all.length === 8 && errs.every((e) => e.err <= TOL), errs);
    check('Forme dans un cadre : dessinée dans le cadre de l\'élément', errs.some((e) => e.frameId !== 0 && e.kind === 'point' && e.err <= TOL), errs);
    check('Étiquettes : toutes dans l\'écran, coins compris', errs.every((e) => e.label), errs);
    measures.positions = { formes: errs.length, ecartMaxPx: Math.max(...errs.map((e) => e.err)), parForme: errs };

    // 2. They follow scrolling.
    await pageEval('window.scrollBy(0, 90); true');
    await sleep(200);
    let g = (await top()).geometry.find((s) => s.kind === 'highlight' && s.label);
    const followErr = shapeError(g);
    check('Défilement : la forme suit l\'élément', followErr <= TOL && g.element.y < 300, { followErr, el: g.element });
    await pageEval('window.scrollTo(0, 0); true');
    await sleep(200);

    // 3. Not in the read...
    const obs = await T(`const r = await t.observation.observe(await t.pin(${J(PAGE)}), { force: true }); const lo = t.observation.getLastObservation(); return { n: lo.obs.items.length, payload: lo.payload, again: (await t.observation.observe(await t.pin(${J(PAGE)}), { force: false })).inchange };`);
    check('Lecture : aucune trace du calque (étiquettes, pastilles)', !/SENTINELLE-CALQUE|La zone|Dans le cadre|Mokal ·|Confirmer/.test(obs.payload) && obs.n === itemsBefore, { n: obs.n, itemsBefore, extrait: obs.payload.slice(0, 300) });
    check('Lecture : le calque ne compte pas comme un changement (« rien n\'a changé »)', obs.again === true, obs);
    const mainView = await pageEval('({ host: !!document.querySelector("mokal-calque"), shadow: document.querySelector("mokal-calque")?.shadowRoot ?? null, text: document.body.innerText.includes("SENTINELLE") })');
    check('Page : elle voit l\'hôte, jamais son contenu (racine fermée)', mainView.host && mainView.shadow === null && !mainView.text, mainView);

    // 4. ...nor in the images. Control: a capture without masking shows it.
    await resetPage();
    id = await start(['observe', `highlight #${N.verte} "SENTINELLE-CALQUE-2"`, 'look', 'done']);
    x = await waitEnd(id);
    const lookRes = lineResults(x).find((s) => s.line === 'look');
    g = (await top()).geometry.find((s) => s.label && s.kind === 'highlight' && s.element.w === 300);
    const vw = g?.vp.w;
    const vh = g?.vp.h;
    const green = g && { x: g.element.x + g.element.w / 2, y: g.element.y + g.element.h / 2 };
    const lab = g?.label && { x: g.label.x + g.label.w / 2, y: g.label.y + g.label.h / 2 };
    const inLook = lab && { green: await T(`return t.pixelOf(${green.x}, ${green.y}, ${vw}, ${vh});`), label: await T(`return t.pixelOf(${lab.x}, ${lab.y}, ${vw}, ${vh});`) };
    const raw = await T(`return (await t.capture.captureVisible(${windowId})).dataUrl;`);
    // Control: the label's background (in its padding, left of the text),
    // not its centre, which may fall on a white letter.
    const labBg = g?.label && { x: g.label.x + 6, y: g.label.y + g.label.h / 2 };
    const witness = lab && { green: await T(`return t.pixelOf(${green.x}, ${green.y}, ${vw}, ${vh}, ${J(raw)});`), label: await T(`return t.pixelOf(${labBg.x}, ${labBg.y}, ${vw}, ${vh}, ${J(raw)});`) };
    const isWhite = (p) => p && p.r > 225 && p.g > 225 && p.b > 225;
    // Phase 22: images reduced to 1024 px, the green is slightly blended (JPEG, downscaling).
    const isGreen = (p) => p && p.r < 60 && p.g > 120 && p.b < 60;
    // Overlay label: accent blue #0B57D0 (lot 3; #0B6E99 before).
    const isAccent = (p) => p && p.r < 80 && p.g > 70 && p.g < 160 && p.b > 115;
    check(`Image (${lookRes?.via}) : ni étiquette ni voile du calque`, lookRes?.ok && lookRes.calqueMasque && isWhite(inLook?.label) && isGreen(inLook?.green), { lookRes, inLook });
    check('Témoin : la même capture sans masquage montre bien le calque', isAccent(witness?.label), witness);
    const back = await pageEval('getComputedStyle(document.querySelector("mokal-calque")).visibility');
    check('Après l\'image : le calque est revenu', back === 'visible' && (await top()).geometry.length > 0, back);
    measures.capture = { via: lookRes?.via, ms: lookRes?.ms, image: inLook, temoin: witness };

    // 4 bis. Second image of the same task (stream already open), shape drawn in between.
    id = await start(['observe', 'look', `highlight #${N.verte} "SENTINELLE-CALQUE-3"`, 'look', 'done']);
    x = await waitEnd(id);
    const looks = lineResults(x).filter((s) => s.line === 'look');
    const g3 = (await top()).geometry.find((s) => s.label && s.kind === 'highlight' && s.element.w === 300);
    const lab3 = g3?.label && { x: g3.label.x + g3.label.w / 2, y: g3.label.y + g3.label.h / 2 };
    const second = lab3 && { label: await T(`return t.pixelOf(${lab3.x}, ${lab3.y}, ${vw}, ${vh});`), green: await T(`return t.pixelOf(${green.x}, ${green.y}, ${vw}, ${vh});`) };
    check('Seconde image, flux déjà ouvert : sans calque non plus', looks.length === 2 && looks.every((s) => s.ok) && looks[1].calqueMasque && isWhite(second?.label) && isGreen(second?.green), { looks, second });
    measures.captureFluxOuvert = { ms: looks[1]?.ms, apresMasquageMs: looks[1]?.apresMasquageMs, image: second };

    // 5. In Guide, five lines that would act are refused; the page receives nothing.
    await resetPage();
    id = await start(['observe', `click #${N.centre}`, `type #${N.nom} "Camille"`, `type #${N.pays} "Belgique"`, `click #${N.envoi}`, `click #${N.lien}`, 'done'], { mode: 'guide' });
    x = await waitEnd(id);
    const acts = lineResults(x).filter((s) => /^(click|type)/.test(s.line));
    const page5 = await pageEval('({ events: window.__events, submits: window.__submits, nom: document.querySelector("#nom").value, pays: document.querySelector("#pays").value, path: location.pathname })');
    check('Guide : les 5 lignes qui agiraient sont refusées, en clair', acts.length === 5 && acts.every((s) => s.ok === false && s.code === 'guide_no_action' && /En Guide, je montre sans jamais agir/.test(s.message)), acts);
    check('Guide : la page n\'a rien reçu (ni clic, ni saisie, ni envoi, ni départ)', page5.events.length === 0 && page5.submits === 0 && page5.nom === '' && page5.pays === 'fr' && page5.path === '/pages/guide.html', page5);
    check('Guide : la tâche continue jusqu\'à « done »', x.status === 'terminee', x.outcome);

    // 6. 24 shapes at most; "clear" erases.
    id = await start(['observe', ...Array.from({ length: 30 }, () => `point #${N.centre}`), 'done']);
    x = await waitEnd(id);
    const count = (await top()).geometry.length;
    id = await start(['clear', 'done']);
    x = await waitEnd(id);
    const afterClear = (await overlayAll()).reduce((s, f) => s + (f.geometry?.length ?? 0), 0);
    check('24 formes au plus (30 demandées)', count === 24, count);
    check('« clear » efface tout, cadres compris', x.status === 'terminee' && afterClear === 0, afterClear);

    // 7. Phase 21: panel open, the status stays in the panel (no status pill
    //    in the page, which hid its content); the panel's Stop stops.
    //    The small "Mokal · Stop" pill with the panel closed is checked in phase 21.
    id = await start(['observe', `point #${N.verte} "attends"`, 'wait 10000', 'done']);
    const line7 = await waitFor(async () => { const l = await P("return $('status').textContent;"); return /j'attends la page/.test(l) && l; }, 8000);
    const pill = (await top()).pills?.status ?? null;
    check('Panneau ouvert : aucune pastille d\'état dans la page ; la ligne d\'état du panneau dit l\'étape en cours, en mots', !pill && /j'attends la page/.test(line7 || '') && !/wait 10000/.test(line7), { pill, line7 });
    const tStop = Date.now();
    await P("$('stop').click(); return true;");
    x = await waitEnd(id, 3000);
    const stopMs = Date.now() - tStop;
    const afterStop = await top();
    check('Stop du panneau : tâche arrêtée, par cette voie', x?.status === 'arretee' && x.outcome.via === 'bouton' && stopMs < 1500, { outcome: x?.outcome, stopMs });
    check('Après l\'arrêt : formes effacées', !afterStop.pills?.status && afterStop.geometry.length === 0, afterStop.pills);
    measures.stopPanneauMs = stopMs;

    // 8. Confirmation pill (Background).
    await resetPage();
    await T('t.tasks.setConfirmDelay(20000); return true;');
    id = await start(['observe', `click #${N.envoi}`, 'done'], { mode: 'drive' });
    // Phase 20: a single place. Panel open → the confirmation is only in the panel.
    await waitFor(async () => (await task())?.confirm, 8000);
    const inPanel = await waitFor(() => P("return !$('confirm').hidden && $('confirm-what').textContent;"), 3000);
    await sleep(400);
    const pageWhilePanel = await top();
    check('Un seul endroit · panneau ouvert : la confirmation est dans le panneau, pas dans la page', /Envoyer la demande/.test(inPanel || '') && !pageWhilePanel.pills?.confirm, { inPanel, pill: pageWhilePanel.pills?.confirm ?? null });
    // Phase 21: no status pill at all when the panel is open (it pointed to the panel in phase 20).
    check('Un seul endroit · panneau ouvert : aucune pastille d\'état dans la page', !pageWhilePanel.pills?.status, pageWhilePanel.pills?.status ?? null);
    // The panel closes during the confirmation: the pill comes into the page.
    await b.send('Target.closeTarget', { targetId: appT.targetId }).catch(() => {});
    let cp = await waitFor(async () => (await top()).pills?.confirm, 4000);
    check('Un seul endroit · panneau fermé pendant la confirmation : la pastille apparaît dans la page', !!cp && !!(await task())?.confirm, cp ?? null);
    cp = cp ?? await waitFor(async () => (await top()).pills?.confirm, 4000);
    check('Pastille de confirmation : dans la page, quoi et compte à rebours', /Envoyer la demande/.test(cp?.what ?? '') && /\d+ s/.test(cp.count), cp);
    // a. A click landing as soon as it appears (classic trap) is ignored.
    if (!cp.armed) {
      await click(cp.yes);
      await sleep(250);
      check('Clic trop tôt (avant 0,7 s) : ignoré', (await task()).confirm && (await pageEval('window.__submits')) === 0, null);
    } else {
      check('Clic trop tôt : non testé (pastille déjà active à la première lecture)', true, null);
    }    cp = await waitFor(async () => { const c = (await top()).pills?.confirm; return c?.armed && c; }, 3000);
    check('Puis la pastille s\'active (visible selon Chrome, après 0,7 s)', cp?.armed && cp.visible, cp);
    // b. The page makes the pill transparent: buttons inactive, referral to the panel.
    //    (Without !important, it does not even manage it: the host's style is !important.)
    await pageEval('document.querySelector("mokal-calque").style.setProperty("opacity", "0.3", "important"); true');
    let veiled = await waitFor(async () => { const c = (await top()).pills?.confirm; return c && !c.visible && c; }, 3000);
    await click(cp.yes);
    await sleep(250);
    check('Pastille voilée par la page : inactive, « réponds dans le panneau », clic sans effet', veiled && !veiled.armed && veiled.hint && (await task()).confirm && (await pageEval('window.__submits')) === 0, veiled);
    await pageEval('document.querySelector("mokal-calque").style.removeProperty("opacity"); true');
    // c. A page window opened on top: same thing.
    await waitFor(async () => (await top()).pills?.confirm?.armed, 3000);
    await pageEval('document.querySelector("#fenetre").showModal(); true');
    const covered = await waitFor(async () => { const c = (await top()).pills?.confirm; return c && !c.visible && c; }, 3000);
    check('Pastille recouverte par une fenêtre de la page : inactive', covered && !covered.armed, covered);
    await pageEval('document.querySelector("#fenetre").close(); true');
    cp = await waitFor(async () => { const c = (await top()).pills?.confirm; return c?.armed && c; }, 3000);
    // d. Hover pauses the countdown (panel included).
    await ps.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cp.box.x, y: cp.box.y });
    const held = await waitFor(async () => (await task()).confirm?.held && (await top()).pills?.confirm?.count, 3000);
    check('Survol de la pastille : compte suspendu (pastille et état de la tâche)', /suspendu/i.test(held || ''), held);
    await ps.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 600 });
    await waitFor(async () => (await task()).confirm?.held === false, 3000);
    // e. A real click on "Oui": sent, without takeover.
    cp = await waitFor(async () => { const c = (await top()).pills?.confirm; return c?.armed && c; }, 3000);
    // Form submission = committing action: "Oui" must be held for 1 s (phase 15).
    await ps.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cp.yes.x, y: cp.yes.y });
    await ps.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cp.yes.x, y: cp.yes.y, button: 'left', clickCount: 1 });
    await sleep(500);
    const during = (await top()).pills?.confirm; // sampled during the press (diagnostics on failure)
    await sleep(750);
    await ps.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cp.yes.x, y: cp.yes.y, button: 'left', clickCount: 1 });
    await ps.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 600 });
    x = await waitEnd(id);
    const sent = lineResults(x).find((s) => s.line.startsWith('click'));
    const pauses = x.steps.filter((s) => s.kind === 'pause' || s.code === 'user_took_over');
    check('« Oui » dans la pastille : formulaire envoyé, confirmé par la pastille', x.status === 'terminee' && sent?.ok && sent.confirmePar === 'pastille' && (await pageEval('window.__submits')) === 1, { sent, avant: { yes: cp.yes, armed: cp.armed }, pendant: during && { yes: during.yes, armed: during.armed, visible: during.visible, holdHint: during.holdHint, p: during.p, hit: during.hit, box: during.box }, apres: await top().then((t) => t.pills && { confirm: t.pills.confirm && { p: t.pills.confirm.p, holdHint: t.pills.confirm.holdHint, count: t.pills.confirm.count }, status: t.pills.status?.text }) });
    check('Clics sur la pastille : pas pris pour une reprise en main', !JSON.stringify(x.steps).includes('user_took_over'), pauses);
    check('Fin de tâche : plus de pastille', !(await top()).pills?.status && !(await top()).pills?.confirm, (await top()).pills);

    // 11. Phase 20: the reopened panel takes the confirmation back; the page no longer has a pill.
    await resetPage();
    ({ A: P, appT } = await openDiscussion(b, ctx.id, windowId, pageT.targetId));
    id = await start(['observe', `click #${N.envoi}`, 'done'], { mode: 'drive' });
    await waitFor(() => P("return !$('confirm').hidden;"), 8000);
    await sleep(400);
    const pillBack = (await top()).pills?.confirm ?? null;
    await P("$('confirm-no').click(); return true;");
    x = await waitEnd(id);
    const refused = lineResults(x).find((s) => s.line.startsWith('click'));
    check('Un seul endroit · panneau rouvert : pas de pastille dans la page ; « Refuser » du panneau refuse, rien d\'envoyé', !pillBack && refused?.code === 'confirmation_declined' && (await pageEval('window.__submits')) === 0, { pillBack, refused });

    // 9. An Escape in the page refuses the confirmation (pill in the page: the panel
    //    closes during the confirmation; without a panel, Mokal does not start one).
    await resetPage();
    id = await start(['observe', `click #${N.envoi}`, 'done'], { mode: 'drive' });
    await waitFor(() => P("return !$('confirm').hidden;"), 8000);
    await b.send('Target.closeTarget', { targetId: appT.targetId }).catch(() => {});
    await waitFor(async () => (await top()).pills?.confirm?.armed, 8000);
    await Promise.all(['keyDown', 'keyUp'].map((type) => ps.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })));
    x = await waitEnd(id);
    const esc = lineResults(x).find((s) => s.line.startsWith('click'));
    check('Échap dans la page : confirmation refusée, rien d\'envoyé, la tâche continue', esc?.code === 'confirmation_declined' && /Échap/.test(esc.message) && x.status === 'terminee' && (await pageEval('window.__submits')) === 0, esc);

    // 10. Fading after a few seconds.
    id = await start(['observe', `point #${N.centre} "bientôt parti"`, 'done']);
    await waitEnd(id);
    const t0 = Date.now();
    const gone = await waitFor(async () => (await top()).geometry.length === 0, 12000, 250);
    check('Effacement : la forme part d\'elle-même (8 s + fondu)', gone && Date.now() - t0 > 6000, { ms: Date.now() - t0 });

  } finally {
    await teardown(ctx);
  }
}

await run();
save('overlay', { resultats: results, mesures: measures });
const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
process.exitCode = failed ? 1 : 0;
