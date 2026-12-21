// Phase 1 exit criterion, end to end:
//   node test/task-lifecycle.mjs
// - a typed request reaches "terminée" in Guide (without doing anything);
// - killing the worker mid-task shows "interrompue", never a false state;
// - changing mode mid-task loses nothing;
// - every stop path stops in under 200 ms.
// Dedicated profile, local pages, fake model: no key, no external network.

import { sleep } from './cdp.mjs';
import { setup, teardown, tab, save } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { openDiscussion } from './discussion.mjs';

const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond, detail });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${JSON.stringify(detail)}`}`);
}

const STOP_LIMIT_MS = 200;

async function run() {
  // Build folder specific to this suite: e2e can run at the same time.
  const dir = buildTestExtension({ name: 'task-lifecycle' });
  const ctx = await setup({ name: 'task-lifecycle', probe: dir });
  const { b, server, id } = ctx;
  const extUrl = (p) => `chrome-extension://${id}/${p}`;
  const measures = {};

  const worker = async () => {
    const info = await b.extensionWorker(id);
    const sw = await b.attach(info.targetId);
    for (let i = 0; i < 50; i++) {
      if (await sw.evaluate('typeof globalThis.mokalTest').catch(() => '') === 'object') return { sw, info };
      await sleep(100);
    }
    throw new Error('test-hooks non chargé');
  };
  const hook = async (expr) => {
    const { sw } = await worker();
    try { return await sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`); } finally { await sw.detach().catch(() => {}); }
  };

  try {
    // The page to help with, then the real side panel in its window.
    const pageT = await tab(b, server.url('/pages/trusted.html?id=p1'));
    await sleep(1000);
    const { windowId } = await hook("return t.tabByUrl('trusted.html?id=p1');");
    // The panel opens through a gesture: we simulate it from an extension page.
    const { app: panel, A, opened } = await openDiscussion(b, ctx.id, windowId, pageT.targetId);
    if (opened !== 'ok') throw new Error(`le panneau latéral ne s'ouvre pas : ${opened}`);
    const P = (expr) => A(`return (${expr});`);
    await A(`window.__log = [{ s: document.body.dataset.status, at: Date.now() }];
      new MutationObserver(() => {
        const s = document.body.dataset.status;
        if (window.__log.at(-1)?.s !== s) window.__log.push({ s, at: Date.now() });
      }).observe(document.body, { attributes: true, attributeFilter: ['data-status'] }); return true;`);
    const status = () => P('document.body.dataset.status');
    // Detail of the last task's steps (turns, mode changes, lines), shown at the end.
    const lines = () => A("return [...(lastTurn()?.querySelectorAll('details.activity li') ?? [])].map((li) => li.textContent);");
    const waitFor = async (pred, ms = 8000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (await pred()) return true;
        await sleep(25);
      }
      return false;
    };
    const ask = (text) => A(`$('request').value = ${JSON.stringify(text)}; $('run').click(); return true;`);
    const stepsDone = async (n) => waitFor(async () => (await A('return stepsOk();')) >= n);
    const page = await b.attach(pageT.targetId);
    await page.evaluate('window.__reset && window.__reset(); true');

    // 1. Guide up to "terminée", without doing anything in the page.
    await hook("return t.tasks.setMode('guide');");
    await ask('remplis le formulaire');
    const done1 = await waitFor(async () => (await status()) === 'terminee');
    const l1 = await lines();
    const pageEvents = await page.evaluate('window.__state().events.length');
    check('Guide : la demande va jusqu\'à « terminée »', done1 && l1.length === 6, { status: await status(), l1 });
    check('Guide : rien n\'est fait dans la page', pageEvents === 0, { pageEvents });
    check('La demande est vidée après accusé de réception', (await P("document.getElementById('request').value")) === '', null);

    // 2. Changing mode mid-task (Drive → Guide): nothing is lost.
    await hook("return t.useDrive();");
    await ask('lent');
    // Wait for the NEW task: the list still shows the previous one's steps.
    await waitFor(async () => (await status()) === 'en_cours');
    await stepsDone(2);
    await P("document.querySelector('input[value=guide]').click(), true");
    await sleep(100);
    // Drive first requires your consent (the test build gives it at startup: withdrawn here).
    const refused = await hook("await t.settings.revokeDriveConsent(); const r = await t.tasks.setMode('drive'); await t.settings.giveDriveConsent(); return r;");
    const done2 = await waitFor(async () => (await status()) === 'terminee', 10000);
    const l2 = await lines();
    const st2 = await hook('return t.tasks.getState().task;');
    const lineSteps = st2.steps.filter((s) => s.kind === 'line');
    check('Mode changé en cours : la tâche finit, toutes les lignes jouées', done2 && lineSteps.length === 13 && lineSteps.every((s) => s.result?.ok), { done2, n: lineSteps.length });
    check('Mode changé en cours : le changement est noté, la suite suit le nouveau mode', st2.mode === 'guide' && l2.some((x) => x.includes('Mode changé : Guide')), { mode: st2.mode, kinds: st2.steps.map((s) => s.kind === 'mode' ? `mode:${s.mode}` : s.kind), affiche: l2.slice(0, 6) });
    check('Drive sans accord : refus expliqué', refused.code === 'drive_no_consent' && /accord/.test(refused.message), refused);
    await P("document.querySelector('input[value=drive]').click(), true");
    await sleep(100);

    // 3. Each stop path, timed until "Arrêtée" is shown in the panel.
    const key = (s, k) => Promise.all(['keyDown', 'keyUp'].map((type) => s.send('Input.dispatchKeyEvent', {
      type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27,
    }))).then(() => k);
    let pageSession = page;
    let pageTarget = pageT;
    const routes = {
      bouton: () => P("document.getElementById('stop').click(), true"),
      echap_panneau: async () => { await key(panel); await key(panel); },
      echap_page: async () => { await key(pageSession); await key(pageSession); },
      raccourci: () => hook("t.command('stop'); return true;"),
      onglet_ferme: () => b.send('Target.closeTarget', { targetId: pageTarget.targetId }),
    };
    measures.arrets = {};
    for (const [via, trigger] of Object.entries(routes)) {
      await ask('lent');
      await stepsDone(2);
      // Steps played at the time of the stop (the Discussion only shows the full detail at the end).
      const before = (await hook('return t.tasks.getState().task;')).steps.filter((s) => s.kind === 'line').length;
      await A('window.__log.length = 0; return true;');
      const t0 = Date.now();
      await trigger();
      const stopped = await waitFor(async () => (await status()) === 'arretee', 3000);
      const log = await P('window.__log');
      const at = log.find((x) => x.s === 'arretee')?.at;
      const ms = at ? at - t0 : null;
      await sleep(900); // nothing more must arrive
      const st = await hook('return t.tasks.getState().task;');
      const after = st.steps.filter((s) => s.kind === 'line').length;
      measures.arrets[via] = ms;
      check(`Arrêt « ${via} » : arrêté en moins de ${STOP_LIMIT_MS} ms (${ms} ms)`, stopped && ms !== null && ms < STOP_LIMIT_MS && st.outcome?.via === via, { ms, via: st.outcome?.via, status: st.status });
      check(`Arrêt « ${via} » : plus aucune étape ensuite`, after <= before, { before, after });
      if (via === 'onglet_ferme') {
        pageTarget = await tab(b, server.url('/pages/trusted.html?id=p2'));
        await sleep(800);
        pageSession = await b.attach(pageTarget.targetId);
      }
    }
    // "Annuler" on the debugger banner: wired to stopTask, but DevTools cannot
    // click in Chrome's UI. Not counted as passed.

    // 4. Hidden target (lot 2): outside Guide, the task carries on in its hidden tab and
    // ends normally (the Guide pause and its resume are checked in hidden-tab.mjs).
    await ask('lent');
    // Wait for the NEW task: the list still shows the previous one's steps.
    await waitFor(async () => (await status()) === 'en_cours');
    await stepsDone(2);
    const other = await tab(b, server.url('/pages/index.html?id=autre'));
    let paused = false;
    const done4 = await waitFor(async () => { const st = await status(); if (st === 'en_pause') paused = true; return st === 'terminee'; }, 12000);
    await b.send('Target.activateTarget', { targetId: pageTarget.targetId });
    await sleep(900); // the Discussion (a tab on the bench) follows the page shown again
    check('Cible cachée : la tâche continue sans pause dans son onglet caché (lot 2)', !paused, { paused });
    check('Cible cachée : la tâche finit « terminée »', !!done4, { done4 });
    await b.send('Target.closeTarget', { targetId: other.targetId });
    await b.send('Target.activateTarget', { targetId: pageTarget.targetId });

    // 5. Worker killed mid-task: "interrompue" shown, never a false state;
    //    a request typed during the restart is not lost.
    await ask('lent');
    // Wait for the NEW task: the list still shows the previous one's steps.
    await waitFor(async () => (await status()) === 'en_cours');
    await stepsDone(2);
    await A('window.__log.length = 0; return true;');
    const { info } = await worker();
    const killed = Date.now();
    let how = 'Target.closeTarget';
    try {
      await b.send('Target.closeTarget', { targetId: info.targetId });
    } catch (e) {
      how = `ServiceWorker.stopAllWorkers (${e.message})`;
      await panel.send('ServiceWorker.enable');
      await panel.send('ServiceWorker.stopAllWorkers');
    }
    measures.arretForceDuWorker = how;
    // Request typed as soon as the panel sees the disconnection (the worker is dead or restarting).
    await waitFor(async () => (await P('window.__log')).some((x) => x.s === 'deconnecte'), 3000);
    measures.etatPanneauQuandDemandeTapee = await status();
    await ask('demo');
    const interrupted = await waitFor(async () => (await P('window.__log')).some((x) => x.s === 'interrompue'), 5000);
    const log5 = await P('window.__log');
    const tInterrupted = log5.find((x) => x.s === 'interrompue')?.at;
    const outcome5 = await A('return outcome();');
    // After "interrompue", never "en cours" for the old task: the only
    // task that can run afterwards is the new request.
    const done5 = await waitFor(async () => (await status()) === 'terminee', 10000);
    const st5 = await hook('return t.tasks.getState();');
    const iInterrupted = log5.findIndex((x) => x.s === 'interrompue');
    const beforeInterrupted = log5.slice(0, iInterrupted).map((x) => x.s);
    measures.workerTue = { interrompueAffichéeAprèsMs: tInterrupted ? tInterrupted - killed : null, etats: log5.map((x) => x.s) };
    check('Worker tué : « interrompue » affichée', interrupted && /redémarré/.test(st5.history.find((h) => h.status === 'interrompue')?.outcome?.message ?? ''), { log5, outcome5 });
    check('Worker tué : entre la mort et « interrompue », seulement « déconnecté »', beforeInterrupted.every((s) => s === 'deconnecte' || s === 'en_cours') && beforeInterrupted.at(-1) === 'deconnecte', { beforeInterrupted });
    check('Worker tué : l\'ancienne tâche n\'a pas repris', st5.history.filter((h) => h.request === 'lent').some((h) => h.status === 'interrompue') && st5.task.request === 'demo', { task: st5.task.request });
    check('Demande tapée pendant le redémarrage : pas perdue, menée à « terminée »', done5 && st5.task.request === 'demo' && st5.task.status === 'terminee', { done5, task: st5.task.request, status: st5.task.status, affiche: await P("document.getElementById('error').textContent + ' | ' + document.getElementById('request').value") });

    // 6. The history keeps each task with its outcome.
    const hist = st5.history.map((h) => h.status);
    check('Historique : chaque tâche y est avec son issue', hist.length === 10 && hist.filter((x) => x === 'arretee').length === 5 && hist.includes('interrompue'), hist);

    save('task-lifecycle', { navigateur: ctx.version, resultats: results, mesures: measures });
  } finally {
    await teardown(ctx);
  }
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
  process.exitCode = failed ? 1 : 0;
}

await run();
