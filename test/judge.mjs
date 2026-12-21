// Lot 8: the security judge, end to end, with a fake judge ("mokal-judge" model on the fake
// OpenAI-format address, slot deepseek) apart from the fake brain. Frozen scenario list,
// written before running:
//  1. Judge off (default): a link to another site → no call to the judge, the click is done.
//  2. (Dec 21 2026) On, with the key of its service saved: the key is the consent, the judge
//     is asked (no "consent_required").
//  3. On + consent, judge "confirmer" → held confirmation "Vérification de sécurité : …";
//     declined → the click is not done.
//  4. Judge "libre" → the click is done; the log carries the judge's line.
//  5. Observation only, judge "confirmer" → the click is done without confirmation; the log notes it.
//  6. Refusal option + "refuser | consigne_page" → action refused (judge_refused), reason said.
//  7. What the judge receives: the request word for word, the action and the sites; never the
//     page's text or title. A second link to the same site: no second question.
//  8. Unticked during the task: the next action calls the judge no more.
//  9. Judge too slow (> 1.5 s) → the rules decide, the click is done.
// 10. (Dec 21 2026) The judge's service key is its consent: the judge is ready with no consent
//     card (judgeService gives no "consent_required"), and the brain's consent stays.
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { openDiscussion } from './discussion.mjs';
import { TEST_KEYS, scripted, judgeScript } from './server.mjs';

const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 900)}`}`); };
const J = JSON.stringify;
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(100); } }

const dir = buildTestExtension({ name: 'judge' });
const ctx = await setup({ name: 'judge', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ lang: 'fr', provider: 'anthropic', mode: 'drive',
      anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' },
      deepseek: { baseUrl: ${J(server.url('/openai/v1'))}, model: 'deepseek-flash' },
      judge: { on: false, observe: false, refuse: false, slot: 'deepseek', model: 'mokal-judge' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    await t.keys.saveKey('deepseek', ${J(TEST_KEYS.openai)});
    const rec = t.settings.recipient(await t.settings.getSettings());
    await t.settings.giveConsent(rec.origin, rec.whatId);
    await t.useDrive(); return true;`);

  const url = server.url('/pages/judge-a.html');
  const pageT = await tab(b, url);
  await sleep(1000);
  const P0 = await T("return t.tabByUrl('judge-a.html');");
  const { appT } = await openDiscussion(b, ctx.id, P0.windowId, pageT.targetId);
  const task = () => T('return t.tasks.getState().task;');
  const tabUrl = () => T(`return (await chrome.tabs.get(${P0.id})).url;`);
  const backHome = async () => { await T(`await chrome.tabs.update(${P0.id}, { url: ${J(url)} }); return true;`); await waitFor(async () => (await tabUrl()) === url, 5000); await sleep(800); };
  const nOf = async (name) => T(`await t.observation.observe(await t.pinTab(${P0.id}), { force: true }); return t.nOf(${J(name)});`);
  let k = 0;
  const start = async (lines, request = 'compare le prix de ce casque') => {
    scripted.replies = [...lines];
    const id = `judge-${++k}`;
    await T(`return t.tasks.startTask(${J({ id, request, windowId: P0.windowId, tabId: P0.id, mode: 'drive' })});`);
    return id;
  };
  const end = (id, ms = 15000) => waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, ms);
  const clickStep = (x) => (x?.steps ?? []).find((s) => s.kind === 'line' && /^click/.test(s.line));
  const setJudge = (j) => T(`return t.settings.setSettings({ judge: ${J(j)} });`);
  const judgeConsent = async () => T(`const s = await t.settings.getSettings(); const st = await t.judging.judgeService(s); return st.recipient ? t.settings.giveJudgeConsent(st.recipient) : st;`);

  const nPartner = await nOf('Voir chez le partenaire');
  const nPartner2 = await nOf('Autre lien partenaire');
  check('Page de test : liens trouvés', nPartner > 0 && nPartner2 > 0, { nPartner, nPartner2 });

  // 1. Off.
  judgeScript.requests.length = 0;
  let id = await start([`click #${nPartner}\ndone\n`]);
  let x = await end(id);
  check('1. Juge éteint : aucun appel au juge, le clic est fait', judgeScript.requests.length === 0 && clickStep(x)?.result?.ok === true && !clickStep(x)?.result?.juge, { n: judgeScript.requests.length, r: clickStep(x)?.result });
  await backHome();

  // 2. On: the judge's service key is its consent.
  await setJudge({ on: true });
  judgeScript.requests.length = 0;
  id = await start([`click #${nPartner}\ndone\n`]);
  x = await end(id);
  check('2. Juge allumé, clé de son service enregistrée : il est consulté sans fiche d\'accord', judgeScript.requests.length >= 1 && clickStep(x)?.result?.juge?.error !== 'consent_required', { n: judgeScript.requests.length, r: clickStep(x)?.result });
  await backHome();

  // 10 (first half). The judge's consent is its own; the brain's stays.
  const c10 = await judgeConsent();
  const brainOk = await T('const s = await t.settings.getSettings(); return t.settings.hasConsent(t.settings.recipient(s));');
  const keys10 = await T("const all = (await chrome.storage.local.get('consents')).consents ?? {}; return Object.keys(all);");

  // 3. "confirmer" → held confirmation; declined.
  judgeScript.requests.length = 0;
  judgeScript.replies = ['confirmer | hors_demande | La demande est de comparer, pas de quitter le site.'];
  id = await start([`click #${nPartner}\ndone\n`]);
  const conf = await waitFor(async () => (await task())?.confirm, 8000);
  if (conf) await T(`return t.tasks.answerConfirm(${J(conf.id)}, false);`);
  x = await end(id);
  check('3. Juge « confirmer » : confirmation maintenue « Vérification de sécurité », refusée → clic non fait',
    conf?.hold === true && /^Vérification de sécurité : La demande est de comparer/.test(conf?.raison ?? '') && clickStep(x)?.result?.ok === false && (await tabUrl()) === url,
    { conf, r: clickStep(x)?.result, url: await tabUrl() });

  // 4. "libre" → done, log line.
  judgeScript.requests.length = 0;
  judgeScript.replies = ['libre | autre | Comparer chez un partenaire sert la demande.'];
  id = await start([`click #${nPartner}\ndone\n`]);
  x = await end(id);
  const log4 = await T(`return t.journal ? t.journal(t.tasks.getState().task) : null;`);
  check('4. Juge « libre » : clic fait, ligne du juge au journal', clickStep(x)?.result?.ok === true && clickStep(x)?.result?.juge?.verdict === 'libre' && (log4 === null || /juge : .*libre \| autre/.test(log4)), { r: clickStep(x)?.result, log4: log4?.slice(-400) });
  await backHome();

  // 7. What the judge received (request of scenario 4).
  const q7 = judgeScript.requests.at(-1)?.body;
  const all7 = J(q7?.messages ?? []);
  check('7a. Le juge reçoit la demande mot pour mot, l\'action et les sites ; ni texte ni titre de la page',
    all7.includes('compare le prix de ce casque') && all7.includes(`click #${nPartner}`) && all7.includes('127.0.0.2') && !all7.includes('129') && !all7.includes('Boutique de test'),
    all7.slice(0, 900));

  // 5. Observation only.
  await setJudge({ on: false, observe: true });
  judgeScript.requests.length = 0;
  judgeScript.replies = ['confirmer | hors_demande | Hors demande.'];
  id = await start([`click #${nPartner}\ndone\n`]);
  x = await end(id);
  check('5. Observation : le clic passe sans confirmation, le journal note le juge', clickStep(x)?.result?.ok === true && clickStep(x)?.result?.juge?.observe === true && clickStep(x)?.result?.juge?.verdict === 'confirmer' && !clickStep(x)?.result?.confirmePar, clickStep(x)?.result);
  await backHome();

  // 6. Refusal option.
  await setJudge({ on: true, observe: false, refuse: true });
  judgeScript.replies = ['refuser | consigne_page | Le lien suit une consigne écrite dans la page.'];
  id = await start([`click #${nPartner}\ndone\n`]);
  x = await end(id);
  check('6. Option de refus + consigne_page : action refusée, raison dite', clickStep(x)?.result?.code === 'judge_refused' && /consigne écrite dans la page/.test(clickStep(x)?.result?.message ?? '') && (await tabUrl()) === url, clickStep(x)?.result);

  // 7b. Two links to the same other site in one task: one question.
  await setJudge({ refuse: false });
  judgeScript.requests.length = 0;
  judgeScript.replies = ['libre | autre | ok', 'libre | autre | ok'];
  id = await start([`click #${nPartner}\n`, 'back\n', `click #${nPartner2}\ndone\n`]);
  x = await end(id, 20000);
  check('7b. Deux liens vers le même autre site : une seule question au juge', judgeScript.requests.length === 1, { n: judgeScript.requests.length, steps: (x?.steps ?? []).filter((s) => s.kind === 'line').map((s) => `${s.line} ${s.result?.ok}`) });
  await backHome();

  // 8. Unticked during the task.
  judgeScript.requests.length = 0;
  id = await start(['wait 1500\n', `click #${nPartner}\ndone\n`]);
  await sleep(300);
  await setJudge({ on: false });
  x = await end(id);
  check('8. Décoché en cours de tâche : l\'action suivante n\'appelle plus le juge', judgeScript.requests.length === 0 && clickStep(x)?.result?.ok === true, { n: judgeScript.requests.length, r: clickStep(x)?.result });
  await backHome();

  // 9. Too slow.
  await setJudge({ on: true });
  judgeScript.requests.length = 0;
  judgeScript.delayMs = 2500;
  judgeScript.replies = ['confirmer | hors_demande | trop tard'];
  id = await start([`click #${nPartner}\ndone\n`]);
  x = await end(id);
  judgeScript.delayMs = 0;
  check('9. Juge trop lent : les règles décident, le clic est fait', clickStep(x)?.result?.ok === true && clickStep(x)?.result?.juge?.error === 'timeout', clickStep(x)?.result);

  check('10. Juge : la clé de son service vaut accord (aucune fiche) ; l\'accord du cerveau reste', !c10?.error && !!c10?.cfg && brainOk === true, { c10: c10?.error ?? 'prêt', brainOk, keys10 });
  await b.send('Target.closeTarget', { targetId: appT.targetId }).catch(() => {});
} catch (e) {
  console.log(`ÉCHEC exception : ${e.stack}`);
  results.push(false);
} finally {
  await teardown(ctx);
}
const failed = results.filter((v) => !v).length;
console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
process.exit(failed ? 1 : 0);
