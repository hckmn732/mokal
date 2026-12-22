// Phase 13: search across several sites. back, forward, open,
// the task following the site and the new tab, reading a page whose <html>
// is smaller than its content, "Effacer" on a search, type that replaces.
//   node test/navigation.mjs

import { sleep } from './cdp.mjs';
import { setup, teardown, tab, save, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { openDiscussion } from './discussion.mjs';

const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond, detail });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 900)}`}`);
}
const J = JSON.stringify;
async function waitFor(fn, ms = 10000, every = 100) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(every);
  }
}

const dir = buildTestExtension({ name: 'navigation' });
const first = { id: extIdForPath(dir) }; // derived from the path: nothing launched to read it
const ctx = await setup({ name: 'navigation', probe: dir, extraArgs: [`--allowlisted-extension-id=${first.id}`] });
const { b, server } = ctx;
try {
  const info = await b.extensionWorker(ctx.id);
  const sw = await b.attach(info.targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest').catch(() => '')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T('return t.autoAllowSensitive(true);');

  const urlA = server.url('/pages/nav-a.html?p13=1');
  const pageT = await tab(b, urlA);
  await sleep(1000);
  const { windowId } = await T("return t.tabByUrl('nav-a.html');");

  // Real side panel (confirmations, Drive consent).
  const { app: panel, A: P } = await openDiscussion(b, ctx.id, windowId, pageT.targetId);

  const activeUrl = () => T('const [x] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); return x?.url ?? null;');
  const goA = async () => {
    await T(`const [x] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); await chrome.tabs.update(x.id, { url: ${J(urlA)} }); return true;`);
    await waitFor(async () => (await activeUrl())?.includes('nav-a.html') && T("const [x] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); return x.status === 'complete';"));
    await sleep(300);
  };
  const nOf = (name) => T(`const [x] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); await t.observation.observe(await t.pinTab(x.id), { force: true }); return t.nOf(${J(name)});`)
    .catch(() => T(`await t.observation.observe(await t.pin('nav-a.html'), { force: true }); return t.nOf(${J(name)});`));
  const task = () => T('return t.tasks.getState().task;');
  let k = 0;
  const start = async (lines, { mode = 'drive', request = 'essai phase 13' } = {}) => {
    await T(`await t.tasks.setMode(${J(mode)}); t.fake.setTestScript(${J(lines)}); return true;`);
    const id = `p13-${++k}`;
    const s = await T(`return t.tasks.startTask({ id: ${J(id)}, request: ${J(request)}, windowId: ${windowId} });`);
    return { id, s };
  };
  const pausesOf = (id) => {
    const seen = new Set();
    const loop = (async () => { for (;;) { const y = await task(); if (y?.pause) seen.add(y.pause.code); if (y?.id !== id || !['en_cours', 'en_pause'].includes(y.status)) return seen; await sleep(80); } })();
    return loop;
  };
  const waitEnd = (id, ms = 20000) => waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, ms);
  const lines = (x) => x.steps.filter((s) => s.kind === 'line').map((s) => ({ line: s.line, ...s.result }));
  const pageVal = (expr) => T(`const [x] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); return t.page(x.id, ${J(expr)});`);

  // 1. Reading a page whose <html> is the height of the screen (cloud.google.com).
  await T(`const [x] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); await chrome.tabs.update(x.id, { url: ${J(server.url('/pages/nav-tall.html?p13=1'))} }); return true;`);
  await waitFor(async () => (await activeUrl())?.includes('nav-tall.html'));
  await sleep(600);
  await pageVal('(window.scrollTo(0, 1000), true)');
  await sleep(300);
  const tall = await T("const p = await t.pin('nav-tall.html'); const res = await t.observation.observe(p, { force: true }); const lo = t.observation.getLastObservation(); return { n: lo.obs.items.length, names: lo.obs.items.map((i) => i.name), text: res.message };");
  check('<html> haut d\'un écran, page défilée : la lecture n\'est plus vide', tall?.n > 0 && tall.names.includes('Bouton du milieu'), tall);

  // 2. type replaces the text of a search field (Background and Drive).
  await goA();
  let nQ = await nOf('Recherche');
  let r = await T(`const p = await t.pin('nav-a.html'); return t.act.type(p, ${nQ}, 'nouveau', 'drive');`);
  let v = await pageVal('document.querySelector("[name=q]").value');
  check('type (Background) remplace le texte d\'un champ de recherche', r?.ok && r.remplace === true && v === 'nouveau', { r, v });
  await goA();
  nQ = await nOf('Recherche');
  r = await T(`const p = await t.pin('nav-a.html'); const r = await t.act.type(p, ${nQ}, 'en vrai', 'drive'); await t.endDrive(p.tabId); return r;`);
  v = await pageVal('document.querySelector("[name=q]").value');
  check('type (Drive, vraies touches) remplace le texte d\'un champ de recherche', r?.ok && r.remplace === true && v === 'en vrai', { r, v });

  // 3. "Effacer" on a search, and the "Comment fonctionne l'IA ?" link: free.
  await goA();
  const nE = await nOf('Effacer');
  const nIA = await nOf('Comment fonctionne l\'IA ?');
  let { id } = await start(['observe', `click #${nE}`, `click #${nIA}`, 'done']);
  let x = await waitEnd(id);
  v = await pageVal('({ q: document.querySelector("[name=q]").value, n: window.__efface })');
  check('« Effacer » d\'une recherche : fait sans confirmation, champ vidé', x?.status === 'terminee' && !lines(x).some((s) => s.confirme) && v.q === '' && v.n === 1, { o: x?.outcome, v, l: lines(x) });
  check('Lien « Comment fonctionne l\'IA ? » : sans confirmation', !lines(x).some((s) => /engage/.test(s.message ?? '')) && x?.outcome?.code === 'finished', x?.outcome);

  // 4. Link to another site: followed without confirmation, then back.
  await goA();
  const nB = await nOf('Résultat B');
  ({ id } = await start(['observe', `click #${nB}`, 'observe', 'back', 'observe', 'done']));
  let watch = pausesOf(id);
  x = await waitEnd(id);
  let pauses = await watch;
  let L = lines(x);
  const obs = L.filter((s) => s.line === 'observe');
  check('Lien vers un autre site : suivi sans confirmation ni pause', x?.status === 'terminee' && !L.some((s) => s.confirme) && pauses.size === 0, { o: x?.outcome, pauses: [...pauses], l: L });
  check('Après le lien : la page B est lue (autre site)', obs[1]?.ok && !obs[1].inchange && obs[1].elements !== obs[0].elements, obs);
  // Continuous view: the reading joined to "back" already shows page A, so the next observe
  // may report it unchanged.
  check('back : revenu à la page A, relue', L.find((s) => s.line === 'back')?.ok && obs[2]?.ok && (obs[2].inchange || obs[2].elements === obs[0].elements) && (await activeUrl()).includes('nav-a.html'), { back: L.find((s) => s.line === 'back'), obs, url: await activeUrl() });

  // 5. back with no previous page: plain refusal.
  ({ id } = await start(['back', 'back', 'back', 'back', 'back', 'back', 'done']));
  x = await waitEnd(id);
  const noBack = lines(x).find((s) => s.code === 'no_previous_page');
  check('back sans page précédente : refus nommé', !!noBack && /pas de page précédente/.test(noBack.message), lines(x));
  await goA();

  // 6. open: URL given by your request, free; chosen by the model, confirmation.
  const urlC = server.url('/pages/nav-c.html?p13=1', '127.0.0.3');
  ({ id } = await start([`open "${urlC}"`, 'observe', 'done'], { request: 'va sur 127.0.0.3 et lis la page' }));
  watch = pausesOf(id);
  x = await waitEnd(id);
  pauses = await watch;
  L = lines(x);
  check('open (site nommé dans la demande) : ouvert sans confirmation, la tâche suit', x?.status === 'terminee' && L[0]?.ok && !L[0].confirme && pauses.size === 0 && (await activeUrl()).includes('127.0.0.3'), { l: L, pauses: [...pauses], url: await activeUrl() });
  check('open : la page ouverte est lue', L[1]?.ok && L[1].elements >= 1, L[1]);
  await goA();
  ({ id } = await start([`open "${urlC}"`, 'done'], { request: 'lis la page' }));
  const conf = await waitFor(() => P("return !$('confirm').hidden && $('confirm-why').textContent;"), 8000);
  await P("$('confirm-no').click(); return true;");
  x = await waitEnd(id);
  check('open (adresse choisie par le modèle) : confirmation demandée, refus respecté', /c'est le modèle qui l'a choisie/.test(conf ?? '') && lines(x)[0]?.code === 'confirmation_declined' && (await activeUrl()).includes('nav-a.html'), { conf, l: lines(x) });

  // 6b. Guardrail "adresses" (Dec 22 2026, frozen before the code). Off: the address chosen by the
  // model opens at once (N2, N3 with tab open); what commits still asks (N4); on again: it asks (N5).
  const shown = () => P("return !$('confirm').hidden && $('confirm-why').textContent;");
  const watchConfirm = (id) => (async () => { let seen = null; for (;;) { const y = await task(); seen ??= await shown().catch(() => null) || null; if (y?.id !== id || !['en_cours', 'en_pause'].includes(y.status)) return seen; await sleep(60); } })();
  await goA();
  await T('await t.settings.setSettings({ guards: { adresses: false } }); return true;');
  ({ id } = await start([`open "${urlC}"`, 'observe', 'done'], { request: 'lis la page' }));
  let asked = watchConfirm(id);
  x = await waitEnd(id);
  L = lines(x);
  asked = await asked;
  check('N2. « adresses » éteint : open d\'une adresse choisie par le modèle, sans confirmation, page lue', x?.status === 'terminee' && L[0]?.ok && !L[0].confirme && !asked && L[1]?.elements >= 1 && (await activeUrl()).includes('127.0.0.3'), { asked, l: L, url: await activeUrl() });
  await goA();
  ({ id } = await start([`tab open "${urlC}"`, 'tab close 2', 'done'], { request: 'lis la page' }));
  asked = watchConfirm(id);
  x = await waitEnd(id);
  L = lines(x);
  asked = await asked;
  check('N3. « adresses » éteint : tab open, sans confirmation', x?.status === 'terminee' && L[0]?.ok && !asked, { asked, l: L });
  await goA();
  await pageVal("(document.body.insertAdjacentHTML('afterbegin', '<button id=payer onclick=\"window.__paye = 1\">Payer 20 €</button>'), true)");
  const nPay = await nOf('Payer 20 €');
  ({ id } = await start(['observe', `click #${nPay}`, 'done'], { request: 'lis la page' }));
  asked = await waitFor(shown, 8000);
  await P("$('confirm-no').click(); return true;");
  x = await waitEnd(id);
  check('N4. « adresses » éteint, « confirmations » allumé : ce qui engage demande toujours ton accord', !!asked && lines(x).some((s) => s.code === 'confirmation_declined') && !(await pageVal('window.__paye')), { asked, l: lines(x) });
  await goA();
  await T('await t.settings.setSettings({ guards: { adresses: true } }); return true;');
  ({ id } = await start([`open "${urlC}"`, 'done'], { request: 'lis la page' }));
  asked = await waitFor(shown, 8000);
  await P("$('confirm-no').click(); return true;");
  x = await waitEnd(id);
  check('N5. « adresses » rallumé : la confirmation revient aussitôt', /c'est le modèle qui l'a choisie/.test(asked ?? '') && lines(x)[0]?.code === 'confirmation_declined', { asked, l: lines(x) });

  // 7. Link that opens in a new tab (Drive, real click): the task follows.
  await P("document.querySelector('input[value=drive]').click(); return true;");
  await waitFor(() => P("return !$('drive-consent').hidden;"), 3000);
  await P("$('drive-yes').click(); return true;");
  await waitFor(async () => (await T('return t.tasks.getState().mode;')) === 'drive');
  await goA();
  const nN = await nOf('Résultat C (nouvel onglet)');
  ({ id } = await start(['observe', `click #${nN}`, 'observe', 'done'], { mode: 'drive' }));
  watch = pausesOf(id);
  x = await waitEnd(id);
  pauses = await watch;
  L = lines(x);
  const lastObs = L.filter((s) => s.line === 'observe').at(-1);
  check('Nouvel onglet : la tâche le suit, sans pause « tu as quitté la page »', x?.status === 'terminee' && !pauses.has('target_hidden') && L.some((s) => s.line === 'onglet'), { o: x?.outcome, pauses: [...pauses], l: L });
  check('Nouvel onglet : montré à l\'écran et lu', (await activeUrl()).includes('nav-c.html') && lastObs?.ok && !lastObs.inchange, { url: await activeUrl(), lastObs });

  // 8. back from the tab opened by the click: return to the results, tab closed.
  const navTabs = () => T("return (await chrome.tabs.query({})).filter((x) => x.url.includes('nav-c.html')).length;");
  await T(`for (const x of await chrome.tabs.query({})) if (x.url.includes('nav-c.html')) await chrome.tabs.remove(x.id); return true;`);
  await b.send('Target.activateTarget', { targetId: pageT.targetId });
  await goA();
  const nN2 = await nOf('Résultat C (nouvel onglet)');
  ({ id } = await start(['observe', `click #${nN2}`, 'observe', 'back', 'observe', 'done'], { mode: 'drive' }));
  watch = pausesOf(id);
  x = await waitEnd(id);
  pauses = await watch;
  L = lines(x);
  const back = L.find((s) => s.line === 'back');
  const obs2 = L.filter((s) => s.line === 'observe');
  check('Onglet ouvert par le clic, puis back : retour à l\'onglet des résultats', x?.status === 'terminee' && back?.ok && /onglet d'où venait le lien/.test(back.message) && (await activeUrl()).includes('nav-a.html') && obs2.at(-1)?.ok, { back, pauses: [...pauses], url: await activeUrl(), o: x?.outcome });
  check('… et l\'onglet que le clic avait ouvert est refermé', (await navTabs()) === 0, await navTabs());
} finally {
  const ok = results.filter((r) => r.ok).length;
  console.log(`\n${ok} réussis, ${results.length - ok} en échec`);
  save('navigation', { results });
  await teardown(ctx);
}
