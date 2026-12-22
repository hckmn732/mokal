// Phase 22 completion criterion:
//   node test/continuous-view.mjs
// Dedicated profile, local pages, fake providers (replies imposed turn by turn,
// "mokal-script" model), fake microphone (synthesized sound file). Checks the on-demand
// view (1 to 15), flaws F1 to F4 (16 to 19) and ideas I5 to I12 (20 to 26).

import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, ROOT, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { openDiscussion } from './discussion.mjs';
import { TEST_KEYS, scripted } from './server.mjs';

const J = JSON.stringify;
const results = [];
const measures = {};
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond, detail });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 1200)}`}`);
}
async function waitFor(fn, ms = 10000, every = 60) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) {
    v = await fn().catch(() => null);
    if (v) return v;
    await sleep(every);
  }
  return v;
}

// Fake microphone: "speech" 0.3–1.3 s, pause 0.8 s, "speech" 2.1–3.1 s, silence until 5 s.
function makeWav(file) {
  const rate = 16000;
  const n = rate * 5;
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    let s = 0;
    if ((t >= 0.3 && t < 1.3) || (t >= 2.1 && t < 3.1)) {
      const syll = 0.5 + 0.5 * Math.sin(2 * Math.PI * 4 * t);
      for (let h = 1; h <= 6; h++) s += Math.sin(2 * Math.PI * 150 * h * t) / h;
      s *= 0.25 * syll;
    }
    data.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(s * 32767))), i * 2);
  }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(data.length, 40);
  writeFileSync(file, Buffer.concat([head, data]));
}

// Number #N of the named element, in the last reading attached to the conversation.
const nFor = (all, name) => {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = [...all.matchAll(new RegExp(`#(\\d+) [\\w-]+ « ${esc}`, 'g'))].at(-1);
  return m ? Number(m[1]) : 0;
};
const isAccent = (p) => p && p.r < 80 && p.g > 70 && p.g < 160 && p.b > 115;
const isBlack = (p) => p && p.r < 45 && p.g < 45 && p.b < 45;

// Two Chromes: A (view, barrier, errors) without fake microphone; B (voice, Live) with it.
// Measured: the option that auto-accepts the microphone (--use-fake-ui-for-media-stream)
// makes tab capture fail ("Requested device not found").
async function run(part) {
  const wav = join(ROOT, '.profile', 'phase22.wav');
  mkdirSync(join(ROOT, '.profile'), { recursive: true });
  makeWav(wav);
  const dir = buildTestExtension({ name: 'continuous-view' });
  const first = { id: extIdForPath(dir) };
  const media = part === 'B' ? [`--use-file-for-fake-audio-capture=${wav}`, '--use-fake-ui-for-media-stream'] : [];
  const ctx = await setup({ name: `continuous-view-${part}`, probe: dir, extraArgs: [`--allowlisted-extension-id=${first.id}`, ...media] });
  const { b, server } = ctx;
  const { model, stt, rt } = server;
  try {
    const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
    await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
    const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);

    // Brain: fake Anthropic, imposed replies; sentinel key; consent given.
    await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
      await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
      const rec = t.settings.recipient(await t.settings.getSettings());
      t.providers.resetWarm();
      return t.settings.giveConsent(rec.origin, rec.whatId);`);
    const consentBefore = await T('return t.settings.recipient(await t.settings.getSettings());');

    const pageT = await tab(b, server.url('/pages/vue.html'));
    await sleep(800);
    const { windowId, id: tabId } = await T("return t.tabByUrl('vue.html');");
    const goto = async (path) => { await T(`await chrome.tabs.update(${tabId}, { url: ${J(server.url(path))} }); return true;`); await sleep(800); };
    const reloadPage = async () => { await T(`await chrome.tabs.reload(${tabId}); return true;`); await sleep(800); };
    const inPage = (fn) => T(`return (await chrome.scripting.executeScript({ target: { tabId: ${tabId} }, func: ${fn} }))[0].result;`);
    const fx = () => T(`return (await chrome.scripting.executeScript({ target: { tabId: ${tabId} }, func: () => globalThis.__mokalOverlay?.fxState?.() ?? null }))[0].result;`);
    const task = () => T('return t.tasks.getState().task;');
    const streaming = () => T('return t.capture.streamingTab();');
    const visionState = () => T('return t.tasks.visionHooks.state();');
    const visionLog = () => T('return t.tasks.visionHooks.log();');

    // 26. I9: connection prepared when the panel opens.
    const heads0 = (model.heads ?? []).length;
    const req0 = model.requests.length;
    const { A: P, app } = await openDiscussion(b, ctx.id, windowId, pageT.targetId);
    if (part === 'A') {
    await waitFor(async () => (model.heads ?? []).length > heads0, 3000);
    const heads = (model.heads ?? []).slice(heads0);
    check('26a. I9 : panneau ouvert, accord donné → une connexion sans contenu ni clé vers le faux fournisseur, aucune requête de modèle',
      heads.length >= 1 && heads.every((h) => !h.auth) && model.requests.length === req0, { heads, tours: model.requests.length - req0 });
    await T(`await t.settings.revokeConsent(${J(consentBefore.origin)}); t.providers.resetWarm(); return true;`);
    const heads1 = (model.heads ?? []).length;
    await app.send('Page.reload', {});
    await sleep(1500);
    // Dec 21 2026: the key is the consent: the explicit consent withdrawn, the key kept → still prepared.
    check('26b. I9 : accord retiré mais clé gardée → la connexion est préparée (la clé vaut accord)', (model.heads ?? []).length > heads1, { avant: heads1, apres: (model.heads ?? []).length });
    await T(`await t.settings.giveConsent(${J(consentBefore.origin)}, ${J(consentBefore.whatId)}); return true;`);
    await sleep(600);
    }

    // Panel status line, sampled every 50 ms.
    let statuses = [];
    let sampling = true;
    (async () => {
      while (sampling) {
        const st = await P("return $('status').textContent;").catch(() => null);
        if (st && statuses.at(-1) !== st) statuses.push(st);
        await sleep(50);
      }
    })();

    let nTask = 0;
    async function runTask(request, replies, { ms = 30000, during } = {}) {
      scripted.replies = [...replies];
      const n0 = scripted.requests.length;
      const id = `p22-${++nTask}`;
      const start = await T(`return t.tasks.startTask({ id: ${J(id)}, request: ${J(request)}, windowId: ${windowId} });`);
      if (!start.ok) { console.log(`  (tâche ${id} non lancée : ${J(start).slice(0, 300)})`); return { start, reqs: [], id }; }
      const ctxRun = { id, n0, reqs: () => scripted.requests.slice(n0) };
      const duringP = during ? during(ctxRun) : null;
      const done = await waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, ms);
      await duringP;
      return { start, task: done, reqs: scripted.requests.slice(n0), id, endedAt: Date.now() };
    }
    const imgs = (r) => r?.images?.length ?? 0;
    // Executed lines (the "not executed" lines stay in the thread, marked as ignored).
    const lines = (x) => (x?.steps ?? []).filter((s) => s.result?.code !== 'line_ignored').map((s) => s.line).filter(Boolean);

    if (part === 'A') {
    let r;
    // 2 to 5, 8, 12, 21: one task, view turned on by look.
    statuses = [];
    let geo = null;
    r = await runTask('regarde la page', [
      'observe\n',
      ({ all }) => `highlight #${nFor(all, 'Grand changement')} "repère"\nclick #${nFor(all, 'Petit changement')}\n`,
      'wait 400\n',
      ({ all }) => `click #${nFor(all, 'Grand changement')}\n`,
      'done\n',
    ], {
      during: async (c) => {
        await waitFor(async () => c.reqs().length >= 3, 15000, 40);
        geo = (await T(`return t.overlay(${tabId});`)).find((f) => f.frameId === 0)?.geometry?.[0] ?? null;
      },
    });
    const vlog = await visionLog();
    const [q1, q2, q3, q4, q5] = r.reqs;
    const stopAfterMs = await (async () => { const t0 = Date.now(); await waitFor(async () => (await streaming()) === null, 2000, 20); return Date.now() - t0; })();
    // An unchanged screen sends no image again, only the line "écran inchangé".
    const sameOrImage = (q) => (imgs(q) === 1 && /la page entière/.test(q?.lastText ?? '')) || (imgs(q) === 0 && /écran inchangé/.test(q?.lastText ?? ''));
    check('2. Vue continue : image jointe dès le premier tour ; au suivant, image ou « écran inchangé »',
      imgs(q1) === 1 && sameOrImage(q2), { imgs: r.reqs.map(imgs), statuses: statuses.slice(0, 12) });
    // Continuous view (Dec 20 2026): a whole image at every turn, without look.
    check('3. Vue continue, écran changé : image jointe d\'office au tour suivant, sans look',
      imgs(q3) === 1 && /Image d'office/.test(q3?.lastText ?? '') && !lines(r.task).includes('look'), { imgs: imgs(q3), txt: q3?.lastText?.slice(-300) });
    const afterClick = vlog.find((x) => /^click #\d+/.test(x.apres ?? ''));
    check('21. I6/I7 : après click, l\'image dit « après « click #N » », prise une fois la page posée',
      /après « click #\d+ »/.test(q3?.lastText ?? '') && !!afterClick, { txt: q3?.lastText?.slice(-300), vlog });
    check('5. Vue continue : jamais une zone seule, la page entière avec sa taille',
      vlog.length >= 3 && vlog.every((x) => x.kind === 'full' || x.kind === 'same') && /la page entière \(\d+ × \d+\)/.test(q3?.lastText ?? ''), { vlog, txt: q3?.lastText?.slice(-300) });
    check('4. Écran inchangé : pas d\'image renvoyée (ou la page entière), la liste dit « inchangés »', sameOrImage(q4) && /inchangés/.test(q4?.lastText ?? ''), { imgs: imgs(q4), txt: q4?.lastText?.slice(-200) });
    const full = q5?.images?.[0]?.data ? `data:image/jpeg;base64,${q5.images[0].data}` : null;
    // Three points across the label: a real label would color all three; one alone may fall
    // on a line of the coordinate grid drawn on the image (the Drive banner shifts the page).
    const labelPts = geo?.label && full ? await Promise.all([6, geo.label.w / 2, geo.label.w - 6].map((dx) => T(`return t.pixelOf(${geo.label.x + dx}, ${geo.label.y + geo.label.h / 2}, ${geo.vp.w}, ${geo.vp.h}, ${J(full)});`))) : null;
    const labelPx = labelPts && (labelPts.find((p) => !isAccent(p)) ?? labelPts[0]);
    check('12. Calque de Mokal jamais présent dans une image d\'office (repère du calque absent, image entière après le grand changement)',
      imgs(q5) === 1 && /la page entière/.test(q5?.lastText ?? '') && geo?.label && labelPx && !isAccent(labelPx) && vlog.every((x) => x.calque !== false || x.kind === 'same'),
      { imgs: imgs(q5), geo: geo && { label: geo.label }, labelPx, vlog });
    check('8. Fin de tâche : capture arrêtée tout de suite, vue coupée', r.task?.status === 'terminee' && stopAfterMs < 600 && (await visionState()) === null, { stopAfterMs, vision: await visionState() });
    measures.vue = { images: vlog, octetsEnvoyes: r.reqs.reduce((a, q) => a + (q.images ?? []).reduce((s, i) => s + i.length, 0), 0) };
    measures.vueVia = vlog.map((x) => `${x.via}${x.repli ? ` (${x.repli})` : ''}`);
    measures.vue.jetonsImages = r.reqs.reduce((a, q) => a + (q.images ?? []).length, 0);

    // Stop during the view (8, second part).
    let stopMs = null;
    r = await runTask('regarde et attends', ['wait 5000\n'], {
      during: async (c) => {
        await waitFor(async () => c.reqs().length >= 1 && (await streaming()) !== null, 10000, 30);
        await T("t.tasks.stopTask('bouton'); return true;");
        const t0 = Date.now();
        await waitFor(async () => (await streaming()) === null, 2000, 20);
        stopMs = Date.now() - t0;
      },
    });
    check('8b. Stop pendant la vue : capture arrêtée tout de suite', r.task?.status === 'arretee' && stopMs !== null && stopMs < 600, { status: r.task?.status, stopMs, look: (r.task?.steps ?? []).find((x) => x.line === 'look')?.result });

    // 11. Tab not invoked: silent fallback.
    await reloadPage();
    await T('t.capture.testHooks.noStream = true; return true;');
    r = await runTask('regarde sans flux', ['look\n', ({ all }) => `click #${nFor(all, 'Petit changement')}\n`, 'done\n']);
    const vlog11 = await visionLog();
    const lookStep = (r.task?.steps ?? []).find((s) => s.line === 'look');
    check('11. Onglet non invoqué : images par le repli, sans message d\'erreur ni question',
      r.task?.status === 'terminee' && imgs(r.reqs[1]) === 1 && imgs(r.reqs[2]) === 1 && lookStep?.result?.ok && vlog11.every((x) => x.via !== 'tabCapture') && !r.task?.pause,
      { status: r.task?.status, imgs: r.reqs.map(imgs), look: lookStep?.result, vlog11 });
    await T('t.capture.testHooks.noStream = false; return true;');

    // 10. Site added to the held-back sites during the view: view cut, reason given.
    await reloadPage();
    r = await runTask('regarde puis retenu', ['look\n', 'wait 600\n', 'done\n'], {
      during: async (c) => { await waitFor(async () => c.reqs().length >= 2, 10000, 30); await T("await t.settings.setSettings({ blocked: ['127.0.0.1'] }); return true;"); },
    });
    await T('await t.settings.setSettings({ blocked: [] }); return true;');
    check('10. Navigation vers un site retenu pendant la vue : vue coupée, raison dite, aucune image',
      imgs(r.reqs[2]) === 0 && /Vue coupée : ce site est dans ta liste des sites retenus/.test(r.reqs[2]?.lastText ?? '') && (await streaming()) === null,
      { imgs: imgs(r.reqs[2]), txt: r.reqs[2]?.lastText?.slice(-300) });

    // 9. Page became sensitive during the view (secret field shown): no image by default.
    await reloadPage();
    r = await runTask('regarde puis code', ['look\n', ({ all }) => `click #${nFor(all, 'Afficher le code')}\n`, 'done\n'], {
      during: async (c) => { await waitFor(async () => (await task())?.pause?.code === 'sensitive_site' || c.reqs().length >= 3, 15000, 40); if ((await task())?.pause) await T("t.tasks.stopTask('bouton'); return true;"); },
    });
    const after9 = r.reqs.slice(2);
    check('9. Page sensible pendant la vue : aucune image d\'office, la retenue habituelle s\'applique',
      after9.every((q) => imgs(q) === 0) && (after9.length === 0 || /Vue coupée : un champ secret/.test(after9[0]?.lastText ?? '')) && (await streaming()) === null && !J(r.reqs).includes('SENTINELLE-CODE'),
      { n: r.reqs.length, imgs: r.reqs.map(imgs), txt: after9[0]?.lastText?.slice(-300), pause: r.task?.outcome?.code });

    // 20. I5: secret field visible, page allowed for the task → area blacked out on the image.
    await reloadPage();
    await inPage("() => { document.getElementById('montre').click(); return true; }");
    await T('t.autoAllowSensitive(true); return true;');
    r = await runTask('regarde le code', ['look\n', 'done\n']);
    await T('t.autoAllowSensitive(false); return true;');
    const field = await inPage("() => { const r = document.getElementById('code').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, vw: innerWidth, vh: innerHeight }; }");
    const img20 = r.reqs[1]?.images?.[0]?.data ? `data:image/jpeg;base64,${r.reqs[1].images[0].data}` : null;
    const px20 = img20 ? await T(`return t.pixelOf(${field.x}, ${field.y}, ${field.vw}, ${field.vh}, ${J(img20)});`) : null;
    const pxVert = img20 ? await T(`return t.pixelOf(30, 10, ${field.vw}, ${field.vh}, ${J(img20)});`) : null;
    check('20. I5 : mot de passe visible, vue allumée → la zone du champ est noire dans l\'image envoyée (le reste ne l\'est pas)',
      isBlack(px20) && pxVert && !isBlack(pxVert) && !J(r.reqs).includes('SENTINELLE-CODE'), { px20, pxVert, status: r.task?.status, look: (r.task?.steps ?? []).find((s) => s.line === 'look')?.result });

    // 18. F3: reply cut at the limit in the middle of "click #N".
    await reloadPage();
    r = await runTask('réponse coupée', [({ all }) => ({ text: `say "début"\nclick #${nFor(all, 'Petit changement')}`, stop: 'max_tokens' }), 'done\n']);
    const clicks18 = await inPage("() => document.getElementById('compteur').textContent");
    check('18. F3 : réponse coupée à la limite → la ligne coupée n\'est pas exécutée, le modèle est prévenu',
      clicks18 === 'Clics : 0' && /coupée à la limite de longueur/.test(r.reqs[1]?.lastText ?? ''), { clicks18, txt: r.reqs[1]?.lastText?.slice(-300) });

    // 17. F2: a failing line, nothing after it.
    r = await runTask('ligne en échec', ['click #999\nsay "après"\ndone\n', 'done\n']);
    const ran17 = lines(r.task);
    check('17. F2 : action en échec suivie de say et done → ni l\'un ni l\'autre exécutés, montrés « non exécutées », le modèle reçoit leur liste',
      !ran17.includes('say "après"') && r.reqs.length >= 2 && /une ligne précédente a échoué/.test(r.reqs[1]?.lastText ?? '') && /n'ont pas été exécutées/.test(r.reqs[1]?.lastText ?? ''),
      { ran17, txt: r.reqs[1]?.lastText?.slice(-400) });

    // 16. F1: Enter in a discussion field outside a form.
    await goto('/pages/chat.html');
    let confirm16 = null;
    r = await runTask('écris bonjour', [({ all }) => { const n = nFor(all, 'Écris un message'); return `type #${n} "bonjour"\npress #${n} "Enter"\n`; }, 'done\n'], {
      during: async () => { confirm16 = await waitFor(async () => (await task())?.confirm, 12000, 40); if (confirm16) await T(`t.tasks.answerConfirm(${J(confirm16.id)}, false); return true;`); },
    });
    const sent16 = await inPage("() => document.getElementById('envoyes').textContent");
    check('16. F1 : page de discussion, type puis press Enter → confirmation demandée ; refusée → aucun message envoyé',
      confirm16 && /Entrée dans ce champ peut envoyer/.test(confirm16.raison ?? '') && sent16 === 'Envoyés : 0', { confirm16, sent16 });

    // 24. I11: the marker is on the target before the answer to the confirmation.
    await reloadPage();
    let fx24 = null;
    let btn = null;
    r = await runTask('envoie', [({ all }) => `click #${nFor(all, 'Envoyer')}\n`, 'done\n'], {
      during: async () => {
        const c = await waitFor(async () => (await task())?.confirm, 12000, 40);
        fx24 = await fx();
        btn = await inPage("() => { const r = document.getElementById('envoyer').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }");
        if (c) await T(`t.tasks.answerConfirm(${J(c.id)}, false); return true;`);
      },
    });
    check('24. I11 : action vers une cible qui demande confirmation → repère sur la cible avant la réponse',
      fx24?.ghost && btn && Math.abs(fx24.ghost.x - btn.x) < 30 && Math.abs(fx24.ghost.y - btn.y) < 30, { ghost: fx24?.ghost, btn });

    // 25. I12: provider error (refused request, not retried), model and host named.
    scripted.failStatus = 400;
    r = await runTask('panne', []);
    scripted.failStatus = 0;
    check('25. I12 : faux fournisseur en erreur → message avec nom du modèle et hôte',
      /\(mokal-script, 127\.0\.0\.1\)/.test(r.task?.outcome?.message ?? ''), r.task?.outcome);
    // 25b. Q29: provider overloaded twice (529): two retries (2 s, 6 s), then the task goes on.
    scripted.failStatus = 529;
    scripted.failCount = 2;
    r = await runTask('surcharge', ['say "reprise"\ndone\n'], { ms: 30000 });
    scripted.failStatus = 0;
    scripted.failCount = 0;
    const retries = (r.task?.notes ?? []).filter((x) => x.code === 'provider_retry');
    check('25b. Q29 : fournisseur surchargé deux fois → deux nouveaux essais annoncés, puis tâche terminée',
      r.task?.status === 'terminee' && retries.length === 2 && r.reqs.length === 3, { status: r.task?.status, outcome: r.task?.outcome, retries, n: r.reqs.length });

    // 13. Model without images (setting): no view.
    await goto('/pages/vue.html');
    // Consents stored by origin: each recipient in the test has its own (127.0.0.1 brain,
    // 127.0.0.2 OpenAI then voice, 127.0.0.3 Live).
    await T(`await t.settings.setSettings({ provider: 'openai', openai: { baseUrl: ${J(server.url('/openai/v1', '127.0.0.2'))}, model: 'mokal-script', images: false } });
      await t.saveUseKey('brain', ${J(TEST_KEYS.openai)});
      const rec = t.settings.recipient(await t.settings.getSettings());
      return t.settings.giveConsent(rec.origin, rec.whatId);`);
    r = await runTask('regarde', ['look\n', 'done\n']);
    const look13 = (r.task?.steps ?? []).find((s) => s.line === 'look')?.result;
    check('13. Modèle sans images : pas de vue, message actuel', look13?.code === 'images_disabled' && r.reqs.every((q) => imgs(q) === 0) && (await visionState()) === null && (await streaming()) === null, { look13, imgs: r.reqs.map(imgs) });
    await T(`await t.settings.setSettings({ provider: 'anthropic' }); return t.settings.giveConsent(${J(consentBefore.origin)}, ${J(consentBefore.whatId)});`);

    // 14. Consent: id unchanged, no new request.
    const consentAfter = await T('return t.settings.recipient(await t.settings.getSettings());');
    check('14. Accord d\'envoi : identifiant inchangé, « l\'image de la page, quand je la regarde » seulement, aucun nouvel accord demandé',
      consentAfter.whatId === consentBefore.whatId && consentAfter.what.some((w) => /l'image de la page, quand je la regarde/.test(w)) && !results.some((x) => /consent_required/.test(J(x.detail))),
      { avant: consentBefore.whatId, apres: consentAfter.whatId, what: consentAfter.what });

    }

    if (part === 'B') {
    // 22. I8: instant voice commands.
    await T(`await t.settings.setSettings({ voice: { stt: 'openai', baseUrl: ${J(server.url('/openai/v1', '127.0.0.2'))}, model: 'whisper-test', lang: 'fr' } });
      await t.saveUseKey('stt', 'sk-test-SENTINELLE-STT-77aa0000');
      const rec = t.settings.voiceRecipient(await t.settings.getSettings());
      return t.settings.giveConsent(rec.origin, rec.whatId, 'voix');`);
    // 27. Consents: voice and model at the same address no longer erase each other.
    const both = await T(`const s0 = await t.settings.getSettings();
      await t.settings.setSettings({ voice: { baseUrl: ${J(server.url('/openai/v1'))} } });
      const v = t.settings.voiceRecipient(await t.settings.getSettings());
      const brainRec = t.settings.recipient(await t.settings.getSettings());
      const sameOrigin = v.origin === brainRec.origin;
      await t.settings.giveConsent(v.origin, v.whatId, 'voix');
      const r = { sameOrigin, voix: await t.settings.hasConsent(v), modele: await t.settings.hasConsent(brainRec), liste: (await t.settings.publicView()).consents.map((c) => c.origin + ' · ' + c.usage) };
      await t.settings.setSettings({ voice: { baseUrl: s0.voice.baseUrl } });
      // Review S3: a key stays with its address; the round trip forgot it, it is given again.
      await t.saveUseKey('stt', 'sk-test-SENTINELLE-STT-77aa0000');
      return r;`);
    check('27. Accords : voix et modèle envoyés à la même adresse, les deux accords tiennent, la liste les distingue',
      both.sameOrigin && both.voix && both.modele && both.liste.some((x) => / · voix$/.test(x)) && both.liste.some((x) => / · modèle$/.test(x)), both);
    await T('t.watchVoice(); return true;');
    const voice = () => T('return t.voice.getVoiceState();');
    const take = async (text, geste = 'bascule', holdMs = 0) => {
      // Dec 22 2026: the open microphone is transcribed in pieces too. The fake service gives the
      // sentence once (first piece), not once per piece, except for the held press of scenario 23.
      stt.texts = geste === 'bascule' ? [text] : [];
      stt.text = geste === 'bascule' ? '' : text;
      const s0 = stt.requests.length;
      await T('t.voiceLog.length = 0; return true;');
      const st = await T(`return t.voice.startTake({ windowId: ${windowId}, geste: ${J(geste)} });`);
      if (holdMs) { await sleep(holdMs); await T('return t.voice.stopTake();'); }
      // The state keeps the old "entendu": wait for the transcription then the return to idle.
      await waitFor(async () => { const log = await T('return t.voiceLog;'); const i = log.findIndex((x) => x.status === 'transcription'); return i >= 0 && log.slice(i + 1).some((x) => x.status === 'eteint'); }, 15000, 40);
      await sleep(700);
      const v = await voice();
      return { st, v, stt: stt.requests.length - s0 };
    };
    // Navigations like a typed address (DevTools): two real history entries.
    const ps = await b.attach(pageT.targetId);
    await ps.send('Page.navigate', { url: server.url('/pages/nav-a.html') });
    await sleep(900);
    await ps.send('Page.navigate', { url: server.url('/pages/nav-b.html') });
    await sleep(900);
    const m22 = model.requests.length;
    let tk = await take('retour');
    await sleep(800);
    const url22 = (await T(`return (await chrome.tabs.get(${tabId})).url;`));
    check('22a. I8 : « retour » dicté → page précédente, sans requête au modèle', /nav-a\.html/.test(url22) && model.requests.length === m22 && /Instantané/.test(tk.v?.message ?? ''), { url22, tours: model.requests.length - m22, v: tk.v });
    measures.instantMs = tk.v?.instant?.ms ?? null;
    await goto('/pages/vue.html');
    tk = await take('cherche palme dans la page');
    const found = (await fx())?.found;
    check('22b. I8 : « cherche palme dans la page » → résultats surlignés dans la page, sans modèle',
      found?.count >= 3 && found.shown >= 1 && /trouvé \d+ fois/.test(tk.v?.message ?? '') && model.requests.length === m22, { found, msg: tk.v?.message });

    // 23. I10: held press with a pause → two transcribed chunks, text assembled.
    scripted.replies = ['done\n'];
    const seg0 = await T('return { ...t.voice.segmentStats };');
    tk = await take('ouvre la page', 'maintien', 3300); // released during the final silence, before the next pause
    const seg1 = await T('return { ...t.voice.segmentStats };');
    check('23. I10 : prise de parole avec pause (audio de synthèse) → morceaux transcrits pendant la prise, texte assemblé',
      tk.stt >= 2 && seg1.joined === seg0.joined + 1 && tk.v?.heard === Array(tk.stt).fill('ouvre la page').join(' '), { stt: tk.stt, heard: tk.v?.heard, seg0, seg1 });
    measures.voixMorceaux = { requetes: tk.stt };
    await waitFor(async () => !['en_cours', 'en_pause'].includes((await task())?.status), 10000);

    // 19. F4: Live re-prompt that waits for the end of the current reply.
    await T(`await t.settings.setSettings({ live: { baseUrl: ${J(server.url('/openai/v1', '127.0.0.3'))}, model: 'gpt-realtime-test', voice: 'marin' } });
      await t.saveUseKey('live', 'sk-test-SENTINELLE-LIVE-33bb0000');
      const rec = t.settings.liveRecipient(await t.settings.getSettings());
      return t.settings.giveConsent(rec.origin, rec.whatId, 'live');`);
    await T(`return t.live.startLive({ windowId: ${windowId} });`);
    const s = await waitFor(async () => rt.current?.createdAt && rt.current, 10000, 30);
    if (s) {
      await waitFor(async () => (await T('return t.live.getLiveState();')).status === 'connecte', 5000, 30);
      const creates = () => s.received.filter((m) => m.type === 'response.create').length;
      const outputs = (id) => s.received.find((m) => m.type === 'conversation.item.create' && m.msg.item?.call_id === id);
      scripted.replies = ['say "ok"\ndone\n', 'say "ok"\ndone\n', 'say "ok"\ndone\n'];
      const c0 = creates();
      s.send({ type: 'response.created', response: { id: 'resp_a' } });
      s.send({ type: 'response.function_call_arguments.done', call_id: 'call_a', name: 'mokal_task', arguments: J({ request: 'lis la page' }), item_id: 'fc_a', output_index: 0, response_id: 'resp_a' });
      await waitFor(async () => outputs('call_a'), 15000, 40);
      await sleep(500);
      const duringResp = creates() - c0;
      s.send({ type: 'response.done', response: { id: 'resp_a' } });
      await waitFor(async () => creates() > c0, 3000, 30);
      const afterDone = creates() - c0;
      // Two tool results during the same reply: a single re-prompt.
      s.send({ type: 'response.created', response: { id: 'resp_b' } });
      const c1 = creates();
      s.send({ type: 'response.function_call_arguments.done', call_id: 'call_b', name: 'mokal_task', arguments: J({ request: 'lis la page' }), item_id: 'fc_b', output_index: 0, response_id: 'resp_b' });
      await waitFor(async () => outputs('call_b'), 15000, 40);
      await waitFor(async () => !['en_cours', 'en_pause'].includes((await task())?.status), 10000);
      s.send({ type: 'response.function_call_arguments.done', call_id: 'call_c', name: 'mokal_task', arguments: J({ request: 'lis encore la page' }), item_id: 'fc_c', output_index: 1, response_id: 'resp_b' });
      await waitFor(async () => outputs('call_c'), 15000, 40);
      await sleep(400);
      const duringB = creates() - c1;
      s.send({ type: 'response.done', response: { id: 'resp_b' } });
      await sleep(800);
      const afterB = creates() - c1;
      check('19. F4 : réponse Live en cours → la relance attend la fin ; deux résultats d\'outils → une seule relance',
        duringResp === 0 && afterDone === 1 && duringB === 0 && afterB === 1, { duringResp, afterDone, duringB, afterB });
      await T("t.live.stopLive(); return true;").catch(() => {});
    } else {
      check('19. F4 : réponse Live en cours → la relance attend la fin ; deux résultats d\'outils → une seule relance', false, { erreur: 'aucune connexion au faux service Live', live: await T('return t.live.getLiveState();') });
    }
    }
    sampling = false;
  } finally {
    await teardown(ctx);
  }
}

// P22_PART=A or B: only one half (debugging).
for (const part of (process.env.P22_PART ?? 'AB').split('')) await run(part);
mkdirSync(join(ROOT, 'test', 'out'), { recursive: true });
writeFileSync(join(ROOT, 'test', 'out', 'phase22.json'), J({ resultats: results, mesures: measures }, null, 2));
console.log('\nMesures :', J(measures, (k, v) => (k === 'box' ? undefined : v)));
const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
process.exitCode = failed ? 1 : 0;
