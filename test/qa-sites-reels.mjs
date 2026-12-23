// QA on a real site (requested on Dec 16, 2026), in the dedicated test profile,
// with the Démo provider (no key, no model call):
//   node test/qa-sites-reels.mjs
// A. Without access (like a fresh install): what the panel says, the real
//    "Autoriser" button (Chrome's real request must be displayed, not an
//    error), a request refused before anything is sent.
// B. Access accepted for wikipedia.org: reading real pages, tasks, pages
//    of the same site without pause, another site (wikimedia.org) paused.
// C. google.com home page (SVG icons: reading used to fail entirely).
//    No search: Google shows a CAPTCHA to automated browsers,
//    and Mokal does not bypass it.

import { sleep } from './cdp.mjs';
import { setup, teardown, tab, save } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { openDiscussion } from './discussion.mjs';

const HOME = 'https://fr.wikipedia.org/wiki/Wikip%C3%A9dia:Accueil_principal';
const ARTICLE = 'https://fr.wikipedia.org/wiki/Plong%C3%A9e_en_apn%C3%A9e';
const MOBILE = 'https://fr.m.wikipedia.org/wiki/Apn%C3%A9e';
const AUTRE_SITE = 'https://commons.wikimedia.org/wiki/Accueil';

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

async function waitFor(pred, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await pred().catch(() => false)) return true;
    await sleep(100);
  }
  return false;
}

// Opens the page, then the real side panel in its window.
async function openWithPanel(ctx, T, url, part) {
  const { b } = ctx;
  const pageT = await tab(b, url);
  await waitFor(async () => (await T(`return (await t.tabByUrl(${JSON.stringify(part)}))?.status;`)) === 'complete', 20000);
  const { windowId } = await T(`return t.tabByUrl(${JSON.stringify(part)});`);
  const { app: panel } = await openDiscussion(b, ctx.id, windowId, pageT.targetId, { ready: false });
  await sleep(800);
  const page = await b.attach(pageT.targetId);
  return { panel, page, pageT, windowId };
}

const readAccess = (panel) => panel.evaluate(`({
  hidden: document.getElementById('access').hidden,
  text: document.getElementById('access-text').textContent,
  btn: document.getElementById('access-allow').hidden ? null : document.getElementById('access-allow').textContent,
  patterns: document.getElementById('access-allow').dataset.patterns,
  erreur: document.getElementById('error')?.textContent ?? '' })`);

async function sansAcces(measures) {
  const dir = buildTestExtension({ name: 'qa-sans-acces', hosts: [] });
  const ctx = await setup({ name: 'qa-wiki-a', probe: dir, shown: true });
  try {
    const T = await hooksOf(ctx);
    const { panel, windowId } = await openWithPanel(ctx, T, HOME, 'Accueil_principal');

    let acc = null;
    await waitFor(async () => (acc = await readAccess(panel)).btn);
    check('A1. Panneau : « Je n\'ai pas accès à wikipedia.org » et le bouton du site', /pas accès à wikipedia\.org/.test(acc.text) && acc.btn === 'Autoriser Mokal sur wikipedia.org', acc);
    check('A2. Motif demandé : https://*.wikipedia.org/* (accepté par le manifeste)', acc.patterns === 'https://*.wikipedia.org/*', acc.patterns);

    const refus = await T(`return t.tasks.startTask({ id: 'qa-a', request: 'lis la page', windowId: ${windowId} });`);
    check('A3. Demande sans accès : refusée avant tout envoi, le message nomme le bouton', refus.code === 'page_not_allowed' && /Autoriser Mokal sur wikipedia\.org/.test(refus.message), refus);

    // The real click, the real request: Chrome must display its window (pending),
    // not reject the pattern. The window itself can only be accepted by a human.
    const demande = await panel.evaluate(`(async () => {
      const real = chrome.permissions.request.bind(chrome.permissions);
      let issue = null;
      chrome.permissions.request = (p) => { const pr = real(p); pr.then((g) => { issue = 'réponse : ' + g; }, (e) => { issue = 'erreur : ' + e.message; }); return pr; };
      document.getElementById('access-allow').click();
      await new Promise((r) => setTimeout(r, 2500));
      return issue ?? 'fenêtre de Chrome affichée (en attente)';
    })()`, { userGesture: true });
    measures.vraieDemande = demande;
    const err = (await readAccess(panel)).erreur;
    // Control: the old pattern ("*://", 1st real trial) must be rejected, otherwise A4 would prove nothing.
    const temoin = await panel.evaluate(`chrome.permissions.request({ origins: ['*://*.wikipedia.org/*'] }).then(() => 'accepté', (e) => e.message)`, { userGesture: true });
    check('A5. Témoin : l\'ancien motif « *://*.wikipedia.org/* » est bien rejeté par Chrome', /Only permissions specified in the manifest/.test(temoin), temoin);
    check('A4. Vrai clic sur « Autoriser » : Chrome affiche sa demande, aucune erreur', demande === 'fenêtre de Chrome affichée (en attente)' && !/Only permissions|Je ne peux pas demander/.test(err), { demande, err });
  } finally {
    await teardown(ctx);
  }
}

async function avecAcces(measures) {
  // The state after "Autoriser" is accepted: access to *.wikipedia.org, nothing else.
  const dir = buildTestExtension({ name: 'qa-avec-acces', hosts: ['https://*.wikipedia.org/*'] });
  const ctx = await setup({ name: 'qa-wiki-b', probe: dir, shown: true });
  try {
    const T = await hooksOf(ctx);
    await T('return t.autoAllowSensitive(true);');
    const { panel, page, windowId } = await openWithPanel(ctx, T, HOME, 'Accueil_principal');

    let acc = null;
    await waitFor(async () => /oui/.test((acc = await readAccess(panel)).text));
    check('B1. Panneau : « Accès à wikipedia.org : oui », pas de bouton', /Accès à wikipedia\.org : oui/.test(acc.text) && !acc.btn, acc);

    // Reading a real page.
    let r = await T(`const p = await t.pin('Accueil_principal'); const res = await t.observation.observe(p); const last = t.observation.getLastObservation(); return { res, n: last?.obs.items.length, octets: last?.payload.length };`);
    measures.accueil = { message: r.res.message, elements: r.n, octets: r.octets, ms: r.res.ms && Math.round(r.res.ms) };
    check('B2. Accueil lu : éléments, taille bornée (< 16 Ko)', r.res.ok && r.n > 20 && r.octets < 16384, measures.accueil);

    const lancer = async (id, request) => T(`return t.tasks.startTask({ id: ${JSON.stringify(id)}, request: ${JSON.stringify(request)}, windowId: ${windowId} });`);
    const fin = async () => {
      let task;
      await waitFor(async () => !['en_cours'].includes((task = await T('return t.tasks.getState().task;')).status), 20000);
      return task;
    };
    let s = await lancer('qa-b1', 'lis la page');
    let task = await fin();
    check('B3. Tâche « lis la page » sur l\'accueil : terminée', s.ok && task.status === 'terminee', { s, status: task.status, pause: task.pause, outcome: task.outcome });

    // Another page of the same site, in the same tab: access follows, without asking again.
    await page.evaluate(`location.href = ${JSON.stringify(ARTICLE)}; true`);
    await waitFor(async () => (await T("return (await t.tabByUrl('apn%C3%A9e'))?.status;")) === 'complete', 20000);
    await waitFor(async () => /oui/.test((acc = await readAccess(panel)).text) && !/Accueil/.test(acc.text));
    check('B4. Autre article : accès toujours « oui », sans clic', /Accès à wikipedia\.org : oui/.test(acc.text) && !acc.btn, acc);
    s = await lancer('qa-b2', 'lis la page');
    task = await fin();
    check('B5. Tâche sur l\'autre article : terminée', s.ok && task.status === 'terminee', { s, status: task.status, pause: task.pause });

    // Subdomain (mobile version): same site.
    await page.evaluate(`location.href = ${JSON.stringify(MOBILE)}; true`);
    await waitFor(async () => (await T("return (await t.tabByUrl('fr.m.wikipedia'))?.status;")) === 'complete', 20000);
    await sleep(500);
    acc = await readAccess(panel);
    s = await lancer('qa-b3', 'lis la page');
    task = await fin();
    check('B6. fr.m.wikipedia.org : accès « oui », tâche terminée', /oui/.test(acc.text) && s.ok && task.status === 'terminee', { acc, s, status: task.status, pause: task.pause });

    // Task in progress, page changed WITHIN the site: no pause.
    await page.evaluate(`location.href = ${JSON.stringify(ARTICLE)}; true`);
    await waitFor(async () => (await T("return (await t.tabByUrl('apn%C3%A9e'))?.status;")) === 'complete', 20000);
    s = await lancer('qa-b4', 'lent');
    await sleep(600);
    await page.evaluate(`location.href = ${JSON.stringify(HOME)}; true`);
    task = await fin();
    check('B7. Page changée dans le même site pendant la tâche : aucune pause « autre site »', s.ok && task.pause?.code !== 'target_changed' && task.status === 'terminee', { s, status: task.status, pause: task.pause });

    // Task in progress, page moved to another site: pause, reported.
    await waitFor(async () => (await T("return (await t.tabByUrl('Accueil_principal'))?.status;")) === 'complete', 20000);
    s = await lancer('qa-b5', 'lent');
    await sleep(600);
    await page.evaluate(`location.href = ${JSON.stringify(AUTRE_SITE)}; true`);
    await waitFor(async () => (await T('return t.tasks.getState().task.status;')) === 'en_pause', 15000);
    task = await T('return t.tasks.getState().task;');
    check('B8. Partie sur commons.wikimedia.org (autre site) : pause, raison dite', task.status === 'en_pause' && task.pause?.code === 'target_changed', { status: task.status, pause: task.pause });
    await T("return t.tasks.stopTask('bouton');");
    await waitFor(async () => /pas accès à wikimedia\.org/.test((acc = await readAccess(panel)).text));
    check('B9. Sur wikimedia.org, le panneau propose ce site-là', /pas accès à wikimedia\.org/.test(acc.text) && acc.btn === 'Autoriser Mokal sur wikimedia.org', acc);
  } finally {
    await teardown(ctx);
  }
}

async function google(measures) {
  const dir = buildTestExtension({ name: 'qa-google', hosts: ['https://*.google.com/*'] });
  const ctx = await setup({ name: 'qa-google', probe: dir, shown: true });
  try {
    const T = await hooksOf(ctx);
    const { windowId } = await openWithPanel(ctx, T, 'https://www.google.com/?hl=fr', 'google.com');
    const r = await T(`const p = await t.pin('google.com'); const res = await t.observation.observe(p, { force: true }); const items = t.observation.getLastObservation()?.obs.items ?? []; return { res, n: items.length, champ: items.find((i) => i.role === 'combobox' || i.role === 'textbox' || i.role === 'searchbox') ?? null, url: (await t.tabByUrl('google.com')).url };`);
    measures.google = { url: r.url, message: r.res.message, elements: r.n, champ: r.champ && [r.champ.role, r.champ.name] };
    if (/\/sorry\//.test(r.url)) {
      check('C1. Google : page CAPTCHA servie au navigateur de test (non contournée), test non concluant', false, r.url);
      return;
    }
    check('C1. Accueil Google lu (avec ses icônes SVG), champ de recherche trouvé', r.res.ok && r.n > 10 && !!r.champ, measures.google);
    const s = await T(`return t.tasks.startTask({ id: 'qa-c1', request: 'lis la page', windowId: ${windowId} });`);
    let task;
    await waitFor(async () => (task = await T('return t.tasks.getState().task;')).status !== 'en_cours', 20000);
    check('C2. Tâche « lis la page » sur Google : terminée', s.ok && task.status === 'terminee', { s, status: task.status, pause: task.pause });
  } finally {
    await teardown(ctx);
  }
}

const measures = {};
await sansAcces(measures);
await avecAcces(measures);
await google(measures);
const ok = results.filter((x) => x.ok).length;
console.log(`\n${ok} réussis, ${results.length - ok} en échec`);
console.log(JSON.stringify(measures, null, 2));
save('qa-sites-reels', { results, measures });
process.exit(results.every((x) => x.ok) ? 0 : 1);
