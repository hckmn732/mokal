// Dec 22 2026: a long discussion costs less. Real case: a drawing discussion sent about 90,000 tokens
// of earlier requests with every turn (287,000 for one request of three turns).
//   node test/long-discussion.mjs [seven|long]   (L1 to L8 | L9; both without a word)
// Dedicated profile, local drawing page, fake brain. The sizes are estimates (2.7 characters per
// token, 200 per image); the suite prints them for each request.
// Frozen scenario list, written before the code:
//  L1. Seven drawing requests in one discussion: what a request sends at its first turn stays under
//      26,000 tokens (20,000 of history, plus the request itself).
//  L2. Every earlier request and every earlier answer is still there.
//  L3. The request just before is complete: its commands and its results.
//  L4. The drawing instructions are there, once, even when the request that brought them has been
//      summarized.
//  L5. No new summary between two requests: the second one starts with exactly what the first one
//      sent (read from the provider's cache).
//  L6. A summary, once written, never changes (same reason).
//  L7. User and brain messages alternate, the first one is the user's.
//  L8. (Dec 22 2026, with the log's split of the input) The first request's log has no earlier
//      requests; the last one's says they are the heaviest part; the parts add up to the total.
//  L9. (Dec 30 2026, after a real trial) A request long on its own (28 turns), then a follow-up: the
//      follow-up's first turn stays under 12,000 tokens, and still holds the long request, its answer
//      and its last actions.
// The rest (thresholds, very long last request, thinking blocks, disk copy): test/unit/thread-condense.

import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { TEST_KEYS, scripted } from './server.mjs';

const J = JSON.stringify;
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 900)}`}`); };
async function waitFor(fn, ms = 10000, every = 40) {
  const end = Date.now() + ms;
  for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(every); }
}
const N = 7;
const PART = process.argv[2] ?? 'all';
const parts = (m) => (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content);
const textOf = (m) => parts(m).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
const tokens = (ms) => Math.round(ms.reduce((n, m) => n + parts(m).reduce((k, c) => k + (c.type === 'image' ? 200 : c.type === 'text' ? c.text.length / 2.7 : JSON.stringify(c).length / 2.7), 0), 0));
// The cache mark moves with the end of the conversation: it is not part of what is compared.
const bare = (m) => J({ role: m.role, content: parts(m).map(({ cache_control, ...c }) => c) });
const DRAW = 'Drawing on this page';

// A turn like the real ones: a few strokes among many short keys.
const strokes = (i, k) => Array.from({ length: 60 }, (_, j) => (j % 15 === 0 ? `drag ${120 + i * 9 + j} ${130 + k * 20} ${180 + i * 9 + j} ${170 + k * 20}` : `press "${'abcdefghij'[(i + j) % 10]}"`)).join('\n');

const dir = buildTestExtension({ name: `long-discussion-${PART}` });
const ctx = await setup({ name: `long-discussion-${PART}`, probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings()); await t.settings.giveConsent(rec.origin, rec.whatId);
    await t.useDrive(); return true;`);
  const pageT = await tab(b, server.url('/pages/dessin.html'));
  await sleep(900);
  const { windowId, id: tabId } = await T("return t.tabByUrl('dessin.html');");
  await b.send('Target.activateTarget', { targetId: pageT.targetId });
  await sleep(300);

  if (PART !== 'long') {
  const first = []; // messages of the first turn of each request
  const turns = [];
  const mixes = []; // the log's line that says where the input went
  scripted.usageIn = 9000;
  for (let i = 0; i < N; i++) {
    scripted.requests.length = 0;
    scripted.replies = [
      { text: `${strokes(i, 0)}\n`, thinking: 'réflexion '.repeat(40) },
      { text: `${strokes(i, 1)}\n` },
      { text: `${strokes(i, 2)}\n` },
      `say "Dessin numéro ${i} terminé."\ndone\n`, 'done\n', 'done\n'];
    await T(`return t.tasks.startTask({ id: 'long-${i}', request: 'dessine la forme numéro ${i}', windowId: ${windowId}, tabId: ${tabId} });`);
    const end = await waitFor(async () => { const x = await T('const x = t.tasks.getState().task; return x && { id: x.id, status: x.status };'); return x?.id === `long-${i}` && !['en_cours', 'en_pause'].includes(x.status) && x; }, 30000);
    if (end?.status !== 'terminee') console.log(`  (demande ${i} : ${end?.status})`);
    first.push(scripted.requests[0]?.body?.messages ?? []);
    turns.push(scripted.requests.length);
    mixes.push(((await T(`return t.tasks.journal('long-${i}');`))?.text ?? '').split('\n').find((l) => /^(Entrée|Input), /.test(l)) ?? '');
    if (process.env.DUMP && i === 2) console.log(scripted.requests.at(-1).body.messages.slice(-4).map((m) => `[${m.role}] ${textOf(m)}`).join('\n').slice(0, 5000));
  }
  const sizes = first.map(tokens);
  console.log(`  tokens envoyés au 1er tour de chaque demande (≈) : ${sizes.join(' · ')} ; tours : ${turns.join(' ')}`);
  const last = first.at(-1);
  const all = last.map(textOf).join('\n');
  check('L1. Sept dessins à la suite : le premier envoi reste sous 26 000 tokens', sizes.every((n) => n > 0 && n <= 26000), sizes);
  const missing = Array.from({ length: N - 1 }, (_, i) => i).filter((i) => !all.includes(`dessine la forme numéro ${i}`) || !all.includes(`Dessin numéro ${i} terminé.`));
  check('L2. Toutes les demandes et toutes les réponses passées sont encore là', missing.length === 0, { missing });
  const prev = strokes(N - 2, 0).split('\n');
  const drags = [...prev, ...strokes(N - 2, 1).split('\n'), ...strokes(N - 2, 2).split('\n')].filter((x) => x.startsWith('drag'));
  check('L3. La demande juste avant est entière : commandes et résultats', drags.every((d) => all.split(d).length - 1 >= 2), drags.map((d) => all.split(d).length - 1));
  check('L4. Consignes de dessin présentes, une seule fois', first.every((ms) => ms.map(textOf).join('\n').split(DRAW).length - 1 === 1), first.map((ms) => ms.map(textOf).join('\n').split(DRAW).length - 1));
  const isSummary = (m) => m.role === 'user' && /résumée, sans les lectures|summarized, without page/.test(textOf(m));
  // Two requests in a row with no new summary: what the first one sent is the start of the second.
  // (Made stricter after the first run: it only counted the changes, and let the removal of old images through.)
  const common = (a, c) => { let n = 0; while (n < a.length && n < c.length && bare(a[n]) === bare(c[n])) n += 1; return n; };
  const runs = first.slice(1).map((ms, i) => ({ de: i, vers: i + 1, longueur: first[i].length, commun: common(first[i], ms), resume: ms.filter(isSummary).length > first[i].filter(isSummary).length }));
  const summarized = runs.filter((r) => r.resume);
  check('L5. Sans nouveau résumé, le début envoyé est identique (cache) ; un résumé n\'arrive pas à chaque demande', summarized.length >= 1 && summarized.length <= N / 2 && runs.every((r) => r.resume || r.commun === r.longueur), runs);
  const summaries = first.map((ms) => ms.filter(isSummary).map(textOf));
  check('L6. Un résumé écrit ne change plus', summaries.at(-1).length >= 3 && summaries.every((s) => s.every((x, i) => x === summaries.at(-1)[i])), summaries.map((s) => s.length));
  check('L7. Les messages alternent, le premier vient de la personne', first.every((ms) => ms.every((m, i) => m.role === (i % 2 ? 'assistant' : 'user'))), first.map((ms) => ms.map((m) => m.role[0]).join('')));
  const added = (l) => [...l.matchAll(/([\d\s\u202f\u00a0,]+) \((?:< )?\d+\s?%\)/g)].reduce((n, x) => n + Number(x[1].replace(/\D/g, '')), 0);
  console.log(`  ${mixes.at(-1)}`);
  check('L8. Journal : pas d\'anciennes demandes au premier dessin, elles pèsent le plus au dernier ; la somme fait le total',
    mixes[0] && !/anciennes demandes|earlier requests/.test(mixes[0]) && /: (anciennes demandes|earlier requests) /.test(mixes.at(-1))
    && mixes.every((l, i) => Math.abs(added(l) - turns[i] * 9000) <= 10), { premier: mixes[0], dernier: mixes.at(-1), sommes: mixes.map(added), turns });
  }

  // L9: a discussion of its own.
  if (PART !== 'seven') {
  await T(`await t.tasks.resetThread(${tabId}); return true;`);
  scripted.usageIn = 0;
  const run = async (id, request, replies) => {
    scripted.requests.length = 0;
    scripted.replies = [...replies];
    await T(`return t.tasks.startTask({ id: '${id}', request: ${J(request)}, windowId: ${windowId}, tabId: ${tabId} });`);
    await waitFor(async () => { const x = await T('const x = t.tasks.getState().task; return x && { id: x.id, status: x.status };'); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status); }, 60000);
    return scripted.requests.map((q) => q.body.messages);
  };
  const big = await run('big', 'dessine une grande affiche', [...Array.from({ length: 27 }, (_, k) => `drag ${120 + k} 150 ${220 + k} 210\nsay "${'détail '.repeat(420)}${k}"\n`), 'say "Grande affiche terminée."\ndone\n', 'done\n', 'done\n']);
  const after = await run('after', 'trop simpliste je trouve', ['done\n']);
  const held = (after[0] ?? []).map(textOf).join('\n');
  console.log(`  L9 : la longue demande finit à ≈ ${tokens(big.at(-1) ?? [])} tokens en ${big.length} tours ; sa suite commence à ≈ ${tokens(after[0] ?? [])}`);
  check('L9. Une longue demande puis une suite : la suite part légère, et sait ce qui a été fait', big.length >= 28 && tokens(big.at(-1)) > 20000 && tokens(after[0] ?? []) < 12000 && held.includes('dessine une grande affiche') && held.includes('Grande affiche terminée.') && held.split('drag').length > 5, { tours: big.length, avant: tokens(big.at(-1) ?? []), apres: tokens(after[0] ?? []) });
  }
} catch (e) {
  check('Déroulement de la suite', false, e.stack);
} finally {
  scripted.usageIn = 0;
  await teardown(ctx);
}
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length}`);
process.exitCode = ok === results.length ? 0 : 1;
