// Lot 9: routines by hand. Frozen scenario list (written before running):
// (Page without a sensitive field: a password field pauses the task, as it should.)
//  1. Under a finished task: "Save as a routine"; under a failed task: no such button.
//  2. Saving (with a name): the routine keeps the request and only the actions that
//     worked (no observe, say, done).
//  3. The welcome (New discussion) shows the routine.
//  4. One click: a task starts on the current page with the same request; the first
//     message to the brain carries the routine hint and its steps.
//  5. Settings › Routines: rename, then delete.
//  6. A routine deleted in the meantime: refused with the reason.
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { openDiscussion, openSettings } from './discussion.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const dir = buildTestExtension({ name: 'routines' });
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 900)}`}`); };
const J = JSON.stringify;
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(100); } }

const ctx = await setup({ name: 'routines', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings());
    await t.settings.giveConsent(rec.origin, rec.whatId);
    await t.useDrive(); return true;`);
  const pageT = await tab(b, server.url('/pages/nav-a.html?routines=1'));
  await sleep(1000);
  const T1 = await T("return t.tabByUrl('nav-a.html?routines=1');");
  const { A: P } = await openDiscussion(b, ctx.id, T1.windowId, pageT.targetId);
  await b.send('Target.activateTarget', { targetId: pageT.targetId });
  await sleep(400);
  const task = () => T('return t.tasks.getState().task;');
  const routines = () => T("return (await chrome.storage.local.get('routines')).routines ?? [];");
  const nom = await T(`await t.observation.observe(await t.pin('nav-a.html?routines=1'), { force: true }); return t.nOf('Recherche');`);
  let k = 0;
  const run = async (replies, request) => {
    scripted.replies = [...replies];
    scripted.requests = [];
    const id = `rt-${++k}`;
    const st = await T(`return t.tasks.startTask({ id: ${J(id)}, request: ${J(request)}, windowId: ${T1.windowId}, tabId: ${T1.id} });`);
    return waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, 20000);
  };
  const saveBtn = () => P("return !!document.querySelector('.save-routine');");

  // 1. Failed task: no button; finished task: button.
  // Corrected after the first run: the stopped task is stopped right away (waiting for its
  // 60 turns went past the wait).
  scripted.replies = Array(80).fill('wait 500\n');
  await T(`return t.tasks.startTask({ id: 'rt-stop', request: 'tâche arrêtée', windowId: ${T1.windowId}, tabId: ${T1.id} });`);
  await sleep(1500);
  await T(`t.tasks.stopTask('bouton'); return true;`);
  await waitFor(async () => { const y = await task(); return y?.id === 'rt-stop' && !['en_cours', 'en_pause'].includes(y.status); }, 8000);
  await sleep(600);
  const failedHas = await saveBtn();
  let x = await run([`observe\n`, `type #${nom} "Camille"\nsay "C'est rempli."\ndone\n`], 'remplis le nom avec Camille');
  const okHas = await waitFor(saveBtn, 4000);
  check('1. Sous une tâche terminée : « Enregistrer comme routine » ; pas sous une tâche arrêtée', x?.status === 'terminee' && !failedHas && !!okHas, { status: x?.status, failedHas, okHas });
  // 2. Save with a name.
  await P("window.prompt = () => 'Remplir mon nom'; document.querySelector('.save-routine').click(); return true;");
  const saved = await waitFor(async () => { const r = await routines(); return r.length === 1 && r; }, 4000);
  check('2. Routine gardée : nom, demande et seulement les actions réussies', saved?.[0]?.name === 'Remplir mon nom' && saved[0].request === 'remplis le nom avec Camille' && J(saved[0].steps) === J([`type #${nom} "Camille"`]), saved);
  // 3. Welcome shows it.
  await P("$('new-chat').click(); return true;");
  const chip = await waitFor(() => P("const b = document.querySelector('.routine-run'); return b && b.textContent;"), 4000);
  check('3. L\'accueil montre la routine', /Remplir mon nom/.test(chip ?? ''), chip);
  // 4. One click runs it with the hint.
  await T("await chrome.scripting.executeScript({ target: { tabId: " + T1.id + " }, func: () => { document.querySelector('input[name=q]').value = ''; } }); return true;");
  scripted.replies = [`type #${nom} "Camille"\ndone\n`];
  scripted.requests = [];
  await P("document.querySelector('.routine-run').click(); return true;");
  x = await waitFor(async () => { const y = await task(); return y?.request === 'remplis le nom avec Camille' && y.id !== 'rt-1' && !['en_cours', 'en_pause'].includes(y.status) && y; }, 15000);
  const first = scripted.requests[0]?.lastText ?? J(scripted.requests[0]?.body?.messages?.at(-1) ?? '');
  check('4. Un clic : la tâche part sur la page avec la même demande ; le cerveau reçoit l\'aide de la routine', x?.status === 'terminee' && /Routine « Remplir mon nom »/.test(first) && first.includes(`type #${nom} "Camille"`), { status: x?.status, first: String(first).slice(0, 400) });
  // 5. Settings: rename then delete.
  const { S } = await openSettings(b, ctx.id);
  await waitFor(() => S("return !!document.querySelector('#routines-list input');"), 4000);
  await S("const i = document.querySelector('#routines-list input'); i.value = 'Mon nom'; i.dispatchEvent(new Event('change')); return true;");
  const renamed = await waitFor(async () => (await routines())[0]?.name === 'Mon nom', 4000);
  const id = (await routines())[0]?.id;
  await S("document.querySelector('#routines-list li button').click(); return true;");
  const gone = await waitFor(async () => (await routines()).length === 0, 4000);
  check('5. Réglages › Routines : renommée puis supprimée', !!renamed && !!gone && await S("return !$('routines-empty').hidden;"), { renamed, gone });
  // 6. Deleted routine.
  const r6 = await T(`return t.tasks.runRoutine({ routineId: ${J(id)}, id: 'rt-x', windowId: ${T1.windowId}, tabId: ${T1.id} });`);
  check('6. Routine supprimée entre-temps : refus avec la raison', r6?.ok === false && r6.code === 'routine_not_found' && /n'existe plus/.test(r6.message), r6);
} finally {
  await teardown(ctx);
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
