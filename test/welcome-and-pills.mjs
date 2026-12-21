// Phase 21: welcome (fixed examples, nothing sent before a request), say, status pills, Esc
// and no more "Mokal réfléchit" or "Mokal dit" in the page.
//   node test/welcome-and-pills.mjs
// Dedicated profile, local pages, fake Anthropic provider from the test server (sentinel
// key). The test build's access is limited to 127.0.0.1: 127.0.0.2 serves as a
// page without access.

import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, ROOT, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { openDiscussion } from './discussion.mjs';
import { TEST_KEYS, sug, PORT } from './server.mjs';

const J = JSON.stringify;
const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond, detail });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 900)}`}`);
}
async function waitFor(fn, ms = 10000, every = 60) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) {
    v = await fn().catch(() => null);
    if (v) return v;
    await sleep(every);
  }
  return v;
}

async function run() {
  const dir = buildTestExtension({ name: 'welcome-and-pills', hosts: ['http://127.0.0.1/*'] });
  const first = { id: extIdForPath(dir) };
  const ctx = await setup({ name: 'welcome-and-pills', probe: dir, extraArgs: [`--allowlisted-extension-id=${first.id}`] });
  const { b, server } = ctx;
  try {
    const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
    await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
    const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);

    // Brain: local fake Anthropic, sentinel key, consent given ("suggestions" list included).
    await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'claude-test' } });
      await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
      const rec = t.settings.recipient(await t.settings.getSettings());
      return t.settings.giveConsent(rec.origin, rec.whatId);`);

    const pageT = await tab(b, server.url('/pages/accueil.html'));
    await sleep(800);
    const { windowId, id: tabId } = await T("return t.tabByUrl('accueil.html');");
    const goto = async (url) => { await T(`await chrome.tabs.update(${tabId}, { url: ${J(url)} }); return true;`); await sleep(700); };
    const top = async () => (await T(`return t.overlay(${tabId});`)).find((f) => f.frameId === 0) ?? {};
    const task = () => T('return t.tasks.getState().task;');
    const n0 = sug.requests.length;

    let { A: P, app, appT } = await openDiscussion(b, ctx.id, windowId, pageT.targetId);
    const W = "const w = document.querySelector('#conversation .welcome'); return w && { title: w.querySelector('h2').textContent, chips: [...w.querySelectorAll('.suggestion')].map((n) => n.textContent) };";
    const welcome = () => P(W);

    // 1. Welcome (Dec 20 2026): fixed examples, nothing sent to the model when the panel opens.
    const w1 = await waitFor(() => welcome(), 4000);
    await sleep(1500);
    check('1. Accueil : exemples fixes, aucune requête au modèle à l\'ouverture',
      w1?.chips?.length === 3 && w1.chips[0] === 'Résume cette page en 5 points' && sug.requests.length === n0, { w1, n: sug.requests.length - n0 });

    // 8. Click on an example: into the input field, nothing starts.
    const before8 = (await task())?.id ?? null;
    const typed = await P("const c = document.querySelector('.suggestion'); c.click(); return { chip: c.textContent, value: $('request').value };");
    await sleep(500);
    check('8. Clic sur un exemple : le texte va dans la zone de saisie, aucune tâche ne démarre',
      typed?.chip && typed.value === typed.chip && ((await task())?.id ?? null) === before8, typed);
    await P("$('request').value = ''; return true;");

    // 13. say: nothing in the page, the sentence in the panel.
    let k = 0;
    const startDemo = async (lines) => {
      await T(`await t.settings.setSettings({ provider: 'demo' }); await t.useDrive(); t.fake.setTestScript(${J(lines)}); return true;`);
      const id = `p21-${++k}`;
      await T(`return t.tasks.startTask({ id: ${J(id)}, request: 'essai accueil', windowId: ${windowId}, tabId: ${tabId} });`);
      return id;
    };
    const waitEnd = (id, ms = 15000) => waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, ms);
    let id = await startDemo(['say "Bonjour depuis le lagon"', 'wait 1500', 'done']);
    await waitFor(async () => (await task())?.steps?.some((s) => s.line?.startsWith('wait')), 5000);
    const subs = (await top())?.live?.subs ?? null;
    const said = await waitFor(() => P("return [...document.querySelectorAll('#conversation .bubble.assistant, #conversation .turn')].some((n) => n.textContent.includes('Bonjour depuis le lagon'));"), 4000);
    check('13. Commande « say » : aucun sous-titre dans la page ; la phrase est dans le panneau', !subs && said, { subs, said });

    // 12. Panel open, task in progress: no status pill in the page.
    const pill12 = (await top())?.pills?.status ?? null;
    const line12 = await P("return $('status').textContent;");
    check('12. Panneau ouvert, tâche en cours : aucune pastille d\'état dans la page ; la ligne d\'état du panneau dit ce que fait Mokal',
      !pill12 && /En cours/.test(line12), { pill12, line12 });
    await waitEnd(id);

    // 7. Page change in the same tab after a task (R14, lot 3): the discussion stays on
    // screen; "Nouvelle discussion" brings back the welcome.
    await T("await t.settings.setSettings({ provider: 'anthropic' }); return true;");
    const turnShown = await P("return !!document.querySelector('#conversation article.turn') && !document.querySelector('#conversation .welcome');");
    await goto(server.url('/pages/accueil.html'));
    await sleep(800);
    const kept7 = await P("return !!document.querySelector('#conversation article.turn') && !document.querySelector('#conversation .welcome');");
    await P("$('new-chat').click(); return true;");
    const back = await waitFor(() => welcome(), 8000);
    const turnGone = await P("return !document.querySelector('#conversation article.turn');");
    check('7. Changement de page dans le même onglet : la discussion reste affichée ; « Nouvelle discussion » ramène l\'accueil', turnShown && kept7 && back && turnGone, { turnShown, kept7, back, turnGone });


    // 14. Esc (twice) in the page during a task: the task stops.
    id = await startDemo(['wait 8000', 'done']);
    await waitFor(async () => (await task())?.steps?.some((s) => s.line?.startsWith('wait')), 5000);
    await b.send('Target.activateTarget', { targetId: pageT.targetId });
    const ps = await b.attach(pageT.targetId);
    for (let i = 0; i < 2; i++) {
      await Promise.all(['keyDown', 'keyUp'].map((type) => ps.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })));
      await sleep(150);
    }
    let x = await waitEnd(id, 4000);
    check('14. Échap deux fois dans la page pendant une tâche : la tâche s\'arrête', x?.status === 'arretee', { status: x?.status, via: x?.outcome?.via });

    // 15. Panel closed during a task: only the small "Mokal · Stop" pill.
    id = await startDemo(['wait 8000', 'done']);
    await waitFor(async () => (await task())?.steps?.some((s) => s.line?.startsWith('wait')), 5000);
    await b.send('Target.closeTarget', { targetId: appT.targetId }).catch(() => {});
    const small = await waitFor(async () => (await top())?.pills?.status, 4000);
    await b.send('Target.activateTarget', { targetId: pageT.targetId });
    await sleep(900); // the pill arms itself (0.7 s)
    const s15 = (await top())?.pills?.status;
    if (s15?.stop) {
      await ps.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: s15.stop.x, y: s15.stop.y });
      await ps.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: s15.stop.x, y: s15.stop.y, button: 'left', clickCount: 1 });
      await ps.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: s15.stop.x, y: s15.stop.y, button: 'left', clickCount: 1 });
    }
    x = await waitEnd(id, 4000);
    check('15. Panneau fermé pendant une tâche : seule la petite pastille « Mokal · Stop » est dans la page, et son Stop arrête la tâche',
      small && /^Mokal\s*Stop$/.test(small.text.replace(/\s+/g, ' ').trim()) && x?.status === 'arretee' && x.outcome?.via === 'pastille', { small, status: x?.status, via: x?.outcome?.via });
  } finally {
    await teardown(ctx);
  }
}

await run();
mkdirSync(join(ROOT, 'test', 'out'), { recursive: true });
writeFileSync(join(ROOT, 'test', 'out', 'phase21.json'), J({ resultats: results }, null, 2));
const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
process.exitCode = failed ? 1 : 0;
