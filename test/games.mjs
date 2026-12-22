// Dec. 20 2026: playing games (timed gestures, local zone rule, film), on two local pages:
// test/pages/gestures.html (timed gestures) and test/pages/simon-buttons.html (film that also
// reads the page, repetition without effect).
// Frozen scenarios (written before the first run, not to be added to along the way):
//  G1. Grammar: press "ArrowRight" 800 holds 800 ms; a hold past 10 s is capped at 10 s;
//      hold X Y MS; drag X1 Y1 X2 Y2 MS; path with 2 to 32 points (one point is refused);
//      tap "k" [ms] "k" … with 8 keys at most (9 is refused).
//  G2. Drive: press "ArrowRight" 800: one keydown, then the keyup 700 to 1 300 ms later.
//  G3. Drive, after look: hold X Y 1200 presses at the point (3 px CSS at most) and releases
//      1 100 to 1 700 ms later.
//  G4. Drive: path through 4 points: a single press, moves passing within 6 px CSS of each
//      point in order, a single release.
//  G5. Drive: drag X1 Y1 X2 Y2 900: press to release in 800 to 1 400 ms.
//  G6. Drive: tap "ArrowRight" 300 "ArrowLeft": both keys in that order, 250 to 600 ms apart.
//  G7. A task stopped during press "ArrowRight" 8000: the key is released within 1.5 s of the stop.
//  R1. The same click without effect three turns in a row: the third result tells the brain
//      to change approach, in the message it receives.
//  R2. The same click that does take effect three turns in a row: no such warning.
//  D1. film after Start: the page's changes are listed by number (#N of the tiles), in the
//      page's order (1, 3, 0, 2), even though lit and unlit have almost the same luminance.
//  D2. A clock that changes every 100 ms during the film: one line for it at most, and the
//      four tiles are still listed in order.
//  D3. Still page: film says that nothing changed, with no page change line.
// Added on Dec. 20 2026 after the first real trials (Poki: the game runs in a frame of another
// origin), written before the fixes:
//  C1. Game in a frame of another origin: clickxy in the frame, then tap "ArrowUp" 200 "ArrowUp":
//      the frame receives the press and both keys, and the task ends without the takeover pause.
//  C2. Focus on the "Payer" button (confirmations on): tap "Enter" is refused like a press would
//      need a confirmation, and the form is not sent.
//  C3. (Replaced by C6 on the user's decision of Dec. 20 2026: press without an element now
//      takes every key, judged by the gate like tap.) press "Space" without an element: refused
//      with a reason that says how to write it, not as a line not understood.
// Added on Dec. 20 2026 after the 4th real trial, written before the fixes:
//  C5. The brain's line cut in two ("press" then "\"Space\"" on the next line): run as one line
//      press "Space", the key reaches the game; a lone "press" followed by another command
//      stays refused (pure part: the joiner).
//  C6. press "Space" 600 without an element, focus in the game's frame: the key reaches the frame
//      and the task ends; press "Enter" without an element, focus on "Payer" (confirmations on):
//      the form is not sent.
// Added on Dec. 20 2026 after the 5th real trial, written before the code:
//  C7. press "Space" without an element, focus in a frame with no name: the result says it went
//      to the frame ("cadre"), never "iframe ." with an empty name.
//  I1. Old images (2.4), pure: a conversation with 9 page images keeps the last 2, the others
//      become the placeholder text; with 8 nothing changes; texts are left as they were.
//  I2. Old images, in a task: 10 turns that each bring an image; no request carries more than 8
//      images, and the one after the 9th carries 2 again, with the placeholder.
//      (Dec 22 2026: the limit follows the size of the images, 12 in Standard, 30 in Thrifty, 50 in Ultra
//      thrifty; played here in Standard, with 14 images.)
//  Z1. Local rule (2.1): reflex zone X Y W H key "Space" for 8, on a runner in a frame of another
//      origin: Mokal jumps by itself when a block enters the zone; at least 3 blocks passed,
//      no crash, and the task ends with how many presses it made.
//  Z2. reflex zone … key "Enter" with the focus on "Payer" (confirmations on): refused before
//      starting, the form is not sent.
// Added on Dec. 20 2026 after the 6th real trial (rule fired too early, then waited 241 s on a
// finished game), from Fable's review, written before the code. L1 to L7 feed the zone decision
// with made-up images (lib/zone-rule.js); L8 and L9 run in the page.
//  L1. The screen moves 3 s, then stays still: the end "frozen" is reported about 2 s later,
//      with the moment the screen stopped.
//  L2. The screen is still from the start, then something crosses the zone: no "frozen" end,
//      one press.
//  L3. A block at 180 px/s, lead 300: the press comes when its front is 54 ± 6 px from the line.
//  L4. The same at 360 px/s: 108 ± 12 px (the same 300 ms before the line).
//  L5. Without lead: the press comes as the block enters the zone, as before.
//  L6. Two blocks 0.4 s apart, lead 300: two presses, the second also 54 ± 6 px from the line.
//  L7. The whole zone changes at once (day and night): no press, with or without lead.
//  L8. A runner that speeds up (300 to 500 px/s), in a frame: a wide zone without lead jumps too
//      early and crashes on the first block, and the rule ends "frozen" long before its 20 s,
//      saying how long after which press; the same zone with lead 150: every block passed.
//  L9. After a "frozen" end, no key reaches the game any more (with Z2: a key that would need a
//      confirmation is still refused before starting).
// Added on Dec. 20 2026 after the 7th real trial (lead did worse than no lead on a game whose
// ground has small scrolling pebbles), from Fable's second review, written before the code:
//  L10. A pebbled ground scrolling alone through the zone for 5 s, with lead: no press, and no
//       direction learned.
//  L11. The same ground with 4 blocks: exactly 4 presses, each lead before the line (± one image),
//       direction learned left/right.
//  L12. A low block (a third of the zone's height) on that ground: one press.
//  L13. Images arriving irregularly (4 to 30 per second), the last one served again every 100 ms
//       while none comes: the same press instants as without the repeats, never on a repeat.
//  L14. Pebbles for 3 s, then a block that is still in the zone 1.5 s after the pebbles began:
//       one press, none when it leaves.
//  L15. Two blocks 0.4 s apart on the pebbled ground: two presses.
//  L16. Something falling from the top, no ground: direction learned top to bottom, one press.
//  Real trials (Dec 21 2026: a bare "click" then about 150 lines, each shown "not executed").
//  Pure scenarios B1-B7, B13 in test/unit/bare-verbs.test.mjs. Here, through the task:
//  B6b. A bare "click": the refusal names the missing argument and shows "click #N".
//  B8. A bare "click" then 150 "clickxy 5 5": nothing runs on the page, at most 2 steps shown
//      after the failed line, and the next message to the brain gives the count, not 150 lines.
//  B9. Same run: the stream is closed before its end, and the next request's assistant
//      message is the brain's own text up to the cut, never empty.
//  B10. A bare "click" then 2 lines: the stream is read to its end (no cut).
//  B11. The cut turn has its output tokens in the log (above zero).
//  B12. The log keeps the brain's raw text (at most 2 KB) of a turn with a line not understood;
//      a turn without one has none.
//  B14. Each turn of the log gives the delay before the brain's first line.
//  H1. A turn written in the brain's own tool-call format, with a thinking block: the next
//      request's history holds the lines as read (no invoke tag) and the thinking block unchanged.
//  H2. A turn without that format: its history is the brain's own text, untouched.
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';
import { parseLine, LineJoiner } from '../extension/lib/lines.js';
import { trimOldImages } from '../extension/lib/images-trim.js';
import { createZone, zoneFrame, createFreeze, freezeFrame, ZONE_GW, ZONE_GH } from '../extension/lib/zone-rule.js';

// Confirmations on (C2 needs them); the other guardrails off, as the film suite.
const dir = buildTestExtension({ name: 'games', guards: { confirmations: true } });
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 900)}`}`); };
const J = JSON.stringify;
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(80); } }

// G1: pure, before any Chrome.
{
  const p = (l) => parseLine(l);
  const ok = p('press "ArrowRight" 800').holdMs === 800 && p('press #3 "Space" 20000').holdMs === 10000
    && J(p('hold 100 200 1500')) === J({ verb: 'hold', x: 100, y: 200, ms: 1500 })
    && p('drag 1 2 3 4 600').ms === 600 && p('drag 1 2 3 4').ms === undefined
    && p('path 10 10 50 10 50 50 10 50').points?.length === 4 && p('path 10 10').verb === 'invalide' && p('path 10 10 20').verb === 'invalide'
    && J(p('tap "ArrowRight" 120 "ArrowRight" 120 "Space"').steps) === J([{ key: 'ArrowRight' }, { wait: 120 }, { key: 'ArrowRight' }, { wait: 120 }, { key: 'Space' }])
    && p(`tap ${Array(9).fill('"a"').join(' ')}`).verb === 'invalide';
  check('G1. Grammaire des gestes à durée, des tracés et des séquences', ok, ['press "ArrowRight" 800', 'press #3 "Space" 20000', 'hold 100 200 1500', 'drag 1 2 3 4 600', 'path 10 10 50 10 50 50 10 50', 'tap "ArrowRight" 120 "ArrowRight" 120 "Space"'].map((l) => p(l)));
}

// L1 to L7: pure. A zone W px wide; the line (player side) on the left, blocks come from the
// right; one made-up luma grid every 16 ms, dark where a block covers the cell's centre.
{
  const W = 160;
  const grid = (blocks, t, dark = false) => {
    const g = new Uint8Array(ZONE_GW * ZONE_GH).fill(dark ? 40 : 220);
    for (let c = 0; c < ZONE_GW; c++) {
      const xc = ((c + 0.5) * W) / ZONE_GW;
      for (const bk of blocks) {
        const front = W - bk.v * (t - bk.t0);
        if (t >= bk.t0 && xc >= front && xc <= front + 15) for (let r = 4; r < ZONE_GH; r++) g[r * ZONE_GW + c] = 30;
      }
    }
    return g;
  };
  const play = (lead, blocks, ms = 3000, dark = () => false) => {
    const z = createZone({ lead });
    const fires = [];
    for (let t = 0; t <= ms; t += 16) {
      if (zoneFrame(z, grid(blocks, t, dark(t)), t)) fires.push({ t, fronts: blocks.map((bk) => Math.round(W - bk.v * (t - bk.t0))) });
    }
    return fires;
  };
  const f3 = play(300, [{ t0: 200, v: 0.18 }]);
  check('L3. 180 px/s, lead 300 : appui à 54 ± 6 px de la ligne', f3.length === 1 && Math.abs(f3[0].fronts[0] - 54) <= 6, f3);
  const f4 = play(300, [{ t0: 200, v: 0.36 }]);
  check('L4. 360 px/s, lead 300 : appui à 108 ± 12 px de la ligne', f4.length === 1 && Math.abs(f4[0].fronts[0] - 108) <= 12, f4);
  const f5 = play(null, [{ t0: 200, v: 0.18 }]);
  check('L5. Sans lead : appui à l\'entrée du bloc dans la zone', f5.length === 1 && f5[0].fronts[0] >= W - 20, f5); // unchanged 6 % threshold: about 3 cells in
  const f6 = play(300, [{ t0: 200, v: 0.18 }, { t0: 600, v: 0.18 }]);
  check('L6. Deux blocs à 0,4 s d\'écart, lead 300 : deux appuis, chacun à 54 ± 6 px', f6.length === 2 && Math.abs(f6[0].fronts[0] - 54) <= 6 && Math.abs(f6[1].fronts[1] - 54) <= 6, f6);
  const f7a = play(300, [], 3000, (t) => t >= 1000);
  const f7b = play(null, [], 3000, (t) => t >= 1000);
  check('L7. Toute la zone change d\'un coup (jour/nuit) : aucun appui, avec ou sans lead', f7a.length === 0 && f7b.length === 0, { f7a, f7b });
  // Freeze: a 24 × 16 grid of the whole image.
  const whole = (k) => Uint8Array.from({ length: 24 * 16 }, (_, i) => (i * 7 + k * 13) % 251);
  let fz = createFreeze();
  let end1 = null;
  for (let t = 0; t <= 8000 && !end1; t += 16) { const r = freezeFrame(fz, whole(t < 3000 ? t : 3000), t); if (r) end1 = { at: t, ...r }; }
  check('L1. L\'écran bouge 3 s puis se fige : fin « figé » vers 5 s, avec le moment où il s\'est figé', end1 && end1.at >= 4900 && end1.at <= 5300 && Math.abs(end1.frozenAt - 3000) <= 50, end1);
  fz = createFreeze();
  const z2 = createZone({ lead: 300 });
  let end2 = null;
  let fires2 = 0;
  for (let t = 0; t <= 6000; t += 16) {
    if (freezeFrame(fz, whole(0), t)) end2 = end2 ?? t;
    if (zoneFrame(z2, grid([{ t0: 3000, v: 0.18 }], t), t)) fires2++;
  }
  check('L2. Écran fixe dès le départ, puis un bloc : pas de fin « figé », un appui', end2 === null && fires2 === 1, { end2, fires2 });
}

// L10 to L16: pure, a pebbled ground (two-cell dark specks in the bottom rows, scrolling with the
// blocks) and images that may arrive irregularly, the last one served again every 100 ms.
{
  const W = 160;
  const scene = ({ blocks = [], pebbles = true, rows = [4, ZONE_GH], fall = null }) => (t) => {
    const g = new Uint8Array(ZONE_GW * ZONE_GH).fill(220);
    for (let c = 0; c < ZONE_GW; c++) {
      const xc = ((c + 0.5) * W) / ZONE_GW;
      if (pebbles && ((Math.floor(xc + 0.18 * t) % 37) + 37) % 37 < 5) { g[14 * ZONE_GW + c] = 90; g[15 * ZONE_GW + c] = 90; }
      for (const bk of blocks) {
        const front = W - bk.v * (t - bk.t0);
        if (t >= bk.t0 && xc >= front && xc <= front + 15) for (let r = rows[0]; r < rows[1]; r++) g[r * ZONE_GW + c] = 30;
      }
      if (fall && t >= fall.t0 && c >= 12 && c < 20) {
        const bottom = (fall.v * (t - fall.t0) * ZONE_GH) / 40; // rows, zone 40 px high
        for (let r = 0; r < ZONE_GH; r++) if (r < bottom && r >= bottom - 4) g[r * ZONE_GW + c] = 30;
      }
    }
    return g;
  };
  // Images every 16 ms by default; times: a list of image instants (irregular), re-served every 100 ms.
  const run = (lead, see, ms, times = null, reserve = false) => {
    const z = createZone({ lead });
    const fires = [];
    const at = times ?? Array.from({ length: Math.floor(ms / 16) + 1 }, (_, i) => i * 16);
    let prev = null;
    for (const ft of at) {
      if (reserve && prev !== null) for (let r = prev + 100; r < ft; r += 100) if (zoneFrame(z, see(prev), r, prev)) fires.push({ t: r, frame: prev, repeat: true });
      if (zoneFrame(z, see(ft), ft, ft)) fires.push({ t: ft, frame: ft, repeat: false });
      prev = ft;
    }
    return { fires, z };
  };
  const dists = (fires, blocks) => fires.map((f) => Math.min(...blocks.map((bk) => Math.abs(W - bk.v * (f.frame - bk.t0) - 54))));
  let o = run(300, scene({}), 5000);
  check('L10. Sol à cailloux seul, 5 s, avec lead : aucun appui, aucun sens appris', o.fires.length === 0 && !o.z.axis, { fires: o.fires, axis: o.z.axis });
  const four = [200, 1400, 2600, 3800].map((t0) => ({ t0, v: 0.18 }));
  o = run(300, scene({ blocks: four }), 5000);
  check('L11. Même sol, 4 blocs : exactement 4 appuis, chacun à 54 ± 8 px, sens gauche/droite', o.fires.length === 4 && dists(o.fires, four).every((d) => d <= 8) && o.z.axis === 'x', { fires: o.fires, d: dists(o.fires, four), axis: o.z.axis });
  o = run(300, scene({ blocks: [{ t0: 200, v: 0.18 }], rows: [11, ZONE_GH] }), 2000);
  check('L12. Bloc bas (un tiers de la hauteur) sur ce sol : un appui', o.fires.length === 1, o.fires);
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const times = [0];
  while (times.at(-1) < 3000) times.push(times.at(-1) + Math.round(33 + rnd() * 217)); // 4 to 30 images per second
  const one = [{ t0: 200, v: 0.18 }, { t0: 1600, v: 0.18 }];
  const plain = run(300, scene({ blocks: one }), 3000, times, false);
  const rep2 = run(300, scene({ blocks: one }), 3000, times, true);
  check('L13. Images irrégulières, la dernière re-servie toutes les 100 ms : mêmes appuis, jamais sur une image répétée',
    plain.fires.length === 2 && J(plain.fires.map((f) => f.frame)) === J(rep2.fires.map((f) => f.frame)) && rep2.fires.every((f) => !f.repeat), { plain: plain.fires, rep2: rep2.fires });
  o = run(300, scene({ blocks: [{ t0: 3000, v: 0.12 }] }), 6000);
  check('L14. Cailloux 3 s puis un bloc lent encore là 1,5 s plus tard : un appui, aucun à sa sortie', o.fires.length === 1, o.fires);
  const two = [{ t0: 200, v: 0.18 }, { t0: 600, v: 0.18 }];
  o = run(300, scene({ blocks: two }), 3000);
  check('L15. Deux blocs à 0,4 s d\'écart sur le sol à cailloux : deux appuis', o.fires.length === 2, { fires: o.fires, d: dists(o.fires, two) });
  o = run(300, scene({ pebbles: false, fall: { t0: 200, v: 0.1 } }), 1500);
  check('L16. Un objet qui tombe, sans sol : sens haut → bas appris, un appui', o.fires.length === 1 && o.z.axis === 'y', { fires: o.fires, axis: o.z.axis, sign: o.z.sign });
}

// I1: pure.
{
  const img = (k) => ({ image: { mediaType: 'image/jpeg', data: `d${k}` } });
  const mk = (n) => Array.from({ length: n }, (_, k) => ({ role: 'user', parts: [{ text: `r${k}` }, img(k)] }));
  const nine = mk(9);
  const changed = trimOldImages(nine, { max: 8, keep: 2, placeholder: '(image)' });
  const kept = nine.flatMap((m) => m.parts).filter((p) => p.image).map((p) => p.image.data);
  const holders = nine.flatMap((m) => m.parts).filter((p) => p.text === '(image)').length;
  const texts = nine.map((m) => m.parts[0].text).join(',');
  const eight = mk(8);
  const same = trimOldImages(eight, { max: 8, keep: 2, placeholder: '(image)' });
  check('I1. Images anciennes : 9 → les 2 dernières gardées, les autres en mention ; 8 → rien ne change',
    changed === true && J(kept) === J(['d7', 'd8']) && holders === 7 && texts === 'r0,r1,r2,r3,r4,r5,r6,r7,r8' && same === false && eight.flatMap((m) => m.parts).filter((p) => p.image).length === 8,
    { changed, kept, holders, same });
}

const ctx = await setup({ name: 'games', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', image: 'standard', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)}); await t.tasks.setMode('drive'); return true;`);
  const task = () => T('return t.tasks.getState().task;');
  let k = 0;
  const lines = (x) => (x?.steps ?? []).filter((s) => s.kind === 'line').map((s) => ({ line: s.line, ok: s.result?.ok, code: s.result?.code, msg: s.result?.message }));
  const open = async (file) => {
    const pt = await tab(b, server.url(`/pages/${file}`));
    await sleep(800);
    const tb = await T(`return t.tabByUrl(${J(file)});`);
    await b.send('Target.activateTarget', { targetId: pt.targetId });
    const page = (expr) => T(`return (await chrome.scripting.executeScript({ target: { tabId: ${tb.id} }, world: 'MAIN', func: () => ${expr} }))[0].result;`);
    const start = async (replies) => {
      scripted.replies = [...replies];
      scripted.requests = [];
      const id = `g2p-${++k}`;
      await T(`return t.tasks.startTask({ id: ${J(id)}, request: 'joue', windowId: ${tb.windowId}, tabId: ${tb.id} });`);
      return id;
    };
    const end = (id, ms = 30000) => waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, ms);
    const run = async (replies, ms) => end(await start(replies), ms);
    const front = () => b.send('Target.activateTarget', { targetId: pt.targetId });
    return { tb, page, start, end, run, front };
  };

  // --- G2 to G7: timed gestures -------------------------------------------------
  const G = await open('gestures.html');
  await G.page('(document.getElementById("champ").focus(), true)');
  await G.page('(window.log = [], true)');
  let x = await G.run(['press "ArrowRight" 800\ndone\n']);
  let log = await G.page('window.log');
  let downs = log.filter((e) => e.type === 'keydown' && e.key === 'ArrowRight' && !e.repeat);
  let ups = log.filter((e) => e.type === 'keyup' && e.key === 'ArrowRight');
  let held = ups[0] && downs[0] ? ups[0].at - downs[0].at : -1;
  check('G2. press "ArrowRight" 800 : une frappe tenue de 700 à 1 300 ms', downs.length === 1 && ups.length === 1 && held >= 700 && held <= 1300, { held, log: log.slice(0, 6), ls: lines(x) });

  // Image coordinates for page coordinates: the bench takes a look first, then converts.
  const toImg = async () => {
    const sp = await T('return t.vision.getImageSpace();');
    const vw = await G.page('innerWidth');
    const q = sp.w / vw;
    return (px, py) => [Math.round(px * q), Math.round(py * q)];
  };
  const pad = await G.page('window.padRect()');
  const near = (e, px, py, d) => Math.hypot(e.x - px, e.y - py) <= d;

  await G.page('(window.log = [], true)');
  const hx = pad.l + 200; const hy = pad.t + 150;
  // A first task only looks: the image space is then known for the gestures.
  await G.run(['look\n', 'done\n']);
  const img = await toImg();
  await G.page('(window.log = [], true)');
  x = await G.run(['look\n', `hold ${img(hx, hy).join(' ')} 1200\nlook\n`, 'done\n']);
  let id;
  log = await G.page('window.log');
  let pd = log.filter((e) => e.type === 'pointerdown');
  let pu = log.filter((e) => e.type === 'pointerup');
  held = pu[0] && pd[0] ? pu[0].at - pd[0].at : -1;
  check('G3. hold X Y 1200 : appui au bon point, relâché 1 100 à 1 700 ms plus tard', pd.length === 1 && pu.length === 1 && near(pd[0], hx, hy, 3) && held >= 1100 && held <= 1700, { held, pd, pu, ls: lines(x) });

  await G.page('(window.log = [], true)');
  const pts = [[pad.l + 100, pad.t + 100], [pad.l + 400, pad.t + 100], [pad.l + 400, pad.t + 300], [pad.l + 100, pad.t + 300]];
  x = await G.run([`look\n`, `path ${pts.map(([a, c]) => img(a, c).join(' ')).join(' ')}\nlook\n`, 'done\n']);
  log = await G.page('window.log');
  pd = log.filter((e) => e.type === 'pointerdown');
  pu = log.filter((e) => e.type === 'pointerup');
  const moves = log.filter((e) => e.type !== 'keydown' && e.type !== 'keyup');
  let idx = 0;
  for (const [px, py] of pts) { const j = moves.findIndex((e, i) => i >= idx && near(e, px, py, 6)); if (j < 0) { idx = -1; break; } idx = j; }
  check('G4. path par 4 points : un seul appui, les 4 points dans l\'ordre, un seul relâché', pd.length === 1 && pu.length === 1 && idx >= 0, { pd: pd.length, pu: pu.length, idx, n: moves.length, ls: lines(x) });

  await G.page('(window.log = [], true)');
  x = await G.run([`look\n`, `drag ${img(pad.l + 50, pad.t + 50).join(' ')} ${img(pad.l + 500, pad.t + 350).join(' ')} 900\nlook\n`, 'done\n']);
  log = await G.page('window.log');
  pd = log.filter((e) => e.type === 'pointerdown');
  pu = log.filter((e) => e.type === 'pointerup');
  held = pu[0] && pd[0] ? pu[0].at - pd[0].at : -1;
  check('G5. drag … 900 : de l\'appui au relâché en 800 à 1 400 ms', pd.length === 1 && pu.length === 1 && held >= 800 && held <= 1400, { held, ls: lines(x) });

  await G.page('(document.getElementById("champ").focus(), window.log = [], true)');
  x = await G.run(['tap "ArrowRight" 300 "ArrowLeft"\ndone\n']);
  log = await G.page('window.log');
  downs = log.filter((e) => e.type === 'keydown');
  const gap = downs[1] && downs[0] ? downs[1].at - downs[0].at : -1;
  check('G6. tap "ArrowRight" 300 "ArrowLeft" : les deux touches dans l\'ordre, 250 à 600 ms d\'écart', downs.length === 2 && downs[0].key === 'ArrowRight' && downs[1].key === 'ArrowLeft' && gap >= 250 && gap <= 600, { gap, downs, ls: lines(x) });

  await G.page('(document.getElementById("champ").focus(), window.log = [], true)');
  id = await G.start(['press "ArrowRight" 8000\ndone\n']);
  await waitFor(() => G.page('window.log.some((e) => e.type === "keydown")'), 5000);
  await sleep(1000);
  const stopAt = await G.page('performance.now()');
  await T('await t.tasks.stopTask(); return true;');
  await waitFor(() => G.page('window.log.some((e) => e.type === "keyup")'), 3000);
  log = await G.page('window.log');
  const up = log.find((e) => e.type === 'keyup');
  check('G7. Tâche arrêtée pendant une touche tenue 8 s : touche relâchée moins de 1,5 s après l\'arrêt', !!up && up.at - stopAt <= 1500, { delay: up ? up.at - stopAt : null, log: log.slice(0, 4) });
  await G.end(id, 5000);

  // --- R1, R2: repetition without effect -----------------------------------------
  const S = await open('simon-buttons.html');
  await T(`await t.observation.observe(await t.pin('simon-buttons.html'), { force: true }); return 1;`);
  const caseA = await T("return t.nOf('Case A');");
  // Case A already has the focus: its click changes nothing at all (the focus would be an effect).
  await S.page('(document.getElementById("t0").focus(), true)');
  x = await S.run([`click #${caseA}\n`, `click #${caseA}\n`, `click #${caseA}\n`, 'done\n']);
  const third = J(scripted.requests[3]?.body ?? '');
  const warnRe = /trois fois|three times/i;
  check('R1. Trois fois le même clic sans effet : le cerveau est prié de changer d\'approche', warnRe.test(third) && !warnRe.test(J(scripted.requests[2]?.body ?? '')), { ls: lines(x), third: third.slice(-600) });

  const tick = await T("return t.nOf('Horloge');");
  await T(`await t.tasks.resetThread(${S.tb.id}); return true;`); // R1's warning is not in R2's history
  x = await S.run([`click #${tick}\n`, `click #${tick}\n`, `click #${tick}\n`, 'done\n']);
  check('R2. Trois fois un clic qui agit : aucun avertissement', x?.status === 'terminee' && !scripted.requests.some((q) => warnRe.test(J(q.body ?? ''))), lines(x));

  // --- D1 to D3: film that also reads the page -------------------------------------
  await S.page('location.reload()');
  await sleep(1200);
  await T(`await t.observation.observe(await t.pin('simon-buttons.html'), { force: true }); return 1;`);
  const nums = await T("return ['Case A', 'Case B', 'Case C', 'Case D'].map((n) => t.nOf(n));");
  const startN = await T("return t.nOf('Démarrer');");
  const order = (msg) => [...String(msg ?? '').matchAll(/#(\d+)/g)].map((m) => nums.indexOf(Number(m[1]))).filter((i) => i >= 0)
    .filter((i, j, a) => j === 0 || a[j - 1] !== i); // a tile that lights then goes off is one step
  x = await S.run(['look\n', `click #${startN}\nfilm 4\n`, 'done\n']);
  let film = lines(x).find((l) => l.line.startsWith('film'));
  let played = await S.page('window.played');
  check('D1. Le film liste les cases par numéro, dans l\'ordre de la page (1, 3, 0, 2)', film?.ok && J(played) === '[1,3,0,2]' && J(order(film.msg)) === J(played), { order: order(film?.msg), played, msg: film?.msg?.slice(0, 900) });

  x = await S.run([`click #${tick}\nclick #${startN}\nfilm 4\n`, 'done\n']);
  film = lines(x).find((l) => l.line.startsWith('film'));
  played = await S.page('window.played');
  const clockN = await T("return t.nOf('Horloge');"); // unchanged numbering, for the record
  const domLines = String(film?.msg ?? '').split('\n').filter((l) => /#\d+|\(\d+, \d+\)/.test(l) && !/s'allume|s'éteint|lights up|goes off/.test(l));
  const clockLines = domLines.filter((l) => !nums.some((n) => l.includes(`#${n} `) || l.endsWith(`#${n}`)));
  check('D2. Une horloge qui change toutes les 100 ms : une ligne au plus, et les quatre cases restent dans l\'ordre', film?.ok && clockLines.length <= 1 && J(order(film.msg)) === J(played), { clockLines, order: order(film?.msg), played, clockN, msg: film?.msg?.slice(0, 900) });
  // C4 (real trial, Dec 20: "undefined×undefined film" in the log; written after the fix): the
  // film's contact sheet has its size in the task log, and its image tokens are counted.
  const jr = await T('return t.journal(t.tasks.getState().task);');
  const sheetLine = String(jr).split('\n').find((l) => /planche du film/.test(l));
  check('C4. Journal : la planche du film a sa taille, sans « undefined »', !!sheetLine && /^\s+\d+×\d+ planche du film/.test(sheetLine) && !/undefined|NaN/.test(String(jr)), { sheetLine, jr: String(jr).slice(0, 900) });

  await S.page('location.reload()');
  await sleep(1200);
  x = await S.run(['film 1\n', 'done\n']);
  film = lines(x).find((l) => l.line.startsWith('film'));
  check('D3. Page immobile : rien n\'a changé, sans ligne de changement de la page', film?.ok && /Rien n'a changé|Nothing changed/.test(film.msg ?? '') && !/#\d+/.test(film.msg ?? ''), film);

  // --- C1 to C3: after the real trials -------------------------------------------
  const H = await open('game-host.html');
  await sleep(500);
  await H.run(['look\n', 'done\n']);
  const sp = await T('return t.vision.getImageSpace();');
  const q = sp.w / (await H.page('innerWidth'));
  const gr = await H.page('window.gameRect()');
  const gx = Math.round((gr.l + gr.w / 2) * q);
  const gy = Math.round((gr.t + gr.h / 2) * q);
  await H.page('(window.frameLog = [], true)');
  id = await H.start(['look\n', `clickxy ${gx} ${gy}\ntap "ArrowUp" 200 "ArrowUp"\nlook\n`, 'done\n']);
  x = await H.end(id, 20000);
  const paused = !x ? await task() : null;
  if (!x) { await T('await t.tasks.stopTask(); return true;'); await H.end(id, 5000); }
  const fl = await H.page('window.frameLog');
  const presses = fl.filter((e) => e.type === 'pointerdown' && e.trusted);
  const upKeys = fl.filter((e) => e.type === 'keydown' && e.key === 'ArrowUp' && e.trusted);
  check('C1. Jeu dans un cadre d\'une autre origine : appui et touches reçus, tâche finie sans pause « repris la main »', x?.status === 'terminee' && presses.length === 1 && upKeys.length === 2,
    { status: x?.status ?? paused?.status, pause: paused?.pause ?? paused?.hold ?? null, fl, ls: lines(x ?? paused) });

  await H.page('(document.getElementById("payer").focus(), window.paid = false, true)');
  x = await H.run(['tap "Enter"\ndone\n', 'done\n']);
  const tapStep = lines(x).find((l) => l.line.startsWith('tap'));
  check('C2. tap "Enter" sur « Payer » (confirmations actives) : refusé, rien n\'est envoyé', tapStep?.ok === false && tapStep.code === 'tap_needs_confirmation' && (await H.page('window.paid')) === false, { tapStep, paid: await H.page('window.paid') });

  // C5: pure part, then in the page.
  const lj = new LineJoiner();
  const joined = [...lj.push(['press']), ...lj.push(['"Space"', 'press']), ...lj.push(['look']), ...lj.end()];
  await H.page('(window.frameLog = [], true)');
  x = await H.run(['look\n', `clickxy ${gx} ${gy}\npress\n"Space"\nlook\n`, 'done\n']);
  let fl5 = await H.page('window.frameLog');
  const st5 = lines(x).filter((l) => /^press|^"Space"/.test(l.line));
  check('C5. Ligne coupée « press » / « "Space" » : jouée comme press "Space", la touche arrive au jeu',
    J(joined) === J(['press "Space"', 'press', 'look']) && st5.length === 1 && st5[0].line === 'press "Space"' && st5[0].ok && fl5.some((e) => e.type === 'keydown' && e.key === ' ' && e.trusted),
    { joined, st5, fl5, status: x?.status });

  // C6.
  await H.page('(window.frameLog = [], true)');
  x = await H.run(['look\n', `clickxy ${gx} ${gy}\npress "Space" 600\nlook\n`, 'done\n'], 20000);
  fl5 = await H.page('window.frameLog');
  const sp6 = lines(x ?? (await task())).find((l) => l.line.startsWith('press'));
  if (!x) await T('await t.tasks.stopTask(); return true;');
  await H.page('(document.getElementById("payer").focus(), window.paid = false, true)');
  const y = await H.run(['press "Enter"\n', 'done\n']);
  const en6 = lines(y).find((l) => l.line.startsWith('press'));
  check('C6. press sans élément : Espace tenu arrive au jeu ; Entrée sur « Payer » n\'envoie rien',
    x?.status === 'terminee' && sp6?.ok && fl5.some((e) => e.type === 'keydown' && e.key === ' ' && e.trusted) && en6?.ok === false && (await H.page('window.paid')) === false,
    { sp6, en6, fl5, paid: await H.page('window.paid'), status: x?.status });

  // --- I2: old images in a task ---------------------------------------------------
  await S.front();
  await sleep(500);
  await T(`await t.tasks.resetThread(${S.tb.id}); return true;`);
  await S.page('(document.getElementById("tick").click(), true)'); // the clock keeps the image changing
  x = await S.run([...Array(14).fill('look\n'), 'done\n'], 90000);
  await S.page('(document.getElementById("tick").click(), true)');
  const counts = scripted.requests.map((q) => (J(q.body ?? {}).match(/"type":"image"/g) ?? []).length);
  const after = counts.findIndex((c, i) => i > 0 && counts[i - 1] === 12 && c === 2);
  const holder = after > 0 && /image retirée/.test(J(scripted.requests[after].body ?? {}));
  check('I2. Quatorze images dans une tâche (Standard) : jamais plus de 12 par requête, puis 2 avec la mention', Math.max(...counts) <= 12 && after > 0 && holder, { counts, holder, status: x?.status });

  // --- Z1, Z2: local rule ---------------------------------------------------------
  const R = await open('game-host.html?g=runner-frame.html&anon=1');
  await sleep(800);
  await R.run(['look\n', 'done\n']);
  const spR = await T('return t.vision.getImageSpace();');
  const qR = spR.w / (await R.page('innerWidth'));
  const grR = await R.page('window.gameRect()');
  // Zone just ahead of the player (frame x 140 to 200, y 210 to 235), in image coordinates.
  const zx = Math.round((grR.l + 140) * qR); const zy = Math.round((grR.t + 210) * qR);
  const zw = Math.round(60 * qR); const zh = Math.round(25 * qR);
  const rx = Math.round((grR.l + 400) * qR); const ry = Math.round((grR.t + 60) * qR);
  x = await R.run(['look\n', `clickxy ${rx} ${ry}\npress "Space"\n`, 'done\n']);
  const sp7 = lines(x).find((l) => l.line === 'press "Space"');
  check('C7. press sans élément vers un cadre sans nom : le résultat dit « cadre », jamais « iframe . »', /cadre/.test(sp7?.msg ?? '') && !/iframe\s*\./.test(sp7?.msg ?? ''), sp7);
  await R.page('(window.frameLog = [], true)');
  id = await R.start(['look\n', `clickxy ${rx} ${ry}\nreflex zone ${zx} ${zy} ${zw} ${zh} key "Space" for 8\n`, 'done\n']);
  // The runner starts once the rule is watching (the first block must already be seen).
  await waitFor(async () => (await T(`return (await chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'senses-status' }))?.reflex;`)) === true, 15000);
  await sleep(300);
  await R.page('(window.runner("start", 4), true)'); // 4 blocks, all within the rule's 8 s
  x = await R.end(id, 30000);
  await R.page('(window.runner("stop"), true)');
  const flR = await R.page('window.frameLog');
  const crashAt = flR.filter((e) => e.type === 'crash').map((e) => e.passed);
  const lastScore = [...flR].reverse().find((e) => e.type === 'score' || e.type === 'crash') ?? {};
  const zStep = lines(x).find((l) => l.line.startsWith('reflex'));
  check('Z1. Règle locale zone → Espace : au moins 3 blocs passés, aucune chute, fin avec le nombre d\'appuis',
    x?.status === 'terminee' && zStep?.ok && (lastScore.passed ?? 0) >= 3 && (lastScore.crashes ?? 1) === 0 && /\d+ appui/.test(zStep.msg ?? ''),
    { lastScore, crashAt, zStep, keys: flR.filter((e) => e.type === 'keydown').length, status: x?.status });

  await R.page('(document.getElementById("payer").focus(), window.paid = false, true)');
  x = await R.run([`reflex zone ${zx} ${zy} ${zw} ${zh} key "Enter" for 2\n`, 'done\n']);
  const z2 = lines(x).find((l) => l.line.startsWith('reflex'));
  check('Z2. reflex zone … key "Enter" sur « Payer » : refusé avant de démarrer, rien n\'est envoyé', z2?.ok === false && (await R.page('window.paid')) === false, z2);

  // --- L8, L9: a runner that speeds up, freezes on a crash ----------------------------
  // Zone from 140 to 300 (frame x), the player ends at 110: entering at 300 is too early to jump.
  const wx = Math.round((grR.l + 140) * qR); const ww = Math.round(160 * qR);
  const watching = () => waitFor(async () => (await T(`return (await chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'senses-status' }))?.reflex;`)) === true, 15000);
  const runRule = async (opt) => {
    await R.page('(window.frameLog = [], true)');
    id = await R.start(['look\n', `clickxy ${rx} ${ry}\nreflex zone ${wx} ${zy} ${ww} ${zh} key "Space"${opt} for 20\n`, 'done\n']);
    await watching();
    await sleep(300);
    await R.page('(window.runner("start", 6, { accel: 40, freeze: true }), true)');
    const t0 = Date.now();
    const done = await R.end(id, 40000);
    return { x: done, ms: Date.now() - t0 };
  };
  const a = await runRule('');
  const stA = lines(a.x).find((l) => l.line.startsWith('reflex'));
  const flA = await R.page('window.frameLog');
  const keysA = flA.filter((e) => e.type === 'keydown').length;
  await sleep(1500);
  const keysA2 = (await R.page('window.frameLog')).filter((e) => e.type === 'keydown').length;
  const crashA = flA.find((e) => e.type === 'crash');
  check('L8a. Zone large sans lead : chute au premier bloc, règle finie « figé » bien avant 20 s, avec le délai après l\'appui',
    crashA && crashA.passed === 0 && a.ms < 14000 && /figé/.test(stA?.msg ?? '') && /après l'appui/.test(stA?.msg ?? ''), { crashA, ms: a.ms, stA });
  check('L9. Après la fin « figé », plus aucune touche n\'arrive au jeu', keysA2 === keysA, { keysA, keysA2 });
  const bRun = await runRule(' lead 150');
  const stB = lines(bRun.x).find((l) => l.line.startsWith('reflex'));
  const flB = await R.page('window.frameLog');
  const lastB = [...flB].reverse().find((e) => e.type === 'score' || e.type === 'crash') ?? {};
  check('L8b. Même zone avec lead 150, coureur qui accélère : les 6 blocs passés, aucune chute', (lastB.passed ?? 0) === 6 && (lastB.crashes ?? 1) === 0, { lastB, stB, ms: bRun.ms });

  // --- B6b to B14: a broken answer no longer floods -------------------------------------------
  await G.front();
  await G.page('(window.log = [], true)');
  const floodLines = ['click\n', ...Array(150).fill('clickxy 5 5\n')];
  x = await G.run([{ text: floodLines.join(''), chunks: floodLines }, 'done\n'], 60000);
  let ls = lines(x);
  const iDone = ls.findIndex((l) => l.line === 'done');
  const iBare = ls.findIndex((l) => l.line === 'click'); // after the task's first reading
  const pdB = (await G.page('window.log')).filter((e) => e.type === 'pointerdown');
  const nextText = scripted.requests[1]?.lastText ?? '';
  check('B6b. « click » seul : le refus nomme l\'argument manquant et montre click #N', iBare >= 0 && /click #N/.test(ls[iBare]?.msg ?? ''), ls[iBare]);
  check('B8. « click » seul puis 150 lignes : rien ne joue, 2 étapes au plus après l\'échec, un compte pour le cerveau',
    pdB.length === 0 && iBare >= 0 && iDone > iBare && iDone - iBare - 1 <= 2 && (nextText.match(/clickxy 5 5/g) ?? []).length <= 1 && /\b1[0-9]{2}\b|\b\d+ (?:autres )?lignes/.test(nextText),
    { pd: pdB.length, shown: ls.slice(0, 5), iDone, next: nextText.slice(0, 600) });
  const asst = (scripted.requests[1]?.body?.messages ?? []).filter((m) => m.role === 'assistant').pop();
  const asstText = typeof asst?.content === 'string' ? asst.content : (asst?.content ?? []).map((c) => c.text ?? '').join('');
  check('B9. Réponse coupée avant sa fin ; le message suivant garde le texte du cerveau jusqu\'à la coupure', scripted.requests[0]?.complete === false && /^click\n/.test(asstText) && asstText.length < floodLines.join('').length, { complete: scripted.requests[0]?.complete, asst: asstText.slice(0, 200), len: asstText.length });
  const turnSteps = (x?.steps ?? []).filter((st) => st.kind === 'turn');
  check('B11. Le tour coupé a ses tokens de sortie (plus de zéro)', (turnSteps[0]?.sortie ?? 0) > 0, turnSteps);
  const jrB = String(await T('return t.journal(t.tasks.getState().task);'));
  const rawHeads = jrB.split('\n').filter((l) => /Texte du cerveau/.test(l));
  const rawBody = jrB.split('\n').filter((l) => /^\s+\| /.test(l)).join('\n');
  check('B12. Journal : texte brut du tour à ligne incomprise (2 Ko au plus), aucun pour l\'autre tour', rawHeads.length === 1 && /clickxy 5 5/.test(rawBody) && rawBody.length <= 2600, { rawHeads, len: rawBody.length, jr: jrB.slice(0, 1200) });
  const turnHeads = jrB.split('\n').filter((l) => /— tour \d+ —/.test(l));
  check('B14. Journal : chaque tour donne le délai avant la première ligne', turnHeads.length >= 2 && turnHeads.every((l) => /1re ligne après/.test(l)), turnHeads);
  x = await G.run(['click\nclickxy 5 5\nclickxy 5 5\n', 'done\n']);
  const L = '<';
  x = await G.run([{ text: `${L}invoke name="look">\nlook\n`, thinking: 'sig-H1' }, 'done\n']);
  let hist = (scripted.requests[1]?.body?.messages ?? []).filter((m) => m.role === 'assistant').pop()?.content ?? [];
  check('H1. Tour en format d\'appel d\'outil : l\'historique garde les lignes lues, la réflexion intacte',
    !hist.some((c) => /invoke/.test(c.text ?? '')) && hist.some((c) => c.type === 'text' && /^look/.test(c.text)) && hist.some((c) => c.type === 'thinking' && c.signature === 'sig-H1'), hist);
  x = await G.run([{ text: 'look\n', thinking: 'sig-H2' }, 'done\n']);
  hist = (scripted.requests[1]?.body?.messages ?? []).filter((m) => m.role === 'assistant').pop()?.content ?? [];
  check('H2. Tour sans ce format : l\'historique est le texte du cerveau, inchangé', J(hist.map((c) => c.type)) === J(['thinking', 'text']) && hist[1]?.text === 'look\n' && hist[0]?.signature === 'sig-H2', hist);
  check('B10. « click » seul puis 2 lignes : réponse lue jusqu\'au bout, rien ne joue', scripted.requests[0]?.complete === true && !(await G.page('window.log')).some((e) => e.type === 'pointerdown'), { complete: scripted.requests[0]?.complete, ls: lines(x) });
} finally {
  await teardown(ctx);
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
