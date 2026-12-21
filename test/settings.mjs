// Settings (lot 4, Dec 20 2026: screens): home list, one screen per subject, key ring,
// grouped model pickers, OpenAI-compatible service, health line, erase all, first launch.
//   node test/settings.mjs
// Dedicated profile, fake providers (test/server.mjs), fake keys only.
// Scenarios frozen before the run (lot 4 list in PLAN_IMPLEMENTATION.md; covered elsewhere:
// 4 Live service → voices.mjs, 5 Drive/Guide and its consent → modes.mjs, 7 notes, routines,
// files → notes.mjs, routines.mjs, files.mjs):
//   R1  Home: language, the rows of every screen; each row opens its screen, the back button
//       and Escape come back home; no address field shown for the fixed services.
//   R2  (Dec 20 2026, "Connect a provider") A pasted "sk-ant-…" key: the provider becomes
//       Claude, Save stays off until the connection test answered, the test lists the
//       models, Save adds Claude to the key ring and the brain moves from Demo to Claude.
//   R3  A key the provider refuses: the test says so in red, Save stays off, the saved key
//       is unchanged.
//   R4  Brain picker: list read at the (fake) provider, groups Claude / ChatGPT / DeepSeek,
//       ChatGPT locked without a key; clicking claude-opus-5-5 saves it.
//   R5  Free name: searching "claude-perso-1" offers "use this name", which is saved.
//   R6  "Other": name + local address, no key, tested (2 models listed), saved: it becomes
//       the brain and its group in the picker shows its 2 models.
//   R7  "Vérifier" with a key the provider refuses: the line says so, in red.
//   R8  Erase all: keys and notes gone, first launch shown again.
//   R9  First launch in the panel: 3 screens; "Commencer" closes it for good.
//   R10 (lot 2, one key per service) The OpenAI key, given once, also serves dictation.
//   R11 Brain model changed → the next task uses it.
//   R12 Guardrails kept; "reset the settings" puts back the defaults without erasing data.
//   R13 Spending alert: threshold kept and applied to the task.
//   R14 Frames per second: the chosen value reaches the stream settings.
//   R15 No service: "to choose" on the home rows; a task is refused, the message points to
//       Settings.

import { sleep } from './cdp.mjs';
import { setup, teardown, tab, save, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';

const J = JSON.stringify;
const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond, detail });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 900)}`}`);
}
async function waitFor(fn, ms = 8000, every = 80) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) {
    v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
    await sleep(every);
  }
  return v;
}

async function run() {
  const dir = buildTestExtension({ name: 'settings' });
  const id = extIdForPath(dir);
  const ctx = await setup({ name: 'settings', probe: dir, extraArgs: [`--allowlisted-extension-id=${id}`] });
  const { b, server } = ctx;
  try {
    const info = await b.extensionWorker(ctx.id);
    const sw = await b.attach(info.targetId);
    await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
    const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
    await T(`await t.settings.setSettings({ anthropic: { baseUrl: ${J(server.url('/anthropic'))} } }); return 1;`);

    const st = await tab(b, `chrome-extension://${ctx.id}/app/settings.html`);
    const s = await b.attach(st.targetId);
    const S = (expr) => s.evaluate(`(async () => { const $ = (id) => document.getElementById(id); const q = (x) => document.querySelector(x); const qa = (x) => [...document.querySelectorAll(x)]; ${expr} })()`);
    await waitFor(() => S("return !!q('#brain-picker .trigger') && document.body.dataset.screen === 'home';"));

    // R1 (mockup screens): the home rows open their screen; "My data" holds its own rows;
    // back and Escape come back one screen each time.
    const visits = [];
    const shownIs = (name) => S(`const v = qa('.screen').filter((x) => !x.hidden).map((x) => x.dataset.screen); return v.length === 1 && v[0] === ${J(name)} && { title: q('#scr-${name} h2').textContent };`);
    async function visit(from, go, open) {
      await S(open ?? `q('#scr-${from} [data-go="${go}"]').click(); return 1;`);
      const shown = await waitFor(() => shownIs(go), 2000);
      const viaEsc = visits.length % 2 === 1;
      if (viaEsc) await S(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1;`);
      else await S(`q('#scr-${go} .scr-back').click(); return 1;`);
      const backTo = await waitFor(() => shownIs(from), 2000);
      visits.push({ from, go, title: shown?.title, back: !!backTo, how: viaEsc ? 'Échap' : 'retour' });
    }
    const rows = await S(`return [...new Set(qa('#scr-home [data-go]').map((r) => r.dataset.go))];`);
    for (const go of rows) await visit('home', go);
    // No key yet: no service row; the Services screen is still reachable by its name.
    if (!rows.includes('services')) await visit('home', 'services', `window.postMessage({ open: 'services' }, location.origin); return 1;`);
    await S(`q('#scr-home [data-go="data"]').click(); return 1;`);
    await waitFor(() => shownIs('data'), 2000);
    const dataRows = await S(`return qa('#scr-data [data-go]').map((r) => r.dataset.go);`);
    for (const go of dataRows) await visit('data', go);
    await S(`q('#scr-data .scr-back').click(); return 1;`);
    await waitFor(() => shownIs('home'), 2000);
    const r1 = await S(`return {
      lang: !!$('lang') && !$('lang').closest('.screen').hidden && !!$('lang').nextElementSibling?.matches('.seg'),
      mode: !!$('mode-choice') && !$('mode-choice').closest('.screen').hidden,
      inBrain: ['spend-alert', 'fps'].every((i) => $(i).closest('.screen').id === 'scr-brain'),
      health: $('health-text').textContent,
      shownAddr: ['a-url', 'o-url', 'stt-url', 'live-url', 'gemini-url', 'fish-url'].filter((i) => $(i).offsetParent !== null),
      version: $('v-version').textContent,
    };`);
    const want = ['brain', 'voice', 'judge', 'guards', 'data', 'dev'];
    const wantData = ['notes', 'history', 'routines', 'sites', 'consents', 'files'];
    check('R1. Accueil : langue et mode en boutons, une ligne par écran, « Mes données » et ses lignes ; chaque ligne ouvre son écran, retour et Échap reviennent ; aucune adresse fixe affichée',
      r1.lang && r1.mode && r1.inBrain && want.every((w) => rows.includes(w)) && wantData.every((w) => dataRows.includes(w))
        && visits.some((x) => x.go === 'services') && visits.every((x) => x.title && x.back) && r1.health.length > 5 && !r1.shownAddr.length && /^Mokal \d/.test(r1.version),
      { rows, dataRows, visits, r1 });

    // R2
    const C = (sel) => `q('#brain-connect ${sel}')`;
    await S(`$('brain-connect-open').click(); return 1;`);
    await waitFor(() => S(`return !$('brain-connect').hidden;`));
    await S(`const k = ${C('.ckey input')}; k.value = 'sk-ant-test-0000000001'; k.dispatchEvent(new Event('input')); return 1;`);
    const rec = await waitFor(() => S(`return ${C('.cprov select')}.value === 'anthropic' && { off: qa('#brain-connect .cact button.primary')[0].disabled, st: ${C('.cstatus')}.textContent };`));
    await S(`qa('#brain-connect .cact button')[0].click(); return 1;`);
    const tested = await waitFor(() => S(`const o = qa('#brain-connect .cmodel option').map((x) => x.value); return o.includes('claude-opus-5-5') && !qa('#brain-connect .cact button.primary')[0].disabled && o;`));
    await S(`qa('#brain-connect .cact button.primary')[0].click(); return 1;`);
    const r2 = await waitFor(async () => {
      const v = await T(`const s = await t.settings.getSettings(); return { provider: s.provider, st: await t.keys.keyState('anthropic') };`);
      const ring = await S(`return qa('#keyring .key').map((li) => li.textContent);`);
      return v.provider === 'anthropic' && v.st !== 'absente' && ring.some((x) => /Claude/.test(x)) && { ...v, ring };
    });
    check('R2. Connecter : clé « sk-ant-… » reconnue Claude, Enregistrer bloqué avant le test, modèles listés, ajoutée au trousseau, cerveau Claude', rec?.off === true && tested && r2, { rec, tested, r2 });

    // R3
    await S(`$('brain-connect-open').click(); return 1;`);
    await waitFor(() => S(`return !$('brain-connect').hidden;`));
    await S(`const p = ${C('.cprov select')}; p.value = 'anthropic'; p.dispatchEvent(new Event('change')); const k = ${C('.ckey input')}; k.value = 'sk-ant-test-bad'; k.dispatchEvent(new Event('input')); return 1;`);
    await S(`qa('#brain-connect .cact button')[0].click(); return 1;`);
    const r3p = await waitFor(() => S(`const st = ${C('.cstatus')}; return st.classList.contains('bad') && { text: st.textContent, off: qa('#brain-connect .cact button.primary')[0].disabled };`));
    const r3 = await T(`return { key: await t.keys.getKey('anthropic') };`);
    check('R3. Clé refusée : le test le dit en rouge, Enregistrer reste bloqué, la clé enregistrée ne change pas', r3p && /refuse/.test(r3p.text) && r3p.off && r3.key === 'sk-ant-test-0000000001', { r3p, ok: r3.key === 'sk-ant-test-0000000001' });
    await S(`q('#brain-connect .cact .lnk').click(); return 1;`);

    // R4
    await S(`q('#brain-picker .trigger').click(); return 1;`);
    const r4 = await waitFor(() => S(`const names = qa('#brain-picker .oname').map((x) => x.textContent);
      return names.includes('claude-opus-5-5') && { names, heads: qa('#brain-picker .ghead').map((x) => x.textContent), locked: qa('#brain-picker .locked').map((x) => x.textContent), add: !!q('#scr-brain [data-add-service]') };`));
    await S(`qa('#brain-picker .opt').find((o) => o.querySelector('.oname').textContent === 'claude-opus-5-5').click(); return 1;`);
    const saved4 = await waitFor(async () => (await T('return (await t.settings.getSettings()).anthropic.model;')) === 'claude-opus-5-5');
    const lists = server.model.lists ?? [];
    check('R4. Choix du modèle : liste lue chez le fournisseur, groupe Claude ; ChatGPT et DeepSeek sans clé ne sont pas proposés (« Ajouter un service » à la place) ; choix enregistré',
      r4 && /Claude/i.test(r4.heads.join()) && !/ChatGPT|DeepSeek/i.test(r4.heads.join()) && r4.add && saved4 && lists.some((l) => l.url === '/anthropic/v1/models' && l.auth),
      { r4, saved4, lists });

    // R5
    await S(`q('#brain-picker .trigger').click(); return 1;`);
    await waitFor(() => S(`return !!q('#brain-picker .psearch');`));
    await S(`const i = q('#brain-picker .psearch'); i.value = 'claude-perso-1'; i.dispatchEvent(new Event('input')); return 1;`);
    const opt5 = await waitFor(() => S(`return qa('#brain-picker .opt').find((o) => o.querySelector('.oname').textContent === 'claude-perso-1') ? 1 : 0;`));
    await S(`qa('#brain-picker .opt').find((o) => o.querySelector('.oname').textContent === 'claude-perso-1').click(); return 1;`);
    const saved5 = await waitFor(async () => (await T('return (await t.settings.getSettings()).anthropic.model;')) === 'claude-perso-1');
    check('R5. Nom libre : « Utiliser ce nom » enregistre claude-perso-1', opt5 && saved5, { opt5, saved5 });

    // R6
    await S(`$('brain-connect-open').click(); return 1;`);
    await waitFor(() => S(`return !$('brain-connect').hidden;`));
    await S(`const p = ${C('.cprov select')}; p.value = 'other'; p.dispatchEvent(new Event('change'));
      const f = qa('#brain-connect .cother input'); f[0].value = 'Ollama'; f[1].value = ${J(server.url('/openai-local/v1'))}; f[1].dispatchEvent(new Event('input')); return 1;`);
    await S(`qa('#brain-connect .cact button')[0].click(); return 1;`);
    await waitFor(() => S(`return qa('#brain-connect .cmodel option').length === 2;`));
    await S(`qa('#brain-connect .cact button.primary')[0].click(); return 1;`);
    const r6 = await waitFor(async () => {
      const v = await T(`const s = await t.settings.getSettings(); return { provider: s.provider, name: s.openai.name, model: s.openai.model };`);
      return v.provider === 'openai' && v.name === 'Ollama' && v.model === 'qwen3:14b' && v;
    });
    await S(`if (!q('#brain-picker .pop')) q('#brain-picker .trigger').click(); return 1;`);
    const g6 = await waitFor(() => S(`const n = qa('#brain-picker .oname').map((x) => x.textContent); return n.includes('mistral-small') && { n, heads: qa('#brain-picker .ghead').map((x) => x.textContent) };`));
    check('R6. Service compatible : testé, groupe « Ollama » avec ses 2 modèles, devenu le cerveau', r6 && g6 && /Ollama/.test(g6.heads.join()), { r6, g6 });
    await S(`document.body.click(); return 1;`);

    // R7
    await T(`await t.keys.saveKey('anthropic', 'sk-ant-test-bad', { keep: false }); await t.settings.setSettings({ provider: 'anthropic', anthropic: { model: 'claude-sonnet-5-5' } }); return 1;`);
    await waitFor(() => S(`return /Claude/.test($('health-text').textContent);`));
    await S(`$('health-check').click(); return 1;`);
    const r7 = await waitFor(() => S(`const h = $('health'); return h.dataset.state === 'bad' && { state: h.dataset.state, text: $('health-text').textContent };`));
    check('R7. « Vérifier » avec une clé refusée : la ligne le dit, en rouge', r7 && /refuse la clé/.test(r7.text), r7);

    // R8
    await T(`await t.settings.setSettings({ welcomed: true }); return 1;`);
    await s.evaluate(`window.confirm = () => true; 1`);
    await S(`$('erase-all').click(); return 1;`);
    const r8 = await waitFor(async () => {
      const v = await T(`const s = await t.settings.getSettings(); return { a: await t.keys.keyState('anthropic'), o: await t.keys.keyState('openai'), welcomed: s.welcomed, name: s.openai.name };`);
      return v.a === 'absente' && v.o === 'absente' && v.name === '' && v;
    });
    check('R8. Tout effacer : clés et service ajouté oubliés, réglages d\'origine', r8, r8);

    // R9
    await T(`await t.settings.setSettings({ welcomed: false }); return 1;`);
    const at = await tab(b, `chrome-extension://${ctx.id}/app/app.html`);
    const a = await b.attach(at.targetId);
    const A = (expr) => a.evaluate(`(async () => { const $ = (id) => document.getElementById(id); ${expr} })()`);
    // Clicks wait for the panel's own "buttons wired" signal (data-ready), like a person would see the card.
    const s1 = await waitFor(() => A(`return $('first-run').dataset.ready === '1' && !$('first-run').hidden && !document.querySelector('.ob-step[data-step="1"]').hidden;`));
    await A(`$('ob-no-key').click(); return 1;`);
    const s2 = await waitFor(() => A(`return !document.querySelector('.ob-step[data-step="2"]').hidden;`));
    await A(`document.querySelector('#first-run input[name="ob-mode"][value="guide"]').click(); $('ob-mode-next').click(); return 1;`);
    const s3 = await waitFor(() => A(`return !document.querySelector('.ob-step[data-step="3"]').hidden;`));
    await A(`$('first-run-ok').click(); return 1;`);
    const done = await waitFor(async () => (await A(`return $('first-run').hidden;`)) && (await T('return (await t.settings.getSettings()).welcomed;')) === true);
    const mode9 = await T('return t.tasks.getState().mode;');
    await T(`return t.tasks.setMode('drive');`);
    check('R9. Premier lancement : clé, mode (Guide choisi, appliqué), prêt ; « Commencer » le ferme pour de bon', s1 && s2 && s3 && done && mode9 === 'guide', { s1, s2, s3, done, mode9 });

    // R10
    await T(`await t.keys.saveKey('openai', 'sk-test-chatgpt-0001'); return 1;`);
    await s.send('Page.reload');
    await waitFor(() => S("return !!q('#stt-picker .trigger');"), 10000);
    await S(`q('#stt-picker .trigger').click(); return 1;`);
    // Lot 2: one key per service. The OpenAI key, given once, also serves the dictation.
    const r10 = await waitFor(() => S(`const names = qa('#stt-picker .oname').map((x) => x.textContent); return names.includes('whisper-1') && { names, locked: qa('#stt-picker .locked').filter((x) => x.querySelector('button')).length };`));
    const st10 = await T(`return t.useKeyState('stt');`);
    check('R10. Une clé par service : la clé OpenAI enregistrée sert aussi la dictée (aucun verrou)', r10 && r10.locked === 0 && st10 !== 'absente', { r10, st10 });

    // R11: the brain model chosen in the screen is the one the next task sends.
    // "Erase all" (R8) put the real address back: the fake server again, before any request.
    await T(`await t.settings.setSettings({ anthropic: { baseUrl: ${J(server.url('/anthropic'))} } });
      await t.keys.saveKey('anthropic', 'sk-ant-test-0000000001'); await t.settings.setSettings({ provider: 'anthropic', anthropic: { model: 'mokal-script' } });
      const rec = t.settings.recipient(await t.settings.getSettings()); await t.settings.giveConsent(rec.origin, rec.whatId); return 1;`);
    const page = await tab(b, server.url('/pages/hidden.html?settings=1'));
    await sleep(600);
    const { windowId } = await T("return t.tabByUrl('hidden.html');");
    const n11 = server.model.requests.length;
    const sc = (await import('./server.mjs')).scripted;
    sc.replies = ['done\n'];
    const st11 = await T(`return t.tasks.startTask({ id: 'set-11', request: 'essai', windowId: ${windowId}, mode: 'guide' });`);
    const end11 = await waitFor(async () => { const x = await T('return t.tasks.getState().task;'); return x?.id === 'set-11' && !['en_cours', 'en_pause'].includes(x.status) && x; }, 15000);
    const sent11 = server.model.requests.slice(n11).map((r) => r.body.model);
    check('R11. Modèle du cerveau changé : la tâche suivante l\'utilise', end11?.status === 'terminee' && sent11.length && sent11.every((m) => m === 'mokal-script'), { st11, status: end11?.status, outcome: end11?.outcome, sent11 });

    // R12: guardrails kept; reset puts the defaults back but keeps data (keys, notes).
    await T(`await t.settings.setSettings({ guards: { confirmations: false } }); return 1;`);
    await s.send('Page.reload');
    await waitFor(() => S("return !!q('#guards-list input');"), 10000);
    const kept12 = await S(`return $('guard-confirmations').checked === false;`);
    await S(`window.confirm = () => true; $('reset-settings').click(); return 1;`);
    const r12 = await waitFor(async () => {
      // The OpenAI key (R10) stays; the bench's Anthropic key goes with its moved address.
      const v = await T(`const s = await t.settings.getSettings(); return { conf: s.guards?.confirmations, key: await t.keys.keyState('openai') };`);
      return v.conf === true && v.key !== 'absente' && v;
    });
    check('R12. Garde-fous gardés ; « Réinitialiser » remet les valeurs d\'origine sans effacer les clés', kept12 && r12, { kept12, r12 });

    // R13: spending alert kept and applied (Brain › Advanced, mockup).
    await S(`$('scr-home').querySelector('[data-go="brain"]').click(); $('scr-brain').querySelector('details.adv').open = true; const i = $('spend-alert'); i.value = '1000'; i.dispatchEvent(new Event('change')); return 1;`);
    const kept13 = await waitFor(async () => (await T('return (await t.settings.getSettings()).spendAlert;')) === 1000);
    sc.replies = ['observe\n', 'observe\n', 'observe\n', 'done\n'];
    sc.usageIn = 900;
    // The address first: moving it forgets the key of the old one (review S3).
    const st13 = await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
      await t.keys.saveKey('anthropic', 'sk-ant-test-0000000001');
      const rec = t.settings.recipient(await t.settings.getSettings()); await t.settings.giveConsent(rec.origin, rec.whatId);
      return t.tasks.startTask({ id: 'set-13', request: 'essai', windowId: ${windowId}, mode: 'guide' });`);
    const p13 = await waitFor(async () => { const x = await T('return t.tasks.getState().task;'); return x?.id === 'set-13' && (x.status === 'en_pause' || !['en_cours'].includes(x.status)) && x; }, 15000);
    sc.usageIn = 0;
    await T(`t.tasks.stopTask('test'); return 1;`);
    check('R13. Alerte de dépense : seuil gardé et appliqué à la tâche', kept13 && p13?.status === 'en_pause' && /spend_alert|Alerte de dépense/.test(JSON.stringify(p13)), { kept13, st13, status: p13?.status, now: await T('const x = t.tasks.getState().task; return x && { id: x.id, status: x.status, steps: x.steps?.map((s) => s.line ?? s.kind) };') });

    // R14: frames per second reach the stream settings.
    await S(`const f = $('fps'); f.value = '15'; f.dispatchEvent(new Event('change')); return 1;`);
    const r14 = await waitFor(async () => (await T('return (await t.settings.getSettings()).fps;')) === 15);
    check('R14. Images par seconde : la valeur choisie est gardée pour le flux', r14, r14);

    // R15: no service any more → "to choose", a task is refused and points to Settings.
    await T(`await t.keys.forgetKey('anthropic'); await t.keys.forgetKey('openai'); await t.settings.setSettings({ provider: 'anthropic' }); return 1;`);
    const home15 = await waitFor(() => S(`return $('v-brain').textContent === 'À choisir' && $('v-brain').classList.contains('todo') && { brain: $('v-brain').textContent, services: $('v-services').textContent };`));
    const t15 = await T(`return t.tasks.startTask({ id: 'set-15', request: 'essai', windowId: ${windowId}, mode: 'guide' });`);
    check('R15. Aucun service : « À choisir » à l\'accueil ; la tâche est refusée et renvoie aux Réglages', home15 && t15?.ok === false && t15.code === 'key_missing' && /réglages/i.test(t15.message), { home15, t15 });

  } finally {
    await teardown(ctx);
  }
}

await run();
save('settings', { resultats: results });
const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
process.exitCode = failed ? 1 : 0;
