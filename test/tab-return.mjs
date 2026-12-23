// Dec 22 2026: "I go to a new tab, I come back to the old one and my chat is gone", then "every
// request looks like a new session". Frozen scenario list, written before the code:
//  R1. Three requests in a row in one tab: a single discussion, all three on screen, and the third
//      call to the brain carries the first two.
//  R2. Chrome's "New tab" page, then back: the discussion is there.
//  R3. The task opened a tab (they share the discussion). A request typed in that second tab, then
//      back to the first: its chat is still there, with the new request; and the other way round.
//  R4. The worker is put to sleep while you look at another tab, then back: the chat is there.
//  R7. (added after the first run, which showed that the worker's sleep erased the numbers of the
//      requests and of their chats) After that sleep: "Replay" on the first request replays that one,
//      and the logs of the chat are all there.
//  R5. Chrome discards the tab to save memory while you look elsewhere, then back: the chat is
//      there, and the next request continues it.
//  R6. "New discussion" in one of two tabs that share: only that tab starts afresh.
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { openDiscussion } from './discussion.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const dir = buildTestExtension({ name: 'tab-return' });
const results = [];
const J = JSON.stringify;
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 700)}`}`); };
async function waitFor(fn, ms = 6000) { const end = Date.now() + ms; for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(80); } }

const ctx = await setup({ name: 'tab-return', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  let sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings()); await t.settings.giveConsent(rec.origin, rec.whatId);
    await t.useDrive(); return true;`);
  const pageA = await tab(b, server.url('/pages/nav-a.html?retour=1'));
  await sleep(800);
  const A = await T("return t.tabByUrl('nav-a.html');");
  const { A: P } = await openDiscussion(b, ctx.id, A.windowId, pageA.targetId);
  const state = () => T('return t.tasks.getState();');
  const show = async (id) => { await T(`await chrome.tabs.update(${id}, { active: true }); return true;`); await sleep(500); };
  const shown = () => P("return { welcome: !!document.querySelector('#conversation .welcome'), text: $('conversation').textContent, tokens: $('composer-tokens').textContent };");
  const sees = (...words) => waitFor(async () => { const s = await shown(); return !s.welcome && words.every((w) => s.text.includes(w)) && s; }, 3000);
  const ask = async (text, replies) => {
    scripted.replies = [...replies];
    const n0 = scripted.requests.length;
    const before = (await state()).task?.id;
    await P(`$('request').value = ${J(text)}; $('ask').requestSubmit(); return true;`);
    const x = await waitFor(async () => { const s = await state(); return s.task && s.task.id !== before && !['en_cours', 'en_pause'].includes(s.task.status) && s.task; }, 12000);
    await sleep(250);
    return { x, all: scripted.requests.slice(n0).map((r) => J(r.body?.messages ?? [])).join('\n') };
  };

  // R1.
  const a1 = await ask('demande un', ['say "réponse un"\ndone\n']);
  const a2 = await ask('demande deux', ['say "réponse deux"\ndone\n']);
  const a3 = await ask('demande trois', ['say "réponse trois"\ndone\n']);
  const s1 = await sees('réponse un', 'réponse deux', 'réponse trois');
  check('R1. Trois demandes de suite : une seule discussion, tout est affiché, le cerveau reçoit les précédentes',
    a1.x?.conv && a1.x.conv === a2.x?.conv && a2.x.conv === a3.x?.conv && !!s1 && /demande un/.test(a3.all) && /demande deux/.test(a3.all),
    { convs: [a1, a2, a3].map((q) => q.x?.conv), s: s1 ?? await shown() });

  // R2.
  const blank = await T(`return (await chrome.tabs.create({ windowId: ${A.windowId}, active: true })).id;`);
  await sleep(900);
  const away = await shown();
  await show(A.id);
  check('R2. Page « Nouvel onglet » puis retour : la discussion est là', away.welcome && !!(await sees('réponse un', 'réponse trois')), { away, back: await shown() });
  await T(`await chrome.tabs.remove(${blank}); return true;`);
  await sleep(300);

  // R3.
  const o = await ask(`ouvre ${server.url('/pages/nav-b.html?retour=2')}`, [`tab open "${server.url('/pages/nav-b.html?retour=2')}"\n`, 'say "onglet ouvert"\ndone\n']);
  const B = await waitFor(() => T("return t.tabByUrl('nav-b.html?retour=2');"), 4000);
  await show(B.id);
  const inB = await sees('réponse un', 'onglet ouvert');
  await ask('demande depuis B', ['say "réponse depuis B"\ndone\n']);
  await show(A.id);
  const backA = await sees('réponse un', 'réponse depuis B');
  check('R3a. Demande dans l\'onglet ouvert par la tâche, puis retour au premier : son chat est là', o.x?.status === 'terminee' && !!inB && !!backA, { status: o.x?.status, inB: !!inB, back: await shown(), convs: (await state()).convs });
  await ask('demande depuis A', ['say "réponse depuis A"\ndone\n']);
  await show(B.id);
  check('R3b. Et dans l\'autre sens', !!(await sees('réponse un', 'réponse depuis A')), { back: await shown(), convs: (await state()).convs });

  // R4.
  await show(A.id);
  await show(B.id);
  await sleep(300);
  await b.send('Target.closeTarget', { targetId: (await b.extensionWorker(ctx.id)).targetId }).catch(() => {});
  await sleep(1200);
  sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  await show(A.id);
  check('R4. Worker endormi pendant ce temps : la discussion est là au retour', !!(await sees('réponse un', 'réponse depuis B')), { back: await shown(), convs: (await state()).convs, A: A.id, B: B.id });

  // R7.
  const seven = await T(`const h = t.tasks.getState().history; const first = h.find((x) => x.request === 'demande un');
    const j = await t.tasks.chatJournal(t.tasks.getState().convs[${A.id}]); return { ids: new Set(h.map((x) => x.id)).size, n: h.length, first: first?.id ?? null, text: j.text ?? j.message };`);
  scripted.replies = ['say "rejoué"\ndone\n'];
  await T(`return t.tasks.replay({ historyId: ${J(seven.first)}, id: 'rejeu-7', windowId: ${A.windowId}, tabId: ${A.id} });`);
  const again = await waitFor(async () => { const s = await state(); return s.task?.id === 'rejeu-7' && s.task.status === 'terminee' && s.task.request; }, 8000);
  check('R7. Après ce sommeil : « Rejouer » reprend la bonne demande, tous les journaux du chat sont là',
    again === 'demande un' && seven.ids === seven.n && ['demande un', 'demande trois', 'demande depuis B'].every((x) => seven.text.includes(x)), { again, ...seven, text: seven.text.slice(0, 200) });

  // R5.
  await show(B.id);
  const after = await T(`const x = await chrome.tabs.discard(${A.id}); await new Promise((r) => setTimeout(r, 500)); return { id: x?.id ?? null, all: (await chrome.tabs.query({})).map((y) => ({ id: y.id, d: y.discarded, u: y.url })) };`);
  const A2 = after.all.find((y) => /nav-a\.html/.test(y.u ?? ''))?.id;
  console.log(`     onglet mis en veille : ${A.id} → ${A2} (${after.all.find((y) => y.id === A2)?.d ? 'en veille' : 'actif'})`);
  await show(A2);
  await sleep(900);
  const back5 = await sees('réponse un');
  const five = await ask('demande après veille', ['say "réponse après veille"\ndone\n']);
  check('R5. Onglet mis en veille par Chrome : discussion là au retour, et la suite continue', !!back5 && five.x?.conv === a1.x?.conv, { A: A.id, A2, back: await shown(), conv: five.x?.conv, was: a1.x?.conv });

  // R6.
  await P("$('new-chat').click(); return true;");
  await waitFor(async () => !((await state()).convs ?? {})[A2], 3000);
  const fresh = await shown();
  await show(B.id);
  check('R6. « Nouvelle discussion » dans un des deux onglets : l\'autre garde la sienne', fresh.welcome && !!(await sees('réponse un')), { fresh, back: await shown(), convs: (await state()).convs });
} finally {
  await teardown(ctx);
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
