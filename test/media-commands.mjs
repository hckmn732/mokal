// Short spoken commands about the page's video, without the brain (lib/instant.js):
//   node test/media-commands.mjs
// From the old Live's gestures (Dec 22 2026, removed Dec 30 2026): same rules, now shared by the
// microphone button and Live, as recognized sentences instead of a voice model's tool.
// Dedicated profile, local page. "To the brain": the command gives up, the request takes over.
//  Q3. One video: play, pause, mute, unmute act on it. Already in that state: said as is.
//  Q4. Two videos, none playing, play: doubt. Neither starts; to the brain.
//  Q5. Two videos, one playing, pause: that one is paused.
//  Q6. No video, pause: to the brain.
//  Q7. Chrome refuses the play (sound without a click in the page): to the brain.
//  Q8. Guide mode: scrolling stays direct; a video command goes to the brain (Guide never acts).
//  Q10. Tab out of the Mokal group: refused, the video does not start.
//  Q11. Page held back (password field shown): to the brain, whose usual question comes first.
//  Q15. The only video is in a frame of the page: play then pause act on it.

import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';

const J = JSON.stringify;
const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 900)}`}`);
}
async function waitFor(fn, ms = 8000, every = 40) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(every);
  }
}

const dir = buildTestExtension({ name: 'media-commands' });
const ctx = await setup({ name: 'media-commands', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T('await t.useDrive(); return true;');
  const page = await tab(b, server.url('/pages/media.html?v=1&g=1'));
  await sleep(700);
  const A = await T("return t.tabByUrl('media.html');");
  await b.send('Target.activateTarget', { targetId: page.targetId });
  const inPage = (expr) => T(`return t.page(${A.id}, ${J(expr)});`);
  const go = async (query) => {
    await T(`await chrome.tabs.update(${A.id}, { url: ${J(server.url(`/pages/media.html?${query}`))} }); return true;`);
    await waitFor(async () => (await inPage('location.search + document.readyState')) === `?${query}complete`, 5000);
    await sleep(250);
  };
  const vids = () => inPage('[...document.querySelectorAll("video")].map((v) => ({ playing: !v.paused, muted: v.muted }))');
  const say = (words) => T(`const c = t.instant.match(${J(words)});
    const held = async (tab) => !(await t.tasks.pageHeld(tab.id, new URL(tab.url).origin).catch(() => null))?.ok;
    return { kind: c?.kind, ...(await t.instant.run(c, { windowId: ${A.windowId}, mode: t.tasks.getState().mode, held })) };`);
  const brain = (r) => r.toModel === true && !r.ok;

  // Q3.
  const p3 = [];
  for (const [words, want] of [['lance la vidéo', { playing: true, muted: true }], ['remets le son', { muted: false }], ['coupe le son', { muted: true }], ['mets la vidéo en pause', { playing: false }], ['pause', { playing: false }]]) {
    // Chrome pauses a video unmuted by script without a click: playing is only checked where asked.
    const r = await say(words);
    const [v] = await vids();
    p3.push({ words, ok: r.ok === true && Object.entries(want).every(([key, val]) => v[key] === val), r, v });
  }
  check('Q3. Une vidéo : lancer, remettre et couper le son, mettre en pause, déjà en pause', p3.every((x) => x.ok) && /déjà/i.test(p3[4].r.message ?? ''), p3.filter((x) => !x.ok).concat(p3[4]));

  // Q4, Q5.
  await go('v=2&g=4');
  let r = await say('lance la vidéo');
  let vs = await vids();
  check('Q4. Deux vidéos à l\'arrêt : aucune ne démarre, au cerveau de choisir', brain(r) && vs.every((v) => !v.playing), { r, vs });
  await inPage('document.getElementById("v1").play().then(() => 1)');
  await sleep(200);
  r = await say('mets en pause');
  vs = await vids();
  check('Q5. Deux vidéos dont une joue : c\'est elle qui est mise en pause', r.ok === true && vs.every((v) => !v.playing), { r, vs });

  // Q6.
  await go('v=0&g=6');
  r = await say('mets la vidéo en pause');
  check('Q6. Aucune vidéo : au cerveau', brain(r), r);

  // Q7. A page never clicked: Chrome refuses sound.
  await go('v=1&sound=1&g=7');
  r = await say('lance la vidéo');
  vs = await vids();
  check('Q7. Lecture refusée par Chrome : au cerveau', brain(r) && !vs[0]?.playing, { r, vs });

  // Q8.
  await go('v=1&g=8');
  await T("await t.tasks.setMode('guide'); return true;");
  const g1 = await say('descends');
  const y8 = await inPage('Math.round(scrollY)');
  const g2 = await say('lance la vidéo');
  vs = await vids();
  check('Q8. Guide : le défilement reste direct ; la vidéo va au cerveau et n\'est pas lancée', g1.ok === true && y8 > 100 && brain(g2) && !vs[0]?.playing, { g1, y8, g2, vs });
  await T('await t.useDrive(); return true;');

  // Q15.
  await go('v=0&frame=1&g=15');
  await sleep(400);
  const frameVid = () => inPage('(() => { const v = document.getElementById("f").contentDocument.querySelector("video"); return !v.paused; })()');
  const f1 = await say('lance la vidéo');
  const on15 = await frameVid();
  const f2 = await say('pause');
  const off15 = await frameVid();
  check('Q15. Vidéo dans un cadre : lancée puis mise en pause', f1.ok === true && on15 === true && f2.ok === true && off15 === false, { f1, on15, f2, off15 });

  // Q11.
  await go('v=1&secret=1&g=11');
  await sleep(200);
  r = await say('lance la vidéo');
  vs = await vids();
  check('Q11. Page retenue (mot de passe affiché) : au cerveau, la vidéo n\'est pas lancée', brain(r) && !vs[0]?.playing, { r, vs });

  // Q10.
  await go('v=1&g=10');
  await T("await t.settings.setSettings({ portee: 'groupe' }); return true;");
  await sleep(300);
  const inS = await T(`return t.scope.inScope(${A.id});`);
  r = await say('lance la vidéo');
  vs = await vids();
  check('Q10. Onglet hors du groupe Mokal : refusé, la vidéo n\'est pas lancée', inS === false && r.code === 'out_of_scope' && !vs[0]?.playing, { inS, r, vs });
} catch (e) {
  check('Suite sans erreur', false, String(e?.stack ?? e));
} finally {
  await teardown(ctx);
}
const ko = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - ko} réussis, ${ko} en échec`);
process.exit(ko ? 1 : 0);
