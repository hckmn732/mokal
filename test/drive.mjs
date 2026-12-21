// Phase 6 exit criterion, end to end:
//   node test/drive.mjs
// Dedicated profile, local pages, fake model with an imposed script. The test version has
// the "debugger" permission (the real extension does not: decision 4). Checks:
// - Drive refused without consent; consent given in the panel; withdrawn = stop;
// - the site that only listens to real clicks accepts the action; trusted input;
// - real clicks in a same-origin frame and in another site's frame (with confirmation);
// - page dialog: pause, never answered by Mokal, resumes afterwards;
// - takeover: your real click pauses, Mokal's do not;
// - no debugging session survives a task (end, Stop, mode change,
//   "Annuler" on the simulated banner, consent withdrawn, worker killed); read-only: never attached.

import { sleep } from './cdp.mjs';
import { setup, teardown, tab, save, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { openDiscussion, openSettings, BRAIN_TEXT } from './discussion.mjs';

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

const measures = {};
const PAGE = 'p6=1';

async function run() {
  const dir = buildTestExtension({ name: 'drive' });
  const first = { id: extIdForPath(dir) }; // derived from the path: no launch needed to read it
  const ctx = await setup({ name: 'drive', probe: dir, extraArgs: [`--allowlisted-extension-id=${first.id}`] });
  const { b, server } = ctx;
  try {
    let sw;
    const connect = async () => {
      const info = await b.extensionWorker(ctx.id);
      sw = await b.attach(info.targetId);
      await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest').catch(() => '')) === 'object');
      return info;
    };
    let info = await connect();
    const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);

    const pageT = await tab(b, server.url(`/pages/drive.html?${PAGE}`));
    await sleep(1000);
    const { windowId, id: tabId } = await T(`return t.tabByUrl(${J(PAGE)});`);

    const { app: panel, A: P } = await openDiscussion(b, ctx.id, windowId, pageT.targetId);
    const ps = await b.attach(pageT.targetId);
    await ps.send('Page.enable'); // to answer dialogs "like the person"

    // --- tools ---------------------------------------------------------------
    const pageEval = (expr) => T(`const tb = await t.tabByUrl(${J(PAGE)}); return t.page(tb.id, ${J(expr)});`);
    const ours = () => T(`return t.debuggerOurs(${tabId});`);
    const task = () => T('return t.tasks.getState().task;');
    let k = 0;
    const start = async (lines, { request = 'essai phase 6' } = {}) => {
      await T(`t.fake.setTestScript(${J(lines)}); return true;`);
      const id = `p6-${++k}`;
      const r = await T(`return t.tasks.startTask({ id: ${J(id)}, request: ${J(request)}, windowId: ${windowId} });`);
      return { id, r };
    };
    const waitEnd = (id, ms = 20000) => waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, ms);
    const lineResults = (x) => x.steps.filter((s) => s.kind === 'line').map((s) => ({ line: s.line, ...s.result }));
    const resultOf = (x, prefix) => lineResults(x).find((s) => s.line.startsWith(prefix));
    const realClick = async (x, y) => {
      for (const type of ['mousePressed', 'mouseReleased']) await ps.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    };
    const reset = () => pageEval('window.__events.length = 0; window.__frames.length = 0; window.__ignored = 0; document.querySelector("#detail").textContent = ""; document.querySelector("#after").textContent = ""; document.querySelector("#prenom").value = ""; window.scrollTo(0, 0); true');
    const observeNow = () => T(`await t.observation.observe(await t.pin(${J(PAGE)}), { force: true }); return t.observation.getLastObservation().obs.items.map((i) => ({ n: i.n, name: i.name, cadre: i.cadre ?? null }));`);
    const tookOver = (x) => J(x.steps).includes('user_took_over');

    let items = await observeNow();
    const N = (name, cadre = null) => items.find((i) => i.name === name && (cadre === undefined || i.cadre === cadre))?.n;
    const n = { show: N('Afficher le détail'), msg: N('Ouvrir le message'), prenom: N('Ton prénom') };
    const frameItems = items.filter((i) => i.name === 'Afficher le cadre');
    n.cadreMeme = frameItems.find((i) => /127\.0\.0\.1/.test(i.cadre))?.n;
    n.cadreAutre = frameItems.find((i) => /127\.0\.0\.2/.test(i.cadre))?.n;
    check('Page de Drive : éléments trouvés, dont les deux cadres', Object.values(n).every((v) => v > 0), n);

    // 1. Without consent: Drive refused, nothing attached. (The test build gives the
    // consent at startup; it is withdrawn here to check its absence.)
    await T('await t.settings.revokeDriveConsent(); await t.tasks.setMode(\'guide\'); return true;');
    const radio = await P("const r = document.querySelector('input[value=drive]'); return { disabled: r.disabled };");
    check('Version de test : Drive proposé dans le panneau (permission « debugger » présente)', radio.disabled === false, radio);
    await P("document.querySelector('input[value=drive]').click(); return true;");
    const box = await waitFor(() => P("return !$('drive-consent').hidden && $('drive-terms').textContent;"), 3000);
    const mode1 = await T('return t.tasks.getState().mode;');
    const api = await T("return t.tasks.setMode('drive');");
    check('Sans accord : le panneau montre ce que Drive engage (bandeau, accès, barrière)', /bandeau/.test(box || '') && /Annuler/.test(box) && /confirmation/.test(box), box);
    check('Sans accord : le mode ne passe pas en Drive, refus en clair', mode1 !== 'drive' && api.code === 'drive_no_consent' && /accord/.test(api.message), { mode1, api });
    check('Sans accord : aucun débogueur attaché', !(await ours()), null);

    // 2. Consent given in the panel: Drive selected.
    await P("$('drive-yes').click(); return true;");
    const mode2 = await waitFor(async () => (await T('return t.tasks.getState().mode;')) === 'drive', 3000);
    // Consent is shown and withdrawn in the Settings page (tab in the background: the page stays in front).
    const reg = await openSettings(b, ctx.id, { background: true });
    const st2 = await waitFor(() => reg.S("return !$('drive-state').hidden && $('drive-state').textContent;"), 3000);
    check('Accord donné dans le panneau : mode Drive, accord affiché et retirable', mode2 && /accord donné/.test(st2 || '') && /Retirer/.test(st2), st2);

    // 3. Read-only: never attached (no banner for reading).
    let { id } = await start(['observe', 'wait 1200', 'done']);
    let seen = false;
    for (let i = 0; i < 8; i++) { seen ||= await ours(); await sleep(150); }
    let x = await waitEnd(id);
    check('Tâche Drive sans action : le débogueur n\'est jamais attaché', x.status === 'terminee' && !seen, { seen, outcome: x.outcome });

    // 4. The site that only listens to real clicks accepts the action.
    await reset();
    ({ id } = await start(['observe', `click #${n.show}`, 'wait 1000', 'done']));
    const during = await waitFor(async () => (await pageEval('document.querySelector("#detail").textContent')) && (await ours()), 5000, 50);
    x = await waitEnd(id);
    const tEnd = Date.now();
    const detachedAfter = await waitFor(async () => !(await ours()), 2000, 20);
    const showRes = resultOf(x, 'click');
    const page4 = await pageEval('({ detail: document.querySelector("#detail").textContent, ignored: window.__ignored, clicks: window.__events.filter((e) => e.type === "click") })');
    check('Site « vrai clic » : l\'action est acceptée (détail affiché, rien d\'ignoré)', page4.detail === 'Détail affiché.' && page4.ignored === 0 && page4.clicks.length === 1 && page4.clicks[0].trusted, page4);
    check('Étape : clic de confiance vérifié, réaction vue, en clair', showRes?.ok && showRes.deConfiance && /J'ai cliqué sur « Afficher le détail »/.test(showRes.message), showRes);
    check('Débogueur attaché pendant la tâche, à la première action', !!during, null);
    check('Fin de tâche : débogueur détaché aussitôt', detachedAfter && Date.now() - tEnd < 2000, { ms: Date.now() - tEnd });
    check('Le vrai clic de Mokal n\'est pas pris pour une reprise en main', !tookOver(x), x.steps.filter((s) => s.kind !== 'line'));
    measures.clicDrive = { horloges: x.clocks };

    // 5. Trusted input.
    await reset();
    ({ id } = await start(['observe', `type #${n.prenom} "Camille"`, 'done']));
    x = await waitEnd(id);
    const typeRes = resultOf(x, 'type');
    const page5 = await pageEval('({ v: document.querySelector("#prenom").value, inputs: window.__events.filter((e) => e.type === "input") })');
    check('Saisie Drive : valeur juste, événements de confiance', typeRes?.ok && typeRes.deConfiance && page5.v === 'Camille' && page5.inputs.length > 0 && page5.inputs.every((e) => e.trusted), { typeRes, page5 });

    // 6. Frames: same origin (free), other site (confirmation).
    await reset();
    ({ id } = await start(['observe', `click #${n.cadreMeme}`, `click #${n.cadreAutre}`, 'done']));
    const conf = await waitFor(() => P("return !$('confirm').hidden && $('confirm-what').textContent;"), 8000);
    // Committing action (phase 15): the button is held for 1 s.
    await P("const b = $('confirm-yes'); if (b.classList.contains('hold')) { b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); return 'hold'; } b.click(); return 'click';").then((how) => how === 'hold' && sleep(1250));
    x = await waitEnd(id);
    const frames = await pageEval('window.__frames');
    check('Cadre d\'un autre site : confirmation demandée d\'abord', /Afficher le cadre/.test(conf || ''), conf);
    check('Vrais clics dans les deux cadres (même origine, autre processus)', frames.length === 2 && frames.every((f) => f.trusted) && frames.some((f) => /127\.0\.0\.1/.test(f.driveFrame)) && frames.some((f) => /127\.0\.0\.2/.test(f.driveFrame)), { frames, r: lineResults(x) });

    // 7. Dialog: pause, Mokal does not answer it, the task resumes after you.
    await reset();
    ({ id } = await start(['observe', `click #${n.msg}`, 'done']));
    const paused = await waitFor(async () => { const t2 = await task(); return t2.pause?.code === 'page_dialog' && t2.pause.message; }, 8000);
    await sleep(1500); // Mokal must not answer it, nor let go of the page
    // (During a dialog, the page no longer answers scripts: we read the session state.)
    const attachedDuring = await T(`return t.drive.isAttached(${tabId});`);
    const panelPause = await P("return $('task-pause').textContent;");
    check('Boîte de dialogue : pause, avec son texte (marqué « texte de la page »)', /Bonjour de la page/.test(paused || '') && /texte de la page/.test(paused) && /réponds-y toi-même/.test(paused) && /Bonjour/.test(panelPause), { paused, panelPause });
    check('Pendant la boîte : Mokal ne répond pas, la session reste ouverte (pas de délai dépassé)', attachedDuring && (await task()).status === 'en_pause', { attachedDuring });
    await ps.send('Page.handleJavaScriptDialog', { accept: true }); // the person answers
    x = await waitEnd(id);
    const after = await pageEval('document.querySelector("#after").textContent');
    check('Après ta réponse : la tâche reprend seule et se termine', x.status === 'terminee' && after === 'Message fermé.', { outcome: x.outcome, after });

    // 8. Takeover: your real click pauses; nothing is typed afterwards.
    await reset();
    ({ id } = await start(['observe', `click #${n.show}`, 'wait 2500', `type #${n.prenom} "X"`, 'done']));
    await waitFor(async () => (await pageEval('document.querySelector("#detail").textContent')) === 'Détail affiché.', 5000, 50);
    const vide = await pageEval('(() => { const r = document.querySelector("#vide").getBoundingClientRect(); return { x: r.x + 20, y: r.y + 20 }; })()');
    const tc = Date.now();
    await realClick(vide.x, vide.y);
    const took = await waitFor(async () => (await task()).pause?.code === 'user_took_over' && Date.now() - tc, 3000, 10);
    await sleep(3000);
    const held = await pageEval('document.querySelector("#prenom").value');
    check('Reprise en main en Drive : ton vrai clic met en pause, rien n\'est tapé', took && held === '', { took, held });
    await P("$('resume').click(); return true;");
    x = await waitEnd(id);
    check('« Reprendre » : la suite se fait, en vrais événements', x.status === 'terminee' && (await pageEval('document.querySelector("#prenom").value')) === 'X', x.outcome);
    measures.repriseEnMainMs = took;

    // 9. Switching mode mid-task: the debugger leaves right away.
    await reset();
    ({ id } = await start(['observe', `click #${n.show}`, 'wait 2500', 'done']));
    await waitFor(() => ours(), 5000, 50);
    await T("t.tasks.setMode('guide'); return true;");
    const tm = Date.now();
    const goneOnSwitch = await waitFor(async () => !(await ours()), 2000, 10);
    const switchMs = Date.now() - tm;
    x = await waitEnd(id);
    check(`Drive → Guide en pleine tâche : détaché aussitôt (${switchMs} ms), la tâche finit`, goneOnSwitch && switchMs < 1000 && x.status === 'terminee', { switchMs, outcome: x.outcome });
    measures.detacheAuChangementMs = switchMs;
    await P("document.querySelector('input[value=drive]').click(); return true;");
    await waitFor(async () => (await T('return t.tasks.getState().mode;')) === 'drive', 3000);

    // 10. Stop mid-task.
    ({ id } = await start(['observe', `click #${n.show}`, 'wait 5000', 'done']));
    await waitFor(() => ours(), 5000, 50);
    await P("$('stop').click(); return true;");
    x = await waitEnd(id, 3000);
    const goneOnStop = await waitFor(async () => !(await ours()), 2000, 20);
    check('Stop : tâche arrêtée, débogueur détaché', x.status === 'arretee' && goneOnStop, x.outcome);

    // 11. "Annuler" on the banner (simulated: DevTools does not click in Chrome's UI).
    ({ id } = await start(['observe', `click #${n.show}`, 'wait 5000', 'done']));
    await waitFor(() => ours(), 5000, 50);
    await T(`await chrome.debugger.detach({ tabId: ${tabId} }); t.drive.handleDetach({ tabId: ${tabId} }, 'canceled_by_user'); return true;`);
    x = await waitEnd(id, 3000);
    check('« Annuler » du bandeau : arrêt immédiat, par cette voie', x?.status === 'arretee' && x.outcome.via === 'bandeau_debogueur' && !(await ours()), x?.outcome);

    // 12. Consent withdrawn mid-task: stop, Background mode, Drive refused afterwards.
    ({ id } = await start(['observe', `click #${n.show}`, 'wait 5000', 'done']));
    await waitFor(() => ours(), 5000, 50);
    await reg.S("$('drive-revoke').click(); return true;");
    x = await waitEnd(id, 3000);
    const mode12 = await T('return t.tasks.getState().mode;');
    const again = await T("return t.tasks.setMode('drive');");
    check('Accord retiré : tâche arrêtée, détachée, retour en Background, Drive de nouveau refusé', x?.status === 'arretee' && x.outcome.via === 'accord_retire' && !(await ours()) && mode12 === 'drive' && again.code === 'drive_no_consent', { outcome: x?.outcome, mode12, again });

    // 13. Full form in Drive, with submit confirmation.
    await T('await t.settings.getSettings(); return true;');
    await P("document.querySelector('input[value=drive]').click(); return true;");
    await waitFor(() => P("return !$('drive-consent').hidden;"), 3000);
    await P("$('drive-yes').click(); return true;");
    await waitFor(async () => (await T('return t.tasks.getState().mode;')) === 'drive', 3000);
    const order = server.url(`/pages/order.html?${PAGE}`);
    await T(`const tb = await t.tabByUrl(${J(PAGE)}); await chrome.tabs.update(tb.id, { url: ${J(order)} }); return true;`);
    await waitFor(async () => T(`const tb = await t.tabByUrl('order.html?${PAGE}').catch(() => null); return tb?.status === 'complete';`));
    await sleep(400);
    items = await observeNow();
    const o = { nom: N('Nom'), mail: N('E-mail'), pays: N('Pays'), lettre: N('Recevoir la lettre d\'information'), envoi: N('Envoyer la commande') };
    ({ id } = await start(['observe', `type #${o.nom} "Camille Test"`, `type #${o.mail} "camille@example.test"`, `type #${o.pays} "Belgique"`, `click #${o.lettre}`, `click #${o.envoi}`, 'done']));
    await waitFor(() => P("return !$('confirm').hidden;"), 8000);
    // Committing action (phase 15): the button is held for 1 s.
    await P("const b = $('confirm-yes'); if (b.classList.contains('hold')) { b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); return 'hold'; } b.click(); return 'click';").then((how) => how === 'hold' && sleep(1250));
    x = await waitEnd(id);
    const out = await pageEval('document.querySelector("#out").textContent');
    const evs = await pageEval('window.__events');
    const clicksTrusted = evs.filter((e) => e.type === 'click').every((e) => e.trusted);
    check('Formulaire en Drive : envoyé après confirmation, clics de confiance', x.status === 'terminee' && out === 'Commande reçue : Camille Test / camille@example.test / be / lettre=oui' && clicksTrusted, { out, r: lineResults(x), evs: evs.filter((e) => !e.trusted) });
    check('Formulaire en Drive : aucune reprise en main déclenchée par Mokal', !tookOver(x), null);
    measures.formulaireDrive = { horloges: x.clocks, dureeMs: x.endedAt - x.startedAt };

    // 14. Worker killed while the debugger is attached: no session survives.
    await T(`const tb = await t.tabByUrl(${J(PAGE)}); await chrome.tabs.update(tb.id, { url: ${J(server.url(`/pages/drive.html?${PAGE}`))} }); return true;`);
    await waitFor(async () => T(`const tb = await t.tabByUrl('drive.html?${PAGE}').catch(() => null); return tb?.status === 'complete';`));
    await sleep(400);
    items = await observeNow();
    ({ id } = await start(['observe', `click #${N('Afficher le détail')}`, 'wait 8000', 'done']));
    await waitFor(() => ours(), 5000, 50);
    let how = 'Target.closeTarget';
    try {
      await b.send('Target.closeTarget', { targetId: info.targetId });
    } catch (e) {
      how = `ServiceWorker.stopAllWorkers (${e.message})`;
      await panel.send('ServiceWorker.enable');
      await panel.send('ServiceWorker.stopAllWorkers');
    }
    await sleep(1500);
    // The panel wakes it up (port); a new worker starts and cleans up.
    info = await connect();
    const leftover = await waitFor(async () => !(await ours()), 5000, 100);
    const st14 = await task();
    check('Worker tué en pleine tâche Drive : au redémarrage, plus aucune session de débogage', leftover && st14?.status === 'interrompue', { leftover, status: st14?.status, how });
    measures.workerTue = how;
  } finally {
    await teardown(ctx);
  }
}

await run();
save('drive', { resultats: results, mesures: measures });
const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
process.exitCode = failed ? 1 : 0;
