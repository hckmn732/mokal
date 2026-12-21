// Speed bench (PLAN_VITESSE.md). Measures Mokal's own time around the brain, with the fake
// brain (it answers in a few ms: what is left is Mokal). Frozen scenarios (written before the
// first run), each run 3 times, median kept:
//  S1. Navigation over 3 pages, as the brain writes it today: click, observe, click,
//      observe, done (5 brain turns).
//  S2. The same navigation without observe: click, click, done (3 turns). Today the second
//      click comes from a stale reading and must fail; after step 1 (reading joined to the
//      result) it must reach page 3.
//  S3. Form: type, type, click Valider, then observe, done.
//  S4. S1 in Drive mode (real clicks).
// Output: a table, and test/results/perf-speed-<label>.json. Usage: node test/speed.mjs <label>
import { mkdirSync, writeFileSync } from 'node:fs';
import { sleep } from './cdp.mjs';
import { setup, teardown, tab } from './harness.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const label = process.argv[2] ?? 'mesure';
const RUNS = 3;
const dir = buildTestExtension({ name: 'speed', guards: false });
const J = JSON.stringify;
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(50); } }

const ctx = await setup({ name: 'speed', probe: dir });
const { b, server } = ctx;
const out = { label, date: new Date().toISOString(), scenarios: {} };
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)}); return true;`);
  const pageT = await tab(b, server.url('/pages/speed-1.html'));
  await sleep(800);
  const T1 = await T("return t.tabByUrl('speed-1.html');");
  await b.send('Target.activateTarget', { targetId: pageT.targetId });
  const go = async (path) => {
    await T(`await chrome.tabs.update(${T1.id}, { url: ${J(server.url(path))} }); return true;`);
    await waitFor(async () => (await T(`const tb = await chrome.tabs.get(${T1.id}); return tb.status === 'complete' && tb.url.includes(${J(path)});`)), 8000);
    await sleep(300);
  };
  const task = () => T('return t.tasks.getState().task;');
  let k = 0;
  const run = async (replies) => {
    scripted.replies = [...replies];
    scripted.requests = [];
    const id = `speed-${++k}`;
    const t0 = Date.now();
    await T(`return t.tasks.startTask({ id: ${J(id)}, request: 'va à la page 3', windowId: ${T1.windowId}, tabId: ${T1.id} });`);
    const x = await waitFor(async () => { const y = await task(); return y?.id === id && !['en_cours', 'en_pause'].includes(y.status) && y; }, 30000);
    const url = await T(`return (await chrome.tabs.get(${T1.id})).url;`);
    return { ms: Date.now() - t0, x, url, requests: scripted.requests.length, reqs: scripted.requests.map((q) => J(q.body ?? '')) };
  };
  const scenario = async (name, mode, start, replies, ok) => {
    await T(`await t.tasks.setMode(${J(mode)}); return true;`);
    const rows = [];
    for (let i = 0; i < RUNS; i++) {
      await go(start);
      const r = await run(replies);
      const c = r.x?.clocks ?? {};
      rows.push({ ms: r.ms, turns: r.requests, observer: c.observer ?? 0, agir: c.agir ?? 0, verifier: c.verifier ?? 0, envoyer: c.envoyer ?? 0, penser: c.penser ?? 0, ok: ok(r), status: r.x?.status, waits: r.x?.waits ?? {} });
    }
    const m = (f) => Math.round(median(rows.map((r) => r[f])));
    const res = { mode, runs: rows, median: { ms: m('ms'), turns: m('turns'), observer: m('observer'), agir: m('agir'), verifier: m('verifier'), envoyer: m('envoyer'), penser: m('penser') }, ok: rows.filter((r) => r.ok).length };
    out.scenarios[name] = res;
    console.log(`${name.padEnd(4)} ${mode.padEnd(10)} total ${String(res.median.ms).padStart(5)} ms · ${res.median.turns} tours · Observer ${res.median.observer} · Agir ${res.median.agir} · Vérifier ${res.median.verifier} · Envoyer ${res.median.envoyer} · réussi ${res.ok}/${RUNS}`);
    return res;
  };
  const reached3 = (r) => /speed-3\.html/.test(r.url) && r.x?.status === 'terminee';
  await scenario('S1', 'drive', '/pages/speed-1.html', ['click #1\n', 'observe\n', 'click #1\n', 'observe\n', 'done\n'], reached3);
  await scenario('S2', 'drive', '/pages/speed-1.html', ['click #1\n', 'click #1\n', 'done\n'], reached3);
  // The form's numbers, from one reading of the page.
  await go('/pages/speed-form.html');
  const n = await T(`await t.observation.observe(await t.pin('speed-form.html'), { force: true }); return { nom: t.nOf('Nom'), ville: t.nOf('Ville'), ok: t.nOf('Valider') };`);
  await scenario('S3', 'drive', '/pages/speed-form.html', [`type #${n.nom} "Camille"\ntype #${n.ville} "Lyon"\nclick #${n.ok}\n`, 'observe\n', 'done\n'],
    (r) => r.x?.status === 'terminee' && r.reqs.at(-1)?.includes('Merci Camille de Lyon'));
  await scenario('S4', 'drive', '/pages/speed-1.html', ['click #1\n', 'observe\n', 'click #1\n', 'observe\n', 'done\n'], reached3);
} finally {
  await teardown(ctx);
}
mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
writeFileSync(new URL(`./results/perf-speed-${label}.json`, import.meta.url), JSON.stringify(out, null, 2));
console.log(`→ test/results/perf-speed-${label}.json`);
