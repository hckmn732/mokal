// Dec 22 2026: "every request looks like a new session in Recent", "copy all the logs of a chat",
// "a tab opened from another keeps its context, compacted, to hand over if needed". Scenario list
// written after the first version of the code, before its first run:
//  C1. Three requests in a tab, one in another: "Recent" shows two lines, named by the first
//      request, with their number.
//  C2. A click on the line opens the whole chat, its three requests in order.
//  C3. History: the chat is one line, its three requests inside, in order; the other one is direct.
//  C4. A search finds a request inside its chat, open on it.
//  C5. "Copy all the logs" of the history: the three logs in order, after their total.
//  C6. The same from the ⋯ menu of the discussion on screen.
//  C7. The chat continued in the second tab: the first tab keeps it too.
//  C8. The tokens line opens its detail: requests, turns, the heaviest first; a second click closes it.
//  C9. A link opened in a new tab: the panel says which chat it comes from; the brain is told there is
//      one, without its content.
// C10. "help before": the brain receives the summary of that chat, and answers.
// C11. "New discussion" in that tab: no link any more, on screen or for the brain.
// C12. A tab opened on its own (no opener): no link. (Corrected after the first run: a tab created
//      by the test tool has an opener in Chrome; this one is created by the extension.)
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { openDiscussion } from './discussion.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const dir = buildTestExtension({ name: 'chats' });
const results = [];
const J = JSON.stringify;
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 900)}`}`); };
async function waitFor(fn, ms = 5000) { const end = Date.now() + ms; for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(80); } }

const ctx = await setup({ name: 'chats', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings()); await t.settings.giveConsent(rec.origin, rec.whatId);
    await t.useDrive(); return true;`);
  const pageA = await tab(b, server.url('/pages/nav-a.html?chats=1'));
  await sleep(800);
  const A = await T("return t.tabByUrl('nav-a.html');");
  const { A: P } = await openDiscussion(b, ctx.id, A.windowId, pageA.targetId);
  await P("window.__copied = null; navigator.clipboard.writeText = async (s) => { window.__copied = s; }; return true;");
  const state = () => T('return t.tasks.getState();');
  const show = async (id) => { await T(`await chrome.tabs.update(${id}, { active: true }); return true;`); await sleep(500); };
  const recents = () => P("return [...document.querySelectorAll('.recent')].map((r) => ({ req: r.querySelector('.r-req').textContent, meta: r.querySelector('.r-meta').textContent }));");
  const turns = () => P("return [...document.querySelectorAll('#conversation .turn .msg-user')].map((n) => n.textContent.trim());");
  const ask = async (text, replies, usageIn = 1000) => {
    scripted.replies = [...replies];
    scripted.usageIn = usageIn;
    const n0 = scripted.requests.length;
    const before = (await state()).task?.id;
    await P(`$('request').value = ${J(text)}; $('ask').requestSubmit(); return true;`);
    const x = await waitFor(async () => { const s = await state(); return s.task && s.task.id !== before && !['en_cours', 'en_pause'].includes(s.task.status) && s.task; }, 12000);
    await sleep(250);
    return { x, sent: scripted.requests.slice(n0).map((r) => J(r.body?.messages ?? [])) };
  };

  await ask('dessine un chat', ['say "chat dessiné"\ndone\n'], 1000);
  await ask('ajoute un chapeau', ['say "chapeau ajouté"\n', 'done\n'], 5000);
  const third = await ask('go', ['say "c\'est parti"\ndone\n'], 2000);
  await tab(b, server.url('/pages/nav-b.html?chats=2'));
  await sleep(900);
  const B = await T("return t.tabByUrl('nav-b.html?chats=2');");
  await ask('traduis la page', ['say "traduite"\ndone\n']);

  // C1. From a third tab, which has no chat.
  await T(`await chrome.tabs.create({ windowId: ${A.windowId}, url: ${J(server.url('/pages/nav-c.html?chats=3'))} }); return true;`);
  await sleep(900);
  const C = await T("return t.tabByUrl('nav-c.html?chats=3');");
  const c1 = await waitFor(async () => { const r = await recents(); return r.length && r; });
  check('C1. Récemment : une ligne par chat, nommée par sa première demande',
    c1?.length === 2 && c1[0].req === 'traduis la page' && /^1 demande ·/.test(c1[0].meta) && c1[1].req === 'dessine un chat' && /^3 demandes ·/.test(c1[1].meta), c1);
  const lone = await P("return document.querySelector('.from-chat')?.textContent ?? null;");
  check('C12. Onglet ouvert seul : aucun lien', lone === null, lone);

  // C2, C7.
  await P("[...document.querySelectorAll('.recent')].find((r) => /dessine un chat/.test(r.textContent)).querySelector('button').click(); return true;");
  const c2 = await waitFor(async () => { const x = await turns(); return x.length === 3 && x; });
  check('C2. Un clic ouvre tout le chat, ses trois demandes dans l\'ordre', J(c2) === J(['dessine un chat', 'ajoute un chapeau', 'go']), c2 ?? await turns());
  await ask('et une écharpe', ['say "écharpe ajoutée"\ndone\n'], 1000);
  await show(A.id);
  const c7 = await waitFor(async () => { const x = await turns(); return x.length === 4 && x; });
  check('C7. Chat continué dans un autre onglet : le premier le garde, avec la nouvelle demande', c7?.at(-1) === 'et une écharpe', c7 ?? await turns());

  // C8.
  await P("$('composer-tokens').click(); return true;");
  const c8 = await P("return { open: !$('tokens-detail').hidden, p: [...$('tokens-detail').querySelectorAll('p')].map((n) => n.textContent), li: [...$('tokens-detail').querySelectorAll('li')].map((n) => n.textContent), line: $('composer-tokens').textContent };");
  await P("$('composer-tokens').click(); return true;");
  const shut = await P("return $('tokens-detail').hidden;");
  check('C8. Détail des tokens : demandes, tours, la plus lourde d\'abord ; un second clic le ferme',
    c8.open && /4 demandes, 5 tours/.test(c8.p[0]) && /^ajoute un chapeau↑ 10k · 2 tours$/.test(c8.li[0]) && c8.li.length === 4 && c8.p.some((x) => /répartition estimée/.test(x)) && shut, { c8, shut });

  // C6.
  await P("window.__copied = null; document.querySelector('#conversation .copy-chat-journal').click(); return true;");
  const c6 = await waitFor(() => P('return window.__copied;'));

  // C3, C5.
  await P("$('history-btn').click(); return true;");
  const c3 = await waitFor(() => P("return document.querySelector('.h-chat') && { chats: [...document.querySelectorAll('.h-chat')].map((c) => [...c.querySelectorAll('.h-item .h-req')].map((n) => n.textContent)), count: document.querySelector('.h-chat .h-count').textContent, direct: [...document.querySelectorAll('#history-list > .h-item .h-req')].map((n) => n.textContent) };"));
  check('C3. Historique : le chat sur une ligne, ses demandes dedans ; l\'autre est direct',
    J(c3?.chats) === J([['dessine un chat', 'ajoute un chapeau', 'go', 'et une écharpe']]) && c3.count === '4 demandes' && J(c3.direct) === J(['traduis la page']), c3);
  await P("window.__copied = null; document.querySelector('.h-chat .copy-chat-journal').click(); return true;");
  const c5 = await waitFor(() => P('return window.__copied;'));
  const order = ['Mokal · chat · 4 demandes', '1/4', 'dessine un chat', '2/4', 'ajoute un chapeau', '3/4', '4/4', 'et une écharpe'].map((x) => c5?.indexOf(x) ?? -1);
  check('C5. Copier tous les journaux : le total, puis les demandes dans l\'ordre', order.every((n, i) => n >= 0 && (!i || n > order[i - 1])) && !/traduis la page/.test(c5) && /entrée 14.000/.test(c5), { order, c5: c5?.slice(0, 500) });
  check('C6. La même chose depuis le menu ⋯ du chat à l\'écran', !!c6 && c6 === c5, { c6: c6?.slice(0, 300) });

  // C4.
  await P("const s = $('history-search'); s.value = 'chapeau'; s.dispatchEvent(new Event('input')); return true;");
  const c4 = await P("return { open: document.querySelector('#history-list details')?.open, reqs: [...document.querySelectorAll('#history-list .h-item .h-req')].map((n) => n.textContent) };");
  check('C4. La recherche trouve une demande dans son chat', J(c4.reqs) === J(['ajoute un chapeau']), c4);
  await P("const s = $('history-search'); s.value = ''; s.dispatchEvent(new Event('input')); $('history-close').click(); return true;");

  // C9. A real link, clicked in the page, that opens a new tab.
  const pg = await b.attach(pageA.targetId);
  await pg.evaluate(`(() => { const a = document.createElement('a'); a.href = ${J(server.url('/pages/nav-b.html?chats=lien'))}; a.target = '_blank'; a.rel = 'noopener'; document.body.append(a); a.click(); return true; })()`, { userGesture: true });
  const D = await waitFor(() => T("return t.tabByUrl('nav-b.html?chats=lien');"));
  await show(D.id);
  const c9 = await waitFor(() => P("return document.querySelector('.from-chat')?.textContent;"));
  const r9 = await ask('quel est le titre ?', ['say "Page B"\ndone\n']);
  check('C9. Lien ouvert dans un nouvel onglet : le panneau nomme le chat d\'origine, le cerveau sait qu\'il existe, sans son contenu',
    /dessine un chat/.test(c9 ?? '') && /help before/.test(r9.sent[0]) && !/chapeau/.test(r9.sent.join('')), { c9, sent: r9.sent[0]?.slice(-700) });

  // C10.
  const r10 = await ask('continue comme avant', ['help before\nsay "trop tôt"\n', 'say "je vois le chapeau"\ndone\n']);
  check('C10. help before : le cerveau reçoit le résumé du chat d\'origine, puis répond',
    r10.x?.status === 'terminee' && r10.sent.length === 2 && !/chapeau/.test(r10.sent[0]) && /ajoute un chapeau/.test(r10.sent[1]) && /chapeau ajouté/.test(r10.sent[1]) && /écharpe ajoutée/.test(r10.sent[1]), { n: r10.sent.length, status: r10.x?.status, last: r10.sent.at(-1)?.slice(-900) });

  // C11.
  await P("$('new-chat').click(); return true;");
  await waitFor(async () => !((await state()).from ?? {})[D.id], 3000);
  await sleep(300);
  const c11 = await P("return { link: !!document.querySelector('.from-chat'), welcome: !!document.querySelector('.welcome') };");
  const r11 = await ask('bonjour', ['help before\n', 'say "bonjour"\ndone\n']);
  check('C11. « Nouvelle discussion » : plus de lien, à l\'écran ni pour le cerveau', c11.welcome && !c11.link && !/autre, où tu as déjà un chat/.test(r11.sent[0]) && !/chapeau/.test(r11.sent.join('')), { c11, sent: r11.sent.at(-1)?.slice(-500) });
  console.log(`     conv du 3e : ${third.x?.conv ? 'ok' : 'absente'}, onglets ${[A.id, B.id, C.id, D.id].length}`);
} finally {
  await teardown(ctx);
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
