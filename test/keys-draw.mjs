// Dec. 19: key combinations for press, and "done" held until a drawing has been seen.
// Frozen scenarios (written before the first run):
//  1. Background: press #nom "Control+A" then press #nom "Delete": the field is emptied.
//  2. Drive: type in the field, press #nom "Control+A" then press "Delete" (no target): emptied
//     by real keys.
//  3. Drive: clickxy then done in the same turn: done is not run, the task goes on, and the
//     brain is told to look first; then look, then done: the task finishes.
//  4. (Dec 20 2026, added at the user's request) Drive, stream really refused by Chrome (this suite
//     runs without --allowlisted-extension-id, like a tab where Mokal was not called): look, click,
//     look: both images by the debugger's photo (never captureVisibleTab), the stream refusal is
//     kept as the reason, and the image after the click comes within 800 ms.
import { sleep } from './cdp.mjs';
import { setup, teardown, tab } from './harness.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const dir = buildTestExtension({ name: 'keys-draw', guards: false });
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 900)}`}`); };
const J = JSON.stringify;
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(80); } }

// --disable-gpu: without a window, the debugger's first photo otherwise takes over a second (4). Only
// here: the tab stream then gives too few images for film.
const ctx = await setup({ name: 'keys-draw', probe: dir, extraArgs: ['--disable-gpu'] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)}); return true;`);
  const pageT = await tab(b, server.url('/pages/speed-form.html'));
  await sleep(800);
  const T1 = await T("return t.tabByUrl('speed-form.html');");
  await b.send('Target.activateTarget', { targetId: pageT.targetId });
  const page = (expr) => T(`return (await chrome.scripting.executeScript({ target: { tabId: ${T1.id} }, func: () => ${expr} }))[0].result;`);
  const task = () => T('return t.tasks.getState().task;');
  let k = 0;
  const run = async (replies) => {
    scripted.replies = [...replies];
    scripted.requests = [];
    const id = `kd-${++k}`;
    await T(`return t.tasks.startTask({ id: ${J(id)}, request: 'vide le champ', windowId: ${T1.windowId}, tabId: ${T1.id} });`);
    return waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, 25000);
  };
  const lines = (x) => (x?.steps ?? []).filter((s) => s.kind === 'line').map((s) => ({ line: s.line, ok: s.result?.ok, msg: s.result?.message }));
  const nom = await T(`await t.observation.observe(await t.pin('speed-form.html'), { force: true }); return t.nOf('Nom');`);

  // 1. Background.
  await T("await t.useDrive(); return true;");
  await page("(document.querySelector('#nom').value = 'Camille', true)");
  let x = await run([`press #${nom} "Control+A"\npress #${nom} "Delete"\ndone\n`]);
  check('1. Background : Control+A puis Delete vident le champ', x?.status === 'terminee' && (await page("document.querySelector('#nom').value")) === '', lines(x));

  // 2. Drive.
  await T("await t.tasks.setMode('drive'); return true;");
  x = await run([`type #${nom} "Dominique"\npress #${nom} "Control+A"\npress "Delete"\ndone\n`]);
  check('2. Drive : vraies touches Control+A puis Delete (sans élément) vident le champ', x?.status === 'terminee' && (await page("document.querySelector('#nom').value")) === '', lines(x));

  // 3. done held after a drawing.
  x = await run(['clickxy 300 300\ndone\n', 'look\n', 'done\n']);
  const ls = lines(x);
  const held = ls.find((l) => l.line === 'done' && l.ok === false);
  const told = J(scripted.requests[1]?.body ?? '').includes('look');
  check('3. done écrit sans voir le dessin : retenu, le cerveau doit regarder ; puis look, done : fini',
    x?.status === 'terminee' && !!held && told && scripted.requests.length === 3 && ls.at(-1)?.line === 'done' && ls.at(-1)?.ok, { ls, n: scripted.requests.length });

  // 4. Stream refused: the debugger's photo in Drive.
  x = await run(['look\n', `click #${nom}\nlook\n`, 'done\n']);
  const looks = (x?.steps ?? []).filter((st) => st.kind === 'line' && st.line === 'look').map((st) => st.result);
  const via = looks.map((l) => l?.via ?? (/debugger/.test(l?.message ?? '') ? 'debugger' : /captureVisibleTab/.test(l?.message ?? '') ? 'captureVisibleTab' : '?'));
  console.log(`     relevé 4 : images en ${looks.map((l) => Math.round(l?.ms ?? -1)).join(' ms, ')} ms`);
  check('4. Flux refusé par Chrome en Drive : images par le débogueur, la seconde en 800 ms au plus',
    x?.status === 'terminee' && looks.length === 2 && looks.every((l) => l?.ok) && via.every((v) => v === 'debugger') && looks[0]?.repli === 'capture_not_allowed' && looks[1]?.ms <= 800,
    { status: x?.status, via, repli: looks.map((l) => l?.repli), ms: looks.map((l) => Math.round(l?.ms ?? -1)), msg: looks.map((l) => l?.message) });
} finally {
  await teardown(ctx);
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
