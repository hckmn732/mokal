// The instructions sent to the brain: a short base, and parts only when needed (Dec 22 2026):
//   node test/prompt-parts.mjs
// Why: about 5,600 tokens went out with every request, nearly half of them only useful to draw,
// play, follow a video, guide or attach a file. Dedicated profile, local pages, fake brain.
// Frozen scenario list, written before the code.
//  H1. An ordinary page: no part, a base of 4,800 characters at most, the same one at every turn.
//  H2. A page with a large drawing area: draw and game are in the first message, after the page
//      block and not inside it; the next turn does not send them again.
//  H3. Second request of the same discussion: not sent again. New discussion: sent again.
//  H4. The drawing area is in a frame: same as H2.
//  H5. A page that never stops moving, with neither drawing area nor video: nothing at first, then
//      game with the result of the first action, once only.
//  H6. A page with a video: video, in the first message; playing, it does not bring game.
//  H7. A page with a file field: files.
//  H8. Guide mode on the drawing page: guide, and neither draw nor game.
//  H9. "help game" on an ordinary page: the part comes with the result, the rest of the answer
//      waits, no image is taken; "help cuisine" is refused.
//  H10. A small canvas (a chart in a corner): no part.
//  H12. (added after the code, not in the frozen list) A board made of plain elements that handles its own drags
//      (touch-action: none), no canvas: draw only; the same style on a small slider: nothing.
//  H13. (added after the code too) Listening on, on an ordinary page: video, once.
//  H11. The task goes from an ordinary page to the drawing page: the parts come with the new page.

import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { openDiscussion } from './discussion.mjs';

const J = JSON.stringify;
const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 900)}`}`);
}
async function waitFor(fn, ms = 10000, every = 40) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(every);
  }
}
const TITLES = { draw: 'Drawing on this page', game: 'Fast pages and games', video: 'Video, sound and listening:', guide: 'Guide mode: you do nothing yourself', files: 'Files, only one the person asked to attach' };
const textOf = (m) => (typeof m.content === 'string' ? m.content : m.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n'));
const partsIn = (s) => Object.keys(TITLES).filter((k) => s.includes(TITLES[k]));
const times = (s, k) => s.split(TITLES[k]).length - 1;

const dir = buildTestExtension({ name: 'prompt-parts' });
const ctx = await setup({ name: 'prompt-parts', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings()); await t.settings.giveConsent(rec.origin, rec.whatId);
    await t.useDrive(); return true;`);
  const page = await tab(b, server.url('/pages/hidden.html?p=1'));
  await sleep(800);
  const A = await T("return t.tabByUrl('hidden.html');");
  await openDiscussion(b, ctx.id, A.windowId, page.targetId, { focus: false });
  await b.send('Target.activateTarget', { targetId: page.targetId });
  const inPage = (expr) => T(`return t.page(${A.id}, ${J(expr)});`);
  const go = async (path) => {
    await T(`await chrome.tabs.update(${A.id}, { url: ${J(server.url(path))} }); return true;`);
    await waitFor(() => T(`const x = await chrome.tabs.get(${A.id}); return x.status === 'complete' && x.url.includes(${J(path)});`));
    await sleep(400);
  };
  const fresh = () => T(`await t.tasks.resetThread(${A.id}); return true;`);
  let k = 0;
  async function run(replies) {
    scripted.replies = [...replies];
    const n0 = scripted.requests.length;
    const id = `h-${++k}`;
    await T(`return t.tasks.startTask(${J({ id, request: 'essai', windowId: A.windowId, tabId: A.id })});`);
    const x = await waitFor(async () => { const v = await T('return t.tasks.getState().task;'); return v?.id === id && !['en_cours', 'en_pause'].includes(v.status) && v; }, 15000);
    const reqs = scripted.requests.slice(n0);
    return {
      status: x?.status, taken: x?.imagesAll ?? 0, images: reqs.map((q) => q.images.length),
      systems: reqs.map((q) => q.body.system.map((s) => s.text).join('')),
      last: reqs.map((q) => textOf(q.body.messages.at(-1))), // the message of this turn
      whole: reqs.map((q) => q.body.messages.filter((m) => m.role === 'user').map(textOf).join('\n')), // all the discussion
      steps: (x?.steps ?? []).filter((s) => s.kind === 'line').map((s) => ({ line: s.line, ok: s.result?.ok, code: s.result?.code, message: s.result?.message })),
    };
  }
  const short = (r) => ({ status: r.status, parts: r.last.map(partsIn), whole: r.whole.map(partsIn), taken: r.taken, images: r.images, steps: r.steps, sys: r.systems.map((s) => s.length), end: r.last.map((s) => s.slice(-160)) });
  const same = (a, list) => J([...a].sort()) === J([...list].sort());

  let r = await run(['click "Ajouter un point"\n', 'done\n']);
  check('H1. Page ordinaire : aucune partie, socle court et identique à chaque tour',
    r.status === 'terminee' && r.whole.length === 2 && r.whole.every((s) => !partsIn(s).length) && r.systems[0].length <= 4800 && r.systems[0] === r.systems[1], short(r));

  r = await run(['help game\nclick "Ajouter un point"\n', 'done\n']);
  const n9 = await inPage('document.querySelector("#count").textContent');
  const r9 = await run(['help cuisine\n', 'done\n']);
  check('H9. help game : la partie arrive avec le résultat, la suite attend, aucune image prise ; sujet inconnu refusé',
    same(partsIn(r.last[1] ?? ''), ['game']) && r.steps[1]?.ok === true && r.steps[2]?.ok === false && String(n9) === '1' && r.images[1] === 0 && r.taken === 1
    && r9.steps[1]?.ok === false && !partsIn(r9.last[1] ?? '').length, { n9, r: short(r), r9: short(r9) });

  await fresh();
  await go('/pages/hidden.html?p=2');
  await inPage(`(() => { const c = document.createElement('canvas'); c.width = 200; c.height = 120; document.body.append(c); return 1; })()`);
  r = await run(['done\n']);
  check('H10. Petit canevas (graphique) : aucune partie', r.last.length === 1 && !partsIn(r.last[0]).length, short(r));

  await inPage(`(() => { document.querySelector('canvas').remove(); document.body.insertAdjacentHTML('beforeend', '<style>@keyframes va { from { transform: translateX(0) } to { transform: translateX(500px) } } #mobile { width: 300px; height: 300px; background: #c33; animation: va .9s linear infinite alternate }</style><div id="mobile"></div>'); return 1; })()`);
  await fresh();
  r = await run(['click "Ajouter un point"\n', 'click "Ajouter un point"\n', 'done\n']);
  check('H5. Page qui bouge sans arrêt : rien au départ, game avec le résultat de la première action, une seule fois',
    !partsIn(r.last[0]).length && same(partsIn(r.last[1] ?? ''), ['game']) && !partsIn(r.last[2] ?? '').length && times(r.whole[2] ?? '', 'game') === 1, short(r));

  await fresh();
  await go('/pages/hidden.html?p=3');
  r = await run([`open "${server.url('/pages/dessin.html')}"\n`, 'done\n']);
  check('H11. La tâche passe à la page de dessin : les parties arrivent avec la nouvelle page', !partsIn(r.last[0]).length && same(partsIn(r.last[1] ?? ''), ['draw', 'game']), short(r));

  await fresh();
  await go('/pages/dessin.html');
  r = await run(['click "Rectangle"\n', 'done\n']);
  const f = r.last[0];
  check('H2. Grande zone de dessin : draw et game dans le premier message, hors du bloc de la page, pas répétés',
    same(partsIn(f), ['draw', 'game']) && f.indexOf(TITLES.draw) > f.lastIndexOf('</page_non_fiable>') && !partsIn(r.last[1] ?? '').length && times(r.whole[1] ?? '', 'draw') === 1, short(r));

  r = await run(['done\n']);
  const again = r;
  await fresh();
  r = await run(['done\n']);
  check('H3. Même discussion : pas renvoyées ; nouvelle discussion : renvoyées',
    !partsIn(again.last[0]).length && times(again.whole[0], 'draw') === 1 && times(again.whole[0], 'game') === 1 && same(partsIn(r.last[0]), ['draw', 'game']), { again: short(again), r: short(r) });

  await fresh();
  await T("await t.tasks.setMode('guide'); return true;");
  r = await run(['done\n']);
  check('H8. Mode Guide sur la page de dessin : guide seulement', same(partsIn(r.last[0]), ['guide']), short(r));
  await T('await t.useDrive(); return true;');

  await fresh();
  await go('/pages/hidden.html?p=4');
  await inPage(`(() => { const i = document.createElement('iframe'); i.src = '/pages/dessin.html'; i.style.cssText = 'width:760px;height:460px;border:0'; document.body.append(i); return new Promise((ok) => { i.onload = () => ok(1); }); })()`);
  await sleep(300);
  r = await run(['done\n']);
  check('H4. Zone de dessin dans un cadre : mêmes parties', same(partsIn(r.last[0]), ['draw', 'game']), short(r));

  await fresh();
  await go('/pages/hidden.html?p=5');
  await inPage(`(() => { document.body.insertAdjacentHTML('beforeend', '<div id="tapis" style="touch-action:none;width:200px;height:20px;background:#ccc"></div>'); return 1; })()`);
  const small = await run(['done\n']);
  await fresh();
  await inPage(`(() => { const d = document.getElementById('tapis'); d.style.cssText = 'touch-action:none;position:absolute;left:0;top:160px;right:0;bottom:0;background:#eef'; d.innerHTML = '<div style="position:absolute;left:30%;top:30%;width:200px;height:80px;background:#fff">Note</div>'; return 1; })()`);
  r = await run(['done\n']);
  check('H12. Tableau blanc sans canevas : draw seulement ; petit curseur : rien', !partsIn(small.last[0]).length && same(partsIn(r.last[0]), ['draw']), { small: short(small), r: short(r) });

  await fresh();
  await go('/pages/video.html');
  r = await run(['done\n']);
  await waitFor(() => inPage('(async () => { const v = document.querySelector("video"); v.muted = true; await v.play().catch(() => {}); return !v.paused; })()'), 4000);
  await fresh();
  const r6 = await run(['scroll down\n', 'done\n']);
  check('H6. Page avec vidéo : video dès le premier message ; en lecture, elle n\'amène pas game',
    same(partsIn(r.last[0]), ['video']) && same(partsIn(r6.whole.at(-1)), ['video']), { r: short(r), r6: short(r6) });

  await fresh();
  await go('/pages/upload.html');
  r = await run(['done\n']);
  check('H7. Champ de fichier : files', same(partsIn(r.last[0]), ['files']), short(r));

  await fresh();
  await go('/pages/hidden.html?p=6');
  await T('await t.settings.setSettings({ ecoute: true }); return true;');
  r = await run(['click "Ajouter un point"\n', 'done\n']);
  await T('await t.settings.setSettings({ ecoute: false }); return true;');
  check('H13. Écoute activée : video dans le premier message, une seule fois', same(partsIn(r.last[0]), ['video']) && times(r.whole.at(-1), 'video') === 1, short(r));
} catch (e) {
  check('Suite sans erreur', false, String(e?.stack ?? e));
} finally {
  await teardown(ctx);
}
const ko = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - ko} réussis, ${ko} en échec`);
process.exit(ko ? 1 : 0);
