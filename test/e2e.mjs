// End-to-end tests of the action and capture building blocks (extension/lib).
//   node test/e2e.mjs
// Test build of the extension: copy of extension/ with, in addition, the
// debugger permission (decision 4 pending), <all_urls> (to avoid clicking
// the icon) and test-hooks.js. Dedicated profile, local pages, no key.

import { sleep } from './cdp.mjs';
import { setup, teardown, tab, save, extIdForPath } from './harness.mjs';
import { BUILD, buildTestExtension } from './build.mjs';
import { PORT } from './server.mjs';

const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond, detail });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${JSON.stringify(detail)}`}`);
}

async function hooks(ctx) {
  const sw = await ctx.b.attach(ctx.swInfo.targetId);
  for (let i = 0; i < 50; i++) {
    if (await sw.evaluate('typeof globalThis.mokalTest') === 'object') return sw;
    await sleep(100);
  }
  throw new Error('test-hooks non chargé');
}

const findN = (table, pred) => table.items.find(pred)?.n;

async function run() {
  buildTestExtension();
  // tabCapture requires an invocation (click); --allowlisted-extension-id lifts that for
  // the test. The ID depends on the path: a first launch gives it.
  const id = extIdForPath(BUILD); // derived from the path: no launch needed to read it
  const ctx = await setup({ name: 'e2e', probe: BUILD, extraArgs: [`--allowlisted-extension-id=${id}`] });
  const { b, server } = ctx;
  try {
    const sw = await hooks(ctx);
    const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);

    // 1. Background: type then submit a form, effect verified in the page.
    await tab(b, server.url('/pages/form.html?id=e1'));
    await sleep(1200);
    let r = await T(`
      const p = await t.pin('form.html?id=e1');
      const table = await t.act.readTable(p);
      const nom = table.items.find((i) => i.name === 'Nom' || i.tag === 'input' && !i.secret && i.type === 'text');
      const send = table.items.find((i) => i.name === 'Envoyer');
      const pw = table.items.find((i) => i.type === 'password');
      const typed = await t.act.type(p, nom.n, 'Alice', 'drive');
      const clicked = await t.act.click(p, send.n, 'drive');
      const secret = await t.act.type(p, pw.n, 'x', 'drive');
      return {
        table: JSON.stringify(table), typed, clicked, secret,
        out: await t.page(p.tabId, "document.querySelector('#out').textContent"),
        pw: await t.page(p.tabId, "document.querySelector('#pw').value"),
      };`);
    check('Background : saisie vérifiée', r.typed.ok, r.typed);
    check('Background : clic vérifié et effet dans la page', r.clicked.ok && r.out === 'Envoyé : Alice', { clicked: r.clicked, out: r.out });
    check('Champ secret : refusé, valeur intacte', r.secret.code === 'secret_field' && r.pw === 'SENTINELLE-MOT-DE-PASSE-7f3a', r.secret);
    check('Table : aucune valeur sentinelle', !r.table.includes('SENTINELLE'), 'sentinelle trouvée dans la table');

    // 2. Covered element: clear refusal, nothing clicked; after closing, the click goes through.
    await tab(b, server.url('/pages/covered.html?id=e2'));
    await sleep(1000);
    r = await T(`
      const p = await t.pin('covered.html?id=e2');
      let table = await t.act.readTable(p);
      const payer = table.items.find((i) => i.name === 'Payer');
      const blocked = await t.act.click(p, payer.n, 'drive');
      const outAfterBlocked = await t.page(p.tabId, "document.querySelector('#out').textContent");
      const close = table.items.find((i) => i.name === 'Fermer');
      const closed = await t.act.click(p, close.n, 'drive');
      table = await t.act.readTable(p);
      const payer2 = table.items.find((i) => i.name === 'Payer');
      const paid = await t.act.click(p, payer2.n, 'drive');
      return { blocked, outAfterBlocked, closed, paid, out: await t.page(p.tabId, "document.querySelector('#out').textContent") };`);
    check('Recouvert : refusé avec la raison', r.blocked.code === 'element_covered' && r.outAfterBlocked === '', r.blocked);
    check('Recouvert : après fermeture, clic et effet', r.closed.ok && r.paid.ok && r.out === 'payé', r);

    // 3. Drive on the visible page: trusted click and typing, verified.
    await tab(b, server.url('/pages/trusted.html?id=e3'));
    await sleep(1000);
    r = await T(`
      const p = await t.pin('trusted.html?id=e3');
      const table = await t.act.readTable(p);
      const go = table.items.find((i) => i.name === 'Go');
      const field = table.items.find((i) => i.name === 'Champ');
      const clicked = await t.act.click(p, go.n, 'drive');
      const typed = await t.act.type(p, field.n, 'drv', 'drive');
      await t.endDrive(p.tabId);
      const state = await t.page(p.tabId, 'window.__state()');
      return { clicked, typed, value: state.value, trusted: state.events.every((e) => e.trusted) };`);
    check('Drive : clic de confiance vérifié', r.clicked.ok && r.clicked.deConfiance, r.clicked);
    check('Drive : saisie vérifiée', r.typed.ok && r.value === 'drv' && r.trusted, r);

    // 4. Hidden target: pause, no action, in both modes; Drive also refuses on its own.
    await tab(b, server.url('/pages/trusted.html?id=e4'));
    await sleep(1000);
    const pinned4 = await T("return t.pin('trusted.html?id=e4');");
    const table4 = await T(`return t.act.readTable(${JSON.stringify(pinned4)});`);
    await tab(b, server.url('/pages/index.html?id=autre'));
    await sleep(800);
    r = await T(`
      const p = ${JSON.stringify(pinned4)};
      const go = ${findN(table4, (i) => i.name === 'Go')};
      const bg = await t.act.click(p, go, 'drive');
      const drv = await t.act.click(p, go, 'drive');
      const direct = await t.driveOnHidden(p.tabId);
      const state = await t.page(p.tabId, 'window.__state()');
      return { bg, drv, direct, events: state.events.length, vis: state.vis };`);
    // A target pinned without hiddenOk (as Guide does) still pauses on a hidden tab.
    check('Cible cachée, sans « continuer caché » (Guide) : Background en pause', r.bg.pause && r.bg.code === 'target_hidden', r.bg);
    check('Cible cachée, sans « continuer caché » (Guide) : Drive en pause', r.drv.pause && r.drv.code === 'target_hidden', r.drv);
    // Lot 2: Drive itself can now open on a hidden tab (focus emulation; measured).
    check('Cible cachée : une session Drive s\'ouvre grâce à l\'émulation du focus (lot 2)', r.direct.ok === true, r.direct);
    check('Cible cachée : aucun événement reçu', r.events === 0 && r.vis === 'hidden', r);

    // 5. Target that changes site, then target closed.
    await tab(b, server.url('/pages/trusted.html?id=e5'));
    await sleep(1000);
    r = await T(`
      const p = await t.pin('trusted.html?id=e5');
      await chrome.tabs.update(p.tabId, { url: 'http://127.0.0.2:${PORT}/pages/trusted.html?id=e5b' });
      await new Promise((res) => setTimeout(res, 1200));
      const changed = await t.act.click(p, 1, 'drive');
      await chrome.tabs.remove(p.tabId);
      const closed = await t.act.click(p, 1, 'drive');
      return { changed, closed };`);
    check('Cible changée de site : pause', r.changed.pause && r.changed.code === 'target_changed', r.changed);
    check('Cible fermée : arrêt', r.closed.pause && r.closed.code === 'target_closed', r.closed);

    // 6. Modes without actions.
    r = await T(`
      const p = await t.pin('trusted.html?id=e3');
      return { guide: await t.act.click(p, 1, 'guide') };`);
    check('Guide : aucune action', r.guide.code === 'mode_no_action', r);

    // 7. Capture without debugger: tabCapture stream, then fallback limited to 2 per second.
    await tab(b, server.url('/pages/trusted.html?id=e7'));
    await sleep(1000);
    r = await T(`
      const p = await t.pin('trusted.html?id=e7');
      const t0 = performance.now();
      const started = await t.capture.startStream(p.tabId).catch((e) => e.toJSON?.() ?? { ok: false, message: e.message });
      const startMs = performance.now() - t0;
      const shots = [];
      for (let i = 0; i < 3; i++) {
        const s0 = performance.now();
        const s = await t.capture.snapshot().catch((e) => e.toJSON?.() ?? { ok: false, message: e.message });
        shots.push({ ok: s.ok, via: s.via, ms: Math.round(performance.now() - s0), jpeg: s.dataUrl?.startsWith('data:image/jpeg'), w: s.width, code: s.code });
      }
      await t.capture.stopStream();
      const v0 = performance.now();
      const visible = await Promise.all([1, 2, 3].map(() => t.capture.captureVisible(p.windowId)
        .then((x) => x.ok, (e) => e.code)));
      return { started, startMs: Math.round(startMs), shots, visible, visibleMs: Math.round(performance.now() - v0) };`);
    check('Capture : flux démarré', r.started.ok, r);
    check('Capture : images JPEG par tabCapture en moins de 100 ms', r.shots.every((s) => s.ok && s.jpeg && s.via === 'tabCapture' && s.ms < 100), r.shots);
    check('Capture de repli : 3 appels groupés, tous servis', r.visible.every((x) => x === true), r);

    save('e2e', { navigateur: ctx.version, resultats: results, mesuresCapture: { demarrageMs: r.startMs, images: r.shots, repli3AppelsMs: r.visibleMs } });
  } finally {
    await teardown(ctx);
  }
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
  process.exitCode = failed ? 1 : 0;
}

await run();
