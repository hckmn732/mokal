// Lot 3 (rest): secrets masked on disk (Q31), export (Q35). Frozen scenario list
// (written before running; guardrails off, so Mokal may type into a password field):
//  1. Mokal types into the password field: the discussion kept on disk does not contain
//     what was typed, nor the card number said by the brain; the conversation in memory
//     (session) still does, for the task.
//  2. The history written on disk does not contain them either.
//  3. "Copy the discussion as Markdown": the request as a heading, the answers, and the
//     cited passage as a quote.
//  4. "Download the log": a .txt file with the request, keys and tokens masked.
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { openDiscussion } from './discussion.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const dir = buildTestExtension({ name: 'export', guards: false });
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 900)}`}`); };
const J = JSON.stringify;
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(100); } }

const SECRET = 'Zx9-Secret-Typed-41';
const CARD = '4111 1111 1111 1111'; // public test number (passes the Luhn check)
const ctx = await setup({ name: 'export', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    await t.useDrive(); return true;`);
  const pageT = await tab(b, server.url('/pages/form.html?export=1'));
  await sleep(1000);
  const T1 = await T("return t.tabByUrl('form.html?export=1');");
  const { A: P } = await openDiscussion(b, ctx.id, T1.windowId, pageT.targetId);
  await b.send('Target.activateTarget', { targetId: pageT.targetId });
  await sleep(400);
  const pw = await T(`await t.observation.observe(await t.pin('form.html?export=1'), { force: true }); return t.nOf('Mot de passe');`);

  scripted.replies = [
    `type #${pw} "${SECRET}"\n`,
    `cite "Les valeurs du mot de passe et de la carte sont des sentinelles"\nsay "C'est fait. La carte d'essai est ${CARD}."\ndone\n`,
  ];
  await T(`return t.tasks.startTask({ id: 'exp-1', request: 'remplis le mot de passe', windowId: ${T1.windowId}, tabId: ${T1.id} });`);
  const x = await waitFor(async () => { const y = await T('return t.tasks.getState().task;'); return y?.id === 'exp-1' && !['en_cours', 'en_pause'].includes(y.status) && y; }, 20000);
  const typed = (x?.steps ?? []).find((s) => s.kind === 'line' && s.line.startsWith('type'));
  await sleep(800);
  const disk = await T("return JSON.stringify((await chrome.storage.local.get('mokal.threads'))['mokal.threads'] ?? {});");
  const memory = await T("return JSON.stringify((await chrome.storage.session.get('mokal.thread'))['mokal.thread'] ?? {});");
  check('1. Copie disque : ni la saisie secrète ni la carte ; en mémoire, la conversation est entière', typed?.result?.ok && disk.length > 50 && !disk.includes(SECRET) && !disk.includes(CARD) && /\[masqué\]/.test(disk) && memory.includes(SECRET), { typed: typed?.result, diskHas: [disk.includes(SECRET), disk.includes(CARD)], memoryHas: memory.includes(SECRET) });
  const hist = await T("return JSON.stringify((await chrome.storage.local.get('history')).history ?? []);");
  check('2. Historique sur disque : ni la saisie secrète ni la carte', hist.includes('remplis le mot de passe') && !hist.includes(SECRET) && !hist.includes(CARD), { has: [hist.includes(SECRET), hist.includes(CARD)] });

  // 3. Markdown: the clipboard is captured in the panel.
  await P("window.__copied = null; navigator.clipboard.writeText = async (s) => { window.__copied = s; }; return true;");
  await P("$('copy-md').click(); return true;");
  const md = await waitFor(() => P('return window.__copied;'), 4000);
  check('3. Copier en Markdown : titre de la demande, réponse et passage cité', /^## remplis le mot de passe$/m.test(md ?? '') && /C'est fait/.test(md ?? '') && /^> Les valeurs du mot de passe/m.test(md ?? ''), md);

  // 4. Download the log: the file is captured in the panel.
  await P("window.__dl = null; const orig = URL.createObjectURL; URL.createObjectURL = (blob) => { blob.text().then((s) => { window.__dl = s; }); return orig.call(URL, blob); }; HTMLAnchorElement.prototype.click = function () { window.__dlName = this.download; }; return true;");
  await P("document.querySelector('.download-journal').click(); return true;");
  const dl = await waitFor(() => P('return window.__dl;'), 4000);
  const dlName = await P('return window.__dlName;');
  check('4. Télécharger le journal : fichier .txt avec la demande, clé masquée', /\.txt$/.test(dlName ?? '') && /remplis le mot de passe/.test(dl ?? '') && !String(dl).includes(TEST_KEYS.anthropic), { dlName, head: String(dl).slice(0, 200) });
} finally {
  await teardown(ctx);
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
