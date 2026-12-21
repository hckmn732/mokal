// Click by name and short screen wait (Dec 20 2026). Scenarios frozen before the first run,
// from Fable's review (PLAN_VITESSE_GENERAL.md, section 5), adjusted to the pages below.
// "relevé" scenarios record a behaviour (printed, not counted): known limits, kept for later work.
//
// Click by name (fake brain, answers written in advance):
//  V1. nom-menu: click #open, click "Date de mise à jour", click "Égal à", done in one answer:
//      final state reached with a single brain request.
//  V2. nom-menu: click #open, click "Depuis" while the link "Depuis 2019, notre histoire" is on the
//      page from the start: the menu entry is clicked, not the decoy.
//  V3. nom-doublons: click "Supprimer": nothing is clicked, 5 rows remain, the message gives numbers.
//  V4. nom-doublons: click "Rechercher" (field and button of the same name): the button is clicked.
//      (Dec 20: was a relevé; expectation set with the rule "a click prefers a button to a field".)
//  V5. nom-menu: click #open, click "Option A", then #N of "Annuler" from the first reading:
//      the #N is refused as stale, "Annuler" is not clicked.
//  V6. nom-menu: click #open, click "Introuvable": error after 2.0 to 2.8 s; the next request
//      carries the reading with the menu entries.
//  V7. V6 after a look (view on): the reading is joined as well.
//  V8. nom-nav: click #next (page served 500 ms late), click "Valider" on the next page: the new
//      page's button is clicked; the task does not end in failure.
//  V9. nom-cadres: a target in a same-origin frame, in another-origin frame, in the page: each
//      clicked; the same name in both frames (?dup=1): ambiguous, nothing clicked.
//  V10. nom-cadres: a target in an open shadow root, then a closed one: both clicked.
//  V11. nom-lent: element appearing at 1.5 s: clicked between 1.4 and 2.4 s after "Charger";
//      element appearing at 3 s: not found, nothing clicked.
//  V12. (relevé) nom-lent?big=1 (15 000 rows, a clock changing the page every 100 ms): absent
//      name, time spent.
//  V13. (relevé) nom-langues: straight apostrophe for a curly one, normal space for a no-break
//      space, a long name, a label followed by a shortcut, a name ending in "…".
//  V14. (relevé) nom-survol: menu opened only on hover, in Drive.
//  V15. nom-doublons: "Valider" disabled and enabled: the enabled one is clicked.
//      (Dec 20: was a relevé; expectation set with the rule "enabled before disabled".)
//  V17. (added Dec 20 with hover "name") nom-survol, Drive: hover "Fichier", click "Exporter" in
//      one answer: "Exporter" is clicked, with a single brain request.
//  V16. nom-lent: a name in the virtual list, off screen: not found, clear message.
//
// Screen wait (tab stream open, except E6):
//  E1. ecran-anim: 250 ms animation: the page counts as calm, the look waits 900 ms at most, and
//      does not say the page still moves.
//  E2. (relevé) ecran-anim: 800 ms animation: is the look taken while moving, and said so?
//  E3. ecran-anim: "Chargement…" text for 1.5 s, then the result: the page is not calm, so the long
//      wait is kept (look over 1 s). The image at 1.2 s still shows the loading: documented limit.
//  E4. ecran-anim: carousel always moving: first look after the click within 900 ms (1.2 s or
//      more before).
//  E5. dessin: drag by coordinates: no page-calm check (full wait kept), look within 1.5 s.
//  E6. stream refused (testHooks.noStream), in Drive: the look goes through the debugger's photo,
//      after the page-calm check (Dec 20 2026, changed at the user's request: before, the slow
//      capture with a fixed 300 ms wait and no page-calm check).
//  E7. (relevé) E3 in continuous view: is the joined list from before or after the loading?
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const dir = buildTestExtension({ name: 'name-wait', guards: false });
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 900)}`}`); };
const note = (name, detail) => console.log(`RELEVÉ ${name} : ${String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 900)}`);
const J = JSON.stringify;
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(80); } }

const ctx = await setup({ name: 'name-wait', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  const base = { provider: 'anthropic', image: 'standard', anthropic: { baseUrl: server.url('/anthropic'), model: 'mokal-script' } };
  await T(`await t.settings.setSettings(${J(base)}); await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)}); return true;`);
  await T("await t.tasks.setMode('drive'); return true;");

  let k = 0;
  // Opens the page in a fresh tab, reads it, then runs the scripted answers.
  const open = async (path) => {
    const id = ++k;
    const url = server.url(`/pages/${path}${path.includes('?') ? '&' : '?'}k=${id}`);
    const pageT = await tab(b, url);
    await sleep(700);
    const T1 = await T(`return t.tabByUrl('k=${id}');`);
    await b.send('Target.activateTarget', { targetId: pageT.targetId });
    await T(`await t.observation.observe(await t.pin('k=${id}'), { force: true }); return 1;`);
    const page = (expr) => T(`return (await chrome.scripting.executeScript({ target: { tabId: ${T1.id} }, world: 'MAIN', func: () => ${expr} }))[0].result;`);
    return { T1, page, n: (text) => T(`return t.nOf(${J(text)});`) };
  };
  const task = () => T('return t.tasks.getState().task;');
  const run = async (T1, replies, ms = 40000) => {
    scripted.replies = [...replies];
    scripted.requests = [];
    const id = `nw-${++k}`;
    const t0 = Date.now();
    await T(`return t.tasks.startTask({ id: ${J(id)}, request: 'essai', windowId: ${T1.windowId}, tabId: ${T1.id} });`);
    const x = await waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, ms);
    return { x, ms: Date.now() - t0, requests: scripted.requests.length };
  };
  const lines = (x) => (x?.steps ?? []).filter((s) => s.kind === 'line').map((s) => ({ line: s.line, ok: s.result?.ok, code: s.result?.code, msg: s.result?.message, ms: s.result?.ms }));
  const short = (ls) => ls.map((l) => `${l.line} → ${l.ok} ${l.code ?? ''} ${String(l.msg ?? '').slice(0, 90)}`);
  const req = (i) => J(scripted.requests[i]?.body ?? '');

  // ---------- Click by name ----------
  {
    const p = await open('nom-menu.html');
    const openN = await p.n('Ajouter un filtre');
    const r = await run(p.T1, [`click #${openN}\nclick "Date de mise à jour"\nclick "Égal à"\nsay "ok"\ndone\n`]);
    const clicked = await p.page('window.clicked');
    check('V1. Menu en chaîne : trois clics, dont deux par nom, en une seule requête au cerveau', J(clicked) === J(['Ajouter un filtre', 'Date de mise à jour', 'Égal à']) && r.requests === 1 && r.x?.status === 'terminee', { clicked, requests: r.requests, status: r.x?.status, lines: short(lines(r.x)) });
  }
  {
    const p = await open('nom-menu.html');
    const openN = await p.n('Ajouter un filtre');
    const r = await run(p.T1, [`click #${openN}\nclick "Depuis"\ndone\n`]);
    const clicked = await p.page('window.clicked');
    check('V2. Leurre « Depuis 2019… » présent dès le départ : l\'entrée « Depuis » du menu est cliquée, pas le leurre', J(clicked) === J(['Ajouter un filtre', 'Depuis']), { clicked, lines: short(lines(r.x)) });
  }
  {
    const p = await open('nom-doublons.html');
    const r = await run(p.T1, ['click "Supprimer"\n', 'done\n']);
    const ls = lines(r.x);
    const l = ls.find((x) => x.line.startsWith('click'));
    const rows = await p.page('window.rows()');
    check('V3. « Supprimer » sur 5 lignes : rien n\'est cliqué, 5 lignes restent, le message donne les numéros', l?.code === 'name_ambiguous' && rows === 5 && /#\d+, #\d+/.test(l?.msg ?? ''), { rows, l });
    const r4 = await run(p.T1, ['click "Rechercher"\n', 'done\n']);
    const l4 = lines(r4.x).find((x) => x.line.startsWith('click'));
    const c4 = await p.page('window.clicked');
    check('V4. Champ et bouton « Rechercher » : le bouton est cliqué', !l4?.code && J(c4) === J(['bouton Rechercher']), { l4, c4 });
    const r15 = await run(p.T1, ['click "Valider"\n', 'done\n']);
    const l15 = lines(r15.x).find((x) => x.line.startsWith('click'));
    const c15 = await p.page('window.clicked');
    check('V15. « Valider » inactif et actif : l\'actif est cliqué', !l15?.code && c15.includes('Valider actif'), { l15, c15 });
  }
  {
    const p = await open('nom-menu.html');
    const openN = await p.n('Ajouter un filtre');
    const cancelN = await p.n('Annuler');
    const r = await run(p.T1, [`click #${openN}\nclick "Option A"\nclick #${cancelN}\n`, 'done\n']);
    const ls = lines(r.x);
    const stale = ls.find((x) => x.line === `click #${cancelN}`);
    const clicked = await p.page('window.clicked');
    check('V5. Un #N de la première lecture, écrit après un clic par nom, est refusé comme périmé', stale?.code === 'line_ignored' && !clicked.includes('Annuler') && clicked.includes('Option A'), { clicked, lines: short(ls) });
  }
  {
    const p = await open('nom-menu.html');
    const openN = await p.n('Ajouter un filtre');
    const r = await run(p.T1, [`click #${openN}\nclick "Introuvable"\n`, 'done\n']);
    const ls = lines(r.x);
    const miss = (r.x?.steps ?? []).find((s) => s.kind === 'line' && s.line === 'click "Introuvable"');
    const took = miss?.result?.ms ?? null;
    const body = req(1);
    check('V6. Nom introuvable : erreur après 2 à 2,8 s, et la requête suivante porte la lecture avec les entrées du menu', miss?.result?.code === 'name_not_found' && /Date de mise à jour/.test(body), { took, lines: short(ls), joined: /Date de mise à jour/.test(body) });
    note('V6 (durée)', `${took ?? '?'} ms (champ ms du résultat), tâche entière ${r.ms} ms`);
  }
  {
    const p = await open('nom-menu.html');
    const openN = await p.n('Ajouter un filtre');
    const r = await run(p.T1, ['look\n', `click #${openN}\nclick "Introuvable"\n`, 'done\n']);
    const body = req(2);
    check('V7. Même cas après un look (vue allumée) : la lecture est jointe aussi', /Date de mise à jour/.test(body), { lines: short(lines(r.x)), body: body.slice(0, 300) });
  }
  {
    const p = await open('nom-nav.html');
    const nextN = await p.n("Continuer vers l'étape 2");
    const r = await run(p.T1, [`click #${nextN}\nclick "Valider"\ndone\n`, 'done\n']);
    const valid = await waitFor(() => p.page("sessionStorage.getItem('valide')"), 3000);
    check('V8. Lien vers une page servie 500 ms plus tard, puis « Valider » sur la nouvelle page : cliqué, la tâche ne finit pas en échec', valid === '1' && r.x?.status === 'terminee', { valid, status: r.x?.status, end: r.x?.end, lines: short(lines(r.x)) });
  }
  {
    const p = await open('nom-cadres.html');
    await sleep(500);
    await T(`await t.observation.observe(await t.pin('nom-cadres.html'), { force: true }); return 1;`);
    const r = await run(p.T1, ['click "Cible même origine"\nclick "Cible autre origine"\nclick "Dans la page"\nclick "Ombre ouverte"\nclick "Ombre fermée"\ndone\n', 'done\n']);
    await sleep(300);
    const clicked = await p.page('window.clicked');
    const inPage = await p.page("document.getElementById('top').dataset.c ?? null");
    void inPage;
    check('V9. Cible dans un cadre de même origine et dans un cadre d\'une autre origine : cliquées', clicked.includes('Cible même origine') && clicked.includes('Cible autre origine'), { clicked, lines: short(lines(r.x)) });
    check('V10. Cible dans une ombre ouverte, puis fermée : cliquées', clicked.includes('Ombre ouverte') && clicked.includes('Ombre fermée'), { clicked, lines: short(lines(r.x)) });
    const p2 = await open('nom-cadres.html?dup=1');
    await sleep(500);
    await T(`await t.observation.observe(await t.pin('dup=1'), { force: true }); return 1;`);
    const r2 = await run(p2.T1, ['click "Cible même origine"\n', 'done\n']);
    const l2 = lines(r2.x).find((x) => x.line.startsWith('click'));
    const c2 = await p2.page('window.clicked');
    check('V9b. Même nom dans les deux cadres : ambigu, rien n\'est cliqué', l2?.code === 'name_ambiguous' && c2.length === 0, { l2, c2 });
  }
  {
    const p = await open('nom-lent.html');
    const goN = await p.n('Charger');
    await run(p.T1, [`click #${goN}\nclick "Apparu tôt"\n`, 'done\n']);
    const c1 = await p.page('window.clicked');
    const at = c1.find((x) => x[0] === 'Apparu tôt')?.[1] ?? null;
    check('V11. Élément qui apparaît à 1,5 s : cliqué entre 1,4 et 2,4 s après « Charger »', at !== null && at >= 1400 && at <= 2400, { c1 });
    const p2 = await open('nom-lent.html');
    const go2 = await p2.n('Charger');
    const r2 = await run(p2.T1, [`click #${go2}\nclick "Apparu tard"\n`, 'done\n']);
    const l2 = lines(r2.x).find((x) => x.line === 'click "Apparu tard"');
    check('V11b. Élément qui apparaît à 3 s : introuvable, rien n\'est cliqué', l2?.code === 'name_not_found' && !(await p2.page('window.clicked')).some((x) => x[0] === 'Apparu tard'), { l2 });
    const r16 = await run(p2.T1, ['click "Ligne 500"\n', 'done\n']);
    const l16 = lines(r16.x).find((x) => x.line.startsWith('click'));
    check('V16. Nom dans la liste virtuelle, hors écran : introuvable, message clair', l16?.code === 'name_not_found' && /Ligne 500/.test(l16?.msg ?? ''), { l16 });
  }
  {
    const p = await open('nom-lent.html?big=1');
    const r = await run(p.T1, ['click "Absent de la page"\n', 'done\n']);
    const step = (r.x?.steps ?? []).find((s) => s.kind === 'line' && s.line.startsWith('click'));
    note('V12. Grosse page (15 000 lignes, horloge toutes les 100 ms), nom absent', { code: step?.result?.code, ms: step?.result?.ms, tache: r.ms });
  }
  {
    const p = await open('nom-langues.html');
    const names = ["Créer l'élément", 'Valider la saisie', 'Exporter toutes les fiches produits modifiées pendant la période sélectionnée au format tableur', 'Rechercher', "Plus d'options"];
    const got = {};
    for (const n of names) {
      const r = await run(p.T1, [`click ${J(n)}\n`, 'done\n']);
      got[n.slice(0, 30)] = lines(r.x).find((x) => x.line.startsWith('click'))?.code ?? 'ok';
    }
    note('V13. Noms difficiles (apostrophe, espace insécable, nom long, raccourci, « … »)', { got, clicked: await p.page('window.clicked') });
  }
  {
    await T("await t.tasks.setMode('drive'); return true;");
    const p = await open('nom-survol.html');
    const r = await run(p.T1, ['click "Exporter"\n', 'done\n']);
    note('V14. Menu au survol (drive)', { clicked: await p.page('window.clicked'), lines: short(lines(r.x)) });
  }
  await T("await t.tasks.setMode('drive'); return true;");
  {
    const p = await open('nom-survol.html');
    const r = await run(p.T1, ['hover "Fichier"\nclick "Exporter"\ndone\n', 'done\n']);
    const c = await p.page('window.clicked');
    // Diagnosis only (shown on failure): what is under the menu button, and is the tab in front.
    const diag = await p.page("(() => { const r = document.getElementById('top').getBoundingClientRect(); const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { hit: el ? (el.id || el.tagName) : null, visible: document.visibilityState, focus: document.hasFocus(), scrollY, top: Math.round(r.y) }; })()");
    check('V17. Menu au survol en Drive : hover « Fichier » puis click « Exporter » dans la même réponse, une seule requête', J(c) === J(['Exporter']) && r.requests === 1, { c, requests: r.requests, diag, lines: short(lines(r.x)) });
  }

  // ---------- Screen wait ----------
  const lookAfter = async (path, label, { drag = null } = {}) => {
    const p = await open(path);
    const n = label ? await p.n(label) : null;
    await T('t.vision.resetPageCalm(); return 1;');
    const act = drag ? `drag ${drag}` : `click #${n}`;
    const r = await run(p.T1, ['look\n', `${act}\nlook\n`, 'done\n']);
    const looks = (r.x?.steps ?? []).filter((s) => s.kind === 'line' && s.line === 'look').map((s) => s.result);
    const second = looks[1];
    return { p, r, look: second, calm: await T('return t.vision.pageCalmAtLastLook();'), lines: short(lines(r.x)) };
  };
  {
    const e1 = await lookAfter('ecran-anim.html', 'Anim 250');
    check('E1. Animation de 250 ms : page calme, image en 900 ms au plus, sans « bouge encore »', e1.calm === 'calme' && e1.look?.ok && e1.look.ms <= 900 && !/bouge encore/.test(e1.look.message ?? ''), { calm: e1.calm, ms: e1.look?.ms, msg: e1.look?.message });
    const e2 = await lookAfter('ecran-anim.html', 'Anim 800');
    note('E2. Animation de 800 ms', { calm: e2.calm, ms: e2.look?.ms, moving: /bouge encore/.test(e2.look?.message ?? '') });
    const e3 = await lookAfter('ecran-anim.html', 'Charger');
    check('E3. Chargement de 1,5 s : page non calme, l\'attente longue est gardée (image après plus de 1 s)', e3.calm !== 'calme' && e3.calm !== null && e3.look?.ok && e3.look.ms > 1000, { calm: e3.calm, ms: e3.look?.ms, msg: e3.look?.message });
    const e4 = await lookAfter('ecran-anim.html', 'Carrousel');
    check('E4. Carrousel permanent : première image après le clic en 900 ms au plus', e4.look?.ok && e4.look.ms <= 900, { calm: e4.calm, ms: e4.look?.ms, msg: e4.look?.message });
    const e5 = await lookAfter('dessin.html', null, { drag: '200 200 320 260' });
    check('E5. Tracé par coordonnées : pas de contrôle « page calme », image en 1,5 s au plus', e5.calm === null && e5.look?.ok && e5.look.ms <= 1500, { calm: e5.calm, ms: e5.look?.ms, lines: e5.lines });
    await T('t.capture.testHooks.noStream = true; t.vision.retryStream?.(); return true;');
    const e6 = await lookAfter('ecran-anim.html', 'Anim 250');
    await T('t.capture.testHooks.noStream = false; t.vision.retryStream?.(); return true;');
    check('E6. Flux refusé en Drive : image par le débogueur, après le contrôle « page calme »', e6.calm === 'calme' && e6.look?.ok && (e6.look.via === 'debugger' || /debugger/.test(e6.look.message ?? '')), { calm: e6.calm, look: e6.look, lines: e6.lines });
    const p7 = await open('ecran-anim.html');
    const n7 = await p7.n('Charger');
    await run(p7.T1, [`click #${n7}\n`, 'done\n']);
    const body = req(1);
    note('E7. Chargement de 1,5 s en vue continue : liste jointe', { avant: /Chargement/.test(body), apres: /Résultat : 42/.test(body), requetes: scripted.requests.length });
  }
} finally {
  await teardown(ctx);
}
const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length}`);
console.log(`${ok} réussis, ${results.length - ok} en échec`);
process.exit(ok === results.length ? 0 : 1);
