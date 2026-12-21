// Phase 15: step-by-step card, preview before writing, hold
// to confirm, undo input, quoted passage, table extraction.
//   node test/step-card-and-fill.mjs
// Dedicated profile, local page, fake model with an imposed script (nothing sent).
// The list of checks was frozen before the code.
// Dec 20 2026 (the user: only the step card, no Previous / Next), revised before running:
//   F1 the card shows in the page and the Discussion, without Previous (page and Discussion)
//      and without Next in the page (Mokal sees the step done itself);
//   F3 a click sent by the page itself on the element does not count;
//   F5 a real click on the highlighted element: step 1 done (auto), step 2 shown;
//   F6 in Guide mode, highlight #N "…" is shown as a step card too (one way of guiding).

import { sleep } from './cdp.mjs';
import { setup, teardown, tab, save, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';

const J = JSON.stringify;
const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond, detail });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 900)}`}`);
}
async function waitFor(fn, ms = 10000, every = 80) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) {
    v = await fn().catch(() => null);
    if (v) return v;
    await sleep(every);
  }
  return v;
}
const PAGE = 'outils.html';

async function run() {
  const dir = buildTestExtension({ name: 'step-card-and-fill' });
  const first = { id: extIdForPath(dir) }; // derived from the path: no launch needed to read it
  const ctx = await setup({ name: 'step-card-and-fill', probe: dir, extraArgs: [`--allowlisted-extension-id=${first.id}`] });
  const { b, server } = ctx;
  try {
    const info = await b.extensionWorker(ctx.id);
    const sw = await b.attach(info.targetId);
    await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
    const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);

    const pageT = await tab(b, server.url(`/pages/${PAGE}`));
    await sleep(900);
    const { windowId, id: tabId } = await T(`return t.tabByUrl(${J(PAGE)});`);
    const ps = await b.attach(pageT.targetId);
    await ps.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 760, deviceScaleFactor: 1, mobile: false });
    const pageEval = (expr) => T(`return t.page(${tabId}, ${J(expr)});`);
    const fxs = () => T(`return (await chrome.scripting.executeScript({ target: { tabId: ${tabId} }, func: () => globalThis.__mokalOverlay?.fxState() ?? null }))[0].result;`);
    const top = async () => (await T(`return t.overlay(${tabId});`)).find((f) => f.frameId === 0) ?? {};
    const task = () => T('return t.tasks.getState().task;');
    let k = 0;
    const start = async (lines, { mode = 'drive', request = 'essai outils' } = {}) => {
      await T(`await t.tasks.setMode(${J(mode)}); t.fake.setTestScript(${J(lines)}); return true;`);
      const id = `p15-${++k}`;
      const r = await T(`return t.tasks.startTask({ id: ${J(id)}, request: ${J(request)}, windowId: ${windowId}, tabId: ${tabId} });`);
      return { id, r };
    };
    const waitEnd = async (id, ms = 25000) => {
      const x = await waitFor(async () => { const t = await task(); return t?.id === id && !['en_cours', 'en_pause'].includes(t.status) && t; }, ms);
      if (!x) { const t = await task(); console.log('BLOQUÉE', J({ id, tid: t?.id, status: t?.status, pause: t?.pause, confirm: !!t?.confirm, guide: t?.guide, last: (t?.steps ?? []).slice(-3) })); }
      return x;
    };
    const lineResults = (x) => (x?.steps ?? []).filter((s) => s.kind === 'line').map((s) => ({ line: s.line, ...s.result }));
    const lineOf = (x, prefix) => lineResults(x).find((s) => s.line.startsWith(prefix));
    const pressAt = async (s, pt, holdMs) => {
      await s.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
      await s.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
      await sleep(holdMs);
      await s.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
      // The cursor moves away: resting on a badge, it would pause the next one's countdown.
      await s.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 600, y: 8 });
    };
    const front = (t) => b.send('Target.activateTarget', { targetId: t.targetId });
    const resetForm = () => pageEval('for (const id of ["nom", "email"]) document.getElementById(id).value = ""; window.__inputs.length = 0; window.__submits = 0; window.scrollTo(0, 0); true');
    await T('t.autoAllowSensitive(true); t.tasks.setConfirmDelay(20000); return true;');
    const nOf = async (name) => T(`await t.observation.observe(await t.pinTab(${tabId}), { force: true }); return t.nOf(${J(name)});`);
    const N = {};
    for (const [key, name] of Object.entries({ principal: 'Bouton principal', nom: 'Nom', email: 'E-mail', pw: 'Mot de passe', envoi: 'Envoyer la réservation', trompeur: 'www.banque-exemple.fr', orque: 'Orque', nacre: 'Choisir Nacre', aide: 'Aide', ligne1: 'Ligne 1' })) N[key] = await nOf(name);
    check('Page de test : éléments trouvés', Object.values(N).every((n) => n > 0), N);

    // Discussion tab.
    const appT = await tab(b, `chrome-extension://${ctx.id}/app/app.html`);
    const app = await b.attach(appT.targetId);
    await app.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
    const A = (expr) => app.evaluate(`(async () => { const $ = (id) => document.getElementById(id); ${expr} })()`);
    await waitFor(() => A("return document.body.dataset.status !== 'deconnecte' && $('target-current').textContent.length > 0;"));
    const rectA = (id) => A(`const r = $(${J(id)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };`);

    // --- Step-by-step card ----------------------------------------------------------
    await front(pageT);
    let { id } = await start(['observe', `step #${N.principal} "Clique sur le bouton principal"`, `step #${N.nom} "Écris ton nom"`, 'done'], { mode: 'guide', request: 'guide-moi' });
    const g1 = await waitFor(async () => { const t = await task(); return t?.guide?.k === 1 && t; }, 8000);
    const card1 = await waitFor(async () => (await top()).pills?.step, 3000);
    const geo1 = (await top()).geometry ?? [];
    const dsc1 = await waitFor(() => A("return !$('guide-step').hidden && { title: $('guide-title').textContent, what: $('guide-what').textContent, prevHidden: $('guide-prev').hidden };"), 3000);
    check('F1. step en Guide : fiche « Étape 1 » dans la page et la Discussion, élément encadré, sans Précédent ni Suivant dans la page',
      g1 && card1?.what === 'Clique sur le bouton principal' && /Étape 1/.test(card1.title) && card1.hasPrev === false && card1.nextHidden === true && dsc1?.what === 'Clique sur le bouton principal' && dsc1.prevHidden === true
      && geo1.some((s) => s.kind === 'highlight' && s.spot && s.visible), { guide: g1?.guide, card1, dsc1, geo1 });

    const g2 = await waitFor(async () => { await sleep(2600); return task(); }, 6000);
    const statusTxt = await A("return $('status').textContent;");
    check('F2. La tâche attend sans délai ; l\'état affiché dit qu\'elle attend l\'étape 1',
      g2.status === 'en_cours' && g2.guide?.k === 1 && /J'attends que tu fasses l'étape 1/.test(statusTxt), { status: g2.status, guide: g2.guide, statusTxt });

    // F3. A click sent by the page itself on the element: not the person, nothing.
    await pageEval('document.getElementById("principal").dispatchEvent(new MouseEvent("click", { bubbles: true })); true');
    await sleep(900);
    const afterFake = (await task())?.guide?.k;
    check('F3. Clic envoyé par la page sur l\'élément : rien', afterFake === 1, { afterFake });

    // F5. Real click on the highlighted element: step 1 done (auto), step 2 shown.
    const prin = await pageEval('(() => { const r = document.getElementById("principal").getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()');
    await pressAt(ps, prin, 40);
    const g3 = await waitFor(async () => { const t = await task(); return t?.guide?.k === 2 && t; }, 5000);
    const s1 = g3 && lineOf(g3, 'step');
    check('F5. Vrai clic sur l\'élément : étape 1 faite (résultat pour le modèle), étape 2 affichée', s1?.ok && /a fait l'étape 1/.test(s1.message) && g3.guide.k === 2, { s1, guide: g3?.guide });

    // End of the card from the Discussion.
    await A("$('guide-next').click(); return true;");
    let x = await waitEnd(id);
    check('Fiche : « Fait, suivant » sur la dernière étape (Discussion) → la tâche continue et finit', x.status === 'terminee' && lineResults(x).filter((s) => s.line.startsWith('step')).every((s) => s.ok), lineResults(x));

    // F6. In Guide mode, highlight is shown as a step card too.
    ({ id } = await start(['observe', `highlight #${N.principal} "Clique ici"`, 'done'], { mode: 'guide' }));
    const g6 = await waitFor(async () => { const t = await task(); return t?.guide?.k === 1 && t; }, 6000);
    const card6 = await waitFor(async () => (await top()).pills?.step, 3000);
    check('F6. Guide : highlight #N devient une fiche d\'étape qui attend la personne', g6 && card6?.what === 'Clique ici', { guide: g6?.guide, card6 });
    await T("t.tasks.stopTask('bouton'); return true;");
    await waitEnd(id);
    await sleep(500);

    // F7. Stop while waiting.
    ({ id } = await start(['observe', `step #${N.principal} "Clique"`, 'done'], { mode: 'guide' }));
    await waitFor(async () => (await task())?.guide, 6000);
    await T("t.tasks.stopTask('bouton'); return true;");
    x = await waitEnd(id);
    await sleep(500);
    const after7 = { card: (await top()).pills?.step ?? null, dsc: await A("return $('guide-step').hidden;"), spots: (await fxs())?.live?.spots };
    check('F7. Stop pendant l\'attente : tâche arrêtée, fiche et projecteur partis', x.status === 'arretee' && !after7.card && after7.dsc === true && after7.spots === 0, { status: x.status, after7 });

    // --- Preview before writing -------------------------------------------------------
    await resetForm();
    ({ id } = await start(['observe', `fill #${N.nom} "Camille" #${N.email} "camille@exemple.fr"`, 'done']));
    const cf = await waitFor(async () => (await task())?.confirm, 8000);
    const pv = await waitFor(async () => { const f = await fxs(); return f?.live?.previews?.length === 2 && f.live.previews; }, 3000);
    const vals = await pageEval('({ nom: document.getElementById("nom").value, email: document.getElementById("email").value, inputs: window.__inputs.length })');
    check('A1. fill : valeurs en fantôme, champs vides, aucun événement dans la page', J(pv) === J(['Camille', 'camille@exemple.fr']) && vals.nom === '' && vals.email === '' && vals.inputs === 0, { pv, vals });
    const pillC = await waitFor(async () => (await top()).pills?.confirm, 3000);
    const dsc = await waitFor(() => A("return !$('confirm').hidden && { what: $('confirm-what').textContent, dt: [...$('confirm-champs').querySelectorAll('dt')].map((n) => n.textContent), dd: [...$('confirm-champs').querySelectorAll('dd')].map((n) => n.textContent), yes: $('confirm-yes').textContent };"), 3000);
    check('A2. « Remplir 2 champs ? » avec la liste, dans la page et la Discussion',
      cf?.quoi === 'remplir 2 champs' && pillC?.champs?.length === 2 && /Camille/.test(pillC.champs[0]) && J(dsc?.dt) === J(['Nom', 'E-mail']) && J(dsc?.dd) === J(['Camille', 'camille@exemple.fr']) && dsc.yes === 'Remplir', { cf, pillC, dsc });
    await A("$('confirm-yes').click(); return true;");
    x = await waitEnd(id);
    const vals3 = await pageEval('({ nom: document.getElementById("nom").value, email: document.getElementById("email").value, order: window.__inputs.join(",") })');
    check('A3. Oui : les 2 champs remplis, dans l\'ordre', lineOf(x, 'fill')?.ok && vals3.nom === 'Camille' && vals3.email === 'camille@exemple.fr' && /^nom(,nom)*,email/.test(vals3.order), { r: lineOf(x, 'fill'), vals3 });

    await resetForm();
    ({ id } = await start(['observe', `fill #${N.nom} "Zoé" #${N.email} "zoe@exemple.fr"`, 'done']));
    await waitFor(() => A("return !$('confirm').hidden;"), 8000);
    await A("$('confirm-no').click(); return true;");
    x = await waitEnd(id);
    const r4 = lineOf(x, 'fill');
    await T('t.tasks.setConfirmDelay(1200); return true;');
    ({ id } = await start(['observe', `fill #${N.nom} "Zoé" #${N.email} "zoe@exemple.fr"`, 'done']));
    x = await waitEnd(id);
    const r4b = lineOf(x, 'fill');
    await T('t.tasks.setConfirmDelay(20000); return true;');
    const vals4 = await pageEval('({ nom: document.getElementById("nom").value, email: document.getElementById("email").value, inputs: window.__inputs.length })');
    const pv4 = (await fxs())?.live?.previews ?? [];
    check('A4. Non, ou fin du compte : rien d\'écrit, fantômes retirés, le modèle le sait',
      r4?.code === 'confirmation_declined' && r4b?.code === 'confirmation_expired' && /Aucun des 2 champs/.test(r4.message) && vals4.nom === '' && vals4.email === '' && vals4.inputs === 0 && pv4.length === 0, { r4, r4b, vals4, pv4 });

    ({ id } = await start(['observe', `fill #${N.nom} "Zoé" #${N.pw} "secret123"`, 'done']));
    x = await waitEnd(id);
    const r5 = lineOf(x, 'fill');
    const asked5 = x.steps.some((s) => s.kind === 'line' && /^fill/.test(s.line) && s.result?.confirmePar);
    check('A5. Un champ secret dans fill : toute la ligne refusée avant l\'aperçu, avec la raison',
      r5?.ok === false && r5.code === 'secret_field' && /aucun des 2 champs/.test(r5.message) && !asked5 && (await pageEval('document.getElementById("nom").value')) === '', r5);

    ({ id } = await start(['observe', `fill #${N.nom} "Zoé"`, 'undo', 'done'], { mode: 'guide' }));
    x = await waitEnd(id);
    check('A6. En Guide : fill (et undo) refusés', lineOf(x, 'fill')?.code === 'guide_no_action' && lineOf(x, 'undo')?.code === 'guide_no_action', lineResults(x));

    // --- Hold to confirm ----------------------------------------------------------------
    await resetForm();
    ({ id } = await start(['observe', `click #${N.envoi}`, 'done']));
    await waitFor(() => A("return !$('confirm').hidden;"), 8000);
    const m1 = await A("$('confirm-yes').click(); return { yes: $('confirm-yes').textContent, hold: $('confirm-yes').classList.contains('hold'), info: document.querySelector('#error, .error, [role=alert]')?.textContent ?? '' };");
    await sleep(600);
    const m1b = { pending: !!(await task())?.confirm, submits: await pageEval('window.__submits') };
    check('M1. Action qui engage : un simple clic ne confirme pas, et le dit', m1.hold && m1.yes === 'Maintenir pour confirmer' && m1b.pending && m1b.submits === 0 && /Maintiens le bouton/.test(m1.info), { m1, m1b });
    await front(appT);
    await sleep(300);
    await pressAt(app, await rectA('confirm-yes'), 350);
    await sleep(400);
    const m2a = { pending: !!(await task())?.confirm, submits: await pageEval('window.__submits') };
    await pressAt(app, await rectA('confirm-yes'), 1250);
    x = await waitEnd(id);
    check('M2. Maintenu 1 s (vrais événements) : confirmé ; relâché avant : rien', m2a.pending && m2a.submits === 0 && lineOf(x, 'click')?.ok && (await pageEval('window.__submits')) === 1, { m2a, r: lineOf(x, 'click') });

    await resetForm();
    ({ id } = await start(['observe', `click #${N.envoi}`, 'done']));
    await waitFor(() => A("return !$('confirm').hidden;"), 8000);
    await A("$('confirm-yes').focus(); return true;");
    await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
    await sleep(1250);
    await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    x = await waitEnd(id);
    check('M3. Clavier : Espace tenu 1 s sur le bouton : confirmé', lineOf(x, 'click')?.ok && (await pageEval('window.__submits')) === 1, lineOf(x, 'click'));

    await resetForm();
    await front(pageT);
    ({ id } = await start(['observe', `click #${N.envoi}`, 'done']));
    const pm = await waitFor(async () => { const c = (await top()).pills?.confirm; return c?.armed && c; }, 8000);
    await pressAt(ps, pm.yes, 40);
    await sleep(500);
    const pm2 = { pill: (await top()).pills?.confirm, pending: !!(await task())?.confirm, submits: await pageEval('window.__submits') };
    await pressAt(ps, (await top()).pills.confirm.yes, 1250);
    x = await waitEnd(id);
    if (!x) { const tk = await task(); console.log('M4 état', J({ status: tk?.status, pause: tk?.pause, confirm: tk?.confirm, lines: lineResults(tk) })); }
    check('M4. Pastille dans la page : le clic simple ne suffit pas (aide affichée), le maintien confirme',
      pm.yesText === 'Maintenir pour confirmer' && pm2.pending && pm2.submits === 0 && pm2.pill?.holdHint && lineOf(x, 'click')?.ok && (await pageEval('window.__submits')) === 1, { pm, pm2, r: lineOf(x, 'click') });

    // --- Undo input ----------------------------------------------------------------------
    await pageEval('document.getElementById("nom").value = "Martin"; true');
    ({ id } = await start(['observe', `type #${N.nom} "Dupont"`, 'done']));
    x = await waitEnd(id);
    const bubble = await waitFor(async () => { const f = await fxs(); return f?.live?.undo?.length && f.live.undo; }, 2000);
    const ub = await waitFor(() => A("const b = document.querySelector('.undo-btn'); return b && b.dataset.undoId;"), 3000);
    const typed = await pageEval('document.getElementById("nom").value');
    await A("document.querySelector('.undo-btn').click(); return true;");
    const back = await waitFor(async () => { const v = await pageEval('document.getElementById("nom").value'); return v === 'Martin' && v; }, 3000);
    check('U1. Après type : « Annuler la saisie » (Discussion) remet l\'ancienne valeur ; bulle dans la page', typed === 'Dupont' && ub && back === 'Martin' && bubble?.length === 1, { typed, ub, back, bubble });

    ({ id } = await start(['observe', `type #${N.nom} "Durand"`, 'undo', 'done']));
    x = await waitEnd(id);
    check('U2. Commande undo : même effet, le modèle reçoit le résultat', lineOf(x, 'undo')?.ok && /Durand.*Martin/.test(lineOf(x, 'undo').message) && (await pageEval('document.getElementById("nom").value')) === 'Martin', lineOf(x, 'undo'));

    ({ id } = await start(['observe', `type #${N.nom} "Leroy"`, 'wait 600', 'undo', 'done']));
    await waitFor(async () => (await pageEval('document.getElementById("nom").value')) === 'Leroy', 6000);
    await pageEval('document.getElementById("nom").value = "Perso"; true');
    x = await waitEnd(id);
    check('U3. Champ modifié par la personne entre-temps : refus, rien d\'écrasé', lineOf(x, 'undo')?.code === 'field_changed' && (await pageEval('document.getElementById("nom").value')) === 'Perso', lineOf(x, 'undo'));

    // --- Quoted passage -----------------------------------------------------------------
    await pageEval('window.scrollTo(0, 0); true');
    ({ id } = await start(['observe', 'cite "coûte 189 €  et pèse 820 grammes"', 'cite "pèse 999 grammes"', 'cite "Prix secret : 12 € pour les assistants"', 'wait 300', 'done'], { request: 'résume la fiche' }));
    x = await waitEnd(id);
    const [ca, cb, cc] = lineResults(x).filter((s) => s.line.startsWith('cite'));
    const fc = await fxs();
    const src = await waitFor(() => A("const c = [...document.querySelectorAll('.result')].pop(); return c && [...c.querySelectorAll('.cite-show')].map((n) => n.textContent);"), 3000);
    check('C1. Passage présent : surligné dans la page avec [1], source dans la carte de résultat',
      ca?.ok && ca.cite?.k === 1 && ca.cite.texte === 'coûte 189 € et pèse 820 grammes' && fc?.live?.cites?.[0]?.rects >= 1 && src?.length === 1 && /\[1\]/.test(src[0]), { ca, cites: fc?.live?.cites, src });
    check('C2. Passage absent : refusé, le modèle le sait', cb?.ok === false && cb.code === 'passage_not_found' && /Ne l'affirme pas/.test(cb.message), cb);
    check('C3. Passage seulement dans un texte caché : refusé', cc?.ok === false && cc.code === 'passage_hidden', cc);
    const mainView = await pageEval('({ host: !!document.querySelector("mokal-calque"), shadow: document.querySelector("mokal-calque")?.shadowRoot ?? null, highlights: CSS.highlights?.size ?? 0, marks: document.querySelectorAll("mark").length, text: document.body.innerText.includes("[1]") })');
    check('C4. Le surlignage est dans le calque fermé : la page ne le voit pas', mainView.host && mainView.shadow === null && mainView.highlights === 0 && mainView.marks === 0 && !mainView.text, mainView);

    // --- Reading of a long page (Dec 20 2026: a light scan, no #N numbers nor radar rail) --
    await pageEval('window.scrollTo(0, 0); true');
    await T('t.tasks.setConfirmDelay(20000); return true;');
    ({ id } = await start(['observe', `click #${N.envoi}`, 'done']));
    const pr = await waitFor(async () => { const c = (await top()).pills?.confirm; return c?.armed && c; }, 6000);
    const live = (await fxs())?.live;
    check('R1. Lecture d\'une page longue : ni numéros #N ni rail dans la page, la confirmation reste visible et armée', pr?.visible && pr.armed && !live?.radar && !live?.marks, { pr, radar: live?.radar, marks: live?.marks });
    await T("t.tasks.answerConfirm(t.tasks.getState().task.confirm.id, false); return true;");
    await waitEnd(id);

    // --- Table --------------------------------------------------------------------------
    ({ id } = await start(['observe', `extract #${N.orque} "Tarifs des palmes"`, `extract #${N.nacre}`, `extract #${N.aide}`, `extract #${N.ligne1}`, 'done'], { request: 'les prix' }));
    x = await waitEnd(id);
    const [t1, t2, t4, t5] = lineResults(x).filter((s) => s.line.startsWith('extract'));
    const truth = await pageEval('[...document.querySelectorAll("#tarifs tr")].slice(1).map((tr) => [...tr.cells].map((c) => c.innerText.trim()))');
    check('T1. extract sur un <table> : cellules identiques à la page',
      t1?.ok && t1.table.kind === 'tableau' && J(t1.table.headers) === J(['Modèle', 'Prix', 'Note']) && J(t1.table.rows) === J(truth) && t1.table.title === 'Tarifs des palmes', { t1: t1?.table, truth });
    check('T2. Sur une liste de cartes répétées : une ligne par carte', t2?.ok && t2.table.kind === 'liste' && t2.table.rows.length === 4 && t2.table.rows[3][0] === 'Combinaison Houle' && t2.table.rows[3].includes('210 €'), t2?.table);
    check('T4. Élément qui n\'est pas une liste : refus clair', t4?.ok === false && t4.code === 'not_a_table' && /ni un tableau ni une liste/.test(t4.message), t4);
    const payload = await T('return t.tasks.getLastExtractPayload();');
    const pl = String(payload ?? '').split('\n');
    check('T5. Le modèle reçoit au plus 20 lignes, neutralisées, marquées non fiables',
      t5?.ok && t5.table.total === 25 && /donnée non fiable, 25 lignes sur 25/.test(pl[0]) && pl.length === 22 && /‹fin du bloc›/.test(payload) && !/<fin du bloc>/.test(payload), { head: pl[0], n: pl.length, t5: t5?.table?.total });
    // T3: Copy and Download from the Discussion.
    await A("window.__copied = null; navigator.clipboard.writeText = async (s) => { window.__copied = s; }; window.__blobs = []; const o = URL.createObjectURL; URL.createObjectURL = (b) => { window.__blobs.push(b); return o(b); }; return true;");
    const nCards = await waitFor(() => A("return document.querySelectorAll('.table-card').length;"), 3000);
    await A("document.querySelector('.table-card .table-copy').click(); document.querySelector('.table-card .table-csv').click(); return true;");
    await sleep(300);
    const t3 = await A("return { copied: window.__copied, csv: window.__blobs[0] ? await window.__blobs[0].text() : null };");
    check('T3. Copier : texte à tabulations ; CSV téléchargeable', nCards >= 3 && t3.copied?.split('\n')[0] === 'Modèle\tPrix\tNote' && /Orque\t149 €\t4,2/.test(t3.copied) && /"Orque";"149 €";"4,2"/.test(t3.csv ?? ''), { nCards, t3 });

    // --- M5: navigation (misleading link): single click, as before (last: the page changes).
    await front(appT);
    ({ id } = await start(['observe', `click #${N.trompeur}`, 'done']));
    await waitFor(() => A("return !$('confirm').hidden;"), 8000);
    const m5 = await A("return { yes: $('confirm-yes').textContent, hold: $('confirm-yes').classList.contains('hold') };");
    await A("$('confirm-yes').click(); return true;");
    x = await waitEnd(id);
    check('M5. Confirmation « navigation » (lien trompeur) : simple clic, comme avant', !m5.hold && m5.yes === 'Confirmer' && lineOf(x, 'click')?.ok, { m5, r: lineOf(x, 'click') });
  } finally {
    await teardown(ctx);
  }
}

await run();
save('step-card-and-fill', { resultats: results });
const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
process.exitCode = failed ? 1 : 0;
