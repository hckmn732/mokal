// No page image when nothing happened (Dec 22 2026):
//   node test/fewer-captures.mjs
// Why: Mokal took an image of the page after every turn, even when no action had run: 0.2 to
// 0.3 s each, for an image the brain already had. Dedicated profile, local page, fake brain.
// Frozen scenario list, written before the code. "Taken" counts the captures, sent or not.
//  C1. An action that never reached the page (unknown #N): the next turn has no image, none was
//      taken, and the brain is told why and how to ask for one (look).
//  C2. A line Mokal does not understand: same.
//  C3. A turn that only speaks: same.
//  C4. An action that worked: the next turn carries a fresh image, as before.
//  C5. An action that never reached the page, but the page changed by itself meanwhile (new
//      element): the image is taken.
//  C6. "wait": the image is taken (the brain waits for something to change).
//  C7. A click the site did not react to: the image is taken (the click did happen).
//  C8. A drawing by coordinates followed by a line that fails: the image is taken, the brain
//      has not seen its drawing yet.
//  C9. After a turn without image, look gives one, and a click by coordinates written without
//      asking for a new image still works.

import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { openDiscussion } from './discussion.mjs';

const J = JSON.stringify;
const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 900)}`}`);
}
async function waitFor(fn, ms = 10000, every = 40) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(every);
  }
}

const dir = buildTestExtension({ name: 'fewer-captures' });
const ctx = await setup({ name: 'fewer-captures', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings()); await t.settings.giveConsent(rec.origin, rec.whatId);
    await t.useDrive(); return true;`);
  const page = await tab(b, server.url('/pages/hidden.html?c=1'));
  await sleep(800);
  const A = await T("return t.tabByUrl('hidden.html');");
  await openDiscussion(b, ctx.id, A.windowId, page.targetId, { focus: false });
  await b.send('Target.activateTarget', { targetId: page.targetId });
  const inPage = (expr) => T(`return t.page(${A.id}, ${J(expr)});`);
  await inPage(`(() => { document.body.insertAdjacentHTML('beforeend', '<div id="mort" role="button">Bouton mort</div>'); return 1; })()`);
  let k = 0;
  async function run(replies) {
    scripted.replies = [...replies];
    const n0 = scripted.requests.length;
    const id = `c-${++k}`;
    await T(`return t.tasks.startTask(${J({ id, request: 'essai', windowId: A.windowId, tabId: A.id })});`);
    const x = await waitFor(async () => { const v = await T('return t.tasks.getState().task;'); return v?.id === id && !['en_cours', 'en_pause'].includes(v.status) && v; }, 15000);
    const reqs = scripted.requests.slice(n0);
    return { status: x?.status, taken: x?.imagesAll ?? 0, sent: reqs.map((q) => q.images.length), texts: reqs.map((q) => q.lastText), steps: (x?.steps ?? []).filter((s) => s.kind === 'line').map((s) => ({ line: s.line, ok: s.result?.ok, code: s.result?.code, message: s.result?.message })) };
  }
  const none = (r, i = 1) => r.sent[i] === 0 && /Pas de nouvelle image/.test(r.texts[i] ?? '') && /look/.test(r.texts[i] ?? '');
  const short = (r) => ({ steps: r.steps, ...r, texts: r.texts.map((x) => String(x).slice(-300)) });

  // Chrome's debugging bar opens at the first capture and resizes the page: not what C1 measures.
  await run(['click "Ajouter un point"\n', 'done\n']);
  await sleep(500);
  let r = await run(['click #999\n', 'say "Je ne peux pas."\ndone\n']);
  check('C1. Action jamais arrivée à la page : aucune capture au tour suivant, et le cerveau sait pourquoi', none(r) && r.taken === 1 && r.status === 'terminee', short(r));
  r = await run(['blabla\n', 'done\n']);
  check('C2. Ligne incomprise : aucune capture', none(r) && r.taken === 1, short(r));
  r = await run(['say "Je regarde."\n', 'done\n']);
  check('C3. Tour qui ne fait que parler : aucune capture', none(r) && r.taken === 1, short(r));
  r = await run(['click "Ajouter un point"\n', 'done\n']);
  check('C4. Action réussie : une image fraîche au tour suivant', r.sent[1] === 1 && r.taken === 2, short(r));
  r = await run([() => { inPage(`(() => { document.body.insertAdjacentHTML('afterbegin', '<button type="button">Apparu tout seul</button>'); return 1; })()`); return { text: 'click #999\n', chunks: ['cl', 'ick ', '#9', '99\n'] }; }, 'done\n']);
  check('C5. Action jamais arrivée mais page changée d\'elle-même : l\'image est prise', r.sent[1] === 1 && /Apparu tout seul/.test(r.texts[1] ?? ''), short(r));
  r = await run(['wait 300\n', 'done\n']);
  check('C6. wait : la capture est faite', r.taken === 2, short(r));
  await inPage('document.activeElement?.blur()'); // losing the focus would count as a reaction
  r = await run(['click "Bouton mort"\n', 'done\n']);
  check('C7. Clic sans réaction du site : la capture est faite', r.taken === 2 && r.steps.some((s) => /mort/.test(s.line) && /réagi/.test(s.message ?? '')), short(r));
  r = await run(['path 300 200 340 240 300 260\nclick #999\n', 'done\n']);
  check('C8. Tracé puis ligne en échec : la capture est faite, le cerveau n\'a pas encore vu son tracé', r.taken === 2 && r.steps[0]?.ok === true, short(r));
  r = await run(['click #999\n', 'look\n', 'click #999\n', 'clickxy 400 300\n', 'done\n']);
  check('C9. Après un tour sans image : look en donne une ; clickxy marche sans nouvelle image',
    none(r, 1) && r.sent[2] === 1 && none(r, 3) && r.steps.find((s) => /^clickxy/.test(s.line))?.ok === true, short(r));
} catch (e) {
  check('Suite sans erreur', false, String(e?.stack ?? e));
} finally {
  await teardown(ctx);
}
const ko = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - ko} réussis, ${ko} en échec`);
process.exit(ko ? 1 : 0);
