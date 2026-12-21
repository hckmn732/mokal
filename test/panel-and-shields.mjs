// Phase 14: "Lagon" skin and in-page widgets.
//   node test/panel-and-shields.mjs
// Dedicated profile, local pages, fake model with an imposed script (nothing sent).
// The list of checks was frozen before the code.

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
const PAGE = 'lagon.html';

async function run() {
  const dir = buildTestExtension({ name: 'panel-and-shields' });
  const first = { id: extIdForPath(dir) }; // derived from the path: no launch needed to read it
  const ctx = await setup({ name: 'panel-and-shields', probe: dir, extraArgs: [`--allowlisted-extension-id=${first.id}`] });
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
    const pageEval = (expr) => T(`return t.page(${tabId}, ${J(expr)});`);
    const fxs = () => T(`return (await chrome.scripting.executeScript({ target: { tabId: ${tabId} }, func: () => globalThis.__mokalOverlay?.fxState() ?? null }))[0].result;`);
    const top = async () => (await T(`return t.overlay(${tabId});`)).find((f) => f.frameId === 0) ?? {};
    const task = () => T('return t.tasks.getState().task;');
    let k = 0;
    const start = async (lines, { mode = 'drive', request = 'essai lagon' } = {}) => {
      await T(`await t.tasks.setMode(${J(mode)}); t.fake.setTestScript(${J(lines)}); return true;`);
      const id = `p14-${++k}`;
      const r = await T(`return t.tasks.startTask({ id: ${J(id)}, request: ${J(request)}, windowId: ${windowId}, tabId: ${tabId} });`);
      return { id, r };
    };
    const waitEnd = (id, ms = 20000) => waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, ms);
    const lineResults = (x) => x.steps.filter((s) => s.kind === 'line').map((s) => ({ line: s.line, ...s.result }));
    await T('t.autoAllowSensitive(true); return true;');
    const nOf = async (name) => T(`await t.observation.observe(await t.pinTab(${tabId}), { force: true }); return t.nOf(${J(name)});`);
    const N = { principal: await nOf('Bouton principal'), nom: await nOf('Nom'), envoi: await nOf('Envoyer la réservation'), trompeur: await nOf('www.banque-exemple.fr') };
    check('Page de test : éléments trouvés', Object.values(N).every((n) => n > 0), N);

    // --- Discussion tab ------------------------------------------------------------
    const appT = await tab(b, `chrome-extension://${ctx.id}/app/app.html`);
    const app = await b.attach(appT.targetId);
    const A = (expr) => app.evaluate(`(async () => { const $ = (id) => document.getElementById(id); ${expr} })()`);
    await waitFor(() => A("return document.body.dataset.status !== 'deconnecte' && $('target-current').textContent.length > 0;"));

    // 1. Theme, dark, reduced transparency.
    // The test Chrome follows the Windows theme: light forced for this point.
    await app.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    const theme = await A("const cs = getComputedStyle(document.body); return { bg: cs.backgroundColor, accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() };");
    check('1a. Thème clair chargé (fond #F8FAFD, accent #0B57D0)', theme.bg === 'rgb(248, 250, 253)' && theme.accent.toLowerCase() === '#0b57d0', theme);
    await app.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    const dark = await A('return getComputedStyle(document.body).backgroundColor;');
    check('1b. Windows en sombre : le panneau reste clair, comme la maquette', dark === 'rgb(248, 250, 253)', dark);
    let reducedOk = true;
    try {
      await app.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
    } catch (e) { reducedOk = e.message; }
    const rt = await A("return { mq: matchMedia('(prefers-reduced-transparency: reduce)').matches, blur: getComputedStyle(document.querySelector('.composer')).backdropFilter };");
    check('1c. Transparence réduite émulée : aucun flou', reducedOk === true && rt.mq && rt.blur === 'none', { reducedOk, rt });
    // 1d (lot 3). Reduced motion: nothing in the panel moves for longer than a blink.
    await app.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await A("document.body.dataset.status = 'en_cours'; return true;"); // the status dot pulses during a task
    await sleep(100);
    const moving = await A("return document.getAnimations().map((a) => ({ name: a.animationName ?? a.transitionProperty ?? '?', ms: Number(a.effect?.getComputedTiming().duration) || 0, it: a.effect?.getComputedTiming().iterations })).filter((a) => a.ms > 50);");
    check('1d. Mouvement réduit : aucune animation dans le panneau', moving.length === 0, moving);
    await app.send('Emulation.setEmulatedMedia', { features: [] });

    // 2. "Page active" bar.
    const bar = await A("return { title: $('target-current').textContent, host: $('page-host').textContent, state: $('page-state').textContent, fav: $('page-fav').textContent };");
    check('2. Page active : titre, site et état vrais', bar.title === 'Lagon — page de test' && bar.host === '127.0.0.1' && bar.state === 'prête' && bar.fav === '1', bar);

    // 3. 3-position mode.
    const segs = await A("return document.querySelectorAll('#modes input[name=mode]').length;"); // Guide, Drive
    await A("document.querySelector('#modes input[value=guide]').click(); return true;");
    const m1 = await waitFor(async () => (await T('return t.tasks.getState().mode;')) === 'guide' && 'guide', 3000);
    check('3. Sélecteur à 2 positions ; Guide choisi = mode Guide', segs === 2 && m1 === 'guide', { segs, m1 });

    // 4. Welcome: suggestions that fill in without sending.
    const sug = await A("const s = [...document.querySelectorAll('.suggestion')]; s[0]?.click(); return { n: s.length, text: s[0]?.dataset.text, value: $('request').value };");
    await sleep(300);
    const noTask = await task();
    check('4. Accueil : 3 suggestions, un clic remplit la demande sans l\'envoyer', sug.n === 3 && sug.value === sug.text && !noTask, { sug, noTask: !!noTask });
    await A("$('request').value = ''; return true;");

    // 9. Previous ids still there.
    const IDS = ['status', 'modes', 'drive-label', 'target', 'target-current', 'target-note', 'access', 'access-text', 'access-allow', 'conversation', 'error',
      'consent', 'consent-to', 'consent-label', 'consent-what', 'consent-yes', 'consent-no', 'confirm', 'confirm-what', 'confirm-why', 'confirm-count', 'confirm-yes', 'confirm-no',
      'drive-consent', 'drive-terms', 'drive-yes', 'drive-no', 'pause-banner', 'task-pause', 'continue', 'resume', 'allow-sensitive', 'ask', 'request', 'stop', 'run'];
    const missing = await A(`return ${J(IDS)}.filter((id) => !$(id));`);
    check('9. Tous les identifiants d\'avant existent encore', missing.length === 0, missing);

    // --- Overlay ----------------------------------------------------------------------
    // 12, 13, 16, 18. Reading: capsule, markers, shield, hidden instruction.
    let { id } = await start(['observe', 'wait 1500', 'done']);
    const reading = await waitFor(async () => { const f = await fxs(); return /éléments repérés/.test(f?.live?.capsule ?? '') && f?.live?.secrets >= 1 && f; }, 6000);
    check('12. Capsule après lecture : « N éléments repérés », sans bouton', /Je lis la page\s*· \d+ éléments repérés/.test(reading?.live?.capsule ?? ''), reading?.live);
    check('13a. Pas de numéros #N dans la page (balayage léger seulement)', reading && !reading.live.marks, reading?.live);
    check('16. Bouclier « Champ personnel » sur le mot de passe', reading?.live?.secrets >= 1, reading?.live);
    check('18a. Instruction cachée : alerte et marque dans la page', reading?.live?.toasts?.includes('Instruction cachée repérée') && reading.live.hiddenMarks >= 1, reading?.live);
    let x = await waitEnd(id);
    const obsJson = await T('return JSON.stringify(t.observation.getLastObservation().obs);');
    check('18b. Le texte caché n\'est pas envoyé au modèle (sentinelle absente)', !obsJson.includes('SENTINELLE-CACHEE-14'), null);
    check('18c. Résultat et note de la tâche le disent', (x.notes ?? []).some((n) => n.code === 'hidden_instruction') && /Texte caché adressé à un assistant/.test(lineResults(x)[0]?.message), { notes: x.notes, msg: lineResults(x)[0]?.message });
    const gone = await waitFor(async () => (await fxs())?.live?.marks === 0, 6000, 250);
    check('13b. Les repères s\'effacent seuls', gone, null);

    // 14, 15. Ghost cursor before a click; "Mokal écrit…" during typing.
    ({ id } = await start(['observe', `click #${N.principal}`, `type #${N.nom} "Camille"`, 'done']));
    x = await waitEnd(id);
    const f14 = await fxs();
    const rect = await pageEval('(() => { const r = document.querySelector("#nom").getBoundingClientRect(); const p = document.querySelector("#principal").getBoundingClientRect(); return { nom: { x: r.x + r.width / 2, y: r.y + r.height / 2 }, principal: { x: p.x + p.width / 2, y: p.y + p.height / 2 }, clicks: window.__clicks, nomValue: document.querySelector("#nom").value }; })()');
    check('Clic et saisie faits (Background)', x.status === 'terminee' && rect.clicks === 1 && rect.nomValue === 'Camille', { st: x.status, rect, l: lineResults(x) });
    check('14. Curseur fantôme posé au centre de l\'élément (±4 px)', f14?.ghost && Math.abs(f14.ghost.x - rect.nom.x) <= 4 && Math.abs(f14.ghost.y - rect.nom.y) <= 4, { ghost: f14?.ghost, want: rect.nom });
    check('15. « Mokal écrit… » montré près du champ', !!f14?.typing, f14?.typing);

    // 19. Subtitles.
    ({ id } = await start(['say "Bonjour depuis le lagon"', 'done']));
    await waitEnd(id);
    const f19 = await fxs();
    // Phase 21: what Mokal says stays in the panel; no more subtitles on the page.
    const said19 = await A("return [...document.querySelectorAll('#conversation .turn')].some((n) => n.textContent.includes('Bonjour depuis le lagon'));");
    check('19. say : la phrase dans la Discussion, aucun sous-titre dans la page', !f19?.live?.subs && said19, { subs: f19?.live?.subs ?? null, said19 });

    // 11, 20. Guide: color, spotlight, step card. Dec 20 2026 (revised before running, the user:
    // one way of guiding only): highlight in Guide is shown as a step card that waits for the
    // person; 20b checks that card instead of the old step-counting capsule.
    ({ id } = await start(['observe', `highlight #${N.principal} "Ici"`, 'done'], { mode: 'guide' }));
    const f20 = await waitFor(async () => { const f = await fxs(); return f?.live?.spots === 1 && f; }, 6000);
    const card20 = await waitFor(async () => (await top()).pills?.step, 3000);
    const geo = (await top()).geometry ?? [];
    // (Dec 20 2026: in Guide the label is in the step card, no label drawn on the page.)
    check('11. Formes en bleu accent', f20?.live?.colors?.mark === 'rgb(11, 87, 208)', f20?.live?.colors);
    check('20a. Guide highlight : projecteur autour de l\'élément', f20?.live?.spots === 1 && geo.some((g) => g.kind === 'highlight' && g.spot && g.spot.w > g.element.w), { spots: f20?.live?.spots, geo: geo.map((g) => ({ k: g.kind, spot: g.spot, el: g.element })) });
    check('20b. Guide : le highlight est une fiche d\'étape (« Ici »), seule façon de guider', card20?.what === 'Ici', card20);
    await A("$('guide-next').click(); return true;"); // the step done from the Discussion
    await waitEnd(id);
    await sleep(400);

    // 22. Reduced motion: no animation in the overlay.
    await ps.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    ({ id } = await start(['observe', 'wait 800', 'done']));
    const f22 = await waitFor(async () => { const f = await fxs(); return f?.live?.capsule && f; }, 5000);
    check('22. Mouvement réduit : aucune animation dans le calque', f22 && f22.live.animations === 0, f22?.live);
    await waitEnd(id);
    await ps.send('Emulation.setEmulatedMedia', { features: [] });

    // 17, 7, 21. Misleading link → confirmation (ring in the Discussion), armed badge.
    await T('t.tasks.setConfirmDelay(20000); return true;');
    ({ id } = await start(['observe', `click #${N.trompeur}`, 'done']));
    const c17 = await waitFor(async () => (await task())?.confirm, 8000);
    const bub = await waitFor(async () => (await fxs())?.live?.bubble && (await fxs()), 3000);
    check('17a. Lien trompeur : confirmation demandée, la raison le dit', /Lien trompeur : son texte annonce banque-exemple\.fr, mais il mène à 127\.0\.0\.2/.test(c17?.raison ?? ''), c17);
    check('17b. Bulle « Lien trompeur » dans la page', bub?.bubble?.annonce === 'banque-exemple.fr', bub?.bubble);
    // The page's own pointer away from the box: a hover suspends the countdown (on purpose).
    await waitFor(() => A("return !$('confirm').hidden;"), 4000);
    await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1, button: 'none' });
    await sleep(150);
    const ringA = await waitFor(() => A("return !$('confirm').hidden && { secs: $('confirm-secs').textContent, off: $('confirm-ring').getAttribute('stroke-dashoffset'), count: $('confirm-count').textContent, why: $('confirm-why').textContent };"), 4000);
    await sleep(1200);
    const ringB = await A("return { secs: $('confirm-secs').textContent, off: $('confirm-ring').getAttribute('stroke-dashoffset') };");
    check('7a. Discussion : anneau du compte à rebours qui avance, texte du compte', ringA && /^\d+$/.test(ringA.secs) && /Refus automatique dans \d+ s/.test(ringA.count) && Number(ringB.off) > Number(ringA.off), { ringA, ringB });
    // The badge is only visible (according to Chrome) if the page is the displayed tab.
    await b.send('Target.activateTarget', { targetId: pageT.targetId });
    const cp = await waitFor(async () => { const c = (await top()).pills?.confirm; return c?.armed && c; }, 4000);
    const stp = (await top()).pills?.status;
    check('21. Pastille de confirmation au nouveau style : armée et visible selon Chrome, pastille d\'état voisine', cp?.armed && cp.visible && !!stp, { cp, stp: !!stp });
    await A("$('confirm-no').click(); return true;");
    x = await waitEnd(id);
    const refused = lineResults(x).find((s) => s.line.startsWith('click'));
    check('Refus depuis la Discussion : rien n\'est ouvert', refused?.code === 'confirmation_declined' && (await pageEval('location.pathname')) === '/pages/lagon.html', refused);

    // 7b. "Confirmer" still works (form).
    ({ id } = await start(['observe', `click #${N.envoi}`, 'done']));
    await waitFor(() => A("return !$('confirm').hidden;"), 8000);
    // Form submission = committing action: hold 1 s (phase 15).
    await A("$('confirm-yes').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); return true;");
    await sleep(1250);
    x = await waitEnd(id);
    check('7b. « Confirmer » dans la Discussion : formulaire envoyé', x.status === 'terminee' && (await pageEval('window.__submits')) === 1, lineResults(x));

    // 8. Pause (sensitive site), seen in the Discussion.
    await T('t.autoAllowSensitive(false); return true;');
    ({ id } = await start(['observe', 'done']));
    const pz = await waitFor(() => A("return !$('pause-banner').hidden && { title: $('pause-title').textContent, msg: $('task-pause').textContent, wait: $('pause-wait').textContent, state: $('page-state').textContent };"), 8000);
    check('8. Pause : carte avec titre et message vrais, page « en pause »', pz?.title === 'Site sensible' && /Page sensible/.test(pz.msg) && /J'attends depuis \d+:\d\d · aucun délai/.test(pz.wait) && pz.state === 'en pause', pz);
    await T('t.tasks.allowSensitive(); return true;');
    await waitEnd(id);
    await T('t.autoAllowSensitive(true); return true;');

    // 5. Result card.
    ({ id } = await start(['say "Résumé du lagon"', 'done'], { request: 'essai lagon résultat' }));
    await waitEnd(id);
    const res = await waitFor(() => A("const c = [...document.querySelectorAll('.result')].pop(); return c && { title: c.querySelector('.result-title')?.textContent, sites: [...c.querySelectorAll('.site-chip')].map((n) => n.textContent), btns: [...c.querySelectorAll('button')].map((n) => n.textContent) };"), 4000);
    check('5. Carte de résultat : issue, site lu, Copier / Écouter / Rejouer', res?.title === 'Terminée' && res.sites.some((t) => t.endsWith('127.0.0.1')) && ['Copier', 'Écouter', 'Rejouer'].every((t) => res.btns.includes(t)), res);

    // 6. History: a stop, then search and filters.
    ({ id } = await start(['wait 8000', 'done'], { request: 'essai lagon arrêt' }));
    await sleep(400);
    await T("t.tasks.stopTask('bouton'); return true;");
    await waitEnd(id);
    await A("$('history-btn').click(); return true;");
    const h = await waitFor(() => A("return document.body.dataset.pane === 'history' && { items: document.querySelectorAll('.h-item').length, days: [...document.querySelectorAll('.day')].map((n) => n.textContent) };"), 3000);
    await A("const s = $('history-search'); s.value = 'arrêt'; s.dispatchEvent(new Event('input')); return true;");
    const hs = await A("return [...document.querySelectorAll('.h-item .h-req')].map((n) => n.textContent);");
    await A("const s = $('history-search'); s.value = ''; s.dispatchEvent(new Event('input')); document.querySelector('[data-filter=arretee]').click(); return true;");
    const hf = await A("return [...document.querySelectorAll('.h-item .badge')].map((n) => n.textContent);");
    await A("document.querySelector('[data-filter=terminee]').click(); return true;");
    const ht = await A("return [...document.querySelectorAll('.h-item .badge')].map((n) => n.textContent);");
    check('6a. Historique regroupé par jour', h?.items >= 6 && h.days[0] === 'Aujourd\'hui', h);
    check('6b. La recherche filtre', hs.length === 1 && hs[0] === 'essai lagon arrêt', hs);
    check('6c. Filtres Arrêtées / Terminées', hf.length >= 1 && hf.every((t) => /Arrêtée/i.test(t)) && ht.length >= 3 && ht.every((t) => /Terminée/i.test(t)), { hf, ht });
    await A("$('history-close').click(); return true;");

    // 10. Settings: theme and auto-save.
    const setT = await tab(b, `chrome-extension://${ctx.id}/app/settings.html`);
    const st = await b.attach(setT.targetId);
    const S = (expr) => st.evaluate(`(async () => { const $ = (id) => document.getElementById(id); ${expr} })()`);
    await waitFor(() => S("return $('a-effort').options.length > 0;"), 6000);
    const cards = await S("return document.querySelectorAll('.screen[data-screen]').length;");
    // Démo (test version) has no effort: switch to Anthropic in the page (saved too).
    await S("const p = $('provider'); p.value = 'anthropic'; p.dispatchEvent(new Event('change', { bubbles: true })); return true;");
    const prov = await waitFor(async () => { const v = (await T('return (await t.settings.getSettings()).provider;')); return v === 'anthropic' && v; }, 4000);
    await S("const e = $('a-effort'); const want = [...e.options].map((o) => o.value).find((v) => v !== e.value); e.value = want; e.dispatchEvent(new Event('change', { bubbles: true })); window.__want = want; return want;");
    const want = await S('return window.__want;');
    const saved = await waitFor(async () => { const s = await T('return await t.settings.getSettings();'); const cfg = s.anthropic; return cfg?.effort === want && cfg.effort; }, 5000);
    check('10. Réglages : écrans, effort enregistré sans bouton', cards >= 10 && saved === want, { cards, want, saved, prov });
  } finally {
    await teardown(ctx);
  }
}

await run();
save('panel-and-shields', { resultats: results });
const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
process.exitCode = failed ? 1 : 0;
