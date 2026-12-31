// Group mode (Dec 21 2026, PLAN_GROUPE.md v2 after Fable's review). Frozen scenario list,
// written before the code:
//  G0. Invariant over the whole suite: every executeScript, insertCSS, captureVisibleTab,
//      debugger.attach and tabCapture stream id is recorded with the tab's scope at the time;
//      none on a tab out of scope, except the call that hides a pill that was there.
//  G1. Default: the pill only on the group's tabs (setting "pill on every page" left on);
//      nothing on a tab out of the group.
//  G2. A page out of the group, side panel open: status line "pas dans le groupe Mokal" and the
//      button "Ajouter au groupe Mokal"; nothing injected.
//  G3. Icon on a tab out of the group (panel closed), Alt+T, Alt+Shift+M: the tab joins the
//      "Mokal" group, the pill shows.
//  G4. "tab open" and a click that opens a tab (followTab): same group; two tasks in a row
//      share the group (one Mokal group in the window).
//  G5. Tab taken out of the group: pill removed; the task running on it pauses (out_of_scope)
//      and resumes by itself when the tab is back.
//  G6. Setting "partout": the old behaviour comes back (pill on every page); "groupe" again: gone.
//  G7. Fallback without tab groups (tabs.group refused as by Opera): the allowed list gives the
//      same results for G1, G2, G3, G5, G12, G25; marked by the icon's tooltip; the global badge
//      is not overridden for that tab.
//  G8. Anticipation: no read in advance out of scope.
//  G9. Discussion opened as a tab: only the tabs in scope are offered as targets.
//  G10a. Group renamed: still in scope. G10b. Group gone: created again on the next call,
//      one Mokal group in the window.
//  G11. Instant voice command out of scope: refused, with the same sentence as G2.
//  G12. Panel open on a group tab, then a tab out of the group: it does not join, nothing
//      injected; back on the group tab: in scope again.
//  G13. Panel open, icon clicked on a tab out of the group: it joins.
//  G14. Request (panel, dictation, "Rejouer", routine) on a page out of scope: refused before any
//      executeScript, nothing sent to the model.
//  G15. (rewritten Dec 30 2026: Live only listens) A request heard by Live out of scope: refused like
//       a typed one, nothing read nor sent.
//  G16. MCP out of scope: mokal_status gives page null; mokal_observe and mokal_task refused.
//  G17. Tab in one of your groups ("Travail"), then called: it stays in its group, joins through
//      the list, is marked; "Retirer de Mokal" takes it out.
//  G18. Pinned tab, then called: it stays pinned, joins through the list.
//  G19. Two windows: one Mokal group per window; a tab dragged alone to the other window leaves;
//      a whole group moved stays in scope.
//  G20. Worker stopped then woken: same scope, no second group, no pill out of scope.
//  G21. Browser restart (simulated: Mokal's session memory forgotten, ids no longer known): the
//      group titled "Mokal" is found again, no duplicate.
//  G22. Collapsed group, Mokal called on another tab: it joins, the group unfolds, the tab shown
//      stays the same.
//  G23. tabs.group fails (simulated "Tabs cannot be edited right now"): the tab joins through the
//      list; the other tabs stay out ("partout" never).
//  G24. Link opened by you from a group tab: Chrome's behaviour recorded; in scope exactly when
//      it landed in the Mokal group. In the fallback, it does not join.
//  G25. The pill's ×: this tab leaves, the other group tabs keep their pill.
//  G26. Removed Dec 21 2026 at the user's request (no notice: nothing was released yet).
//  G27. A group tab navigating to another site: still in scope, and the sensitive-site guardrail
//      still pauses the task there.
import { sleep } from './cdp.mjs';
import { openDiscussion } from './discussion.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const dir = buildTestExtension({ name: 'scope' });
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 900)}`}`); };
const J = JSON.stringify;
async function waitFor(fn, ms = 8000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(100); } }

const ctx = await setup({ name: 'scope', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
let sw;
const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
async function attachWorker() {
  sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object', 10000);
}
try {
  await attachWorker();
  await T(`await t.settings.setSettings({ portee: 'groupe', provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    await t.useDrive(); t.countReset(); return true;`);
  const pill = (id) => T(`return (await t.raw(${id}, () => globalThis.__mokalBar?.debug() ?? null))?.show === true;`);
  const inScope = (id) => T(`return t.scope.inScope(${id});`);
  const get = (id) => T(`return chrome.tabs.get(${id});`);
  const task = () => T('return t.tasks.getState().task;');
  const targets = new Map(); // tabId -> page target id
  let n = 0;
  async function open(path = '/pages/nav-b.html', { active = true } = {}) {
    const mark = `g${++n}`;
    const url = server.url(`${path}${path.includes('?') ? '&' : '?'}${mark}=1`);
    const created = await tab(b, url, !active);
    await sleep(700);
    const x = await T(`return t.tabByUrl(${J(`${mark}=1`)});`);
    targets.set(x.id, created.targetId);
    return x;
  }
  const show = async (x) => { await b.send('Target.activateTarget', { targetId: targets.get(x.id) }); await sleep(350); };
  const icon = async (x) => T(`await t.iconClick(await chrome.tabs.get(${x.id})); return true;`);

  // G1 (start): nothing in scope, nothing anywhere.
  const A = await open('/pages/nav-a.html');
  const B = await open('/pages/nav-b.html');
  await sleep(600);
  check('G1. Au départ, rien dans le groupe : aucune pastille (A, B)', !(await pill(A.id)) && !(await pill(B.id)), { a: await pill(A.id), b: await pill(B.id) });

  // G3a. Icon, panel closed.
  await show(A);
  await icon(A);
  const gA = await waitFor(async () => { const x = await get(A.id); return x.groupId !== -1 && x; });
  const title3 = gA ? await T(`return (await chrome.tabGroups.get(${gA.groupId})).title;`) : null;
  const pill3 = await waitFor(() => pill(A.id));
  check('G3. Icône sur A (panneau fermé) : A entre dans le groupe « Mokal », la pastille apparaît', !!gA && title3 === 'Mokal' && !!pill3, { gA, title3, pill3 });
  const MOKAL = gA?.groupId;

  // G2 + G12. Panel open.
  const { A: P, appT } = await openDiscussion(b, ctx.id, A.windowId, targets.get(A.id));
  const card = () => P("return { text: $('access-text').textContent, scope: $('access-scope').hidden ? '' : $('access-scope').textContent, hidden: $('access').hidden };");
  const cA = await waitFor(async () => { const c = await card(); return /Retirer de Mokal/.test(c.scope) && c; });
  await show(B);
  const cB = await waitFor(async () => { const c = await card(); return /pas dans le groupe Mokal/.test(c.text) && /Ajouter au groupe Mokal/.test(c.scope) && c; });
  check('G2. Page hors groupe, panneau ouvert : « pas dans le groupe Mokal » et « Ajouter au groupe Mokal »', !!cB, await card());
  const bOut = (await get(B.id)).groupId === -1;
  await show(A);
  const cA2 = await waitFor(async () => { const c = await card(); return /Retirer de Mokal/.test(c.scope) && c; });
  check('G12. Panneau ouvert : passer sur B ne l\'ajoute pas ; revenir sur A le retrouve dans la portée', !!cA && bOut && !!cA2 && !(await inScope(B.id)), { cA, bOut, cA2 });

  // G13. Icon with the panel open.
  await show(B);
  await icon(B);
  const g13 = await waitFor(async () => (await get(B.id)).groupId === MOKAL);
  check('G13. Panneau ouvert, icône sur B : B entre (même groupe que A)', !!g13, await get(B.id));
  await b.send('Target.closeTarget', { targetId: appT.targetId });
  await sleep(600);

  // G3b. Alt+T and Alt+Shift+M.
  const C = await open('/pages/nav-c.html');
  await T(`await t.command('bar', await chrome.tabs.get(${C.id})); return true;`);
  const D = await open('/pages/nav-b.html');
  await T(`await t.command('micro', await chrome.tabs.get(${D.id})); return true;`);
  await T('await t.voice.stopTake({ cancel: true }).catch(() => null); return true;');
  const c3 = await waitFor(async () => (await get(C.id)).groupId === MOKAL && (await get(D.id)).groupId === MOKAL);
  check('G3. Alt+T sur C et Alt+Maj+M sur D : ils entrent dans le groupe', !!c3, { C: (await get(C.id)).groupId, D: (await get(D.id)).groupId, MOKAL });

  // G1 (full): pills in the group only.
  const E = await open('/pages/accueil.html');
  await sleep(800);
  const pills1 = { A: await pill(A.id), B: await pill(B.id), C: await pill(C.id), D: await pill(D.id), E: await pill(E.id) };
  check('G1. Pastille sur les onglets du groupe (A, B, C, D), aucune sur E (hors groupe), réglage « partout » de la pastille laissé coché', pills1.A && pills1.B && pills1.C && pills1.D && !pills1.E && (await T('return (await t.settings.getSettings()).pillAll;')) === true, pills1);

  // G6. "partout" then "groupe".
  await T("await t.settings.setSettings({ portee: 'partout' }); return true;");
  const on6 = await waitFor(() => pill(E.id));
  await T("await t.settings.setSettings({ portee: 'groupe' }); return true;");
  const off6 = await waitFor(async () => !(await pill(E.id)));
  check('G6. Réglage « partout » : pastille sur E ; « groupe » : elle repart', !!on6 && !!off6, { on6, off6 });

  // G9. Discussion opened as a tab.
  const disc = await tab(b, `chrome-extension://${ctx.id}/app/app.html`);
  await sleep(1500);
  const ds = await b.attach(disc.targetId);
  const opts = await waitFor(() => ds.evaluate("(() => { const o = [...document.querySelectorAll('#target option')].map((x) => Number(x.value)).filter(Boolean); return o.length ? o : null; })()"), 6000);
  const inIds = [A.id, B.id, C.id, D.id];
  check('G9. Discussion en onglet : seules les pages du groupe sont proposées', !!opts && opts.every((id) => inIds.includes(id)) && !opts.includes(E.id), { opts, inIds, E: E.id });
  await b.send('Target.closeTarget', { targetId: disc.targetId });
  await show(A);

  // G4. Task tabs share the group.
  // Fixed after the first run (script error): the grammar is tab open "address", and the address
  // is in the request (otherwise Mokal asks for a confirmation first).
  const url4 = server.url('/pages/nav-c.html?g4open=1');
  scripted.replies = [`tab open "${url4}"\n`, 'done\n'];
  await T(`return t.tasks.startTask({ id: 'g4-a', request: ${J(`ouvre ${url4}`)}, windowId: ${A.windowId}, tabId: ${A.id} });`);
  await waitFor(async () => ['terminee', 'echec', 'arretee'].includes((await task())?.status), 10000);
  const opened4 = await T("return t.tabByUrl('g4open=1').catch(() => null);");
  const out4 = await task();
  await show(A);
  scripted.replies = ['click "Résultat C (nouvel onglet)"\ndone\n'];
  await T(`return t.tasks.startTask({ id: 'g4-b', request: 'clique', windowId: ${A.windowId}, tabId: ${A.id} });`);
  await waitFor(async () => ['terminee', 'echec', 'arretee'].includes((await task())?.status), 10000);
  const followed4 = await T("return t.tabByUrl('p13=1').catch(() => null);");
  const groups4 = await T(`const S = await t.scope.state(); return (await chrome.tabGroups.query({ windowId: ${A.windowId} })).filter((g) => S.groups.includes(g.id)).length;`);
  check('G4. « tab open » et lien ouvrant un onglet : même groupe ; un seul groupe Mokal dans la fenêtre', opened4?.groupId === MOKAL && followed4?.groupId === MOKAL && groups4 === 1, { opened4: opened4?.groupId, out4: [out4?.status, out4?.outcome?.message, (out4?.steps ?? []).map((x) => `${x.line} → ${x.result?.message ?? ''}`)], followed4: followed4?.groupId, MOKAL, groups4 });
  await show(A);

  // G5. Out of the group while a task runs.
  scripted.replies = ['wait 20000\ndone\n'];
  await T(`return t.tasks.startTask({ id: 'g5', request: 'attends', windowId: ${A.windowId}, tabId: ${A.id} });`);
  await waitFor(async () => (await task())?.status === 'en_cours');
  await sleep(500);
  await T(`await chrome.tabs.ungroup(${A.id}); return true;`);
  const paused5 = await waitFor(async () => { const x = await task(); return x?.status === 'en_pause' && x.pause?.code === 'out_of_scope' && x; });
  const pillGone5 = await waitFor(async () => !(await pill(A.id)));
  await icon(A);
  const back5 = await waitFor(async () => (await task())?.status === 'en_cours', 6000);
  check('G5. A sorti du groupe : pastille retirée, tâche en pause (out_of_scope) ; A remis : elle reprend', !!paused5 && !!pillGone5 && !!back5, { paused5: paused5?.pause, pillGone5, back5, now: (await task())?.status });
  await T("t.tasks.stopTask('bouton'); return true;");
  await waitFor(async () => !['en_cours', 'en_pause'].includes((await task())?.status));
  const MOKAL2 = (await get(A.id)).groupId;

  // G14. Requests on a page out of scope.
  const F = await open('/pages/nav-b.html');
  const before14 = server.model.requests.length;
  const r14a = await T(`return t.tasks.startTask({ id: 'g14-a', request: 'lis', windowId: ${F.windowId} });`);
  const r14b = await T(`return t.tasks.startTask({ id: 'g14-b', request: 'lis', windowId: ${F.windowId}, source: 'voix' });`);
  const hist = await T("return t.tasks.getState().history.find((h) => h.status === 'terminee')?.id ?? null;");
  const r14c = await T(`return t.tasks.replay({ historyId: ${J(hist)}, id: 'g14-c', windowId: ${F.windowId}, tabId: ${F.id} });`);
  const saved = await T(`return t.tasks.saveRoutine({ historyId: ${J(hist)}, name: 'g14' });`);
  const r14d = await T(`return t.tasks.runRoutine({ routineId: ${J(saved?.routine?.id ?? '')}, id: 'g14-d', windowId: ${F.windowId}, tabId: ${F.id} });`);
  const codes14 = [r14a, r14b, r14c, r14d].map((r) => r?.code);
  check('G14. Demande (panneau, dictée, Rejouer, routine) hors groupe : refusée (out_of_scope), rien envoyé au modèle', codes14.every((c) => c === 'out_of_scope') && server.model.requests.length === before14, { codes14, sent: server.model.requests.length - before14 });

  // G8. Anticipation.
  const r8 = await T(`return t.anticipate.signal({ tabId: ${F.id}, text: 'bonjour' });`);
  check('G8. Anticipation : aucune lecture d\'avance hors groupe', r8?.skipped === 'scope', r8);

  // G11. Instant voice command.
  const r11 = await T(`return t.instant.run({ kind: 'reload' }, { windowId: ${F.windowId} });`);
  const g2Text = await T("return t.i18n.t('worker.outOfScope');");
  check('G11. Commande vocale instantanée hors groupe : refusée, même phrase que le panneau', r11?.code === 'out_of_scope' && r11.message === g2Text, { r11, g2Text });

  // G15. Live (Dec 30 2026: it only listens, its sentences are requests like the others).
  const n15 = scripted.requests.length;
  const r15 = await T(`return t.tasks.startTask({ id: 'g15', request: 'lis la page', windowId: ${F.windowId}, source: 'live' });`);
  check('G15. Demande dite en Live hors groupe : refusée comme une demande tapée, rien n\'est lu ni envoyé', r15?.ok === false && r15.code === 'out_of_scope' && scripted.requests.length === n15, r15);

  // G16. MCP.
  await show(F);
  const st16 = await T("return t.mcp.handle('mokal_status', {});");
  const ob16 = await T("return t.mcp.handle('mokal_observe', {});");
  const tk16 = await T("return t.mcp.handle('mokal_task', { request: 'lis', mode: 'drive' });");
  check('G16. MCP hors groupe : mokal_status sans page, mokal_observe et mokal_task refusés', st16?.ok && st16.page === null && ob16?.code === 'out_of_scope' && tk16?.code === 'out_of_scope', { st16, ob16, tk16 });

  // G17. One of your groups.
  const G = await open('/pages/nav-c.html');
  const work = await T(`const g = await chrome.tabs.group({ tabIds: [${G.id}] }); await chrome.tabGroups.update(g, { title: 'Travail' }); return g;`);
  await icon(G);
  const g17 = await waitFor(async () => (await inScope(G.id)) && (await get(G.id)).groupId === work && await pill(G.id));
  const tip17 = await T(`return chrome.action.getTitle({ tabId: ${G.id} });`);
  await T(`return t.scope.release(${G.id});`);
  const out17 = await waitFor(async () => !(await inScope(G.id)) && !(await pill(G.id)) && (await get(G.id)).groupId === work);
  check('G17. Onglet dans « Travail » : il y reste, entre par la liste, marqué ; « Retirer » le fait sortir', !!g17 && /Mokal/.test(tip17) && !!out17, { g17, tip17, out17 });

  // G18. Pinned tab.
  const H = await open('/pages/nav-a.html');
  await T(`await chrome.tabs.update(${H.id}, { pinned: true }); return true;`);
  await icon(H);
  const h18 = await waitFor(async () => (await inScope(H.id)) && (await get(H.id)).pinned === true);
  check('G18. Onglet épinglé : il reste épinglé, entre par la liste', !!h18, await get(H.id));
  await T(`await chrome.tabs.update(${H.id}, { pinned: false }); return true;`);

  // G25. The pill's ×.
  await T(`return t.tasks.closeBars(${B.id});`);
  const g25 = await waitFor(async () => !(await inScope(B.id)) && !(await pill(B.id)) && (await pill(C.id)) && (await pill(D.id)));
  check('G25. Croix de la pastille sur B : B sort, C et D gardent la leur', !!g25, { b: await inScope(B.id), pb: await pill(B.id), c: await pill(C.id), d: await pill(D.id) });

  // G10.
  await T(`await chrome.tabGroups.update(${MOKAL2}, { title: 'Perso' }); return true;`);
  await sleep(300);
  const a10 = await inScope(A.id);
  const members = await T(`return (await chrome.tabs.query({ groupId: ${MOKAL2} })).map((x) => x.id);`);
  await T(`await chrome.tabs.ungroup(${J(members)}); return true;`);
  await waitFor(async () => !(await inScope(A.id)));
  await show(A);
  await icon(A);
  const a10b = await waitFor(async () => { const x = await get(A.id); return x.groupId !== -1 && x.groupId !== MOKAL2 && x; });
  const t10 = a10b ? await T(`return (await chrome.tabGroups.get(${a10b.groupId})).title;`) : null;
  const n10 = await T(`const S = await t.scope.state(); return (await chrome.tabGroups.query({ windowId: ${A.windowId} })).filter((g) => S.groups.includes(g.id)).length;`);
  check('G10a. Groupe renommé « Perso » : A reste dans la portée', a10 === true, a10);
  check('G10b. Groupe disparu : recréé « Mokal » au prochain appel, un seul dans la fenêtre', !!a10b && t10 === 'Mokal' && n10 === 1, { a10b: a10b?.groupId, t10, n10 });
  const MOKAL3 = a10b?.groupId;

  // G22. Collapsed group.
  const K = await open('/pages/nav-b.html');
  await T(`await chrome.tabGroups.update(${MOKAL3}, { collapsed: true }); return true;`);
  await sleep(300);
  await icon(K);
  const k22 = await waitFor(async () => (await get(K.id)).groupId === MOKAL3);
  const g22 = await T(`return chrome.tabGroups.get(${MOKAL3});`);
  const shown22 = (await get(K.id)).active;
  check('G22. Groupe replié, Mokal appelé sur K : K entre, le groupe se déplie, K reste affiché', !!k22 && g22?.collapsed === false && shown22 === true, { k22, g22, shown22 });

  // G24. Link opened by you from a group tab.
  await show(A);
  const page = await b.attach(targets.get(A.id));
  const rect = await page.evaluate("(() => { const r = document.getElementById('neuf').getBoundingClientRect(); return { x: r.x + 5, y: r.y + r.height / 2 }; })()");
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
  await sleep(1200);
  const n24 = await T("const all = (await chrome.tabs.query({})).filter((x) => x.url?.includes('p13=1')); return all.at(-1) ?? null;");
  const in24 = n24 ? await inScope(n24.id) : null;
  console.log(`  (G24 constaté : l'onglet ouvert par le lien ${n24?.groupId === MOKAL3 ? 'est mis par Chrome dans le groupe' : 'reste hors du groupe'})`);
  check('G24. Lien ouvert depuis un onglet du groupe : dans la portée exactement s\'il est dans le groupe Mokal', !!n24 && in24 === (n24.groupId === MOKAL3), { n24: n24?.groupId, MOKAL3, in24 });

  // G27. Another site in a group tab, sensitive-site guardrail still there.
  await T(`await chrome.tabs.update(${A.id}, { url: ${J(server.url('/pages/banque.html?g27=1').replace('127.0.0.1', '127.0.0.2'))} }); return true;`);
  await waitFor(async () => (await get(A.id)).status === 'complete' && /127\.0\.0\.2/.test((await get(A.id)).url));
  const in27 = await inScope(A.id);
  const pill27 = await waitFor(() => pill(A.id));
  scripted.replies = ['observe\ndone\n'];
  await show(A);
  await T(`return t.tasks.startTask({ id: 'g27', request: 'lis', windowId: ${A.windowId}, tabId: ${A.id} });`);
  const p27 = await waitFor(async () => (await task())?.pause?.code === 'sensitive_site');
  check('G27. Onglet du groupe passé sur un autre site : toujours dans la portée, garde-fou des sites sensibles actif', in27 === true && !!pill27 && !!p27, { in27, pill27, p27 });
  await T("t.tasks.stopTask('bouton'); return true;");
  await waitFor(async () => !['en_cours', 'en_pause'].includes((await task())?.status));

  // G19. Two windows.
  const W2 = await T(`const w = await chrome.windows.create({ url: ${J(server.url('/pages/nav-c.html?g19=1'))} }); return w.id;`);
  await sleep(1200);
  const I = await T("return t.tabByUrl('g19=1');");
  await icon(I);
  const i19 = await waitFor(async () => { const x = await get(I.id); return x.groupId !== -1 && x.groupId !== MOKAL3 && x; });
  await T(`await chrome.tabs.move(${C.id}, { windowId: ${W2}, index: -1 }); return true;`);
  const c19 = await waitFor(async () => !(await inScope(C.id)));
  await T(`await chrome.tabGroups.move(${MOKAL3}, { windowId: ${W2}, index: -1 }); return true;`);
  await sleep(500);
  const k19 = await inScope(K.id);
  const kg19 = (await get(K.id)).groupId;
  check('G19. Deux fenêtres : un groupe Mokal par fenêtre ; C glissé seul sort ; groupe déplacé entier reste dans la portée', !!i19 && !!c19 && k19 === true, { i19: i19?.groupId, c19, k19, MOKAL3, kg19, known: (await T('return t.scope.state();')).groups });

  // G23. tabs.group fails once in a while.
  const L = await open('/pages/nav-a.html');
  const M0 = await open('/pages/nav-b.html', { active: false });
  await T("t.failGroup('Tabs cannot be edited right now (user may be dragging a tab).'); return true;");
  await show(L);
  await icon(L);
  const l23 = await waitFor(() => inScope(L.id));
  const m23 = await inScope(M0.id);
  await T('t.failGroup(null); return true;');
  check('G23. tabs.group en échec : L entre par la liste, les autres restent dehors', !!l23 && m23 === false && (await get(L.id)).groupId === -1, { l23, m23 });

  // G7. Fallback without groups.
  await T("t.failGroup('Grouping is not supported by tabs in this window.'); return true;");
  const M = await open('/pages/nav-a.html');
  const N = await open('/pages/nav-b.html');
  const M2 = await open('/pages/nav-c.html');
  await show(M); await icon(M);
  await show(M2); await icon(M2);
  const g7in = await waitFor(async () => (await inScope(M.id)) && (await inScope(M2.id)) && (await pill(M.id)) && (await pill(M2.id)));
  const g7out = !(await inScope(N.id)) && !(await pill(N.id));
  const acc7 = await T(`return t.access.accessState(${N.windowId}, ${N.id});`);
  const tip7 = await T(`return chrome.action.getTitle({ tabId: ${M.id} });`);
  const badge7 = await T(`return [await chrome.action.getBadgeText({ tabId: ${M.id} }), await chrome.action.getBadgeText({})];`);
  await T(`return t.tasks.closeBars(${M2.id});`);
  const g7x = await waitFor(async () => !(await inScope(M2.id)) && (await pill(M.id)));
  await T(`return t.scope.release(${M.id});`);
  const g7rel = await waitFor(async () => !(await inScope(M.id)) && !(await pill(M.id)));
  const sup7 = await T('return (await t.scope.state()).supported;');
  // G24 in the fallback: a link opened from an allowed tab does not join.
  await show(L);
  await icon(L);
  scripted.replies = [];
  const pageL = await b.attach(targets.get(L.id));
  const rectL = await pageL.evaluate("(() => { const r = document.getElementById('neuf').getBoundingClientRect(); return { x: r.x + 5, y: r.y + r.height / 2 }; })()");
  for (const type of ['mousePressed', 'mouseReleased']) await pageL.send('Input.dispatchMouseEvent', { type, x: rectL.x, y: rectL.y, button: 'left', clickCount: 1 });
  await sleep(1200);
  const n7 = await T("const all = (await chrome.tabs.query({})).filter((x) => x.url?.includes('p13=1')); return all.at(-1) ?? null;");
  const in7 = n7 ? await inScope(n7.id) : null;
  await T('t.failGroup(null); return true;');
  // Added after the first run: the "no groups" memory lasts the browser session by design (a
  // browser that refuses groups keeps refusing); the bench is back to a Chrome with groups.
  await T("const x = (await chrome.storage.session.get('scope')).scope; x.supported = null; await chrome.storage.session.set({ scope: x }); await t.scope.boot(); return true;");
  check('G7. Repli sans groupes : liste autorisée (G1, G3) ; N hors portée (G2, G12) ; marque par l\'info-bulle ; badge global non masqué ; × (G25) et « Retirer » (G5) font sortir ; un lien ouvert depuis un onglet autorisé n\'entre pas (G24)',
    sup7 === false && !!g7in && g7out && acc7?.outOfScope === true && /Mokal/.test(tip7) && badge7[0] === badge7[1] && !!g7x && !!g7rel && in7 === false,
    { sup7, g7in, g7out, acc7, tip7, badge7, g7x, g7rel, in7 });

  // G20. Worker stopped then woken.
  const before20 = { K: await inScope(K.id), E: await inScope(E.id) };
  const bad0 = await T('return t.counts().filter((c) => !c.inScope && !c.hide);'); // G0 so far (the count lives in the worker)
  const info = await b.extensionWorker(ctx.id);
  await b.send('Target.closeTarget', { targetId: info.targetId }).catch(() => {});
  await sleep(800);
  const waker = await tab(b, `chrome-extension://${ctx.id}/app/app.html`);
  await sleep(1500);
  await attachWorker();
  await b.send('Target.closeTarget', { targetId: waker.targetId });
  await T('t.countReset(); return true;');
  const after20 = { K: await inScope(K.id), E: await inScope(E.id) };
  const known20 = async () => { const S = await T('return t.scope.state();'); return (await T(`return chrome.tabGroups.query({ windowId: ${W2} });`)).filter((g) => S.groups.includes(g.id)).map((g) => g.id); };
  const before20g = await known20();
  const O = await open('/pages/nav-a.html', { active: true });
  await T(`await chrome.windows.update(${W2}, { focused: true }); await chrome.tabs.move(${O.id}, { windowId: ${W2}, index: -1 }); await chrome.tabs.update(${O.id}, { active: true }); return true;`);
  await icon(O);
  // Adjusted after the first run: W2 may hold two Mokal groups (I's, and the one moved there in
  // G19), both valid; O joins one of them and no third one is made.
  const o20 = await waitFor(async () => before20g.includes((await get(O.id)).groupId) && J(await known20()) === J(before20g));
  await sleep(800);
  const e20 = !(await pill(E.id));
  check('G20. Worker arrêté puis réveillé : même portée, pas de second groupe, pas de pastille hors portée', J(before20) === J(after20) && !!o20 && e20, { before20, after20, o20, e20 });

  // G21. Browser restart, simulated.
  await T('await t.scope.forgetSession(); await t.scope.boot(); return true;');
  const k21 = await inScope(K.id);
  const Q = await open('/pages/nav-b.html');
  await T(`await chrome.tabs.move(${Q.id}, { windowId: ${W2}, index: -1 }); await chrome.tabs.update(${Q.id}, { active: true }); return true;`);
  // Adjusted after the first run, as G20: Q joins one of W2's Mokal groups, none is added.
  const before21 = await known20();
  await icon(Q);
  const q21 = await waitFor(async () => before21.includes((await get(Q.id)).groupId) && J(await known20()) === J(before21));
  const n21 = await T(`const S = await t.scope.state(); return (await chrome.tabGroups.query({ windowId: ${W2} })).filter((g) => g.title === 'Mokal').length;`);
  check('G21. Redémarrage simulé : le groupe « Mokal » est retrouvé par son titre, sans doublon', k21 === true && !!q21 && n21 === (await T(`const S = await t.scope.state(); return (await chrome.tabGroups.query({ windowId: ${W2} })).filter((g) => S.groups.includes(g.id)).length;`)), { k21, q21, n21 });

  // G0. Invariant.
  const bad = [...bad0, ...await T("return t.counts().filter((c) => !c.inScope && !c.hide);")];
  check('G0. Aucun script, image ni débogueur sur un onglet hors portée (sur toute la suite)', bad.length === 0, bad.slice(0, 8));
} finally {
  await teardown(ctx);
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
