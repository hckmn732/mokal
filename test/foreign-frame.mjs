// Drive refused by Chrome because another extension put a frame in the page (Dec 22 2026):
//   node test/foreign-frame.mjs
// Why: "clear everything" on a drawing page failed with "Cannot access a chrome-extension://
// URL of different extension"; the brain tried the same click again and nothing said which
// extension was in the way. A second, tiny extension made here puts the frame in the page:
// the refusal is Chrome's own, not simulated.
// Frozen scenario list, written before the code:
//  F0. (bench) Chrome really refuses the debugger on such a page, with that message.
//  F1. The task ends at the first action, code drive_foreign_frame: the brain is called once,
//      the lines after it are not tried, nothing is clicked.
//  F2. The message names the other extension by its id, and says what to do (turn it off on
//      this site, or Guide mode); Chrome's raw English sentence is not shown.
//  F3. Frame hidden in a closed shadow root: its id is found too.
//  F4. Frame placed inside a frame of the page: its id is found too.
//  F5. The other extension is there but put no frame in this page: Drive works as before.
//  F6. Guide mode on the page with the frame: the task is not stopped for that reason.
//  F7. The frame goes away: the next task in the same tab works in Drive.
//  F8. Another refusal of the debugger: as before (drive_failed, the brain is told and goes on).
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath, ROOT } from './harness.mjs';
import { openDiscussion } from './discussion.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const J = JSON.stringify;
const dir = buildTestExtension({ name: 'foreign-frame' });
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 900)}`}`); };
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(100); } }

// The other extension: a content script that puts its own page in a frame, where ?ext= says.
const other = join(ROOT, '.profile', 'build', 'other-extension');
rmSync(other, { recursive: true, force: true });
mkdirSync(other, { recursive: true });
writeFileSync(join(other, 'manifest.json'), J({
  manifest_version: 3, name: 'Autre extension (banc)', version: '1.0',
  content_scripts: [{ matches: ['http://127.0.0.1/*'], js: ['put.js'], all_frames: true, run_at: 'document_end' }],
  web_accessible_resources: [{ resources: ['frame.html'], matches: ['<all_urls>'] }],
}));
writeFileSync(join(other, 'frame.html'), '<!doctype html><title>cadre</title><p>cadre</p>');
writeFileSync(join(other, 'put.js'), `const how = new URLSearchParams(location.search).get('ext');
if (how) {
  const f = document.createElement('iframe');
  f.src = chrome.runtime.getURL('frame.html');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:60px;height:40px';
  const host = document.createElement('div');
  host.id = 'other-host';
  document.documentElement.append(host);
  (how === 'closed' ? host.attachShadow({ mode: 'closed' }) : host).append(f);
}`);
const otherId = extIdForPath(other);

const ctx = await setup({ name: 'foreign-frame', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  await b.send('Extensions.loadUnpacked', { path: other });
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings());
    await t.settings.giveConsent(rec.origin, rec.whatId); await t.useDrive(); return true;`);

  let panelOpen = false;
  const openPage = async (query) => {
    const p = await tab(b, server.url(`/pages/hidden.html?${query}`));
    await sleep(1200);
    const { id, windowId } = await T(`return t.tabByUrl(${J(`hidden.html?${query}`)});`);
    if (!panelOpen) { await openDiscussion(b, ctx.id, windowId, p.targetId); panelOpen = true; }
    await b.send('Target.activateTarget', { targetId: p.targetId });
    await sleep(300);
    return { tabId: id, windowId };
  };
  const inPage = (tabId, code) => T(`const [r] = await chrome.scripting.executeScript({ target: { tabId: ${tabId} }, world: 'MAIN', func: () => { ${code} } }); return r.result;`);
  const count = (tabId) => inPage(tabId, "return document.querySelector('#count').textContent;");
  let k = 0;
  const runTask = async ({ windowId, tabId }, replies, extra = {}) => {
    scripted.replies = [...replies];
    const n0 = scripted.requests.length;
    const id = `ff-${++k}`;
    const r = await T(`return t.tasks.startTask(${J({ id, request: 'ajoute un point', windowId, tabId, ...extra })});`);
    const x = await waitFor(async () => { const y = await T('return t.tasks.getState().task;'); return y?.id === id && !['en_cours', 'en_pause'].includes(y.status) && y; }, 15000);
    return { r, x, asked: scripted.requests.length - n0, end: J(x?.outcome ?? null) };
  };
  const CLICKS = ['click "Ajouter un point"\npress "Control+A"\npress "Delete"\n', 'click "Ajouter un point"\n', 'say "Je ne peux pas."\ndone\n'];
  const brief = (o) => ({ r: o.r, status: o.x?.status, outcome: o.x?.outcome, asked: o.asked, steps: (o.x?.steps ?? []).map((s) => [s.line, s.result?.code ?? s.result?.ok]) });
  const stopped = (o) => o.x?.status === 'echec' && o.x?.outcome?.code === 'drive_foreign_frame';

  // F0, F1, F2: a frame in the page.
  const P1 = await openPage('ext=open');
  const refusal = await T(`try { await chrome.debugger.attach({ tabId: ${P1.tabId} }, '1.3'); await chrome.debugger.detach({ tabId: ${P1.tabId} }); return 'accepté'; } catch (e) { return e.message; }`);
  check('F0. Chrome refuse vraiment le débogueur sur une page portant le cadre d\'une autre extension', /different extension/.test(refusal), refusal);
  let o = await runTask(P1, CLICKS);
  const tried = (o.x?.steps ?? []).filter((s) => /^press/.test(s.line ?? '')).length;
  check('F1. La tâche s\'arrête à la première action : un seul appel au cerveau, la suite n\'est pas tentée, rien n\'est cliqué',
    stopped(o) && o.asked === 1 && tried === 0 && (await count(P1.tabId)) === '0', brief(o));
  check('F2. Le message donne l\'identifiant de l\'autre extension et quoi faire, sans la phrase brute de Chrome',
    o.end.includes(otherId) && /mode Guide/.test(o.end) && /[Dd]ésactive/.test(o.end) && !/Cannot access/.test(o.end), { otherId, end: o.end });

  // F6: Guide on the same page.
  o = await runTask(P1, ['say "Voici la page."\ndone\n'], { mode: 'guide' });
  check('F6. En Guide sur la même page : la tâche va au bout', o.x?.status === 'terminee' && o.x?.mode === 'guide', { ...brief(o), mode: o.x?.mode });

  // F7: the frame goes away.
  await T('await t.useDrive(); return true;');
  await inPage(P1.tabId, "document.querySelector('#other-host').remove(); return true;");
  await sleep(500);
  o = await runTask(P1, ['click "Ajouter un point"\n', 'done\n']);
  check('F7. Le cadre parti, la tâche suivante dans le même onglet marche en Drive', o.x?.status === 'terminee' && (await count(P1.tabId)) === '1', { ...brief(o), n: await count(P1.tabId) });

  // F3: closed shadow root.
  const P3 = await openPage('ext=closed');
  o = await runTask(P3, CLICKS);
  check('F3. Cadre caché dans un shadow root fermé : identifiant trouvé', stopped(o) && o.end.includes(otherId), brief(o));

  // F4: inside a frame of the page.
  const P4 = await openPage('nested=1');
  await inPage(P4.tabId, "const f = document.createElement('iframe'); f.src = '/pages/nav-a.html?ext=open'; document.body.append(f); return true;");
  await sleep(1200);
  o = await runTask(P4, CLICKS);
  check('F4. Cadre placé dans un cadre de la page : identifiant trouvé', stopped(o) && o.end.includes(otherId), brief(o));

  // F5: the other extension is loaded, no frame here.
  const P5 = await openPage('plain=1');
  o = await runTask(P5, ['click "Ajouter un point"\n', 'done\n']);
  check('F5. Autre extension présente mais sans cadre dans la page : Drive marche comme avant', o.x?.status === 'terminee' && (await count(P5.tabId)) === '1', brief(o));

  // F8: another refusal.
  await T(`globalThis.__attach = chrome.debugger.attach; chrome.debugger.attach = async () => { throw new Error('Another debugger is already attached'); }; return true;`);
  o = await runTask(P5, ['click "Ajouter un point"\n', 'say "Je ne peux pas."\ndone\n']);
  await T('chrome.debugger.attach = globalThis.__attach; return true;');
  check('F8. Autre refus du débogueur : comme avant, le cerveau est prévenu et continue',
    o.x?.outcome?.code !== 'drive_foreign_frame' && o.asked === 2 && (o.x?.steps ?? []).some((s) => s.result?.code === 'drive_failed'), brief(o));
} finally {
  await teardown(ctx);
}
const ok = results.filter(Boolean).length;
console.log(`\n${ok} réussis, ${results.length - ok} en échec`);
process.exit(results.length - ok ? 1 : 0);
