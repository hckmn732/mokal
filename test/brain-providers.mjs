// Phase 3 completion criterion, end to end:
//   node test/brain-providers.mjs
// Against fake providers with the real protocol (test/server.mjs), never a real one:
// the test version refuses any address that is not local, and the keys are
// sentinels. Checks:
// - Dec 21 2026 (you asked: "à partir du moment où je mets mon token, c'est consenti"): a key
//   saved for a service is the consent to send to it: no consent card, the task leaves; the
//   page shows "Claude réfléchit…" while it waits, and the panel says the same;
// - a complete task with Anthropic and with an OpenAI-compatible provider;
// - lines executed as soon as they are complete, reasoning sent back as is;
// - named errors (key refused, silent model, overload, refusal), stop during the stream;
// - the key appears neither in storage, nor in an address, nor in the console,
//   nor in the panel, nor in the log; kept encrypted with the device key;
// - clocks, "Copier le journal", "Rejouer".

import { sleep } from './cdp.mjs';
import { setup, teardown, tab, save, extIdForPath } from './harness.mjs';
import { PORT } from './server.mjs';
import { buildTestExtension } from './build.mjs';
import { openDiscussion, openSettings, BRAIN_TEXT } from './discussion.mjs';
import { TEST_KEYS } from './server.mjs';

const KA = TEST_KEYS.anthropic;
const KO = TEST_KEYS.openai;
const PAGE_SENTINELS = ['SENTINELLE-MOT-DE-PASSE-7f3a', 'SENTINELLE-CARTE-4242'];
const keyLeaks = (s) => [KA, KO].filter((k) => String(s).includes(k));

const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond, detail });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 700)}`}`);
}

async function hooksOf(ctx) {
  const info = await ctx.b.extensionWorker(ctx.id);
  const sw = await ctx.b.attach(info.targetId);
  for (let i = 0; i < 50; i++) {
    if (await sw.evaluate('typeof globalThis.mokalTest').catch(() => '') === 'object') {
      return { sw, T: (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`) };
    }
    await sleep(100);
  }
  throw new Error('test-hooks non chargé');
}

async function waitFor(fn, ms = 10000, every = 100) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) {
    v = await fn();
    if (v) return v;
    await sleep(every);
  }
  return v;
}

const measures = {};

async function run() {
  const dir = buildTestExtension({ name: 'brain-providers' });
  const first = { id: extIdForPath(dir) }; // derived from the path: no launch needed to read it
  const ctx = await setup({ name: 'brain-providers', probe: dir, extraArgs: [`--allowlisted-extension-id=${first.id}`] });
  const { b, server } = ctx;
  const reqs = server.model.requests;
  const consoleText = [];
  try {
    const { sw, T } = await hooksOf(ctx);
    await T('return t.autoAllowSensitive(true);'); // form.html has secret fields: "page sensible" consent by default (tested in phase 4)
    await sw.send('Runtime.enable');
    b.on((m) => {
      if (m.sessionId !== sw.sessionId) return;
      if (m.method === 'Runtime.consoleAPICalled') consoleText.push(JSON.stringify(m.params.args));
      if (m.method === 'Runtime.exceptionThrown') consoleText.push(JSON.stringify(m.params.exceptionDetails));
    });

    const pageT = await tab(b, server.url('/pages/form.html?id=p3'));
    await sleep(1000);
    const { windowId } = await T("return t.tabByUrl('form.html?id=p3');");

    // Real side panel, opened by a gesture.
    const { app: panel, A: P } = await openDiscussion(b, ctx.id, windowId, pageT.targetId);
    // Settings page (brain, keys) in a background tab: the page stays in front.
    const reg = await openSettings(b, ctx.id, { background: true });
    const R = reg.S;

    // 1. In the test version, the default brain is the demo (which sends nothing).
    check('Version de test : cerveau « Démo » par défaut, rien n\'est envoyé', /Démo/.test(await R(BRAIN_TEXT)), null);

    // 2. Settings and key, through the panel.
    // Settings redesign (Dec 19 2026): Anthropic's address is fixed (no field); the key is pasted
    // in the key ring (the brain moves from Demo to Claude), the model chosen in the picker.
    await T(`return t.settings.setSettings({ anthropic: { baseUrl: ${JSON.stringify(server.url('/anthropic'))} } });`);
    // Dec 20 2026: "Connect a provider": key, test, then save.
    await R("$('brain-connect-open').click(); return true;");
    await R(`const k = document.querySelector('#brain-connect .ckey input'); k.value = ${JSON.stringify(KA)}; k.dispatchEvent(new Event('input')); return true;`);
    await waitFor(() => R("return document.querySelector('#brain-connect .cprov select').value === 'anthropic';"));
    await R("document.querySelector('#brain-connect .cact button').click(); return true;");
    await waitFor(() => R("const b = document.querySelector('#brain-connect .cact button.primary'); return !b.disabled;"));
    await R("document.querySelector('#brain-connect .cact button.primary').click(); return true;");
    const keyUi = await waitFor(() => R("const c = [...document.querySelectorAll('#keyring .chip')].map((x) => x.title).join(' '); return /retenue sur cet ordinateur/.test(c) && { s: c, input: document.querySelector('#brain-connect .ckey input').value };"));
    await waitFor(async () => (await T('return (await t.settings.getSettings()).provider;')) === 'anthropic');
    await R("document.querySelector('#brain-picker .trigger').click(); return true;");
    await waitFor(() => R("const o = [...document.querySelectorAll('#brain-picker .opt')].find((x) => x.querySelector('.oname').textContent === 'claude-opus-5-5'); if (o) o.click(); return !!o;"));
    await waitFor(async () => /Anthropic/.test(await R(BRAIN_TEXT)) && (await T('return (await t.settings.getSettings()).anthropic.model;')) === 'claude-opus-5-5');
    check('Clé enregistrée : « retenue » (par défaut), champ vidé', keyUi && keyUi.input === '', keyUi);

    // 3. Dec 21 2026: the key is the consent: no consent card, the task leaves at once; while it
    //    waits for the brain, the panel says "Claude réfléchit…" (not "j'attends Anthropic").
    await P("$('request').value = 'remplis le formulaire'; $('run').click(); return true;");
    const thinking = await waitFor(() => P("return /Claude réfléchit…/.test($('status').textContent) && $('status').textContent;"), 8000);
    const noCard = await P("return $('consent').hidden;");
    check('Clé enregistrée : pas de fiche d\'accord, la tâche part ; le panneau dit « Claude réfléchit… »', noCard === true && !!thinking, { noCard, thinking });

    // 4. Complete task with Anthropic (Background, starting mode).
    let task = await waitFor(async () => { const x = await T('return t.tasks.getState().task;'); return x && !['en_cours', 'en_pause'].includes(x.status) && x; }, 15000);
    const lines = task.steps.filter((s) => s.kind === 'line');
    check('Anthropic : tâche terminée', task.status === 'terminee', { outcome: task.outcome, lines });
    // Phase 22 (F2): "type #2" is refused (secret field); the "done" and the line that
    // follow it in the same reply are not executed; the model knows it and finishes on turn 3.
    const ran = lines.filter((s) => s.result?.code !== 'line_ignored').map((s) => s.line);
    const skippedLines = lines.filter((s) => s.result?.code === 'line_ignored').map((s) => s.line);
    check('Anthropic : lecture jointe à la demande, puis lignes exécutées dans l\'ordre, rien après done', ran.join(' | ') === 'observe | observe | say "Je vois le formulaire." | click #1 | type #2 "bonjour" | done', ran);
    check('Phase 22 (F2) : après la saisie refusée, « done » et la suite de la réponse ne sont pas exécutés, et le modèle reçoit leur liste', skippedLines.join(' | ') === 'done | say "après done"' && reqs[2]?.verif?.sautees === true, { skippedLines, verif: reqs[2]?.verif });
    check('Anthropic : trois tours, trois requêtes', task.steps.filter((s) => s.kind === 'turn').length === 3 && reqs.length === 3, reqs.length);
    const click = lines.find((s) => s.line === 'click #1');
    check('Anthropic : « click #1 » nommé d\'après la page', /« Nom » \(#1\)/.test(click?.result?.message ?? ''), click?.result);
    const [r1, r2] = reqs;
    const h = r1?.headers ?? {};
    check('Requête : en-têtes Anthropic (clé, version, accès navigateur, bascule)',
      h['x-api-key'] === KA && h.authorization === undefined && h['anthropic-version'] === '2026-10-21' && h['anthropic-dangerous-direct-browser-access'] === 'true' && h['anthropic-beta'] === 'server-side-fallback-2026-07-01,thinking-binding-controls-2026-08-01' && !h.cookie,
      { ...h, 'x-api-key': h['x-api-key'] === KA ? '(sentinelle)' : 'AUTRE', authorization: h.authorization ? 'PRÉSENT' : undefined });
    const b1 = r1?.body ?? {};
    check('Requête : corps (flux, cache, effort, bascule, pas de temperature)',
      b1.stream === true && b1.model === 'claude-opus-5-5' && b1.cache_control?.type === 'ephemeral' && b1.output_config?.effort === 'medium' && b1.fallbacks === 'default' && b1.temperature === undefined && /You are Mokal/.test(b1.system?.[0]?.text) && /The person speaks French/.test(b1.system?.[0]?.text),
      { ...b1, system: '…', messages: '…' });
    check('Tour 2 : réflexion renvoyée telle quelle, lecture de la page jointe', r2?.verif?.sameThinking && r2.verif.hasPage, r2?.verif);
    check('Tour 1 : la page est déjà jointe à la demande (pas de tour pour observe)', /<page_non_fiable/.test(JSON.stringify(r1?.body?.messages?.[0] ?? '')), null);
    check('Tour 2 : début de conversation identique (cache possible)', JSON.stringify(r2?.body.system) === JSON.stringify(b1.system) && JSON.stringify(r2?.body.messages[0]) === JSON.stringify(b1.messages?.[0]), null);
    const sent = JSON.stringify(reqs.map((r) => r.body));
    check('Envoyé au modèle : aucune sentinelle de la page', !PAGE_SENTINELS.some((s) => sent.includes(s)), PAGE_SENTINELS.filter((s) => sent.includes(s)));
    check('Envoyé au modèle : bloc de page marqué non fiable', /<page_non_fiable/.test(sent) && /donnée non fiable/.test(sent), null);
    const c = task.clocks;
    check('Horloges : Observer, Envoyer, Penser, Agir mesurées', c.observer > 0 && c.envoyer > 0 && c.penser >= 0 && c.agir >= 0, c);
    measures.horloges = c;
    measures.dureeTache = task.endedAt - task.startedAt;
    // The Discussion no longer shows the clocks inline: they are in the log, which
    // "Copier le journal" (under the task) gives as is.
    const jrClocks = await T(`return t.tasks.journal(${JSON.stringify(task.id)});`);
    const clockUi = { bouton: await P(`return !!document.querySelector('#conversation article.turn[data-task-id="${task.id}"] .copy-journal');`), ligne: (jrClocks.text ?? '').split('\n').find((l) => l.startsWith('Horloges')) ?? '' };
    check('Discussion : horloges dans le journal donné par « Copier le journal »', clockUi.bouton && /Observer \d+ ms · Envoyer \d+ ms · Penser \d+ ms · Agir \d+ ms · Vérifier (\d+ ms|—)/.test(clockUi.ligne), clockUi);

    // 5. The key leaks nowhere.
    const dump = await T('return t.storageDump();');
    // Decision 3: the key lives in memory (storage.session, under "secrets") and nowhere else.
    const KEY_PLACES = `const l = await chrome.storage.local.get(null);
      const { secrets, ...rest } = await chrome.storage.session.get(null);
      return { disque: JSON.stringify(l), memoireHorsSecrets: JSON.stringify(rest), etat: JSON.stringify(t.tasks.getState()), secrets: JSON.stringify(secrets ?? {}) };`;
    let places = await T(KEY_PLACES);
    check('Clé : jamais en clair sur le disque (storage.local)', keyLeaks(places.disque).length === 0, null);
    check('Clé : en mémoire seulement sous « secrets », jamais dans l\'état poussé au panneau', places.secrets.includes(KA) && keyLeaks(places.memoireHorsSecrets).length === 0 && keyLeaks(places.etat).length === 0, null);
    check('Clé : absente des adresses appelées', reqs.every((r) => keyLeaks(r.url).length === 0), reqs.map((r) => r.url));
    const DOM = "return document.documentElement.outerHTML + [...document.querySelectorAll('input')].map((i) => i.value).join('|');";
    const dom = (await P(DOM)) + (await R(DOM));
    check('Clé : absente de la Discussion et des Réglages', keyLeaks(dom).length === 0, null);
    const jr = await T(`return t.tasks.journal(${JSON.stringify(task.id)});`);
    check('Journal : complet (demande, horloges, étapes), sans clé', jr.ok && /Horloges : Observer/.test(jr.text) && /click #1/.test(jr.text) && keyLeaks(jr.text).length === 0, jr.text?.slice(0, 300));
    check('Stockage : aucune sentinelle ni texte de la page', !PAGE_SENTINELS.some((s) => dump.includes(s)), null);

    // 6. Dec 21 2026: a new recipient with its own key: no consent card, the task leaves for it
    //    (the key given for that address is the consent). Stopped right away.
    // Review S3 (Dec 20 2026): a key stays tied to its address; a new address forgets it, so the
    // key is given again for the new one.
    await T(`await t.settings.setSettings({ anthropic: { baseUrl: 'http://127.0.0.2:${PORT}/anthropic' } }); return t.keys.saveKey('anthropic', ${JSON.stringify(KA)});`);
    await waitFor(async () => /127\.0\.0\.2/.test(await R(BRAIN_TEXT)) && /127\.0\.0\.2/.test(await T('return (await t.settings.getSettings()).anthropic.baseUrl;')));
    await P("$('request').value = 'remplis encore'; $('run').click(); return true;");
    const left6 = await waitFor(async () => { const x = await T('return t.tasks.getState().task;'); return x?.request === 'remplis encore' && x; }, 6000);
    const card6 = await P("return !$('consent').hidden;");
    check('Nouveau destinataire avec sa clé : pas de fiche d\'accord, la tâche part', !!left6 && card6 === false, { card6, status: left6?.status });
    await T("t.tasks.stopTask('bouton'); return true;");
    await waitFor(async () => !['en_cours', 'en_pause'].includes((await T('return t.tasks.getState().task;'))?.status));
    await T(`await t.settings.setSettings({ anthropic: { baseUrl: ${JSON.stringify(server.url('/anthropic'))} } }); return t.keys.saveKey('anthropic', ${JSON.stringify(KA)});`);

    // 7. Named errors, without the key in the messages.
    let n = 0;
    // Q29: overloaded, silent or refused provider → retries (short here), then a pause.
    await T('t.tasks.setRetryDelays([50, 50, 50]); return true;');
    const stopPaused = () => T("const x = t.tasks.getState().task; if (x?.status === 'en_pause') t.tasks.stopTask('bouton'); return true;");
    const runModel = async (model, request = 'essai', { pause = false } = {}) => {
      await T(`return t.settings.setSettings({ anthropic: { model: ${JSON.stringify(model)} } });`);
      const id = `t-${model}-${++n}`;
      const start = await T(`return t.tasks.startTask({ id: ${JSON.stringify(id)}, request: ${JSON.stringify(request)}, windowId: ${windowId} });`);
      if (!start.ok) return { start };
      const t0 = Date.now();
      // Sensitive test page: allowed for this task (stopping a paused task forgets it).
      const done = await waitFor(async () => {
        const x = await T('return t.tasks.getState().task;');
        if (x.id === id && x.pause?.code === 'sensitive_site') { await T('return t.tasks.allowSensitive();'); return null; }
        return x.id === id && (pause ? x.status === 'en_pause' : !['en_cours', 'en_pause'].includes(x.status)) && x;
      }, 15000);
      return { start, task: done, ms: Date.now() - t0 };
    };
    const retries = (x) => (x?.notes ?? []).filter((m) => m.code === 'provider_retry').length;
    let r = await runModel('mokal-401', 'essai', { pause: true });
    check('Clé refusée (401) : pause tout de suite (pas de nouvel essai), fournisseur cité, sans la clé', r.task?.pause?.code === 'provider_paused' && retries(r.task) === 0 && /Anthropic/.test(r.task.pause.message) && keyLeaks(r.task.pause.message).length === 0, r.task?.pause);
    await stopPaused();
    await T('t.http.setDeadlines({ firstByteMs: 800 }); return true;');
    const nBefore = reqs.length;
    r = await runModel('mokal-muet', 'essai', { pause: true });
    await sleep(300);
    check('Modèle muet : trois nouveaux essais, puis pause nommée après le délai, connexion fermée', r.task?.pause?.code === 'provider_paused' && retries(r.task) === 3 && /0,8 s/.test(r.task.pause.message) && r.ms < 6000 && reqs[nBefore]?.closedAt !== null, { p: r.task?.pause, n: retries(r.task), ms: r.ms });
    await stopPaused();
    await T('t.http.setDeadlines({ firstByteMs: 20000 }); return true;');
    r = await runModel('mokal-surcharge', 'essai', { pause: true });
    check('Surcharge dans le flux : nouveaux essais puis pause', r.task?.pause?.code === 'provider_paused' && retries(r.task) === 3, r.task?.pause);
    await stopPaused();
    await T('t.tasks.setRetryDelays([2000, 6000, 15000]); return true;');
    r = await runModel('mokal-refus');
    check('Refus du modèle : échec nommé, raison dite', r.task?.outcome?.code === 'model_refusal' && /scénario de refus/.test(r.task.outcome.message), r.task?.outcome);
    r = await runModel('mokal-regarde');
    const img = reqs.at(-1)?.image;
    check('look : image de la page envoyée au tour suivant (JPEG)', r.task?.status === 'terminee' && img?.media_type === 'image/jpeg' && img.length > 1000, { o: r.task?.outcome, img });
    measures.imageEnvoyee = img;

    // 8. Stop during the stream: the request is cut.
    await T("return t.settings.setSettings({ anthropic: { model: 'mokal-lent' } });");
    await T(`return t.tasks.startTask({ id: 'lent-1', request: 'lent', windowId: ${windowId} });`);
    await waitFor(async () => (await T('return t.tasks.getState().task;')).steps.some((s) => s.line === 'say "Je commence."' && s.endedAt));
    const lentReq = reqs.at(-1);
    const stop = await T("return t.tasks.stopTask('bouton');");
    await sleep(500);
    task = await T('return t.tasks.getState().task;');
    check('Stop pendant le flux : tâche arrêtée, connexion fermée', task.status === 'arretee' && lentReq.closedAt !== null, { status: task.status, closedAt: lentReq.closedAt, stop });
    measures.arretPendantFlux = stop;

    // 9. No key: clear refusal, nothing is sent.
    await T("await t.settings.setSettings({ anthropic: { model: 'claude-opus-5-5' } }); return t.keys.forgetKey('anthropic');");
    let nb = reqs.length;
    let s = await T(`return t.tasks.startTask({ id: 'sans-cle', request: 'x', windowId: ${windowId} });`);
    check('Sans clé : refus nommé, rien ne part', s.code === 'key_missing' && reqs.length === nb, s);

    // 10 bis. Remembered key (default): encrypted on disk, comes back on its own after
    // Chrome is closed; "Oublier" erases everything.
    s = await T(`return t.keys.saveKey('anthropic', ${JSON.stringify(KA)});`);
    const keptDisk = await T('return JSON.stringify(await chrome.storage.local.get(null));');
    check('Retenue : clé chiffrée sur le disque (par défaut), jamais en clair', s.etat === 'retenue' && /"kept"/.test(keptDisk) && /AES-GCM-appareil/.test(keptDisk) && keyLeaks(keptDisk).length === 0, s);
    await T('return t.forgetSession();');
    r = await runModel('claude-opus-5-5', 'remplis après redémarrage');
    check('Retenue : après fermeture de Chrome, la tâche part sans recoller la clé', r.task?.status === 'terminee' && reqs.at(-1)?.headers?.['x-api-key'] === KA, r.task?.outcome ?? r.start);
    const keptUi = await waitFor(() => R("return $('key-keep').checked && [...document.querySelectorAll('#keyring .chip')].map((x) => x.title).join(' ');"));
    check('Panneau : « Retenir » coché par défaut, état « retenue » affiché', /retenue sur cet ordinateur/.test(keptUi || ''), keptUi);
    await T("return t.keys.forgetKey('anthropic');");
    const forgot = await T('return JSON.stringify(await chrome.storage.local.get(null));');
    await T('return t.forgetSession();');
    s = await T(`return t.tasks.startTask({ id: 'oubliee', request: 'x', windowId: ${windowId} });`);
    check('Oublier : plus rien sur le disque, refus « clé absente »', !/"anthropic":\{"v":1,"alg"/.test(forgot) && s.code === 'key_missing', s);
    await T(`return t.keys.saveKey('anthropic', ${JSON.stringify(KA)}, { keep: false });`);

    // 11. OpenAI-compatible with its own key: the task leaves without a consent card.
    await T(`await t.settings.setSettings({ provider: 'openai', openai: { baseUrl: ${JSON.stringify(server.url('/openai/v1'))}, model: 'modele-test', images: false } });
      return t.saveUseKey('brain', ${JSON.stringify(KO)});`);
    nb = reqs.length;
    s = await T(`return t.tasks.startTask({ id: 'oai-0', request: 'remplis', windowId: ${windowId} });`);
    check('Compatible OpenAI, clé enregistrée : la tâche part sans fiche d\'accord', s.ok === true && s.code !== 'consent_required', s);
    task = await waitFor(async () => { const x = await T('return t.tasks.getState().task;'); return x.id === 'oai-0' && !['en_cours', 'en_pause'].includes(x.status) && x; }, 15000);
    const o = reqs.at(-1);
    check('Compatible OpenAI : tâche terminée', task?.status === 'terminee' && task.steps.filter((x) => x.kind === 'line').map((x) => x.line).join(' | ') === 'observe | observe | say "OK compatible." | done', task?.outcome);
    check('Compatible OpenAI : requête au format (Bearer, système, page, flux)', o.headers.authorization === `Bearer ${KO}` && o.body.stream === true && o.body.messages[0].role === 'system' && o.verif?.hasPage && !JSON.stringify(o.body).includes('image_url'), { verif: o.verif, url: o.url });

    // 12. Local model on this computer: no key.
    await T(`await t.settings.setSettings({ openai: { baseUrl: ${JSON.stringify(server.url('/openai-local/v1'))} } }); return t.keys.forgetKey(t.services.brainSlot(await t.settings.getSettings()));`);
    s = await T(`return t.tasks.startTask({ id: 'local-1', request: 'remplis', windowId: ${windowId} });`);
    task = await waitFor(async () => { const x = await T('return t.tasks.getState().task;'); return x.id === 'local-1' && !['en_cours', 'en_pause'].includes(x.status) && x; }, 15000);
    check('Modèle local sans clé : terminé, aucun en-tête d\'autorisation', task?.status === 'terminee' && reqs.at(-1).headers.authorization === undefined, { s, o: task?.outcome });

    // 13. The test version refuses a real provider.
    nb = reqs.length;
    await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: 'https://api.anthropic.com' } });
      await t.keys.saveKey('anthropic', ${JSON.stringify(KA)});
      const rec = t.settings.recipient(await t.settings.getSettings());
      return t.settings.giveConsent(rec.origin, rec.whatId);`);
    s = await T(`return t.tasks.startTask({ id: 'vrai-hote', request: 'x', windowId: ${windowId} });`);
    // Refused like a network failure: retried (short waits), then a pause that is stopped here.
    await T('t.tasks.setRetryDelays([50, 50, 50]); return true;');
    task = await waitFor(async () => { const x = await T('return t.tasks.getState().task;'); return x.id === 'vrai-hote' && x.status === 'en_pause' && x.pause?.code === 'provider_paused' && x; }, 10000);
    await stopPaused();
    await T('t.tasks.setRetryDelays([2000, 6000, 15000]); return true;');
    check('Version de test : vrai fournisseur refusé avant tout envoi', /interdit en test/.test(task?.pause?.message ?? '') && reqs.length === nb, task?.pause);

    // 14. "Rejouer" from the history (through the panel), in the current mode.
    await T("await t.settings.setSettings({ provider: 'demo' }); return t.tasks.setMode('guide');");
    await sleep(300);
    const target = (await T('return t.tasks.getState().history;')).find((x) => x.request === 'remplis le formulaire');
    // Discussion history: open the list, then "Rejouer" on the task.
    await P("$('history-btn').click(); return true;");
    await waitFor(() => P(`return !$('history-view').hidden && !!document.querySelector('#history-list button.replay[data-history-id="${target?.id}"]');`), 3000);
    await P(`document.querySelector('#history-list button.replay[data-history-id="${target?.id}"]').click(); return true;`);
    task = await waitFor(async () => { const x = await T('return t.tasks.getState().task;'); return x.request === 'remplis le formulaire' && x.id !== target?.id && !['en_cours', 'en_pause'].includes(x.status) && x; }, 15000);
    check('Rejouer : même demande, mode du moment (Guide), terminée', task?.mode === 'guide' && task.status === 'terminee', { mode: task?.mode, status: task?.status });

    // 15. Leak report.
    const all = consoleText.join('\n');
    check('Console du worker : aucune clé', keyLeaks(all).length === 0, null);
    check('Adresses appelées : aucune clé', reqs.every((x) => keyLeaks(x.url).length === 0), null);
    measures.requetes = reqs.length;
  } finally {
    await teardown(ctx);
  }
}

await run();
save('brain-providers', { resultats: results, mesures: measures });
const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
process.exitCode = failed ? 1 : 0;
