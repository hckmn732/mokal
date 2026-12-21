// Lot 5: the task's own tabs. Frozen scenario list (written before running):
//  1. tab open (same site): a new tab opens in the task's window, in a tab group named
//     "Mokal", and the task continues there.
//  2. You were looking at the task's tab: the new tab is shown.
//  3. The next message to the brain lists the task's tabs, [1] and [2], "here" on tab 2.
//  4. Comparing three pages (tab open ×3, observe each): the brain receives the three prices.
//  5. tab switch 1: back to the starting tab; the reading is that of tab 1.
//  6. tab switch 9 (no such tab): refused (tab_unknown); your other tab is not touched.
//  7. tab close 1: refused, it is where the task started.
//  8. tab close 2 while working in tab 2: the tab closes, the task goes back to tab 1 and
//     goes on to done.
//  9. Task working while you look at another tab: tab open leaves your tab on screen.
// 10. After the task: its tabs stay open and share the discussion of tab 1 (a request
//     typed in tab 2 continues it).
// 11. Guide: tab open refused, with the reason.
// 12. tab open to an address that neither the request nor the page gives: confirmation
//     asked; declined, no new tab.
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { openDiscussion } from './discussion.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const dir = buildTestExtension({ name: 'own-tabs' });
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 900)}`}`); };
const J = JSON.stringify;
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(100); } }

const ctx = await setup({ name: 'own-tabs', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings());
    await t.settings.giveConsent(rec.origin, rec.whatId);
    return t.autoAllowSensitive(true);`);

  const url = (p) => server.url(`/pages/${p}`);
  const page1 = await tab(b, url('nav-a.html?lot5=1'));
  await sleep(800);
  const yours = await tab(b, url('nav-b.html?lot5=yours'));
  await sleep(800);
  const T1 = await T("return t.tabByUrl('nav-a.html?lot5=1');");
  const TY = await T("return t.tabByUrl('nav-b.html?lot5=yours');");
  const win = T1.windowId;
  await b.send('Target.activateTarget', { targetId: page1.targetId });
  // Real side panel: confirmations are answered there.
  const { A: P } = await openDiscussion(b, ctx.id, win, page1.targetId);
  await b.send('Target.activateTarget', { targetId: page1.targetId });
  await sleep(400);

  const task = () => T('return t.tasks.getState().task;');
  const waitEnd = (id, ms = 25000) => waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, ms);
  const lines = (x) => (x?.steps ?? []).filter((s) => s.kind === 'line').map((s) => ({ line: s.line, ...s.result }));
  const active = () => T(`const [x] = await chrome.tabs.query({ active: true, windowId: ${win} }); return x ? { id: x.id, url: x.url } : null;`);
  const tabsOf = () => T(`return (await chrome.tabs.query({ windowId: ${win} })).map((x) => ({ id: x.id, url: x.url, groupId: x.groupId, active: x.active }));`);
  let k = 0;
  let lastStart = null;
  const start = async (replies, { mode = 'drive', request = 'compare les prix de la lampe', tabId = T1.id } = {}) => {
    await T(`await t.tasks.setMode(${J(mode)}); return true;`);
    scripted.replies = [...replies];
    scripted.requests = [];
    const id = `lot5-${++k}`;
    lastStart = await T(`return t.tasks.startTask({ id: ${J(id)}, request: ${J(request)}, windowId: ${win}, tabId: ${tabId} });`);
    return id;
  };

  // 1 to 5, 7, 8: one task.
  let id = await start([
    `tab open "${url('prix-a.html')}"\n`,
    'observe\n',
    `tab open "${url('prix-b.html')}"\n`,
    'observe\n',
    `tab open "${url('prix-c.html')}"\n`,
    'observe\n',
    'tab switch 1\n',
    'observe\n',
    'tab close 1\n',
    'tab switch 2\n',
    'tab close 2\n',
    'observe\n',
    'say "La moins chère est chez Beta."\ndone\n',
  ]);
  const shown2 = await waitFor(async () => { const a = await active(); return a?.url?.includes('prix-a') && a; }, 10000);
  let x = await waitEnd(id, 40000);
  const L = lines(x);
  const tabsNow = await tabsOf();
  const opened = tabsNow.filter((y) => /prix-[abc]\.html/.test(y.url));
  const openA = L.find((s) => s.line.startsWith('tab open') && s.line.includes('prix-a'));
  const groupIds = [...new Set(opened.map((y) => y.groupId))];
  const group = groupIds.length === 1 && groupIds[0] !== -1 ? await T(`return chrome.tabGroups.get(${groupIds[0]});`) : null;
  check('1. tab open : nouvel onglet dans la fenêtre de la tâche, groupe « Mokal », la tâche y continue', openA?.ok && group?.title === 'Mokal' && opened.length >= 2, { openA, groupIds, group, opened });
  const reqAfterOpen = scripted.requests[1]?.lastText ?? '';
  check('2. Vous regardiez l\'onglet de la tâche : le nouvel onglet est affiché', !!shown2, { L: L.slice(0, 3) });
  check('3. Le message suivant liste les onglets [1] et [2], « ici » sur le 2', /\[1\]/.test(reqAfterOpen) && /\[2\][^·]*(←)/.test(reqAfterOpen), reqAfterOpen.slice(-400));
  const all = scripted.requests.map((q) => q.lastText ?? '').join('\n');
  check('4. Comparaison de trois pages : le cerveau reçoit les trois prix', ['24,90', '19,50', '31,00'].every((p) => all.includes(p)), { found: ['24,90', '19,50', '31,00'].filter((p) => all.includes(p)) });
  const sw1 = L.find((s) => s.line === 'tab switch 1');
  const readAfterSwitch = scripted.requests[8]?.lastText ?? '';
  check('5. tab switch 1 : retour à l\'onglet de départ, la lecture est celle de l\'onglet 1', sw1?.ok && readAfterSwitch.includes('Page A') && !readAfterSwitch.includes('31,00') && !readAfterSwitch.includes('Lampe Halo'), { sw1, read: readAfterSwitch.slice(0, 300) });
  const c1 = L.find((s) => s.line === 'tab close 1');
  check('7. tab close 1 : refusé, c\'est l\'onglet de départ', c1?.ok === false && c1.code === 'tab_not_closable', c1);
  const c2 = L.find((s) => s.line === 'tab close 2');
  const aGone = !tabsNow.some((y) => /prix-a\.html/.test(y.url));
  check('8. tab close 2 dans l\'onglet 2 : fermé, retour à l\'onglet 1, la tâche va jusqu\'à done', c2?.ok && aGone && x?.status === 'terminee' && x?.target?.tabId === T1.id, { c2, aGone, status: x?.status, target: x?.target?.tabId });
  const t2 = opened.find((y) => /prix-b\.html/.test(y.url));
  const convs = await T('return t.tasks.getState().convs;');
  check('10a. Après la tâche : ses onglets restent ouverts (b et c)', !!t2 && opened.some((y) => /prix-c\.html/.test(y.url)), opened);
  check('10b. Les onglets de la tâche partagent la discussion de l\'onglet 1', !!t2 && convs?.[t2.id] && convs[t2.id] === convs[T1.id], { convs, t2: t2?.id, t1: T1.id });

  // 10c. A request typed in tab 2 continues the same discussion.
  if (t2) {
    // Corrected after the first run: a request is typed in the tab you are looking at, so
    // tab 2 is shown first (a request for a tab not shown is refused: target_not_visible).
    await T(`await chrome.tabs.update(${t2.id}, { active: true }); return true;`);
    await sleep(300);
    id = await start(['done\n'], { request: 'et chez Beta ?', tabId: t2.id });
    x = await waitEnd(id);
    check('10c. Une demande tapée dans l\'onglet 2 continue la même discussion', x?.conv && x.conv === convs[T1.id], { conv: x?.conv, t1conv: convs[T1.id], start: lastStart, status: x?.status });
  } else check('10c. Une demande tapée dans l\'onglet 2 continue la même discussion', false, 'pas d\'onglet 2');

  // 6. A tab that is not the task's.
  await b.send('Target.activateTarget', { targetId: page1.targetId });
  await sleep(300);
  const yourUrl = (await T(`return (await chrome.tabs.get(${TY.id})).url;`));
  id = await start(['tab switch 9\n', 'done\n']);
  x = await waitEnd(id);
  const s9 = lines(x).find((s) => s.line === 'tab switch 9');
  check('6. tab switch 9 : refusé (tab_unknown), votre autre onglet n\'est pas touché', s9?.ok === false && s9.code === 'tab_unknown' && (await T(`return (await chrome.tabs.get(${TY.id})).url;`)) === yourUrl, s9);

  // 9. You look at another tab while the task works.
  await b.send('Target.activateTarget', { targetId: page1.targetId });
  await sleep(300);
  id = await start([`wait 2500\ntab open "${url('prix-c.html?hidden=1')}"\n`, 'observe\n', 'done\n']);
  await sleep(700);
  await b.send('Target.activateTarget', { targetId: yours.targetId });
  x = await waitEnd(id);
  const shown9 = await active();
  const o9 = lines(x).find((s) => s.line.startsWith('tab open'));
  check('9. Vous regardez un autre onglet : tab open laisse votre onglet à l\'écran', o9?.ok && shown9?.id === TY.id, { o9, shown9, yours: TY.id });

  // 11. Guide.
  await b.send('Target.activateTarget', { targetId: page1.targetId });
  await sleep(300);
  const before11 = (await tabsOf()).length;
  id = await start([`tab open "${url('prix-a.html?guide=1')}"\n`, 'done\n'], { mode: 'guide' });
  x = await waitEnd(id);
  const g11 = lines(x).find((s) => s.line.startsWith('tab open'));
  check('11. Guide : tab open refusé, avec la raison', g11?.ok === false && g11.code === 'guide_no_action' && (await tabsOf()).length === before11, g11);

  // 12. Address chosen by the model: confirmation; declined, no new tab.
  const before12 = (await tabsOf()).length;
  const other = server.url('/pages/nav-c.html?lot5=12', '127.0.0.3');
  id = await start([`tab open "${other}"\n`, 'done\n'], { request: 'lis la page' });
  const conf = await waitFor(() => P("return !$('confirm').hidden && $('confirm-why').textContent;"), 8000);
  await P("$('confirm-no').click(); return true;");
  x = await waitEnd(id);
  const c12 = lines(x).find((s) => s.line.startsWith('tab open'));
  check('12. Adresse choisie par le modèle : confirmation ; refusée, pas de nouvel onglet', !!conf && c12?.code === 'confirmation_declined' && (await tabsOf()).length === before12, { conf, c12 });
} finally {
  await teardown(ctx);
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
