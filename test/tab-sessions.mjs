// Lot 3: one discussion per tab. Frozen scenario list (written before running):
//  1. Request in tab A: its discussion shows in the panel.
//  2. New tab B: the panel shows the welcome (empty session).
//  3. Request in B: the brain does not receive A's request.
//  4. Back to A: the panel shows A's discussion, not B's.
//  5. Second request in A: the brain receives A's first request (same discussion), not B's.
//  6. Page change in A (same tab): the discussion stays on screen; the next request
//     still contains A's first one.
//  7. Task running on A, panel on B: banner "task in another tab"; a request typed in B
//     is not sent and stays in the input; the active tab stays B (never a switch).
//  8. "Go there": tab A becomes active.
//  9. B closed: its discussion leaves the state.
// 10. "New discussion" in A (no task): A's discussion leaves, the welcome comes back.
// Added Dec 20 2026 at the user's request (UI audit: continuing a past discussion):
// 11. Tab shown without a web page: "Continue" opens the history on that request and says
//     to open a web page in this tab (no vague "no page" error).
// 12. Original tab A closed, web page D shown: "Continue" attaches A's past discussion to D;
//     it shows, and the next request carries A's first request.
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { openDiscussion } from './discussion.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const dir = buildTestExtension({ name: 'tab-sessions' });
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 700)}`}`); };
const J = JSON.stringify;
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(100); } }

const ctx = await setup({ name: 'tab-sessions', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings());
    await t.settings.giveConsent(rec.origin, rec.whatId);
    await t.useDrive(); return true;`);

  const pageA = await tab(b, server.url('/pages/nav-a.html'));
  await sleep(1000);
  const A0 = await T("return t.tabByUrl('nav-a.html');");
  const { A: P } = await openDiscussion(b, ctx.id, A0.windowId, pageA.targetId);
  const state = () => T('return t.tasks.getState();');
  const activeTab = () => T(`return (await chrome.tabs.query({ active: true, windowId: ${A0.windowId} }))[0]?.id;`);
  const shown = () => P("return { welcome: !!document.querySelector('#conversation .welcome'), text: $('conversation').textContent };");
  // A request from the panel, as a person would type it; waits for the end of the task.
  async function ask(text, replies) {
    scripted.replies = [...replies];
    const n0 = scripted.requests.length;
    const before = (await state()).task?.id;
    await P(`$('request').value = ${J(text)}; $('ask').requestSubmit(); return true;`);
    const x = await waitFor(async () => { const s = await state(); return s.task && s.task.id !== before && !['en_cours', 'en_pause'].includes(s.task.status) && s.task; }, 15000);
    await sleep(300);
    const reqs = scripted.requests.slice(n0);
    return { x, all: reqs.map((r) => JSON.stringify(r.body?.messages ?? [])).join('\n') };
  }
  const activate = async (targetId) => { await b.send('Target.activateTarget', { targetId }); await sleep(900); };

  // 1.
  const r1 = await ask('demande A un', ['say "réponse A un"\ndone\n']);
  const s1 = await shown();
  check('1. Demande dans l\'onglet A : sa discussion s\'affiche', r1.x?.status === 'terminee' && !s1.welcome && /réponse A un/.test(s1.text), { status: r1.x?.status, s1 });

  // 2.
  const pageB = await tab(b, server.url('/pages/nav-b.html'));
  await sleep(1200);
  const B0 = await T("return t.tabByUrl('nav-b.html');");
  const s2 = await waitFor(async () => { const s = await shown(); return s.welcome && s; }, 4000);
  check('2. Nouvel onglet B : accueil (session vide)', !!s2 && !/réponse A un/.test(s2.text), s2 ?? await shown());

  // 3.
  const r3 = await ask('demande B un', ['say "réponse B un"\ndone\n']);
  check('3. Demande dans B : le cerveau ne reçoit pas la demande de A', r3.x?.status === 'terminee' && /demande B un/.test(r3.all) && !/demande A un/.test(r3.all), { status: r3.x?.status });

  // 4.
  await activate(pageA.targetId);
  const s4 = await waitFor(async () => { const s = await shown(); return /réponse A un/.test(s.text) && s; }, 4000);
  check('4. Retour sur A : la discussion de A, pas celle de B', !!s4 && !s4.welcome && !/réponse B un/.test(s4.text), s4 ?? await shown());

  // 5.
  const r5 = await ask('demande A deux', ['say "réponse A deux"\ndone\n']);
  check('5. 2e demande dans A : le cerveau reçoit la 1re demande de A, pas celle de B', r5.x?.status === 'terminee' && /demande A un/.test(r5.all) && !/demande B un/.test(r5.all), { status: r5.x?.status });

  // 6.
  await T(`await chrome.tabs.update(${A0.id}, { url: ${J(server.url('/pages/nav-c.html'))} }); return true;`);
  await sleep(1200);
  const s6 = await shown();
  const r6 = await ask('demande A trois', ['say "réponse A trois"\ndone\n']);
  check('6. Changement de page dans A : la discussion reste affichée, la demande suivante contient la 1re', !s6.welcome && /réponse A deux/.test(s6.text) && /demande A un/.test(r6.all), { s6, status: r6.x?.status });

  // 7.
  scripted.replies = ['wait 6000\ndone\n'];
  await P("$('request').value = 'tâche longue sur A'; $('ask').requestSubmit(); return true;");
  await waitFor(async () => (await state()).task?.steps?.some((s) => s.line?.startsWith('wait')), 8000);
  await activate(pageB.targetId);
  const banner = await waitFor(() => P("return !$('elsewhere').hidden && $('elsewhere-text').textContent;"), 4000);
  const id7 = (await state()).task?.id;
  await P("$('request').value = 'demande B pendant A'; $('ask').requestSubmit(); return true;");
  await sleep(600);
  const after7 = await P("return { input: $('request').value, error: $('error').textContent };");
  const s7 = await state();
  check('7. Tâche sur A, panneau sur B : bandeau, demande non envoyée et gardée, onglet B toujours affiché',
    /autre onglet/.test(banner || '') && s7.task?.id === id7 && after7.input === 'demande B pendant A' && /En attente/.test(after7.error) && (await activeTab()) === B0.id,
    { banner, after7, task: s7.task?.request, active: await activeTab(), B: B0.id });

  // 8.
  await P("$('elsewhere-go').click(); return true;");
  const went = await waitFor(async () => (await activeTab()) === A0.id, 3000);
  check('8. « Y aller » : l\'onglet A redevient l\'onglet affiché', !!went, { active: await activeTab(), A: A0.id });
  await T("t.tasks.stopTask('bouton'); return true;");
  await sleep(500);

  // 9.
  const hadB = !!(await state()).convs?.[B0.id];
  await b.send('Target.closeTarget', { targetId: pageB.targetId });
  const goneB = await waitFor(async () => !(await state()).convs?.[B0.id], 3000);
  check('9. Onglet B fermé : sa discussion quitte l\'état', hadB && !!goneB, { hadB, convs: (await state()).convs });

  // 10.
  await P("$('new-chat').click(); return true;");
  const s10 = await waitFor(async () => { const s = await shown(); return s.welcome && s; }, 4000);
  // The worker forgets the discussion a moment after the panel shows the welcome: wait for it.
  await waitFor(async () => !((await state()).convs ?? {})[A0.id], 3000);
  const c10 = (await state()).convs ?? {};
  check('10. « Nouvelle discussion » dans A : sa discussion part, l\'accueil revient', !!s10 && !c10[A0.id], { s10, c10 });

  // 11. (Dec 22 2026: "Recent" shows one line per chat, named by its first request; the history
  // opens on that chat.)
  const resumeBtn = (req) => `[...document.querySelectorAll('button.resume')].find((x) => (x.getAttribute('aria-label') || '').includes(${J(req)}))`;
  const blank = await tab(b, 'about:blank');
  await sleep(1200);
  const hasBtn11 = await waitFor(() => P(`return !!${resumeBtn('demande A un')};`), 4000);
  await P(`${resumeBtn('demande A un')}?.click(); return true;`);
  const s11 = await waitFor(() => P("return document.body.dataset.pane === 'history' && { open: [...document.querySelectorAll('.h-chat[open] .h-req')].map((n) => n.textContent), error: $('error').textContent };"), 3000);
  check('11. Onglet sans page web : « Continuer » ouvre l\'historique sur la demande et dit quoi faire',
    !!hasBtn11 && !!s11 && s11.open.includes('demande A trois') && /Ouvre une page web dans cet onglet/.test(s11.error) && !/Je ne vois pas de page/.test(s11.error), { hasBtn11, s11 });
  await P("$('history-close').click(); return true;");

  // 12.
  await b.send('Target.closeTarget', { targetId: pageA.targetId });
  await b.send('Target.closeTarget', { targetId: blank.targetId });
  await tab(b, server.url('/pages/nav-b.html'));
  await sleep(1200);
  const D0 = await T("return t.tabByUrl('nav-b.html');");
  await waitFor(() => P(`return !!${resumeBtn('demande A un')};`), 4000);
  await P(`${resumeBtn('demande A un')}?.click(); return true;`);
  const s12 = await waitFor(async () => { const s = await shown(); return /réponse A trois/.test(s.text) && s; }, 4000);
  const conv12 = (await state()).convs?.[D0.id];
  const r12 = await ask('demande D un', ['say "réponse D un"\ndone\n']);
  check('12. Onglet d\'origine fermé, page web D : la discussion passée s\'attache à D et continue',
    !!s12 && !!conv12 && r12.x?.status === 'terminee' && /demande A un/.test(r12.all) && /demande D un/.test(r12.all),
    { s12: !!s12, conv12, status: r12.x?.status, error: await P("return $('error').textContent;") });
} finally {
  await teardown(ctx);
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
