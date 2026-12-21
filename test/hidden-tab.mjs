// Lot 2: the task carries on in a hidden tab. Frozen scenario list (written before running):
//  1. Background: task on A, tab B shown; click and typing reach A; the task ends; B stays shown.
//  2. Drive: same; the clicks on hidden A are trusted (focus emulation).
//  3. Icon badge: a dot while the task runs.
//  4. Image on hidden A: taken from A's own capture stream; never captureVisibleTab
//     (it would photograph B). (Corrected after the first run: the test build has the
//     stream, so the "no stream" path is not reached here.)
//  5. Guide on hidden A: pause "target_hidden"; showing A again resumes it on its own.
//  6. Action that commits on hidden A ("confirmations" on): pause "hidden_engage", no
//     confirmation asked; a system notification goes out; showing A brings the confirmation.
//  7. A link opening a new tab, clicked in hidden A (Drive: a script click is blocked by
//     Chrome's popup blocker, measured): the task follows the new tab, B stays shown.
//  8. Hidden A goes to another site: pause "target_changed".
//  9. Hidden A closed: the task stops (target_closed).
// 10. After the task: A may be discarded again (autoDiscardable back to true).
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { openDiscussion } from './discussion.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const dir = buildTestExtension({ name: 'hidden-tab' });
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 800)}`}`); };
const J = JSON.stringify;
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(100); } }

const ctx = await setup({ name: 'hidden-tab', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings());
    await t.settings.giveConsent(rec.origin, rec.whatId);
    await t.settings.giveDriveConsent(); return true;`);

  const pageA = await tab(b, server.url('/pages/hidden.html'));
  await sleep(1000);
  let A0 = await T("return t.tabByUrl('hidden.html');");
  const { A: P } = await openDiscussion(b, ctx.id, A0.windowId, pageA.targetId);
  const pageB = await tab(b, server.url('/pages/accueil.html'));
  await sleep(800);
  const B0 = await T("return t.tabByUrl('accueil.html');");
  const task = () => T('return t.tasks.getState().task;');
  const activeTab = () => T(`return (await chrome.tabs.query({ active: true, windowId: ${A0.windowId} }))[0]?.id;`);
  const inA = (expr) => T(`return t.page(${A0.id}, ${J(expr)});`);
  const activate = async (targetId) => { await b.send('Target.activateTarget', { targetId }); await sleep(700); };
  const rd = await T("const p = await t.pin('hidden.html'); await t.observation.observe(p, { force: true }); return t.observation.getLastObservation().obs.items;");
  const n = (name) => rd.find((i) => i.name === name)?.n;
  let k = 0;
  // Starts a task on A (shown), then shows B at once. hold: reply lines that make it last.
  async function startOnA(replies, mode, { hideAfter = true } = {}) {
    await activate(pageA.targetId);
    await T(`await t.tasks.setMode(${J(mode)}); return true;`);
    scripted.replies = [...replies];
    const id = `hid-${++k}`;
    const n0 = scripted.requests.length;
    await T(`return t.tasks.startTask({ id: ${J(id)}, request: 'tâche sur onglet caché', windowId: ${A0.windowId} });`);
    if (hideAfter) await activate(pageB.targetId);
    return { id, n0 };
  }
  const ended = (id, ms = 20000) => waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, ms);
  const lines = (x) => (x?.steps ?? []).filter((s) => s.kind === 'line').map((s) => ({ line: s.line, ok: s.result?.ok, code: s.result?.code, msg: s.result?.message }));

  // 1. Background.
  await inA('window.__ev.length = 0; document.querySelector("#count").textContent = "0"; document.querySelector("#note").value = ""; true');
  let r = await startOnA(['wait 600\n', `click #${n('Ajouter un point')}\ntype #${n('Note')} "caché"\ndone\n`], 'drive');
  let badge = null;
  for (let i = 0; i < 20 && !badge; i++) { const tx = await T('return chrome.action.getBadgeText({});'); if (tx) badge = tx; else await sleep(100); }
  let x = await ended(r.id);
  let page1 = await inA('({ count: document.querySelector("#count").textContent, note: document.querySelector("#note").value })');
  check('1. Drive : clic et saisie arrivent sur A caché, tâche finie, B toujours affiché',
    x?.status === 'terminee' && page1.count === '1' && page1.note === 'caché' && (await activeTab()) === B0.id, { status: x?.status, out: x?.outcome, page1, lines: lines(x), active: await activeTab(), B: B0.id });

  // 3. Badge (seen during scenario 1).
  check('3. Icône : un point pendant la tâche', badge === '●', { badge });

  // 2. Drive.
  await inA('window.__ev.length = 0; document.querySelector("#count").textContent = "0"; true');
  r = await startOnA(['wait 600\n', `click #${n('Ajouter un point')}\ndone\n`], 'drive');
  x = await ended(r.id);
  const ev2 = await inA('window.__ev');
  check('2. Drive : le clic arrive sur A caché et il est « de confiance »',
    x?.status === 'terminee' && ev2.some((e) => e.id === 'plus' && e.trusted) && (await activeTab()) === B0.id, { status: x?.status, out: x?.outcome, ev2, lines: lines(x) });

  // 4. Image on hidden A: A's stream, never captureVisibleTab.
  r = await startOnA(['wait 600\n', 'look\n', 'done\n'], 'drive');
  x = await ended(r.id);
  const lk = lines(x).find((l) => l.line === 'look');
  check('4. Image sur A caché : flux déjà ouvert ou photo de Drive, jamais la photo de l\'écran (qui montrerait B) ; B reste affiché',
    x?.status === 'terminee' && lk?.ok === true && /tabCapture|débogueur|debugger/.test(lk.msg) && !/captureVisibleTab/.test(lk.msg) && (await activeTab()) === B0.id, { lk, lines: lines(x), active: await activeTab() });

  // 5. Guide on hidden A: pause, then resumes when A is shown again.
  r = await startOnA(['wait 600\n', 'say "Guide"\ndone\n'], 'guide');
  const p5 = await waitFor(async () => { const y = await task(); return y?.status === 'en_pause' && y.pause?.code === 'target_hidden' && y; }, 8000);
  await activate(pageA.targetId);
  x = await ended(r.id, 10000);
  check('5. Guide sur A caché : pause « onglet caché », reprise seule au retour sur A', !!p5 && x?.status === 'terminee', { p5: p5?.pause, status: x?.status, out: x?.outcome });

  // 6. Committing action on hidden A: waits for A to be shown; notification; then the confirmation.
  await inA('document.querySelector("#paid").textContent = "non"; true');
  await T('await chrome.notifications.clear("mokal-pause"); return true;');
  r = await startOnA(['wait 600\n', `click #${n('Payer la commande')}\ndone\n`], 'drive');
  const p6 = await waitFor(async () => { const y = await task(); return y?.status === 'en_pause' && y.pause?.code === 'hidden_engage' && y; }, 8000);
  const noConfirm = !(await task())?.confirm;
  const notif = await waitFor(async () => { const all = await T('return chrome.notifications.getAll();'); return all?.['mokal-pause'] && all; }, 4000);
  await activate(pageA.targetId);
  const conf = await waitFor(async () => (await task())?.confirm, 6000);
  await T("t.tasks.stopTask('bouton'); return true;");
  await ended(r.id, 5000);
  check('6. Action qui engage sur A caché : pause sans confirmation, notification, confirmation au retour sur A',
    !!p6 && noConfirm && !!notif && !!conf, { p6: p6?.pause, noConfirm, notif, conf });

  // 7. A link opening a new tab, clicked in hidden A: followed, B stays shown.
  r = await startOnA(['wait 600\n', `click #${n('Ouvrir le détail (nouvel onglet)')}\n`, 'say "suivi"\ndone\n'], 'drive');
  x = await ended(r.id);
  const followed = lines(x).some((l) => l.line === 'onglet' && l.ok);
  const newTab = await T("return (await chrome.tabs.query({})).find((x) => /nav-c.html\\?lot2=1/.test(x.url));");
  check('7. Lien « nouvel onglet » cliqué sur A caché : suivi en arrière-plan, B reste affiché',
    x?.status === 'terminee' && followed && !!newTab && (await activeTab()) === B0.id, { status: x?.status, followed, newTab: newTab?.id, active: await activeTab(), B: B0.id, lines: lines(x) });
  if (newTab) await T(`await chrome.tabs.remove(${newTab.id}); return true;`);

  // 8. Hidden A goes to another site.
  r = await startOnA(['wait 3000\n', 'done\n'], 'drive');
  await waitFor(async () => (await task())?.steps?.some((s) => s.line?.startsWith('wait')), 6000);
  await T(`await chrome.tabs.update(${A0.id}, { url: 'http://127.0.0.2:${new URL(server.url('/')).port}/pages/nav-b.html' }); return true;`);
  const p8 = await waitFor(async () => { const y = await task(); return y?.status === 'en_pause' && y.pause?.code === 'target_changed' && y; }, 10000);
  await T("t.tasks.stopTask('bouton'); return true;");
  await ended(r.id, 5000);
  check('8. A caché part sur un autre site : pause « autre site »', !!p8, { task: (await task())?.pause ?? (await task())?.outcome });
  await T(`await chrome.tabs.update(${A0.id}, { url: ${J(server.url('/pages/hidden.html'))} }); return true;`);
  await sleep(1000);

  // 9. Hidden A closed.
  r = await startOnA(['wait 3000\n', 'done\n'], 'drive');
  await waitFor(async () => (await task())?.steps?.some((s) => s.line?.startsWith('wait')), 6000);
  const discardableDuring = (await T(`return (await chrome.tabs.get(${A0.id})).autoDiscardable;`));
  await b.send('Target.closeTarget', { targetId: pageA.targetId });
  x = await ended(r.id, 6000);
  check('9. A caché fermé : la tâche s\'arrête (raison : onglet fermé)', x?.status === 'arretee' && x.outcome?.via === 'onglet_ferme', { status: x?.status, out: x?.outcome });

  // 10. autoDiscardable: false during the task, true after (checked on a fresh tab).
  const pageC = await tab(b, server.url('/pages/hidden.html?c=1'));
  await sleep(900);
  A0 = await T("return t.tabByUrl('hidden.html?c=1');");
  await b.send('Target.activateTarget', { targetId: pageC.targetId }); await sleep(500);
  await T("await t.useDrive(); return true;");
  scripted.replies = ['say "fin"\ndone\n'];
  await T(`return t.tasks.startTask({ id: 'hid-last', request: 'courte', windowId: ${A0.windowId} });`);
  x = await ended('hid-last');
  const after = await T(`return (await chrome.tabs.get(${A0.id})).autoDiscardable;`);
  check('10. Pendant la tâche, l\'onglet ne peut pas être mis en veille ; après, si', discardableDuring === false && after === true && x?.status === 'terminee', { discardableDuring, after, status: x?.status });
} finally {
  await teardown(ctx);
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
