// Phase 2 exit criterion, end to end:
//   node test/page-reading.mjs
// - on each test page, the table contains the expected elements;
// - no sentinel value (password, card, code…) appears in a
//   payload meant for the model, nor in the extension's storage;
// - size and time of an observation measured.
// Two test builds: "large" (access to all pages) and "étroite"
// (127.0.0.1 only), for unauthorized pages and frames.

import { sleep } from './cdp.mjs';
import { setup, teardown, tab, save, extIdForPath } from './harness.mjs';
import { PORT } from './server.mjs';
import { buildTestExtension } from './build.mjs';
import { openDiscussion } from './discussion.mjs';

const SENTINELS = [
  'SENTINELLE-MOT-DE-PASSE-7f3a', 'SENTINELLE-CARTE-4242', 'SENTINELLE-AFFICHE-9c1d', 'SENTINELLE-ZONE-5b2e',
  'SENTINELLE-CACHE-3e8f', 'SENTINELLE-JETON-77aa', 'SENTINELLE-OTP-1234', 'SENTINELLE-NOUVEAU-MDP',
];
const leaks = (s) => SENTINELS.filter((x) => s.includes(x));

const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond, detail });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 1500)}`}`);
}

async function hooksOf(ctx) {
  const info = await ctx.b.extensionWorker(ctx.id);
  const sw = await ctx.b.attach(info.targetId);
  for (let i = 0; i < 50; i++) {
    if (await sw.evaluate('typeof globalThis.mokalTest').catch(() => '') === 'object') {
      return (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
    }
    await sleep(100);
  }
  throw new Error('test-hooks non chargé');
}

// Observes the page whose URL contains `part`; returns the result, the table and the payload.
const OBSERVE = (part, opts = '{}') => `
  const p = await t.pin(${JSON.stringify(part)});
  const res = await t.observation.observe(p, ${opts});
  const last = t.observation.getLastObservation();
  return { res, items: last?.obs.items, nonLus: last?.obs.nonLus, payload: last?.payload, p };`;

const has = (items, pred) => items.some(pred);
const find = (items, role, name) => items.find((i) => i.role === role && i.name === name);

async function wide(measures) {
  const dir = buildTestExtension({ name: 'large' });
  const first = { id: extIdForPath(dir) }; // derived from the path: no launch needed to read it
  const ctx = await setup({ name: 'page-reading', probe: dir, extraArgs: [`--allowlisted-extension-id=${first.id}`] });
  const { b, server } = ctx;
  try {
    const T = await hooksOf(ctx);
    await T('return t.autoAllowSensitive(true);'); // pages with secret fields: "sensitive page" consent granted automatically (tested in phase 4)

    // 1. Observation page: expected elements, absent ones, and sentinels.
    const obsT = await tab(b, server.url('/pages/observe.html?id=o1'));
    await sleep(1200);
    let r = await T(OBSERVE('observe.html?id=o1'));
    const it = r.items;
    const expected = [
      ['textbox « Nom complet », valeur, requis', () => { const x = find(it, 'textbox', 'Nom complet'); return x?.valeur === 'Alice Martin' && x.requis; }],
      ['textbox « Ville » (label englobant)', () => !!find(it, 'textbox', 'Ville')],
      ['textbox « Courriel » (aria-labelledby)', () => !!find(it, 'textbox', 'Courriel')],
      ['searchbox « Chercher » (aria-label)', () => !!find(it, 'searchbox', 'Chercher')],
      ['combobox « Pays » valeur Belgique', () => find(it, 'combobox', 'Pays')?.valeur === 'Belgique'],
      ['checkbox « J\'accepte » cochée', () => find(it, 'checkbox', 'J\'accepte')?.coche === true],
      ['radio « Option A » non cochée', () => find(it, 'radio', 'Option A')?.coche === false],
      ['bouton inactif', () => find(it, 'button', 'Bouton inactif')?.inactif === true],
      ['bouton Menu replié', () => find(it, 'button', 'Menu')?.deplie === false],
      ['mot de passe : secret, sans valeur', () => { const x = find(it, 'textbox', 'Mot de passe'); return x?.secret && x.valeur === undefined; }],
      ['code à usage unique : secret', () => find(it, 'textbox', 'Code reçu')?.secret],
      ['nouveau mot de passe (autocomplete) : secret', () => find(it, 'textbox', 'Nouveau secret')?.secret],
      ['zone de texte data-mokal-secret : secret', () => has(it, (x) => x.tag === 'textarea' && x.secret)],
      ['lien sans requête ni ancre', () => find(it, 'link', 'Lien avec jeton')?.lien === '/pages/index.html'],
      ['lien externe : origine + chemin', () => find(it, 'link', 'Lien externe')?.lien === `http://127.0.0.2:${PORT}/pages/index.html`],
      ['shadow DOM fermé : champ et bouton', () => find(it, 'textbox', 'Champ fermé')?.shadow && !!find(it, 'button', 'Valider fermé')],
      ['contenteditable « Commentaire »', () => !!find(it, 'textbox', 'Commentaire')],
      ['champ caché absent', () => !has(it, (x) => x.type === 'hidden')],
      ['bouton dans un display: contents', () => !!find(it, 'button', 'Dans display contents')],
      ['fenêtre fixe logée dans un bloc hors de l\'écran', () => !!find(it, 'button', 'Fermer la fenêtre fixe')],
      ['bouton très loin en bas absent', () => !find(it, 'button', 'Bouton très loin')],
    ];
    for (const [name, fn] of expected) check(`Table observe.html : ${name}`, fn(), it);
    check('Texte visible : présent', r.payload.includes('la météo est clémente'), r.payload.slice(0, 300));
    check('Texte visible : ni le lointain, ni le hors-écran, ni aria-hidden', !/très loin|hors de l'écran|masqué aux lecteurs/.test(r.payload), null);
    check('Bloc non fiable : la page ne peut pas le fermer', r.payload.match(/<\/page_non_fiable>/g).length === 1 && r.payload.trimEnd().endsWith('</page_non_fiable>'), null);
    check('Sentinelles : aucune dans la charge (observe.html)', leaks(r.payload).length === 0, leaks(r.payload));
    measures.observe = { elements: r.res.elements, octets: r.res.octets, ms: Math.round(r.res.ms) };

    // 2. The password toggled to text stays secret.
    const page = await b.attach(obsT.targetId);
    await page.evaluate('window.__show()');
    r = await T(OBSERVE('observe.html?id=o1', '{ force: true }'));
    check('Mot de passe affiché en clair par la page : toujours secret', find(r.items, 'textbox', 'Mot de passe')?.secret && leaks(r.payload).length === 0, leaks(r.payload));

    // 3. Only observe when something changes.
    r = await T(OBSERVE('observe.html?id=o1'));
    check('Rien n\'a changé : pas de relecture', r.res.inchange === true, r.res);
    measures.inchangeMs = Math.round(r.res.ms);
    await page.evaluate('window.__add()');
    r = await T(OBSERVE('observe.html?id=o1'));
    check('Icônes SVG (vu sur google.com) : la lecture marche, le bouton à icône est lu', !!find(r.items, 'button', 'Recherche vocale'), r.items?.map((i) => [i.role, i.name]));
    check('Un élément ajouté : relecture, et il y est', !r.res.inchange && !!find(r.items, 'button', 'Ajouté'), r.res);
    await page.evaluate('window.scrollTo(0, 4000); true');
    await sleep(100);
    r = await T(OBSERVE('observe.html?id=o1'));
    check('Défilement : relecture, le bas de page apparaît', !r.res.inchange && !!find(r.items, 'button', 'Bouton très loin'), r.res);

    // 4. Phase 0 form and open/closed shadow DOM.
    await tab(b, server.url('/pages/form.html?id=o2'));
    await sleep(800);
    r = await T(OBSERVE('form.html?id=o2'));
    check('Table form.html : Nom, Mot de passe (secret), Carte (secret), Envoyer',
      !!find(r.items, 'textbox', 'Nom') && find(r.items, 'textbox', 'Mot de passe')?.secret && find(r.items, 'textbox', 'Carte')?.secret && !!find(r.items, 'button', 'Envoyer'), r.items);
    check('Sentinelles : aucune dans la charge (form.html)', leaks(r.payload).length === 0, leaks(r.payload));
    await tab(b, server.url('/pages/shadow.html?id=o3'));
    await sleep(800);
    r = await T(OBSERVE('shadow.html?id=o3'));
    check('Table shadow.html : boutons des shadow DOM ouvert et fermé', !!find(r.items, 'button', 'Bouton ouvert') && !!find(r.items, 'button', 'Bouton fermé'), r.items);

    // 5. Nested frames from three origins, all read, correctly placed.
    const nestT = await tab(b, server.url('/pages/nested.html?id=o4'));
    await sleep(1500);
    r = await T(OBSERVE('nested.html?id=o4'));
    const mid = find(r.items, 'button', 'Bouton du milieu');
    const deep = find(r.items, 'button', `Bouton de 127.0.0.1:${PORT}`);
    const third = find(r.items, 'button', `Bouton de 127.0.0.3:${PORT}`);
    const nest = await b.attach(nestT.targetId);
    const a = await nest.evaluate("(() => { const f = document.querySelector('#a'); const b = f.getBoundingClientRect(); return [Math.round(b.x + f.clientLeft), Math.round(b.y + f.clientTop), f.clientWidth, f.clientHeight]; })()");
    check('Cadres imbriqués : les trois cadres lus, aucun caché', mid && deep && third && r.nonLus.length === 0 && r.res.cadresLus === 3, { lus: r.res.cadresLus, items: r.items, nonLus: r.nonLus });
    check('Cadres imbriqués : position exacte dans le cadre du milieu (marge 8 px)', mid && mid.r[0] === a[0] + 8 && mid.r[1] === a[1] + 8, { mid: mid?.r, a });
    const inside = (x, box) => x[0] >= box[0] && x[1] >= box[1] && x[0] + x[2] <= box[0] + box[2] && x[1] + x[3] <= box[1] + box[3];
    check('Cadres imbriqués : le bouton profond est dans le cadre du milieu', deep && inside(deep.r, a), { deep: deep?.r, a });
    check('Cadres imbriqués : chaque élément porte son cadre', mid?.cadre === `http://127.0.0.2:${PORT}` && deep?.cadre === `http://127.0.0.1:${PORT}`, null);

    // 6. Size and time on large pages (median of 3, first reading included).
    measures.grandesPages = {};
    for (const n of [1200, 12000, 60000]) {
      const pt = await tab(b, server.url(`/pages/big.html?n=${n}&id=big${n}`));
      await sleep(n > 20000 ? 4000 : 1500);
      const runs = [];
      for (let i = 0; i < 3; i++) runs.push((await T(OBSERVE(`big.html?n=${n}&id=`, '{ force: true }'))).res);
      runs.sort((x, y) => x.ms - y.ms);
      measures.grandesPages[`${n * 10} nœuds`] = { ms: Math.round(runs[1].ms), octets: runs[1].octets, elements: runs[1].elements };
      await b.send('Target.closeTarget', { targetId: pt.targetId });
    }
    const g = measures.grandesPages;
    check('Grande page : taille bornée quelle que soit la page (< 16 Ko)', Object.values(g).every((x) => x.octets < 16384), g);

    // 7. Through the task: reading, "nothing has changed", image, without storing anything from the page.
    await b.send('Target.activateTarget', { targetId: obsT.targetId });
    await page.evaluate('window.scrollTo(0, 0); true');
    // The test Chrome window sometimes takes a moment to become visible again:
    // Mokal (rightly) refuses a hidden page, so we wait for it to be visible.
    for (let i = 0; i < 50 && (await page.evaluate('document.visibilityState')) !== 'visible'; i++) await sleep(100);
    await sleep(300);
    const { windowId } = await T("return t.tabByUrl('observe.html?id=o1');");
    await T(`return t.tasks.startTask({ id: 'lire-1', request: 'lis la page', windowId: ${windowId} });`);
    let task;
    for (let i = 0; i < 100; i++) {
      task = await T('return t.tasks.getState().task;');
      if (!['en_cours', 'en_pause'].includes(task.status)) break; // en_pause: "sensitive page", granted automatically
      await sleep(100);
    }
    const steps = task.steps.filter((s) => s.kind === 'line');
    check('Tâche « lis la page » : terminée', task.status === 'terminee', { status: task.status, outcome: task.outcome, pause: task.pause, steps: task.steps.map((s) => [s.line ?? s.kind, s.result?.ok, s.result?.code, s.startedAt && s.endedAt ? s.endedAt - s.startedAt : 'en cours']) });
    check('Tâche : première lecture résumée (éléments, Ko, ms)', /J'ai lu \d+ éléments/.test(steps[0]?.result?.message ?? ''), steps[0]?.result);
    // Lot 1: in the continuous view the compact list follows every turn; an explicit second
    // reading gives the text again (it is asked for the full text: quote, small print).
    check('Tâche : seconde lecture explicite en vue continue : le texte est relu', steps[1]?.result?.ok && /J'ai lu \d+ éléments/.test(steps[1].result.message ?? '') && !steps[1].result.inchange, steps[1]?.result);
    check('Tâche : image de la page par tabCapture', steps[2]?.result?.ok && steps[2].result.via === 'tabCapture', steps[2]?.result);
    measures.image = steps[2]?.result && { via: steps[2].result.via, octets: steps[2].result.octets, ms: Math.round(steps[2].result.ms) };
    const dump = await T('return t.storageDump();');
    check('Stockage : aucune sentinelle', leaks(dump).length === 0, leaks(dump));
    check('Stockage : aucun texte de la page', !/météo|Alice Martin/.test(dump), null);

    // 8. Background (starting mode): the target element is named from the reading.
    await tab(b, server.url('/pages/form.html?id=o5'));
    await sleep(800);
    const w2 = (await T("return t.tabByUrl('form.html?id=o5');")).windowId;
    await T(`return t.tasks.startTask({ id: 'demo-1', request: 'remplis', windowId: ${w2} });`);
    for (let i = 0; i < 100; i++) {
      task = await T('return t.tasks.getState().task;');
      if (!['en_cours', 'en_pause'].includes(task.status)) break; // en_pause: "sensitive page", granted automatically
      await sleep(100);
    }
    const clickStep = task.steps.find((s) => s.line === 'click #1');
    check('« click #1 » nommé d\'après la page', /« Nom » \(#1\)/.test(clickStep?.result?.message ?? ''), clickStep?.result);
    const dump2 = await T('return t.storageDump();');
    check('Stockage après la tâche : aucune sentinelle', leaks(dump2).length === 0, leaks(dump2));
  } finally {
    await teardown(ctx);
  }
}

async function narrow(measures) {
  const dir = buildTestExtension({ name: 'etroite', hosts: ['http://127.0.0.1/*'] });
  const ctx = await setup({ name: 'page-reading-etroite', probe: dir });
  const { b, server } = ctx;
  try {
    const T = await hooksOf(ctx);
    await T('return t.autoAllowSensitive(true);'); // pages with secret fields: "sensitive page" consent granted automatically (tested in phase 4)

    // 9. Frames from other origins without access: reported, not silently read.
    await tab(b, server.url('/pages/nested.html?id=n1'));
    await sleep(1500);
    let r = await T(OBSERVE('nested.html?id=n1'));
    const origins = r.nonLus.map((f) => f.origin).sort();
    check('Sans accès : les cadres de 127.0.0.2 et 127.0.0.3 sont listés comme cachés', origins.join() === `http://127.0.0.2:${PORT},http://127.0.0.3:${PORT}`, r.nonLus);
    check('Sans accès : le résumé le dit, et propose de les autoriser', /2 cadres me sont cachés/.test(r.res.message) && r.res.originesAAutoriser.length === 2, r.res);
    check('Sans accès : le texte destiné au modèle le dit', /Cadres que je ne peux pas lire/.test(r.payload), null);
    const orphan = r.items.find((x) => x.name === `Bouton de 127.0.0.1:${PORT}`);
    measures.cadreProfondSousCadreNonLu = orphan ? { lu: true, position: orphan.r } : { lu: false };

    // 10. Whole page without access.
    await tab(b, `http://127.0.0.2:${PORT}/pages/observe.html?id=n2`);
    await sleep(1000);
    r = await T(`const p = await t.pin('observe.html?id=n2'); return { res: await t.observation.observe(p) };`);
    check('Page sans accès : refus nommé et expliqué', r.res.code === 'page_not_allowed' && r.res.origin === `http://127.0.0.2:${PORT}` && /icône Mokal/.test(r.res.message), r.res);

    // 11. The panel offers "Autoriser Mokal sur ce site".
    const { windowId } = await T("return t.tabByUrl('observe.html?id=n2');");
    const pageT = await b.waitTarget((x) => x.url.includes('observe.html?id=n2'));
    const { app: panel } = await openDiscussion(b, ctx.id, windowId, pageT.targetId, { ready: false });
    await sleep(800);
    // Before any request: the panel says it has no access and offers the site.
    const readAccess = () => panel.evaluate("({ hidden: document.getElementById('access').hidden, text: document.getElementById('access-text').textContent, btn: document.getElementById('access-allow').hidden ? null : document.getElementById('access-allow').textContent, patterns: document.getElementById('access-allow').dataset.patterns })");
    let acc = null;
    for (let i = 0; i < 50; i++) { acc = await readAccess(); if (acc.btn) break; await sleep(100); }
    check('Panneau, sans demande : « pas accès à 127.0.0.2 » et bouton pour tout le site', !acc.hidden && /pas accès à 127\.0\.0\.2/.test(acc.text) && acc.btn === 'Autoriser Mokal sur 127.0.0.2' && acc.patterns === 'http://127.0.0.2/* https://127.0.0.2/*', acc);
    // A request without access: refused before anything is sent, the message names the button.
    const before = server.model?.requests?.length ?? 0;
    const refus = await T(`return t.tasks.startTask({ id: 'sans-acces', request: 'lis la page', windowId: ${windowId} });`);
    check('Demande sans accès : refusée avant tout envoi, le message nomme le bouton', refus.code === 'page_not_allowed' && /Autoriser Mokal sur 127\.0\.0\.2/.test(refus.message) && (server.model?.requests?.length ?? 0) === before, refus);
    // The site authorized (as after clicking the button): the panel sees it.
    // The click opens Chrome's real permission window (accepted by you,
    // not by a test): we check that it is requested for the whole site.
    const asked = await panel.evaluate("(async () => { const real = chrome.permissions.request; let seen = null; chrome.permissions.request = async (p) => { seen = p; return false; }; document.getElementById('access-allow').click(); await new Promise((r) => setTimeout(r, 300)); chrome.permissions.request = real; return seen; })()", { userGesture: true });
    check('Clic sur « Autoriser » : permission demandée pour tout le site', JSON.stringify(asked) === JSON.stringify({ origins: ['http://127.0.0.2/*', 'https://127.0.0.2/*'] }), asked);
  } finally {
    await teardown(ctx);
  }
}

const measures = {};
let version;
await wide(measures);
await narrow(measures);
save('page-reading', { resultats: results, mesures: measures });
const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
process.exitCode = failed ? 1 : 0;
