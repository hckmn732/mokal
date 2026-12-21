// Lot 4: Mokal in the page while the side panel is closed. Frozen scenario list
// (written before running; this suite opens no side panel, so the panel is closed):
//  1. After a task in tab A, the round pill shows in A.
//  2. A fresh tab C, where Mokal was never called: no pill (R5).
//  3. Clicking the pill opens the bar (frame bar/bar.html, part=bar).
//  4. A request typed in the bar + Enter starts a task on A, source "barre".
//  5. The answer arrives as a bubble (frame part=bubbles), with the tokens line under it.
//  6. Stop in the bar stops the running task (reason "barre").
//  7. Side panel open in that window: the pill goes; closed again: it comes back.
//  8. Setting "pill on every page": the pill shows on C; unchecked: it goes.
//  9. The pill's height is remembered for the site (after a reload, same height).
// 10. Alt+T on C: Mokal is called there, the bar opens.
// Added Dec 19 2026 (the user's bug list), written before running:
//  0. A fresh install puts the pill on every page (pillAll on); scenario 2 then unchecks it.
// 11. Bar open while a task runs on A: the bar folds into its compact form (Stop shown, input
//     hidden), the task's status pill steps aside: only one Mokal on the page.
// 12. The bar has the dictation and Live buttons; Live without its key says why, in the bar.
// 13. The × of the bar: Mokal leaves every page (A and C); Alt+T on C brings it back.
// 14. Panel: a click on a finished task unfolds its steps, and it stays open after a re-render.
// 15. Two requests typed in the bar of the same tab: the second one is sent to the brain with
//     the first one (same discussion, not a new session).
import { sleep } from './cdp.mjs';
import { openDiscussion } from './discussion.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const dir = buildTestExtension({ name: 'bar' });
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 800)}`}`); };
const J = JSON.stringify;
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(100); } }

const ctx = await setup({ name: 'bar', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  const fresh = await T('return (await t.settings.getSettings()).pillAll;');
  check('0. Installation neuve : pastille sur toutes les pages', fresh === true, fresh);
  await T(`await t.settings.setSettings({ provider: 'anthropic', pillAll: false, anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings());
    await t.settings.giveConsent(rec.origin, rec.whatId);
    await t.useDrive(); return true;`);

  const pageA = await tab(b, server.url('/pages/nav-a.html'));
  await sleep(1000);
  const A0 = await T("return t.tabByUrl('nav-a.html');");
  await b.send('Target.activateTarget', { targetId: pageA.targetId });
  await sleep(500);
  // In the extension's isolated world (where lib/page-bar.js lives; t.page reads the main world).
  const iso = (tabId, what) => T(`return (await chrome.scripting.executeScript({ target: { tabId: ${tabId}, frameIds: [0] }, func: (w) => (w === 'open' ? globalThis.__mokalBar?.open() : globalThis.__mokalBar?.debug()) ?? null, args: [${J(what)}] }))[0]?.result ?? null;`);
  const dbg = (tabId) => iso(tabId, 'debug');
  const task = () => T('return t.tasks.getState().task;');
  const frame = async (part, tabId = null) => {
    const info = await b.waitTarget((x) => x.url.includes('/bar/bar.html') && x.url.includes(`part=${part}`) && (tabId == null || x.url.includes(`tab=${tabId}&`)), 6000).catch(() => null);
    return info ? b.attach(info.targetId) : null;
  };

  // 1. A task in A, then the pill.
  scripted.replies = ['say "première réponse"\ndone\n'];
  await T(`return t.tasks.startTask({ id: 'bar-0', request: 'bonjour', windowId: ${A0.windowId} });`);
  await waitFor(async () => (await task())?.status === 'terminee', 10000);
  const d1 = await waitFor(async () => { const d = await dbg(A0.id); return d?.pill && d; }, 6000);
  check('1. Après une tâche dans A : la pastille est là', !!d1, d1 ?? await dbg(A0.id));

  // 2. Fresh tab C: no pill.
  const pageC = await tab(b, server.url('/pages/nav-b.html'));
  await sleep(1500);
  const C0 = await T("return t.tabByUrl('nav-b.html');");
  const d2 = await dbg(C0.id).catch(() => null);
  check('2. Onglet C où Mokal n\'a jamais servi : pas de pastille', !d2?.pill, d2);

  // 3. Pill -> bar.
  await b.send('Target.activateTarget', { targetId: pageA.targetId });
  await sleep(400);
  await iso(A0.id, 'open');
  const barF = await frame('bar');
  const d3 = await dbg(A0.id);
  const ready = barF && await waitFor(() => barF.evaluate("!!document.getElementById('q') && !document.getElementById('ask').hidden"), 4000);
  check('3. Clic sur la pastille : la barre s\'ouvre (cadre bar.html)', d3?.opened && !!ready, { d3, ready: !!ready });

  // 4. Request in the bar.
  scripted.replies = ['say "Réponse dans la bulle"\nwait 15000\ndone\n'];
  const bubF = await frame('bubbles');
  await barF.evaluate("document.getElementById('q').value = 'demande depuis la barre'; document.getElementById('ask').requestSubmit(); true");
  const t4 = await waitFor(async () => { const x = await task(); return x?.request === 'demande depuis la barre' && x; }, 6000);
  check('4. Demande tapée dans la barre : tâche lancée sur A, source « barre »', t4?.source === 'barre' && t4?.target?.tabId === A0.id, { source: t4?.source, target: t4?.target?.tabId, A: A0.id });

  // 5. Bubble with the answer, tokens under it.
  const b5 = bubF && await waitFor(async () => { const r = await bubF.evaluate("({ texts: [...document.querySelectorAll('.bubble')].map((n) => n.textContent), tokens: document.querySelector('.tokens')?.textContent ?? '' })"); return r.texts.some((x) => x.includes('Réponse dans la bulle')) && r; }, 8000);
  check('5. La réponse arrive en bulle, avec la ligne des tokens dessous', !!b5 && /↑ .* ↓ /.test(b5.tokens), b5 ?? (bubF ? await bubF.evaluate("document.body.innerHTML.slice(0, 400)") : 'pas de cadre bulles'));

  // 6. Stop in the bar.
  const stopShown = await waitFor(() => barF.evaluate("!document.getElementById('stop').hidden"), 3000);
  await barF.evaluate("document.getElementById('stop').click(); true");
  const t6 = await waitFor(async () => { const x = await task(); return x?.status === 'arretee' && x; }, 5000);
  check('6. Stop dans la barre : tâche arrêtée (raison « barre »)', !!stopShown && t6?.outcome?.via === 'barre', { stopShown, out: t6?.outcome });

  // 7. Side panel open in the window: the pill goes; closed: it comes back.
  await T(`globalThis.__panelTok = {}; t.tasks.panelOpen(globalThis.__panelTok, ${A0.windowId}); return true;`);
  const gone7 = await waitFor(async () => { const d = await dbg(A0.id); return d && !d.show && d; }, 4000);
  await T('t.tasks.panelClosed(globalThis.__panelTok); return true;');
  const back7 = await waitFor(async () => { const d = await dbg(A0.id); return d?.show && d; }, 4000);
  check('7. Panneau latéral ouvert : la pastille part ; refermé : elle revient', !!gone7 && !!back7, { gone7, back7 });

  // 8. Pill on every page.
  await T('await t.settings.setSettings({ pillAll: true }); return true;');
  const on8 = await waitFor(async () => { const d = await dbg(C0.id); return d?.pill && d; }, 5000);
  await T('await t.settings.setSettings({ pillAll: false }); return true;');
  const off8 = await waitFor(async () => { const d = await dbg(C0.id); return d && !d.show && d; }, 5000);
  check('8. Réglage « pastille partout » : elle apparaît sur C ; décoché, elle part', !!on8 && !!off8, { on8, off8 });

  // 9. Height remembered for the site.
  await T(`await t.tasks.savePosition(${J(server.url('/pages/nav-a.html'))}, 200); return true;`);
  await T(`await chrome.tabs.reload(${A0.id}); return true;`);
  const d9 = await waitFor(async () => { const d = await dbg(A0.id); return d?.pill && d.bottom === '200px' && d; }, 8000);
  check('9. Hauteur de la pastille retenue pour le site (après rechargement)', !!d9, await dbg(A0.id));

  // 10. Alt+T on C.
  await b.send('Target.activateTarget', { targetId: pageC.targetId });
  await sleep(400);
  const C1 = await T(`return chrome.tabs.get(${C0.id});`);
  await T(`await t.command('bar', ${J(C1)}); return true;`);
  const d10 = await waitFor(async () => { const d = await dbg(C0.id); return d?.opened && d; }, 5000);
  check('10. Alt+T sur C : Mokal y est appelé, la barre s\'ouvre', !!d10, await dbg(C0.id));

  // 11. Bar open on A while a task runs there: compact, one Mokal.
  await b.send('Target.activateTarget', { targetId: pageA.targetId });
  await sleep(300);
  await iso(A0.id, 'open');
  const barA = await frame('bar', A0.id);
  scripted.replies = ['observe\nwait 2500\nsay "fini"\ndone\n'];
  await T(`return t.tasks.startTask({ id: 'bar-11', request: 'tâche lente', windowId: ${A0.windowId}, tabId: ${A0.id} });`);
  const busy11 = await waitFor(async () => (await dbg(A0.id))?.busy && await barA.evaluate("document.getElementById('ask').classList.contains('busy') && !document.getElementById('stop').hidden && getComputedStyle(document.getElementById('q')).display === 'none'"), 6000);
  const quiet11 = await T(`return (await chrome.scripting.executeScript({ target: { tabId: ${A0.id}, frameIds: [0] }, func: () => globalThis.__mokalOverlay?.quiet?.() ?? null }))[0]?.result ?? null;`);
  const w11 = (await dbg(A0.id))?.barW;
  check('11. Tâche en cours, barre ouverte : barre compacte (Stop), pastille d\'état masquée', !!busy11 && quiet11?.hidden === true && /px$/.test(w11 ?? ''), { busy11, quiet11, w11, d: await dbg(A0.id), task: (await task())?.status, frame: !!barA, cls: await barA?.evaluate("document.getElementById('ask').className").catch((e) => e.message) });
  await waitFor(async () => (await task())?.status === 'terminee', 10000);

  // 12. Dictation and Live in the bar.
  const has12 = await barA.evaluate("!!document.getElementById('mic') && !!document.getElementById('live')");
  await barA.evaluate("document.getElementById('live').click(); true");
  const err12 = await waitFor(() => barA.evaluate("!document.getElementById('err').hidden && document.getElementById('err').textContent"), 5000);
  check('12. Boutons dicter et Live ; Live sans clé : la raison s\'affiche dans la barre', has12 && /Live/.test(err12 || ''), { has12, err12 });

  // 13. The × of the bar: gone everywhere; Alt+T brings it back.
  await barA.evaluate("document.getElementById('quit').click(); true");
  const gone13 = await waitFor(async () => { const a = await dbg(A0.id); const c = await dbg(C0.id); return a && !a.show && (!c || !c.show) && { a, c }; }, 5000);
  const C2 = await T(`return chrome.tabs.get(${C0.id});`);
  await T(`await t.command('bar', ${J(C2)}); return true;`);
  const back13 = await waitFor(async () => { const d = await dbg(C0.id); return d?.opened && d; }, 5000);
  check('13. Croix : Mokal part de toutes les pages ; Alt+T le rappelle', !!gone13 && !!back13, { gone13, back13 });

  // 15. Same discussion for two requests typed in the bar (tab C, bar opened in 13).
  await b.send('Target.activateTarget', { targetId: pageC.targetId });
  await sleep(300);
  const barC = await frame('bar', C0.id);
  const ask = async (text) => {
    await barC.evaluate(`(() => { const q = document.getElementById('q'); q.value = ${J(text)}; document.getElementById('ask').requestSubmit(); return true; })()`);
    await waitFor(async () => { const x = await task(); return x?.request === text && x.status === 'terminee'; }, 10000);
  };
  scripted.replies = ['say "un"\ndone\n'];
  await ask('premier message C');
  scripted.replies = ['say "deux"\ndone\n'];
  await ask('second message C');
  const last15 = JSON.stringify(server.model.requests.at(-1)?.body?.messages ?? []);
  check('15. Deux demandes dans la barre du même onglet : la 2e part avec la 1re (même discussion)', last15.includes('second message C') && last15.includes('premier message C'), last15.slice(0, 600));

  // 14. Panel: a finished task unfolds on click and stays open.
  const { A: P } = await openDiscussion(b, ctx.id, A0.windowId, pageA.targetId);
  const shown14 = await waitFor(() => P("return document.querySelectorAll('button.task-recap').length;"), 6000);
  await P("document.querySelector('button.task-recap').click(); return true;");
  const open14 = await P("return document.querySelector('.turn details.activity')?.open === true && document.querySelectorAll('.turn details.activity[open] li').length;");
  if (!open14) console.log('debug14', await P("return [...document.querySelectorAll('.turn')].map((x) => x.className + ':' + !!x.querySelector('button.task-recap') + ':' + !!x.querySelector('details.activity')).join(' | ');"));
  scripted.replies = ['say "encore"\ndone\n'];
  await T(`return t.tasks.startTask({ id: 'bar-14', request: 'encore une', windowId: ${A0.windowId}, tabId: ${A0.id} });`);
  await waitFor(async () => (await task())?.id === 'bar-14' && (await task())?.status === 'terminee', 10000);
  await sleep(400);
  const kept14 = await P("return document.querySelector('.turn details.activity')?.open === true;");
  check('14. Panneau : clic sur une tâche finie, ses étapes se déroulent et restent ouvertes', !!shown14 && open14 > 0 && kept14, { shown14, open14, kept14 });
} finally {
  await teardown(ctx);
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
