// Phase 23: videos and controls that only appear on hover.
// Local page test/pages/video.html (synthesized sound generated in the page), local
// brain with scripted answers ("mokal-script"), Chrome with the strict autoplay
// rule (sound is refused without a click by the person).
//   node test/video.mjs

import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { openDiscussion } from './discussion.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { execFileSync } from 'node:child_process';

// The person's real mouse cursor (Windows only; null elsewhere), already scaled like CSS pixels.
// Scenarios 3 and 13 failed on Dec 20 whenever it lay over player B in the test window: Chrome
// hovers what is under the real cursor, even a still one.
function realCursor() {
  if (process.platform !== 'win32') return null;
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-Command', 'Add-Type -AssemblyName System.Windows.Forms; $p=[System.Windows.Forms.Cursor]::Position; "$($p.X) $($p.Y)"'], { encoding: 'utf8', timeout: 5000 });
    const [x, y] = out.trim().split(/\s+/).map(Number);
    return { x, y };
  } catch { return null; }
}

const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond, detail });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 900)}`}`);
}
const J = JSON.stringify;
async function waitFor(fn, ms = 10000, every = 100) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(every);
  }
}

const dir = buildTestExtension({ name: 'video' });
const ctx = await setup({ name: 'video', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`, '--autoplay-policy=document-user-activation-required'] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T('return t.autoAllowSensitive(true);');
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings());
    return t.settings.giveConsent(rec.origin, rec.whatId);`);

  // The person's real cursor, even still, makes Chrome hover what lies under it (Dec 20: cursor
  // over player B, scenarios 3 and 13 failed). If it is inside the test window, the window is
  // moved to the right of it before the page is opened.
  {
    const c = realCursor();
    const first = (await b.send('Target.getTargets')).targetInfos.find((x) => x.type === 'page');
    if (c && first) {
      const { windowId, bounds } = await b.send('Browser.getWindowForTarget', { targetId: first.targetId });
      const { x, y } = c;
      if (x >= bounds.left && x <= bounds.left + bounds.width && y >= bounds.top && y <= bounds.top + bounds.height) {
        await b.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal', left: Math.round(x) + 40, top: bounds.top } });
        await sleep(300);
      }
    }
  }
  const pageT = await tab(b, server.url('/pages/video.html'));
  await sleep(1200);
  const { windowId, id: tabId } = await T("return t.tabByUrl('video.html');");
  await openDiscussion(b, ctx.id, windowId, pageT.targetId);
  const page = (expr) => T(`return t.page(${tabId}, ${J(expr)});`);
  const vid = (id) => page(`(() => { const v = document.getElementById('${id}'); return { paused: v.paused, muted: v.muted, t: v.currentTime, d: v.duration }; })()`);
  const read = () => T(`const p = await t.pin('video.html'); await t.observation.observe(p, { force: true }); const lo = t.observation.getLastObservation(); return { items: lo.obs.items, payload: lo.payload };`);
  const itemOf = (rd, name) => rd.items.find((i) => i.name === name);
  const pinned = "await t.pin('video.html')";
  const media = (n, op, arg = null) => T(`return t.act.media(${pinned}, ${n}, ${J(op)}, ${J(arg)}, 'drive');`);
  const task = () => T('return t.tasks.getState().task;');
  let k = 0;
  async function runTask(replies, mode = 'drive') {
    await T(`await t.tasks.setMode(${J(mode)}); return true;`);
    scripted.replies = [...replies];
    const n0 = scripted.requests.length;
    const id = `p23-${++k}`;
    const s = await T(`return t.tasks.startTask({ id: ${J(id)}, request: 'essai phase 23', windowId: ${windowId} });`);
    const x = await waitFor(async () => { const y = await task(); return y?.id === id && !['en_cours', 'en_pause'].includes(y.status) && y; }, 30000);
    return { s, x, reqs: scripted.requests.slice(n0), lines: (x?.steps ?? []).filter((st) => st.kind === 'line').map((st) => ({ line: st.line, ...st.result })) };
  }

  // Chrome's mouse placed out of the way: the real pointer must not hover B.
  const ps = await b.attach(pageT.targetId);
  const mouseAway = () => waitFor(async () => {
    await ps.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700 + Math.round(Math.random() * 20), y: 20, button: 'none' });
    await sleep(150);
    return page("!document.querySelector('#pb').matches(':hover') && !document.querySelector('#pa').matches(':hover')");
  }, 5000, 200);
  await mouseAway();
  await sleep(300);

  // 1 to 4. Page reading.
  let rd = await read();
  const A = itemOf(rd, 'Vidéo A');
  const B = itemOf(rd, 'Vidéo B');
  const C = itemOf(rd, 'Vidéo C');
  check('1. La lecture liste les trois vidéos, rôle « vidéo », avec leur état vrai',
    [A, B, C].every((v) => v?.role === 'vidéo' && v.lecture === false && v.duree === 6)
      && A.muet === true && B.muet === false && /#\d+ vidéo « Vidéo B » en pause · 0:00 \/ 0:06 · son\b/.test(rd.payload), { A, B, C, extrait: rd.payload?.match(/.*Vidéo B.*/)?.[0] });
  const names = rd.items.map((i) => i.name);
  check('2. Lecteur A : boutons cachés hors de la liste, la vidéo porte « commandes au survol (3) »',
    !names.includes('Lecture') && !names.includes('Plein écran') && A?.auSurvol === 3 && /commandes au survol \(3\)/.test(rd.payload), { names, A });
  const mouseIn = async () => { const c = realCursor(); if (!c) return null; const w = await page('({ x: screenX, y: screenY, w: outerWidth, h: outerHeight, dpr: devicePixelRatio })'); const x = c.x, y = c.y; return { dansFenetre: x >= w.x && x <= w.x + w.w && y >= w.y && y <= w.y + w.h, curseur: c, fenetre: w }; };
  check('3. Lecteur B : la vidéo porte « commandes au survol (2) »', B?.auSurvol === 2 && !names.includes('Lecture B'), { vraieSouris: await mouseIn(), B, names, hov: await page("[...document.querySelectorAll('#pb .controls')].map((c) => [getComputedStyle(c).opacity, document.querySelector('#pb').matches(':hover')])") });
  check('4. Le bouton transparent hors lecteur n\'est pas listé, aucune indice sur la vidéo nue',
    !names.includes('Supprimer le compte') && !C?.auSurvol && names.includes('Bouton ordinaire'), { names, C });

  // 5. hover on A in a task: the re-read page goes to the model.
  let run = await runTask([`hover #${A.n}`, 'done']);
  const hov = run.lines.find((l) => l.line.startsWith('hover'));
  const sent = run.reqs[1]?.lastText ?? '';
  check('5. hover (Background) : « 3 commandes sont apparues », la page relue les liste et part au modèle',
    hov?.ok && hov.apparues === 3 && /3 commandes sont apparues/.test(hov.message) && /« Lecture »/.test(sent) && /« Plein écran »/.test(sent),
    { hov, sent: sent.slice(0, 400), reqs: run.reqs.length, status: run.x?.status });

  // 6. Click on "Lecture", which appeared on hover: A really plays.
  rd = await read();
  const play = itemOf(rd, 'Lecture');
  const clicked = play ? await T(`return t.act.click(${pinned}, ${play.n}, 'drive');`) : null;
  await sleep(500);
  const va = await vid('va');
  check('6. Clic sur « Lecture » apparu au survol : A joue (état relu dans la page)', clicked?.ok && va.paused === false, { play, clicked, va });
  await page("document.getElementById('va').pause()");

  // 7 to 11. media on B. Drive's real mouse left A's controls shown: moved away first, so
  // the reading lists the whole page again.
  await mouseAway();
  await sleep(300);
  rd = await read();
  const nB = itemOf(rd, 'Vidéo B').n;
  let r = await media(nB, 'play');
  let vb = await vid('vb');
  // Drive (the only acting mode since Dec 20 2026) acts with a real gesture: Chrome's
  // autoplay rule does not hold the sound back.
  check('7. media play avec le son, en Drive : B joue avec le son, état relu et dit',
    r?.ok && vb.paused === false && !vb.muted && /en lecture/.test(r.message), { r, vb });
  await page("document.getElementById('vb').pause()");
  const m1 = await media(nB, 'mute');
  r = await media(nB, 'play');
  vb = await vid('vb');
  check('8. media mute puis play : B joue, son coupé, état relu', m1?.ok && r?.ok && vb.paused === false && vb.muted && /en lecture · 0:0\d \/ 0:06 · son coupé/.test(r.message), { m1, r, vb });
  r = await media(nB, 'pause');
  vb = await vid('vb');
  check('9. media pause : B en pause, dit', r?.ok && vb.paused && /en pause/.test(r.message), { r, vb });
  r = await media(nB, 'seek', 3);
  vb = await vid('vb');
  check('10. media seek 3 : position ≈ 0:03, dite', r?.ok && Math.abs(vb.t - 3) < 1 && /0:03 \/ 0:06/.test(r.message), { r, vb });
  // The ordinary button sits below the fold: brought on screen, then read.
  await page('window.scrollTo(0, document.body.scrollHeight)');
  await sleep(200);
  const nOrd = itemOf(await read(), 'Bouton ordinaire').n;
  await page('window.scrollTo(0, 0)');
  r = await media(nOrd, 'play');
  check('11. media sur un bouton : refusé, dit pourquoi', r?.ok === false && r.code === 'not_a_media' && /ni une vidéo ni un son/.test(r.message), r);

  // 12. Guide: media refused, hover allowed.
  rd = await read();
  run = await runTask([`media #${itemOf(rd, 'Vidéo C').n} play`, `hover #${itemOf(rd, 'Vidéo A').n}`, 'done'], 'guide');
  const gm = run.lines.find((l) => l.line.startsWith('media'));
  const gh = run.lines.find((l) => l.line.startsWith('hover'));
  const vc0 = await vid('vc');
  check('12. Guide : media refusé (Guide n\'agit pas), hover permis', gm?.ok === false && gm.code === 'mode_no_action' && vc0.paused && gh?.ok, { gm, gh, vc0 });
  await T("await t.useDrive(); return true;");

  // 13. Drive: real mouse on B (pure CSS :hover).
  await mouseAway();
  await sleep(300);
  rd = await read();
  const before = itemOf(rd, 'Lecture B');
  const hd = await T(`const p = ${pinned}; const r = await t.act.hover(p, ${itemOf(rd, 'Vidéo B').n}, 'drive'); return r;`);
  const hoverNow = await page("[...document.querySelectorAll(':hover')].map((e) => e.id || e.tagName).join('>')");
  const rd2 = await read();
  await T(`await t.endDrive(${tabId}); return true;`);
  check('13. Drive : hover sur B, ses commandes en CSS pur apparaissent dans la page relue',
    !before && hd?.ok && hd.apparues === 2 && !!itemOf(rd2, 'Lecture B') && !!itemOf(rd2, 'Son B'), { vraieSouris: await mouseIn(), before: !!before, hd, hoverNow, after: rd2.items.map((i) => i.name) });

  // 14. After a real click by the person in the page, sound is allowed.
  for (const type of ['mousePressed', 'mouseReleased']) await ps.send('Input.dispatchMouseEvent', { type, x: 600, y: 30, button: 'left', clickCount: 1 });
  await sleep(200);
  rd = await read();
  r = await media(itemOf(rd, 'Vidéo C').n, 'play');
  const vc = await vid('vc');
  check('14. Après un vrai clic dans la page, media play avec le son : C joue, son', r?.ok && vc.paused === false && !vc.muted && /en lecture .* · son\b/.test(r.message), { r, vc });
  await page("document.querySelectorAll('video').forEach((v) => v.pause())");
} catch (e) {
  check('le banc a tourné sans erreur', false, String(e?.stack ?? e));
} finally {
  await teardown(ctx);
}
const ko = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - ko} réussis, ${ko} en échec`);
process.exit(ko ? 1 : 0);
