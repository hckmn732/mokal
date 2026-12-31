// Phase 16: Geist font and voice in the Discussion.
//   node test/discussion-voice.mjs
// Dedicated profile, local pages, Chrome fake microphone fed with an audio file
// made here (modulated sounds, no real voice), fake local transcription,
// fake model with an imposed script. No real microphone, no real key, nothing sent
// outside the local loop. The Discussion is opened in the real side panel.

import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, ROOT, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';

const STT_KEY = 'sk-test-SENTINELLE-STT-16a000000000';
const J = JSON.stringify;
const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond, detail });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 900)}`}`);
}
async function waitFor(fn, ms = 10000, every = 80) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) {
    v = await fn().catch(() => null);
    if (v) return v;
    await sleep(every);
  }
  return v;
}

// Same fake microphone as phase 7: silence, 1.4 s of "speech", silence.
function makeWav(file) {
  const rate = 16000;
  const n = rate * 5;
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    let s = 0;
    if (t >= 0.6 && t < 2.0) {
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

const PAGE = 'p16=1';
// Screenshots of the Discussion to compare with the mockup (test/out, never published).
async function shot(s, name) {
  const r = await s.send('Page.captureScreenshot', { format: 'png' }).catch(() => null);
  mkdirSync(join(ROOT, 'test', 'out'), { recursive: true });
  if (r?.data) writeFileSync(join(ROOT, 'test', 'out', `${name}.png`), Buffer.from(r.data, 'base64'));
}

async function run() {
  const dir = buildTestExtension({ name: 'discussion-voice' });
  const wav = join(dir, '..', 'discussion-voice-micro.wav');
  makeWav(wav);
  const first = { id: extIdForPath(dir) }; // derived from the path: no launch needed to read it
  const ctx = await setup({
    name: 'discussion-voice', probe: dir,
    extraArgs: [`--allowlisted-extension-id=${first.id}`, `--use-file-for-fake-audio-capture=${wav}`, '--use-fake-ui-for-media-stream',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE 127.0.0.2, EXCLUDE 127.0.0.3'],
  });
  const { b, server } = ctx;
  const origin = `chrome-extension://${ctx.id}`;
  try {
    const info = await b.extensionWorker(ctx.id);
    const sw = await b.attach(info.targetId);
    await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
    await sw.evaluate('globalThis.mokalTest.watchVoice()');
    const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);

    const pageT = await tab(b, server.url(`/pages/order.html?${PAGE}`));
    await sleep(800);
    const { windowId, id: tabId } = await T(`return t.tabByUrl(${J(PAGE)});`);
    // The Discussion in the real side panel.
    const helper = await tab(b, `${origin}/app/settings.html?aide`);
    await sleep(500);
    const hs = await b.attach(helper.targetId);
    await hs.evaluate(`chrome.sidePanel.open({ windowId: ${windowId} })`, { userGesture: true });
    await b.send('Target.closeTarget', { targetId: helper.targetId });
    await b.send('Target.activateTarget', { targetId: pageT.targetId });
    const appT = await b.waitTarget((x) => x.url === `${origin}/app/app.html`);
    const app = await b.attach(appT.targetId);
    // The panel behaves like a foreground window (real focus events).
    await app.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    const A = (expr) => app.evaluate(`(async () => { const $ = (id) => document.getElementById(id); ${expr} })()`);
    await waitFor(() => A("return document.body.dataset.status !== 'deconnecte' && $('target-current')?.textContent.includes('ommande');"), 12000);

    const voice = () => T('return t.voice.getVoiceState();');
    const vlog = () => T('return t.voiceLog;');
    const task = () => T('return t.tasks.getState().task;');
    const waitEnd = (pred, ms = 20000) => waitFor(async () => { const x = await task(); return x && pred(x) && !['en_cours', 'en_pause'].includes(x.status) && x; }, ms);
    const setScript = (lines) => T(`t.fake.setTestScript(${J(lines)}); return true;`);
    const idle = () => waitFor(async () => { const v = await voice(); return !v.takeId && v.status === 'eteint' && v; }, 15000);
    const listening = () => waitFor(async () => (await voice()).status === 'ecoute', 6000, 20);
    const ui = () => A("return { hint: $('voice-hint').textContent, pressed: $('mic').getAttribute('aria-pressed'), on: $('mic').classList.contains('on'), status: $('status').textContent, line: $('voice-line').hidden ? '' : $('voice-msg').textContent, lineErr: $('voice-line').classList.contains('error'), stop: $('stop').disabled, live: $('live').getAttribute('aria-pressed'), error: $('error').hidden ? '' : $('error').textContent, req: $('request').value };");
    // Position read again on each press: a message above the input area moves it.
    let micPt = null;
    const mouse = async (type) => {
      if (type === 'mousePressed') micPt = await A("const r = $('mic').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };");
      return app.send('Input.dispatchMouseEvent', { type, x: micPt.x, y: micPt.y, button: 'left', clickCount: 1 });
    };
    const key = (type, text) => app.send('Input.dispatchKeyEvent', { type, code: 'Space', key: ' ', windowsVirtualKeyCode: 32, ...(text ? { text: ' ' } : {}) });
    const toggle = async () => {
      await T(`await t.command('micro', { windowId: ${windowId}, id: ${tabId} }); return true;`);
      await waitFor(async () => { const v = await voice(); return v.takeId || v.status !== 'eteint' || v.error; }, 3000, 10);
    };

    // 1. Buttons and hint.
    await A("document.activeElement?.blur(); return true;");
    const u1a = await ui();
    await A("$('request').focus(); return true;");
    const u1b = await ui();
    await A("$('request').blur(); return true;");
    await waitFor(() => A("return $('mic').offsetWidth > 0;"), 3000); // the panel's layout can still be settling in the full bench
    const labels = await A("return [$('mic').getAttribute('aria-label'), $('live').getAttribute('aria-label'), $('mic').offsetWidth > 0, $('live').offsetWidth > 0];");
    check('1. Micro et Live dans la zone de saisie, indice juste selon le curseur', labels[2] && labels[3] && /Parler/.test(labels[0]) && /Live/.test(labels[1])
      && u1a.hint === 'Maintiens Espace pour parler' && u1b.hint === 'Entrée pour envoyer · maintiens le micro pour parler', { labels, a: u1a.hint, b: u1b.hint });
    await shot(app, 'discussion-voice-1-accueil');

    // Settings: fake local service, sentinel key, no consent yet.
    await T(`return t.settings.setSettings({ voice: { stt: 'openai', baseUrl: ${J(server.url('/openai/v1'))}, model: 'whisper-test', lang: 'fr', reply: 'jamais' } });`);
    await T(`return t.saveUseKey('stt', ${J(STT_KEY)});`);

    // 2. Dec 21 2026: the dictation key is the consent: holding the microphone shows no consent card.
    await T('t.voiceLog.length = 0; return true;');
    await mouse('mousePressed');
    await sleep(1200);
    const consentBox = await A("return !$('consent').hidden && $('consent').textContent;");
    await mouse('mouseReleased');
    await T('t.voice.stopAll(); return true;');
    check('2. Clé de dictée enregistrée : pas de fiche d\'accord au micro', !consentBox, consentBox);

    // 3. Hold the microphone (real mouse) then release.
    await idle();
    await setScript(['observe', 'done']);
    server.stt.text = 'lis la commande';
    await T('t.voiceLog.length = 0; return true;');
    await mouse('mousePressed');
    await listening();
    await sleep(2600); // longer than a silence: while holding, only the hand decides
    const u3 = await ui();
    const held = await voice();
    await mouse('mouseReleased');
    const x3 = await waitEnd((x) => x.request === 'lis la commande');
    check('3a. Maintien : bouton allumé, « J\'écoute… relâche pour envoyer », état « J\'écoute », niveau > 0, plus de demande d\'accord périmée', !/acceptes/.test(u3.line) && u3.on && u3.pressed === 'true' && u3.hint === 'J\'écoute… relâche pour envoyer' && /J'écoute/.test(u3.status) && held.status === 'ecoute' && (await vlog()).some((x) => x.level > 0), { u3, held: held.status });
    check('3b. Relâcher : la tâche part, marquée « voix », sur la page cible', x3?.source === 'voix' && x3.status === 'terminee' && x3.target?.tabId === tabId, x3 ? { source: x3.source, status: x3.status, target: x3.target } : { voice: await voice(), task: await task(), ui: await ui(), vlog: (await vlog()).slice(-6) });
    await shot(app, 'discussion-voice-3-ecoute');

    // 4. Short click = toggle; a second click sends.
    await idle();
    server.stt.text = 'deuxième demande';
    await mouse('mousePressed');
    await mouse('mouseReleased');
    await listening();
    // The fake microphone replays a file in a loop: wait until speech is
    // heard, otherwise Mokal answers (rightly) "je n'ai rien entendu".
    await waitFor(async () => (await voice()).heardSpeech, 8000, 40);
    const u4 = await ui();
    const still = await voice();
    await mouse('mousePressed');
    await mouse('mouseReleased');
    const x4 = await waitEnd((x) => x.request === 'deuxième demande', 15000);
    check('4. Clic court : le micro reste ouvert (« clique le micro pour envoyer »), le second clic envoie', still.status === 'ecoute' && u4.on && u4.hint === 'J\'écoute… clique le micro pour envoyer' && x4?.source === 'voix', { u4, still: still.status, x4: x4?.status, apres: x4 ? null : { voix: await voice(), journal: (await vlog()).slice(-8).map((x) => `${x.status}${x.message ? ` ${x.message}` : ''}`), tache: (await task())?.request } });
    await shot(app, 'discussion-voice-4-bascule');

    // 5. Space held outside a text area; Space inside the text area types.
    await idle();
    server.stt.text = 'demande par espace';
    await A("document.activeElement?.blur(); return true;");
    await key('keyDown');
    await listening();
    await sleep(1800);
    const held5 = await voice();
    await key('keyUp');
    const x5 = await waitEnd((x) => x.request === 'demande par espace', 15000);
    await idle();
    await A("$('request').value = ''; $('request').focus(); return true;");
    await T('t.voiceLog.length = 0; return true;');
    await key('keyDown', true);
    await key('keyUp');
    await sleep(600);
    const typed = await A("return $('request').value;");
    const opened5 = (await vlog()).some((x) => x.status === 'ouverture');
    await A("$('request').value = ''; $('request').blur(); return true;");
    check('5. Espace maintenu ouvre le micro et relâcher envoie ; dans la zone de texte, Espace écrit', held5.status === 'ecoute' && x5?.source === 'voix' && typed === ' ' && !opened5, { held5: held5.status, x5: x5?.status, typed, opened5 });

    // 6. Change mode in the Discussion during capture.
    await idle();
    server.stt.text = 'montre-moi le bouton';
    await T('t.voiceLog.length = 0; return true;');
    await toggle();
    await listening();
    await A("document.querySelector('input[name=mode][value=guide]').click(); return true;");
    const x6 = await waitEnd((x) => x.request === 'montre-moi le bouton', 15000);
    const log6 = await vlog();
    const f6 = log6.findIndex((x) => x.status === 'ecoute');
    const tr6 = log6.findIndex((x) => x.status === 'transcription');
    check('6. Mode changé pendant la prise : l\'écoute continue, la demande part en Guide', x6?.mode === 'guide' && f6 >= 0 && tr6 > f6 && !log6.slice(f6, tr6).some((x) => x.status !== 'ecoute'), { mode: x6?.mode, statuses: log6.map((x) => x.status) });
    await A("document.querySelector('input[name=mode][value=drive]').click(); return true;");

    // 7. Stop during a capture.
    await idle();
    const n7 = server.stt.requests.length;
    await toggle();
    await listening();
    const u7 = await ui();
    await A("$('stop').click(); return true;");
    const end7 = await waitFor(async () => { const v = await voice(); return v.status === 'eteint' && !v.takeId && v; }, 3000, 20);
    await sleep(1200);
    const u7b = await ui();
    check('7. Stop actif pendant la prise ; un clic coupe le micro, « annulée », rien envoyé', u7.stop === false && !!end7 && /annulée/.test(u7b.line) && server.stt.requests.length === n7, { stopDisabled: u7.stop, line: u7b.line, n: [n7, server.stt.requests.length] });

    // 8. Transcription refused.
    await idle();
    server.stt.status = 401;
    const before8 = await T('return t.tasks.getState().history.length;');
    await toggle();
    const u8 = await waitFor(async () => { const u = await ui(); return /clé refusée \(401\)/.test(u.line) && u; }, 12000);
    check('8. Transcription refusée (401) : affichée en erreur dans la Discussion, aucune tâche', !!u8 && u8.lineErr && (await T('return t.tasks.getState().history.length;')) === before8, u8 ?? await ui());
    await shot(app, 'discussion-voice-8-erreur');
    server.stt.status = 200;

    // 9. Request dictated while a task is running: kept, put back in the input area.
    await idle();
    await setScript(['wait 9000', 'done']);
    await T(`return t.tasks.startTask({ id: 'p16-long', request: 'tâche longue', windowId: ${windowId}, tabId: ${tabId} });`);
    await waitFor(async () => (await task())?.status === 'en_cours');
    server.stt.text = 'demande gardée';
    await toggle();
    const pend = await waitFor(() => A("return !$('pending-use').hidden;"), 15000);
    await shot(app, 'discussion-voice-9-gardee');
    await A("$('pending-use').click(); return true;");
    const val9 = await waitFor(() => A("return $('request').value;"), 3000);
    check('9. Pendant une tâche : la demande entendue n\'est pas perdue, remise dans la zone de saisie', pend && val9 === 'demande gardée' && !(await voice()).pending, { pend, val9 });
    await T("await t.command('stop'); return true;");
    await waitEnd((x) => x.id === 'p16-long', 10000);
    await A("$('request').value = ''; return true;");

    // 10. Live without a key (consent already given): plain refusal, never "connecté". Live uses the
    // dictation's service and key (Dec 30 2026): it is forgotten for this check.
    await T('for (const slot of [t.services.sttSlot(await t.settings.getSettings())]) await t.keys.forgetKey(slot); return true;');
    await T("const rec = t.settings.liveRecipient(await t.settings.getSettings()); return t.settings.giveConsent(rec.origin, rec.whatId, 'live');");
    await A("$('live').click(); return true;");
    const u10 = await waitFor(async () => { const u = await ui(); return /clé/.test(u.line + u.error) && u; }, 6000);
    check('10. Live sans clé : refus dit en clair, bouton éteint, jamais « connecté »', u10 && /clé/.test(u10.line + u10.error) && u10.live === 'false' && !/connecté/.test(u10.line), u10);

    // 11. Geist in the Discussion and in the page.
    const fApp = await A("await document.fonts.ready; await document.fonts.load('12px \"Geist Mono\"').catch(() => null); return { body: getComputedStyle(document.body).fontFamily, sans: document.fonts.check('14px Geist'), mono: document.fonts.check('12px \"Geist Mono\"'), loaded: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family) };");
    await setScript(['observe', 'highlight 1 "Ici"', 'wait 1500', 'done']);
    await T(`return t.tasks.startTask({ id: 'p16-calque', request: 'montre', windowId: ${windowId}, tabId: ${tabId} });`);
    const fPage = await waitFor(() => T(`return (await chrome.scripting.executeScript({ target: { tabId: ${tabId} }, func: async () => { await document.fonts.ready; return { faces: [...document.fonts].map((f) => f.family + ':' + f.status), body: getComputedStyle(document.body).fontFamily }; } }))[0].result;`).then((r) => r?.faces.some((x) => /Mokal Geist:loaded/.test(x)) && r), 8000);
    check('11. Geist chargée dans la Discussion (et Geist Mono), et dans la page sous « Mokal Geist »', /^"?Geist/.test(fApp.body) && fApp.loaded.includes('Geist') && fApp.loaded.includes('Geist Mono') && !!fPage, { fApp, fPage });

    // 12. The page keeps its font. One extension page is exposed to pages since lot 4 (the
    // floating bar and its bubbles, framed in the page), at an address that changes each
    // session (use_dynamic_url): a site cannot probe for Mokal by loading a fixed address.
    const pageFont = await T(`return (await chrome.scripting.executeScript({ target: { tabId: ${tabId} }, func: () => getComputedStyle(document.body).fontFamily }))[0].result;`);
    const mf = JSON.parse(readFileSync(join(ROOT, 'extension', 'manifest.json'), 'utf8'));
    const war = mf.web_accessible_resources ?? [];
    check('12. Police de la page inchangée ; seule la barre est exposée, à adresse changeante', !/Geist/.test(pageFont) && war.length === 1 && JSON.stringify(war[0].resources) === '["bar/bar.html"]' && war[0].use_dynamic_url === true, { pageFont, war });
    await waitEnd((x) => x.id === 'p16-calque', 10000);
  } finally {
    await teardown(ctx);
  }
  const ok = results.filter((r) => r.ok).length;
  console.log(`\n${ok} réussis, ${results.length - ok} en échec`);
  writeFileSync(join(ROOT, 'test', 'out', 'phase16.json'), J(results, null, 2));
  process.exitCode = ok === results.length ? 0 : 1;
}

run().catch((e) => { console.error(e); process.exitCode = 1; });
