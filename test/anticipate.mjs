// Anticipation (Dec 21 2026, Fable's study, "ajoute A + C + D au lot"). Frozen scenarios, written
// before the code. Pure scenarios in test/unit/anticipation.test.mjs. Here, through the worker:
// the panel's signal is t.anticipate.signal({ tabId, windowId, text }) — sent on focus of the
// request box (text '') and after a pause in typing (the text so far).
//
//  A2. Pre-read, then submit: turn 1 carries the page reading, and the task says the reading
//      made in advance was used.
//  A3. Pre-read, the page changes, submit: the reading sent is the fresh one (new text in it).
//  A4. Pre-read on one tab, submit on another: the other tab's reading is never used.
//  A5. Focus only, no submit (C and D off): no request at all to the brain, nothing on the page.
//  C1. Cache warm on: one signal = one short request (no command read, no task), a second signal
//      soon after sends nothing more.
//  C2. Cache warm off: a signal sends nothing.
//  D3. Think ahead on: a signal with "dessine X", then submit the same words: turn 1 is the
//      answer prepared in advance (one request for it, not two), and its lines run only after submit.
//  D4. Think ahead on: a signal with one text, then submit another: the prepared answer is
//      dropped, a new turn 1 is asked, the dropped one is noted with its tokens in the log.
//  D5. Think ahead on: the prepared answer holds an action, and nothing is submitted:
//      nothing happens on the page.
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const dir = buildTestExtension({ name: 'anticipate' });
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 900)}`}`); };
const J = JSON.stringify;
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(80); } }

const ctx = await setup({ name: 'anticipate', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  const set = (anticipate) => T(`await t.settings.setSettings({ provider: 'anthropic', image: 'standard', anticipate: ${J(anticipate)}, anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    const rec = t.settings.recipient(await t.settings.getSettings()); await t.settings.giveConsent(rec.origin, rec.whatId); return true;`);
  await set({ warmCache: false, thinkAhead: false });
  await T(`await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)}); await t.tasks.setMode('drive'); return true;`);
  const task = () => T('return t.tasks.getState().task;');
  const lines = (x) => (x?.steps ?? []).filter((s) => s.kind === 'line').map((s) => ({ line: s.line, ok: s.result?.ok, msg: s.result?.message }));
  const journal = () => T('return t.journal(t.tasks.getState().task);');
  let k = 0;
  const open = async (file) => {
    const pt = await tab(b, server.url(`/pages/${file}`));
    await sleep(800);
    const tb = await T(`return t.tabByUrl(${J(file)});`);
    await b.send('Target.activateTarget', { targetId: pt.targetId });
    const page = (expr) => T(`return (await chrome.scripting.executeScript({ target: { tabId: ${tb.id} }, world: 'MAIN', func: () => ${expr} }))[0].result;`);
    const signal = (text = '') => T(`return await t.anticipate.signal({ tabId: ${tb.id}, windowId: ${tb.windowId}, text: ${J(text)} });`);
    const submit = async (request) => {
      const id = `ant-${++k}`;
      await T(`return t.tasks.startTask({ id: ${J(id)}, request: ${J(request)}, windowId: ${tb.windowId}, tabId: ${tb.id} });`);
      return waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, 30000);
    };
    const front = () => b.send('Target.activateTarget', { targetId: pt.targetId });
    return { tb, page, signal, submit, front };
  };
  const brainCalls = () => scripted.requests.filter((q) => !q.warm);
  const reset = (replies = []) => { scripted.replies = [...replies]; scripted.requests = []; };

  const G = await open('gestures.html');
  await G.page('(window.log = [], true)');

  // A5 first: nothing sent on focus alone.
  reset();
  await G.signal('');
  await sleep(1500);
  check('A5. Focus seul, C et D éteints : aucune requête au cerveau, rien sur la page', scripted.requests.length === 0 && !(await G.page('window.log.length')), { n: scripted.requests.length });

  // A2.
  reset(['done\n']);
  await G.signal('');
  await sleep(600);
  let x = await G.submit('regarde');
  let first = brainCalls()[0]?.lastText ?? J(brainCalls()[0]?.body ?? '');
  check('A2. Lecture en avance puis demande : le tour 1 porte la lecture, la tâche dit qu\'elle a servi', x?.status === 'terminee' && /champ|Gestes|gestes/i.test(first) && x?.anticipated?.read === true, { status: x?.status, anticipated: x?.anticipated, first: first.slice(0, 300) });

  // A3.
  reset(['done\n']);
  await G.signal('');
  await sleep(600);
  // In continuous view turn 1 carries the visible elements (no page text): a new button shows the read is fresh.
  await G.page('(document.getElementById("bar").insertAdjacentHTML("beforeend", "<button id=nouveau>Bouton ajouté après la lecture</button>"), true)');
  await sleep(300);
  x = await G.submit('regarde');
  first = J(brainCalls()[0]?.body ?? '');
  check('A3. La page change après la lecture en avance : c\'est la lecture fraîche qui part', /Bouton ajouté après la lecture/.test(first) && x?.anticipated?.read !== true, { first: first.slice(0, 400), anticipated: x?.anticipated });

  // A4.
  const O = await open('simon.html');
  reset(['done\n']);
  await G.signal('');
  await sleep(600);
  await O.front();
  x = await O.submit('regarde');
  first = J(brainCalls()[0]?.body ?? '');
  check('A4. Lecture en avance sur un onglet, demande sur un autre : jamais réutilisée', x?.status === 'terminee' && x?.anticipated?.read !== true && !/Bouton ajouté après la lecture/.test(first), { anticipated: x?.anticipated });

  // C2, then C1.
  await G.front();
  reset();
  await G.signal('');
  await sleep(1200);
  check('C2. Cache éteint : un signal n\'envoie rien', scripted.requests.length === 0, scripted.requests.length);
  await set({ warmCache: true, thinkAhead: false });
  reset();
  await G.signal('');
  await sleep(1500);
  await G.signal('');
  await sleep(1200);
  const warms = scripted.requests.filter((q) => q.warm);
  check('C1. Cache allumé : un signal = une requête courte, sans tâche ; pas de seconde juste après', warms.length === 1 && scripted.requests.length === 1 && (warms[0]?.body?.max_tokens ?? 99) <= 1 && !(await task())?.status?.startsWith?.('en_'), { n: scripted.requests.length, warm: warms[0]?.body?.max_tokens });

  // D5, D3, D4 (think ahead on, cache off so the counts are clear).
  await set({ warmCache: false, thinkAhead: true });
  await G.page('(window.log = [], true)');
  reset(['clickxy 300 300\ndone\n', 'done\n']);
  await G.signal('clique en haut à gauche');
  await sleep(2500);
  check('D5. Réponse préparée avec une action, rien de validé : rien n\'arrive sur la page', brainCalls().length === 1 && !(await G.page('window.log.filter((e) => e.type === "pointerdown").length')), { calls: brainCalls().length });
  const sentEarly = brainCalls().length;
  x = await G.submit('clique en haut à gauche');
  const pd = await G.page('window.log.filter((e) => e.type === "pointerdown").length');
  check('D3. Même demande validée : le tour 1 est la réponse préparée (une seule requête), ses lignes jouent après',
    sentEarly === 1 && brainCalls().length === 2 && pd === 1 && x?.anticipated?.think === 'used' && lines(x).some((l) => l.line === 'clickxy 300 300' && l.ok), { calls: brainCalls().length, pd, anticipated: x?.anticipated, ls: lines(x) });
  await G.page('(window.log = [], true)');
  reset(['clickxy 300 300\ndone\n', 'done\n']);
  await G.signal('clique en haut');
  await sleep(2500);
  x = await G.submit('ne clique nulle part');
  const jr = String(await journal());
  check('D4. Autre demande validée : la réponse préparée est jetée, un nouveau tour 1, noté dans le journal avec ses tokens',
    brainCalls().length === 2 && x?.anticipated?.think === 'dropped' && !(await G.page('window.log.filter((e) => e.type === "pointerdown").length')) && /anticip/i.test(jr) && /tokens/.test(jr.split('\n').find((l) => /anticip/i.test(l)) ?? ''),
    { calls: brainCalls().length, anticipated: x?.anticipated, jr: jr.split('\n').filter((l) => /anticip/i.test(l)) });
} finally {
  await teardown(ctx);
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
