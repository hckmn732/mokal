// Lot 1 (Dec 20 2026): two modes, Drive and Guide; the view is continuous for a model that
// sees. Frozen scenario list (written before running):
//  1. A task starts in Drive when the consent is already given.
//  2. Consent declined in the panel: the request leaves in Guide, the reason is shown and
//     said; the next request leaves in Guide without asking again.
//  3. A task from the floating bar without consent: Guide, with the reason and the way to
//     allow Drive.
//  4. "Annuler" on Chrome's debugging banner: the task stops at once.
//  5. Hidden tab during a Drive task: covered by hidden-tab.mjs (scenarios 2 and 6).
//  6. MCP `background`: covered by mcp-gateway.mjs (9 bis).
//  7. Continuous view with a model that sees (image from the first turn); the page's text
//     with a model that does not (no image).
//  8. The continuous view does not turn listening on; listening on → the ear is set up.
//  9. No "Background", "Lecture" mode, passphrase, wake word nor proposals in the texts:
//     covered by test/unit/removed-words.test.mjs.
// 10. An unknown setting (old form) is ignored without error.
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { openDiscussion } from './discussion.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const dir = buildTestExtension({ name: 'modes' });
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 800)}`}`); };
const J = JSON.stringify;
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(100); } }

const ctx = await setup({ name: 'modes', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  const useAnthropic = () => T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings());
    await t.settings.giveConsent(rec.origin, rec.whatId); return true;`);
  await useAnthropic();
  // What Mokal says aloud, recorded (speech itself at zero volume, as in the other suites).
  await T(`globalThis.__mokalTtsVolume = 0; globalThis.__said = []; const real = chrome.tts.speak.bind(chrome.tts);
    chrome.tts.speak = (text, o, cb) => { globalThis.__said.push(String(text)); return real(text, o, cb); };
    await t.settings.setSettings({ voice: { reply: 'toujours' } }); return true;`);

  const pageT = await tab(b, server.url('/pages/hidden.html?modes=1'));
  await sleep(1000);
  const { windowId, id: tabId } = await T("return t.tabByUrl('hidden.html');");
  const { A } = await openDiscussion(b, ctx.id, windowId, pageT.targetId);
  const task = () => T('return t.tasks.getState().task;');
  const waitEnd = (id, ms = 20000) => waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, ms);
  let k = 0;
  const startTask = async (replies, extra = {}) => {
    scripted.replies = [...replies];
    const id = `modes-${++k}`;
    const r = await T(`return t.tasks.startTask(${J({ id, request: 'essai des modes', windowId, ...extra })});`);
    return { id, r };
  };
  const nOf = async (name) => T(`await t.observation.observe(await t.pin('hidden.html'), { force: true }); return t.nOf(${J(name)});`);

  // 1. Consent given: Drive.
  await T('await t.useDrive(); return true;');
  const nName = await nOf('Ajouter un point');
  let { id, r } = await startTask([`click #${nName}\n`, 'done\n']);
  const attached = await waitFor(() => T(`return t.debuggerOurs(${tabId});`), 6000);
  let x = await waitEnd(id);
  check('1. Accord déjà donné : la tâche part en Drive (débogueur attaché)', r.ok && x?.mode === 'drive' && !!attached && x.status === 'terminee', { r, mode: x?.mode, attached, status: x?.status });

  // 2. Consent declined in the panel: Guide, said; the next request leaves in Guide without asking.
  await T('await t.settings.revokeDriveConsent(); await t.tasks.setMode(\'drive\').catch(() => {}); return true;');
  const modeAsked = await T('return (await t.settings.getSettings()).mode;');
  scripted.replies = ['say "Bonjour"\ndone\n'];
  const n0 = scripted.requests.length;
  await A("$('request').value = 'aide-moi'; $('run').click(); return true;");
  const box = await waitFor(() => A("return !$('drive-consent').hidden && $('drive-terms').textContent;"), 5000);
  const noTaskYet = (await task())?.request !== 'aide-moi' && scripted.requests.length === n0;
  await T('globalThis.__said.length = 0; return true;');
  await A("$('drive-no').click(); return true;");
  const t2 = await waitFor(async () => { const y = await task(); return y?.request === 'aide-moi' && !['en_cours', 'en_pause'].includes(y.status) && y; }, 10000);
  const note2 = (t2?.notes ?? []).find((n) => n.code === 'drive_fallback');
  const shown2 = await waitFor(() => A("const n = [...document.querySelectorAll('.drive-note')].pop(); return n && n.offsetParent !== null && /passe en Guide/.test(n.textContent) && !!n.querySelector('button') && n.textContent;"), 3000);
  // Spoken if Chrome has a voice here; otherwise Mokal says on screen that it has none.
  const hasVoice = (await T('return t.tts.localVoices();')).some((v) => /^fr/i.test(v.lang));
  const said2 = hasVoice ? await waitFor(() => T("return globalThis.__said.find((s) => /Guide/.test(s));"), 4000) : 'pas de voix';
  check('2a. Accord refusé dans le panneau : la demande attendait (rien d\'envoyé), puis part en Guide', modeAsked === 'drive' && /bandeau/.test(box || '') && noTaskYet && t2?.mode === 'guide' && t2.status === 'terminee', { modeAsked, box: !!box, noTaskYet, mode: t2?.mode, status: t2?.status });
  check('2b. La raison est affichée en clair (avec « Autoriser Drive ») et dite', !!note2 && /refusé Drive/.test(note2.message) && !!shown2 && !!said2, { note2, shown: !!shown2, said2, hasVoice });
  await A("$('request').value = 'encore'; $('run').click(); return true;");
  const t2b = await waitFor(async () => { const y = await task(); return y?.request === 'encore' && y; }, 6000);
  const box2 = await A("return !$('drive-consent').hidden;");
  check('2c. Demande suivante : en Guide, sans redemander l\'accord', t2b?.mode === 'guide' && box2 === false, { mode: t2b?.mode, box2 });
  await waitEnd(t2b?.id);

  // 3. From the floating bar without consent (chosen mode Drive, consent withdrawn): Guide for
  //    this task only, with the reason and the way to allow Drive.
  await T('await t.useDrive(); await t.settings.revokeDriveConsent(); return true;');
  ({ id, r } = await startTask(['done\n'], { source: 'barre', tabId }));
  x = await waitEnd(id);
  const note3 = (x?.notes ?? []).find((n) => n.code === 'drive_fallback');
  const modeAfter3 = await T('return t.tasks.getState().mode;');
  check('3. Depuis la barre sans accord : Guide pour cette tâche, raison donnée et comment autoriser Drive ; le mode choisi reste Drive', r.ok && x?.mode === 'guide' && /autoriser Drive/i.test(note3?.message ?? '') && modeAfter3 === 'drive', { r, mode: x?.mode, note3, modeAfter3 });

  // 4. "Annuler" on the debugging banner (DevTools cannot click Chrome's UI: the detach event
  //    with Chrome's reason is sent as Chrome would).
  await T('await t.useDrive(); return true;');
  ({ id } = await startTask([`click #${nName}\nwait 6000\n`, 'done\n']));
  await waitFor(() => T(`return t.debuggerOurs(${tabId});`), 6000);
  const t0 = Date.now();
  await T(`t.drive.handleDetach({ tabId: ${tabId} }, 'canceled_by_user'); return true;`);
  x = await waitEnd(id, 5000);
  check('4. « Annuler » sur le bandeau : arrêt immédiat', x?.status === 'arretee' && Date.now() - t0 < 1500, { status: x?.status, outcome: x?.outcome, ms: Date.now() - t0 });

  // 7. Continuous view: image from the first turn with a model that sees; the page's text,
  //    without an image, with one that does not.
  let n1 = scripted.requests.length;
  ({ id } = await startTask(['done\n']));
  await waitEnd(id);
  const seeing = scripted.requests[n1];
  await T(`await t.settings.setSettings({ provider: 'openai', openai: { name: 'Local', baseUrl: ${J(server.url('/openai-local/v1'))}, model: 'mokal-script', images: false } });
    const rec = t.settings.recipient(await t.settings.getSettings());
    await t.settings.giveConsent(rec.origin, rec.whatId); return true;`);
  n1 = scripted.requests.length;
  ({ id } = await startTask(['done\n']));
  await waitEnd(id);
  const blind = scripted.requests[n1];
  check('7. Vue continue : image dès le 1er tour pour un modèle qui voit ; texte de la page, sans image, pour un modèle qui ne voit pas',
    seeing?.images?.length === 1 && blind && blind.images.length === 0 && /<page_non_fiable/.test(blind.lastText ?? '') && /Ajouter un point/.test(blind.lastText ?? ''),
    { seeingImages: seeing?.images?.length, blindImages: blind?.images?.length, blindText: (blind?.lastText ?? '').slice(0, 300) });
  await useAnthropic();

  // 8. Listening: its own setting, off by default; the continuous view does not turn it on.
  const ear = await T(`const s = await t.settings.getSettings(); t.vision.configureVision(s); const off = t.vision.streamOptions().ear;
    t.vision.configureVision({ ...s, ecoute: true }); const on = t.vision.streamOptions().ear; t.vision.configureVision(s);
    return { def: s.ecoute, off, on };`);
  check('8. Écoute éteinte par défaut, la vue ne l\'allume pas ; écoute allumée → oreille réglée', ear.def === false && ear.off === null && ear.on?.transcribe === true, ear);

  // 10. An unknown setting (old form) is ignored without error.
  const old = await T(`const cur = (await chrome.storage.local.get('settings')).settings ?? {};
    await chrome.storage.local.set({ settings: { ...cur, mode: 'background', vue: 'continue', suggest: true, veilleur: true, proposals: true } });
    t.settings.reload(); const s = await t.settings.getSettings();
    return { mode: s.mode, keys: ['vue', 'suggest', 'veilleur', 'proposals'].filter((k) => k in s), view: !!t.settings.publicView };`);
  check('10. Réglage inconnu (ancienne forme) ignoré sans erreur : mode « background » → Drive', old.mode === 'drive' && old.keys.length === 0, old);
} finally {
  await teardown(ctx);
}
const ok = results.filter(Boolean).length;
console.log(`\n${ok} réussis, ${results.length - ok} en échec`);
process.exit(results.length - ok ? 1 : 0);
