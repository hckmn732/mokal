// Dec. 19: a game that starts on the press, a screen that never settles, and "film" to follow
// a sequence that blinks between two pictures. Local page test/pages/simon.html.
// Frozen scenarios (written before the first run):
//  F1. Drive: click #N on "Start", which the page takes away on the press (no "click" reaches
//      it): the step is a success, and "film 4" written in the same answer runs.
//  F2. The film lists what lights up in the page's order (tiles 2, 0, 3, 1), each centre
//      inside the right tile (image coordinates).
//  F3. The film's sheet goes to the brain as an image with the result.
//  F4. Still page: "film 1" says that nothing changed, without an error.
//  F5. Screen that never settles (shape always moving): the first look after an action says
//      the page still moves; the next look after an action waits 300 ms at most for the
//      screen and says it again. (Dec 20: the first look waits 400 ms at most, instead of
//      1.2 s, because the click's effect was already seen in the page.)
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const dir = buildTestExtension({ name: 'film', guards: false });
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 900)}`}`); };
const J = JSON.stringify;
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(80); } }

const ctx = await setup({ name: 'film', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', image: 'standard', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)}); return true;`);
  const pageT = await tab(b, server.url('/pages/simon.html'));
  await sleep(800);
  const T1 = await T("return t.tabByUrl('simon.html');");
  await b.send('Target.activateTarget', { targetId: pageT.targetId });
  const page = (expr) => T(`return (await chrome.scripting.executeScript({ target: { tabId: ${T1.id} }, world: 'MAIN', func: () => ${expr} }))[0].result;`);
  const task = () => T('return t.tasks.getState().task;');
  let k = 0;
  const run = async (replies, ms = 30000) => {
    scripted.replies = [...replies];
    scripted.requests = [];
    const id = `film-${++k}`;
    await T(`return t.tasks.startTask({ id: ${J(id)}, request: 'joue', windowId: ${T1.windowId}, tabId: ${T1.id} });`);
    return waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, ms);
  };
  const lines = (x) => (x?.steps ?? []).filter((s) => s.kind === 'line').map((s) => ({ line: s.line, ok: s.result?.ok, code: s.result?.code, msg: s.result?.message, ms: s.result?.ms, lap: s.result?.lap }));
  await T("await t.tasks.setMode('drive'); return true;");
  await T(`await t.observation.observe(await t.pin('simon.html'), { force: true }); return 1;`);
  const start = await T("return t.nOf('Start');");

  // F1 to F3.
  let x = await run(['look\n', `click #${start}\nfilm 4\n`, 'done\n']); // as in real use, the page was looked at first (stream open)
  let ls = lines(x);
  const click = ls.find((l) => l.line.startsWith('click'));
  const film = ls.find((l) => l.line.startsWith('film'));
  check('F1. Start retiré à l\'appui : le clic Drive est un succès, et « film 4 » écrit dans la même réponse s\'exécute', click?.ok === true && film?.ok === true, ls);
  const geo = await page('({ c: window.centers(), w: innerWidth, played: window.played.map((p) => p.i) })');
  const W = Number(/(\d+)×(\d+)/.exec(film?.msg ?? '')?.[1] ?? 0);
  const k2 = W / geo.w;
  const tileOf = (px, py) => geo.c.findIndex((c) => px / k2 >= c.l && px / k2 <= c.r && py / k2 >= c.t && py / k2 <= c.b);
  const lit = [...(film?.msg ?? '').matchAll(/s'allume en \((\d+), (\d+)\)/g)].map((m) => tileOf(Number(m[1]), Number(m[2])));
  check('F2. Le film liste ce qui s\'allume dans l\'ordre de la page (2, 0, 3, 1), chaque centre dans la bonne case', J(lit.filter((i) => i >= 0)) === J(geo.played) && J(geo.played) === '[2,0,3,1]', { lit, played: geo.played, W, msg: film?.msg?.slice(0, 700) });
  const body2 = J(scripted.requests[2]?.body ?? '');
  check('F3. La planche du film part au cerveau comme image avec le résultat', /"type":"image"/.test(body2) && /Film de 4 s/.test(body2), body2.slice(0, 300));

  // F4. Still page (the sequence is over).
  x = await run(['film 1\n', 'done\n']);
  ls = lines(x);
  const still = ls.find((l) => l.line.startsWith('film'));
  check('F4. Page immobile : « film 1 » dit que rien n\'a changé, sans erreur', still?.ok === true && /Rien n'a changé/.test(still.msg ?? ''), ls);

  // F5. A screen that never settles. (Numbers changed once Start went away: read again.)
  await T(`await t.observation.observe(await t.pin('simon.html'), { force: true }); return 1;`);
  const spinner = await T("return t.nOf('Animer');");
  x = await run(['look\n', `click #${spinner}\nlook\n`, 'clickxy 900 520\nlook\n', 'done\n']); // the 1st look opens the stream
  ls = lines(x);
  const looks = ls.filter((l) => l.line === 'look').slice(1);
  const steps = (x?.steps ?? []).filter((s) => s.kind === 'line' && s.line === 'look').map((s) => s.result).slice(1);
  check('F5. Écran qui ne se pose jamais : le 1er look dit que la page bouge, le suivant n\'attend que 300 ms au plus et le redit',
    looks.length === 2 && looks.every((l) => l.ok && /bouge encore/.test(l.msg ?? '')) && steps[0]?.ms > 350 && steps[1]?.ms < 900, { looks: looks.map((l) => ({ ok: l.ok, ms: Math.round(l.ms ?? 0), msg: l.msg })) });
} finally {
  await teardown(ctx);
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
