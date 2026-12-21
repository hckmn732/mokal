// Lot 6 (Dec 20 2026): the floating bar and the bubbles, side panel closed. Frozen scenario
// list (PLAN_IMPLEMENTATION.md v3, written before running):
//  1. Pill at the top left → the bar opens next to it, entirely visible.
//  2. × → nothing left; Alt+T → back.
//  3. At most 3 bubbles; tokens under the last one (in it, as in the mockup).
//  4. A bubble fades after its reading time, except while hovered; its × closes it.
//  5. Confirmation while the panel is closed: Confirm → action; Cancel → nothing.
//     Run by phase5 ("Un seul endroit · panneau fermé…", early click, veiled pill) and phase15
//     (M1–M5): the confirmation stays in Mokal's protected pill in the page (closed shadow,
//     armed after 0.7 s, visible per Chrome), never in a frame the page could cover.
//  6. Guide card: real click → next step; simulated click → nothing. Run by phase17 (1–3).
//  7. The page's styles have no effect on the bar and the bubbles.
//  8. Attachment dropped on the bar → received. Run by attach (9).
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const dir = buildTestExtension({ name: 'float' });
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 900)}`}`); };
const J = JSON.stringify;
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(100); } }

const ctx = await setup({ name: 'float', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ lang: 'fr', provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings());
    await t.settings.giveConsent(rec.origin, rec.whatId); return true;`);

  const url = server.url('/pages/nav-a.html?float=1');
  const pageT = await tab(b, url);
  await sleep(1000);
  const ps = await b.attach(pageT.targetId);
  await ps.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 700, deviceScaleFactor: 1, mobile: false });
  const P = await T("return t.tabByUrl('nav-a.html');");
  await b.send('Target.activateTarget', { targetId: pageT.targetId });
  const iso = (what) => T(`return (await chrome.scripting.executeScript({ target: { tabId: ${P.id}, frameIds: [0] }, func: (w) => (w === 'open' ? globalThis.__mokalBar?.open() : globalThis.__mokalBar?.debug()) ?? null, args: [${J(what)}] }))[0]?.result ?? null;`);
  const frame = async (part) => {
    const info = await b.waitTarget((x) => x.url.includes('/bar/bar.html') && x.url.includes(`part=${part}`) && x.url.includes(`tab=${P.id}&`), 6000).catch(() => null);
    return info ? b.attach(info.targetId) : null;
  };
  const task = () => T('return t.tasks.getState().task;');
  let k = 0;
  const run = async (replies) => {
    scripted.replies = [...replies];
    const id = `float-${++k}`;
    await T(`return t.tasks.startTask(${J({ id, request: 'essai de la barre', windowId: P.windowId, tabId: P.id, mode: 'guide' })});`);
    return waitFor(async () => { const x = await task(); return x?.id === id && x.status === 'terminee' && x; }, 15000);
  };

  // 1. Pill at the top left (distance from the bottom and the right as large as possible).
  await T(`await t.tasks.savePosition(${J(url)}, 4000, 4000); return true;`);
  await ps.send('Page.reload', {});
  await sleep(1500);
  await waitFor(async () => (await iso('debug')) !== null, 6000);
  await iso('open');
  const barF = await frame('bar');
  const d1 = await waitFor(async () => { const d = await iso('debug'); return d?.opened && d.barRect && d.barRect.right - d.barRect.left > 100 && d; }, 6000);
  const r = d1?.barRect;
  const pill = d1?.pillRect;
  const inView = r && r.left >= 0 && r.top >= 0 && r.right <= d1.view.w && r.bottom <= d1.view.h;
  const nearPill = r && pill && pill.left < d1.view.w / 2 && pill.top < d1.view.h / 2 && Math.abs(r.left - pill.left) < 40 && r.top < pill.bottom + 40;
  check('1. Pastille en haut à gauche : la barre s\'ouvre à côté, entièrement visible', !!barF && inView && nearPill, { r, pill, view: d1?.view });

  // 7. The page's styles: aggressive rules, then the same bar.
  const before7 = (await iso('debug'))?.barRect;
  await ps.send('Runtime.evaluate', { expression: `(() => { const s = document.createElement('style');
    s.textContent = '* { all: unset !important; font-size: 40px !important; zoom: 1.5 !important; } iframe, div, span { opacity: 0 !important; display: none !important; filter: blur(9px) !important; }';
    document.head.append(s); return true; })()` });
  await sleep(600);
  const after7 = await iso('debug');
  const barStill = barF && await barF.evaluate("(() => { const a = document.getElementById('ask'); const r = a.getBoundingClientRect(); return !a.hidden && r.width > 100 && getComputedStyle(document.getElementById('q')).fontSize; })()");
  const same = before7 && after7?.barRect && Math.abs(before7.left - after7.barRect.left) < 2 && Math.abs((before7.right - before7.left) - (after7.barRect.right - after7.barRect.left)) < 2;
  check('7. Styles de la page sans effet sur la barre', after7?.show && same && barStill === '14px', { before7, after: after7?.barRect, show: after7?.show, barStill });
  await ps.send('Page.reload', {});
  await sleep(1500);
  await waitFor(async () => (await iso('debug')) !== null, 6000);
  await iso('open');

  // 3. Five answers: three bubbles at most, the tokens under the last one.
  const t3 = await run(['say "Réponse un"\nsay "Réponse deux"\nsay "Réponse trois"\nsay "Réponse quatre"\nsay "Réponse cinq, la dernière"\ndone\n']);
  const bubF = await frame('bubbles');
  const s3 = bubF && await waitFor(() => bubF.evaluate("(() => { const all = [...document.querySelectorAll('.bubble:not(.out)')]; const tok = document.querySelectorAll('.tokens'); return all.length && { n: all.length, texts: all.map((x) => x.querySelector('.btext')?.textContent), lastIsTokens: tok.length === 1 && all.at(-1).contains(tok[0]), tokens: tok[0]?.textContent }; })()"), 6000);
  check('3. Au plus 3 bulles ; les tokens sous la dernière',
    t3 && s3?.n <= 3 && s3.texts.at(-1) === 'Réponse cinq, la dernière' && s3.lastIsTokens && /Tokens.*↑ .* · ↓ /.test(s3.tokens), s3);

  // 4. Reading time: a short bubble fades; hovered, it stays; its × closes it.
  await run(['say "Bref"\ndone\n']);
  const has = (text) => bubF.evaluate(`[...document.querySelectorAll('.bubble:not(.out) .btext')].some((x) => x.textContent === ${J(text)})`);
  const shown4 = await waitFor(() => has('Bref'), 4000);
  const gone4 = await waitFor(async () => !(await has('Bref')), 7000);
  await run(['say "Je reste tant que la souris est dessus"\ndone\n']);
  await waitFor(() => has('Je reste tant que la souris est dessus'), 4000);
  await bubF.evaluate("(() => { const n = [...document.querySelectorAll('.bubble:not(.out)')].find((x) => x.textContent.includes('Je reste')); n.dispatchEvent(new MouseEvent('mouseenter')); return true; })()");
  await sleep(6000);
  const kept4 = await has('Je reste tant que la souris est dessus');
  await bubF.evaluate("(() => { const n = [...document.querySelectorAll('.bubble:not(.out)')].find((x) => x.textContent.includes('Je reste')); n.querySelector('.bx').click(); return true; })()");
  const closed4 = await waitFor(async () => !(await has('Je reste tant que la souris est dessus')), 2000);
  check('4. Une bulle part après son temps de lecture, reste au survol, et sa croix la ferme', shown4 && gone4 && kept4 && closed4, { shown4, gone4, kept4, closed4 });

  // 2. × of the bar: nothing left; Alt+T brings it back.
  const barNow = await frame('bar');
  await barNow.evaluate("document.getElementById('quit').click(); true");
  const gone2 = await waitFor(async () => { const d = await iso('debug'); return d && !d.show && !d.pill && d; }, 5000);
  const tabNow = await T(`return chrome.tabs.get(${P.id});`);
  await T(`await t.command('bar', ${J(tabNow)}); return true;`);
  const back2 = await waitFor(async () => { const d = await iso('debug'); return d?.opened && d.show && d; }, 5000);
  check('2. Croix : plus rien ; Alt+T : retour', !!gone2 && !!back2, { gone2, back2 });
} catch (e) {
  console.log(`ÉCHEC exception : ${e.stack}`);
  results.push(false);
} finally {
  await teardown(ctx);
}
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
process.exit(failed ? 1 : 0);
