// Phase 7 exit criterion, end to end:
//   node test/dictation.mjs
// Dedicated profile, local pages, Chrome's fake microphone fed with an audio file
// generated here (modulated sounds, no real voice), fake local transcription,
// fake model with an imposed script, speech synthesis at zero volume. No real microphone, no
// real key, nothing sent outside the local loop.

import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, save, ROOT, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { openDiscussion, openSettings, BRAIN_TEXT } from './discussion.mjs';

const STT_KEY = 'sk-test-SENTINELLE-STT-7f3a00000000';
const J = JSON.stringify;
const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond, detail });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 900)}`}`);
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

// Fake microphone file: 0.6 s of silence, 1.4 s of "speech" (harmonics at
// 150 Hz modulated into syllables), 3 s of silence. Chrome plays it in a loop.
function makeWav(file) {
  const rate = 16000;
  const secs = 5;
  const n = rate * secs;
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

const measures = {};
const PAGE = 'p7=1';

// Two test Chromes: A without the option that auto-accepts the microphone (to see
// Chrome's refusal), B with it (the fake microphone is then accepted, as after a yes
// given on the authorization page). Measured: a permission set through DevTools
// does not reach the offscreen document ("Permission dismissed").
async function body(phase, dir, first, wav) {
  const ctx = await setup({
    name: `dictation-${phase}`, probe: dir,
    // No traffic leaves the machine (the browser's speech recognition, for example,
    // does not reach Google's service: it must fail and say so).
    extraArgs: [`--allowlisted-extension-id=${first.id}`, `--use-file-for-fake-audio-capture=${wav}`, '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE 127.0.0.2, EXCLUDE 127.0.0.3',
      ...(phase === 'B' ? ['--use-fake-ui-for-media-stream'] : [])],
  });
  const { b, server } = ctx;
  const origin = `chrome-extension://${ctx.id}`;
  try {
    let sw;
    const connect = async () => {
      const info = await b.extensionWorker(ctx.id);
      sw = await b.attach(info.targetId);
      await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest').catch(() => '')) === 'object');
      await sw.evaluate('globalThis.mokalTest.watchVoice()');
      return info;
    };
    let info = await connect();
    const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);

    const pageT = await tab(b, server.url(`/pages/order.html?${PAGE}`));
    await sleep(800);
    const { windowId, id: tabId } = await T(`return t.tabByUrl(${J(PAGE)});`);
    const { app: panel, A: P } = await openDiscussion(b, ctx.id, windowId, pageT.targetId, { focus: true });
    const ready = true;
    if (!ready) console.log('panneau :', await P('return location.href + " " + document.body?.outerHTML.slice(0, 300);'), await panel.evaluate('1').catch((e) => e.message));

    // What the panel displays, sampled every 40 ms.
    let panelLog = [];
    let sampling = true;
    (async () => {
      while (sampling) {
        // Discussion: status line, hint under the input area, voice line, VU meter (microphone ring).
        const st = await P("return [$('status').textContent, $('voice-hint').textContent, $('voice-line').hidden ? '' : $('voice-msg').textContent, Number($('mic').style.getPropertyValue('--lvl') || 0) > 0 ? 'vumetre' : ''].join(' | ');").catch(() => null);
        if (st && panelLog.at(-1)?.s !== st) panelLog.push({ t: Date.now(), s: st });
        await sleep(40);
      }
    })();
    const voice = () => T('return t.voice.getVoiceState();');
    const vlog = () => T('return t.voiceLog;');
    const task = () => T('return t.tasks.getState().task;');
    const waitEnd = (pred, ms = 20000) => waitFor(async () => { const x = await task(); return x && pred(x) && !['en_cours', 'en_pause'].includes(x.status) && x; }, ms);
    const setScript = (lines) => T(`t.fake.setTestScript(${J(lines)}); return true;`);
    // The shortcut does not wait for the recording: we wait for it to exist (or to have failed).
    const toggle = async () => {
      const before = (await voice()).takeId;
      await T(`await t.command('micro', { windowId: ${windowId}, id: ${tabId} }); return true;`);
      if (!before) await waitFor(async () => { const v = await voice(); return v.takeId || v.status !== 'eteint' || v.error; }, 3000, 10);
    };
    const resetLogs = async () => { panelLog = []; await T('t.voiceLog.length = 0; return true;'); };
    const idle = () => waitFor(async () => { const v = await voice(); return !v.takeId && v.status === 'eteint' && v; }, 15000);

    const voices = await T('return t.tts.localVoices();');
    const fr = voices.find((x) => /^fr/i.test(x.lang));
    const anyVoice = fr ?? voices[0];
    let r;
    if (phase === 'A') {
    // 0. Shortcuts.
    const cmds = await T('return chrome.commands.getAll();');
    const sc = Object.fromEntries(cmds.map((c) => [c.name, c.shortcut]));
    // The displayed order of the keys varies by browser (Brave: "Shift+Alt+M").
    const keysOf = (s) => (s ?? '').split('+').sort().join('+');
    check('Raccourcis : Alt+Maj+M (micro) et Alt+Maj+S (arrêt)', keysOf(sc.micro) === 'Alt+M+Shift' && keysOf(sc.stop) === 'Alt+S+Shift', sc);

    // 1. Transcription not configured: clear refusal, microphone never opened. Address and
    // model are prefilled since Dec 17, 2026: the test clears them first.
    await T("return t.settings.setSettings({ voice: { baseUrl: '', model: '' } });");
    await resetLogs();
    r = await T(`return t.voice.startTake({ windowId: ${windowId} });`);
    check('Transcription non réglée : refus en clair, micro jamais ouvert', r.code === 'transcription_not_configured' && /adresse et le modèle/.test(r.message) && !(await vlog()).some((x) => x.status === 'ouverture'), r);

    // Voice settings: fake local service, sentinel key.
    measures.voixLocales = voices;
    await T(`return t.settings.setSettings({ voice: { stt: 'openai', baseUrl: ${J(server.url('/openai/v1'))}, model: 'whisper-test', lang: 'fr', voiceName: ${J(anyVoice?.name ?? '')} } });`);
    r = await T('return t.voice.startTake({ windowId: 1 });');
    check('Sans clé : « Transcription impossible : clé absente »', r.code === 'transcription_no_key' && /clé absente/.test(r.message), r);
    await T(`return t.saveUseKey('stt', ${J(STT_KEY)});`);

    // 2. Dec 21 2026: the dictation key is the consent: pressing the microphone shows no consent card.
    await resetLogs();
    await P("$('mic').dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true })); return true;");
    await sleep(1500);
    const consentBox = await P("return !$('consent').hidden && $('consent').textContent;");
    await P("$('mic').dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); return true;");
    check('Clé de dictée enregistrée : pas de fiche d\'accord au micro', !consentBox, consentBox);
    await T('t.voice.stopAll(); return true;');
    await sleep(500);

    // 3. Microphone refused by Chrome: clear message, authorization page opened.
    await resetLogs();
    r = await T(`return t.voice.startTake({ windowId: ${windowId} });`);
    const micTab = await waitFor(() => T("return chrome.tabs.query({}).then((ts) => ts.find((x) => x.url?.includes('micro/micro.html'))?.url ?? null);"), 3000);
    const msgRefused = await waitFor(() => P("return !$('voice-line').hidden && $('voice-msg').textContent;"), 3000);
    check('Micro refusé : message clair, tout de suite', r.code === 'mic_denied' && /Micro refusé par Chrome/.test(msgRefused || ''), { r, msgRefused });
    check('Micro refusé : la page d\'autorisation de Mokal s\'ouvre', !!micTab, micTab);
    check('Micro refusé : jamais « J\'écoute »', !panelLog.some((x) => x.s.includes('J\'écoute')), panelLog);
    if (micTab) {
      const mt = await T("return chrome.tabs.query({}).then((ts) => ts.find((x) => x.url?.includes('micro/micro.html')).id);");
      await T(`await chrome.tabs.remove(${mt}); return true;`);
    }
    sampling = false;
    return;
    }

    // --- Chrome B: microphone accepted. Same settings as at the end of A.
    await T(`return t.settings.setSettings({ voice: { stt: 'openai', baseUrl: ${J(server.url('/openai/v1'))}, model: 'whisper-test', lang: 'fr', voiceName: ${J(anyVoice?.name ?? '')} } });`);
    await T(`return t.saveUseKey('stt', ${J(STT_KEY)});`);
    await T("const rec = t.settings.voiceRecipient(await t.settings.getSettings()); return t.settings.giveConsent(rec.origin, rec.whatId, 'voix');");
    await b.send('Target.activateTarget', { targetId: pageT.targetId });

    // 4. Request dictated via the shortcut: real listening, end on silence, transcription, task, spoken answer.
    await setScript(['observe', 'say "Je vois le formulaire de commande."', 'done']);
    server.stt.text = 'lis-moi la page';
    await resetLogs();
    const t4 = Date.now();
    await toggle();
    const listening = await waitFor(async () => (await voice()).status === 'ecoute' && Date.now() - t4, 5000, 20);
    const x4 = await waitEnd((x) => x.request === 'lis-moi la page', 20000);
    const log4 = await vlog();
    const req4 = server.stt.requests.at(-1);
    check('Raccourci : « J\'écoute » une fois le son arrivé, vumètre réel (niveau > 0)', listening && log4.some((x) => x.status === 'ecoute' && x.level > 0) && panelLog.some((x) => x.s.includes('J\'écoute') && x.s.includes('vumetre')), { listening, panel: panelLog.slice(0, 8) });
    check('Fin automatique au silence, puis « Je transcris »', log4.some((x) => x.status === 'transcription'), log4.map((x) => x.status));
    check('Transcription : audio WebM envoyé au service réglé, clé dans l\'en-tête seulement', req4 && req4.webm && req4.bytes > 1000 && req4.fields.model === 'whisper-test' && req4.fields.language === 'fr' && req4.headers.authorization === `Bearer ${STT_KEY}`, { ...req4, headers: { authorization: req4?.headers.authorization ? 'présente' : 'absente' } });
    check('La demande dictée lance la tâche, marquée « voix »', x4?.status === 'terminee' && x4.source === 'voix', x4 && { status: x4.status, source: x4.source });
    const spoke4 = await waitFor(async () => { const l = await vlog(); return l.some((x) => x.speaking) && !(await voice()).speaking; }, 8000);
    check(`La réponse est dite (voix locale « ${anyVoice?.name} », événements start/end de la synthèse)`, !!spoke4 && panelLog.some((x) => x.s.includes('Je parle')), panelLog.slice(-6));
    measures.raccourci = { ecouteMs: listening, demandeEntendue: x4?.request, transcriptionMs: (await voice()).lastTranscribeMs };

    // 5. Push-to-talk in the panel, with the real mouse: the recording lasts as long as it is held.
    await idle();
    server.stt.text = 'deuxième demande';
    await setScript(['observe', 'done']);
    await resetLogs();
    const rect = await P("const r = $('mic').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };");
    await panel.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await waitFor(async () => (await voice()).status === 'ecoute', 5000, 20);
    await sleep(3500); // longer than a silence: while holding, only the hand decides
    const held = await voice();
    const label5 = await P("return $('mic').getAttribute('aria-label') + ' | ' + $('voice-hint').textContent;");
    const tr = Date.now();
    await panel.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    const x5 = await waitEnd((x) => x.request === 'deuxième demande');
    check('Maintien : la prise dure tant que le bouton est tenu (« Relâche pour envoyer »)', held.status === 'ecoute' && held.geste === 'maintien' && /Relâche/.test(label5), { held, label5 });
    check('Relâcher envoie : la tâche part', x5?.source === 'voix' && x5.status === 'terminee', x5?.status);
    measures.relachementVersTacheMs = x5 ? x5.startedAt - tr : null;

    // 6. Short click = toggle: the microphone stays open, a second click sends.
    await idle();
    server.stt.text = 'troisième demande';
    await resetLogs();
    // The mic is measured again before each click: the voice line under the input can change
    // height between two scenarios (QA 2, Dec 20 2026), and a stale point misses the button.
    const micAt = () => P("const r = $('mic').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };");
    let at6 = await micAt();
    await panel.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at6.x, y: at6.y, button: 'left', clickCount: 1 });
    await panel.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at6.x, y: at6.y, button: 'left', clickCount: 1 });
    await waitFor(async () => (await voice()).status === 'ecoute', 5000, 20);
    await sleep(800);
    const still = await voice();
    at6 = await micAt();
    await panel.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at6.x, y: at6.y, button: 'left', clickCount: 1 });
    await panel.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at6.x, y: at6.y, button: 'left', clickCount: 1 });
    const done6 = await waitFor(async () => { const l = await vlog(); return l.some((x) => x.status === 'transcription') || (await voice()).message; }, 8000);
    check('Clic court : le micro reste ouvert (bascule), le second clic termine la prise', still.status === 'ecoute' && still.geste === 'maintien' && !!done6, { still, v: await voice() });
    await waitEnd((x) => x.request === 'troisième demande', 10000).catch(() => null);

    // 7. Track without samples: never "J'écoute", clear outcome.
    await idle();
    const offT = await b.waitTarget((x) => x.url === `${origin}/offscreen/offscreen.html`);
    const off = await b.attach(offT.targetId);
    await off.evaluate('globalThis.__mokalMicTest = { silentTrack: true }; true');
    await resetLogs();
    await toggle();
    const end7 = await waitFor(async () => { const v = await voice(); return v.status === 'eteint' && !v.takeId && v.message && v; }, 8000);
    const log7 = await vlog();
    check('Piste sans son : jamais « J\'écoute » (ni dans le worker, ni dans le panneau)', !log7.some((x) => x.status === 'ecoute') && !panelLog.some((x) => x.s.includes('J\'écoute')), { log7: log7.map((x) => x.status), panel: panelLog.map((x) => x.s) });
    check('Piste sans son : « aucun son ne m\'arrive » affiché, puis issue claire, rien envoyé', panelLog.some((x) => x.s.includes('aucun son')) && /aucun son ne m'est arrivé/.test(end7?.message ?? ''), end7?.message);
    await off.evaluate('globalThis.__mokalMicTest = { cutAfterMs: 1200 }; true');

    // 8. Microphone cut off mid-recording: "J'écoute" disappears at once, clear outcome.
    await resetLogs();
    server.stt.text = 'coupé en route';
    await toggle();
    await waitFor(async () => (await voice()).status === 'ecoute', 5000, 20);
    // The outcome message follows the "off" status by a few ms: wait for the message itself.
    const end8 = await waitFor(async () => { const v = await voice(); return !v.takeId && v.status === 'eteint' && v.message && v; }, 10000);
    const log8 = await vlog();
    const lastEcoute = log8.filter((x) => x.status === 'ecoute').at(-1);
    const after = log8.find((x) => lastEcoute && x.t > lastEcoute.t && x.status !== 'ecoute');
    check('Micro coupé : « J\'écoute » disparaît aussitôt, issue dite (envoyé ou rien entendu)', after && after.t - lastEcoute.t < 1500 && (/micro a été coupé|Entendu/.test(end8?.message ?? '')), { msg: end8?.message, statuses: log8.map((x) => x.status) });
    await off.evaluate('globalThis.__mokalMicTest = null; true');
    await waitEnd(() => true, 10000).catch(() => null);

    // 9. Changing mode during the recording: the request arrives, in the new mode.
    await idle();
    server.stt.text = 'montre-moi le bouton envoyer';
    await setScript(['observe', 'done']);
    await resetLogs();
    await toggle();
    await waitFor(async () => (await voice()).status === 'ecoute', 5000, 20);
    await P("document.querySelector('input[value=guide]').click(); return true;");
    const x9 = await waitEnd((x) => x.request === 'montre-moi le bouton envoyer');
    const log9 = await vlog();
    const firstListen = log9.findIndex((x) => x.status === 'ecoute');
    const tr9 = log9.findIndex((x) => x.status === 'transcription');
    check('Mode changé pendant la prise : l\'écoute continue, la demande part en Guide', x9?.mode === 'guide' && x9.status === 'terminee' && firstListen >= 0 && tr9 > firstListen && !log9.slice(firstListen, tr9).some((x) => x.status !== 'ecoute'), { mode: x9?.mode, statuses: log9.map((x) => x.status) });
    await P("document.querySelector('input[value=drive]').click(); return true;");

    // 10. Transcription service error: reported and displayed, nothing is started.
    await idle();
    server.stt.status = 401;
    const before10 = (await T('return t.tasks.getState().history.length;'));
    await resetLogs();
    await toggle();
    const end10 = await waitFor(async () => { const v = await voice(); return /Transcription impossible/.test(v.message ?? '') && v; }, 12000);
    const spoke10 = await waitFor(async () => (await vlog()).some((x) => x.speaking), 5000);
    const shown10 = await P("return $('voice-msg').textContent;");
    check('Transcription refusée (401) : « clé refusée » affiché et dit, aucune tâche lancée', /clé refusée \(401\)/.test(end10?.message ?? '') && shown10 === end10?.message && !!spoke10 && (await T('return t.tasks.getState().history.length;')) === before10, { msg: end10?.message, spoke10 });
    server.stt.status = 200;

    // 11. Stop during a recording: cancelled right away, nothing sent, nothing spoken.
    await idle();
    const n11 = server.stt.requests.length;
    await resetLogs();
    await toggle();
    await waitFor(async () => (await voice()).status === 'ecoute', 5000, 20);
    const t11 = Date.now();
    await T("await t.command('stop'); return true;");
    const end11 = await waitFor(async () => { const v = await voice(); return v.status === 'eteint' && !v.takeId && Date.now() - t11; }, 3000, 10);
    await sleep(1500);
    const msg11 = (await voice()).message;
    check('Stop (Alt+Maj+S) pendant une prise : micro coupé aussitôt, « annulée », rien envoyé ni dit', end11 !== undefined && end11 < 500 && /annulée/.test(msg11 ?? '') && server.stt.requests.length === n11 && !(await vlog()).some((x) => x.speaking), { end11, msg11 });
    measures.stopPriseMs = end11;

    // 12. Stop while Mokal is speaking: the voice goes silent at once.
    await setScript(['say "Voici une longue phrase, assez longue pour avoir le temps de m\'interrompre pendant que je la prononce, ce qui doit arriver tout de suite."', 'done']);
    await T('await t.settings.setSettings({ voice: { reply: \'toujours\' } }); return true;');
    await T(`return t.tasks.startTask({ id: 'p7-parle', request: 'parle', windowId: ${windowId} });`);
    const speaking12 = await waitFor(async () => (await voice()).speaking, 8000, 20);
    const t12 = Date.now();
    await T("await t.command('stop'); return true;");
    const quiet12 = await waitFor(async () => !(await voice()).speaking && Date.now() - t12, 2000, 10);
    check('Stop pendant que Mokal parle : la voix se tait aussitôt', speaking12 && quiet12 !== undefined && quiet12 < 500, { quiet12 });
    measures.stopVoixMs = quiet12;
    await T('await t.settings.setSettings({ voice: { reply: \'voix\' } }); return true;');

    // 13. No local voice for the language: Mokal displays instead of speaking, and says so.
    await T('await t.settings.setSettings({ voice: { voiceName: \'\', lang: \'xx\' } }); return true;');
    await setScript(['say "Bonjour."', 'done']);
    await T('t.voiceLog.length = 0; await t.settings.setSettings({ voice: { reply: \'toujours\' } }); return true;');
    await T(`return t.tasks.startTask({ id: 'p7-sansvoix', request: 'dis bonjour', windowId: ${windowId} });`);
    const nv = await waitFor(() => P("return !$('voice-line').hidden && /voix locale/.test($('voice-msg').textContent) && $('voice-msg').textContent;"), 6000);
    await sleep(800);
    check('Aucune voix locale pour la langue : affiché au lieu de dit, et le panneau le dit', /Pas de voix locale pour « xx »/.test(nv || '') && !(await vlog()).some((x) => x.speaking), nv);
    measures.voixFrancaiseLocale = fr ? fr.name : 'aucune sur cette machine';
    await T(`await t.settings.setSettings({ voice: { voiceName: ${J(anyVoice?.name ?? '')}, lang: 'fr', reply: 'voix' } }); return true;`);

    // 14. Worker killed during transcription: the recording is resent, processed only once.
    await idle();
    server.stt.text = 'demande qui survit';
    server.stt.delayMs = 2500;
    await setScript(['observe', 'done']);
    const n14 = server.stt.requests.length;
    await resetLogs();
    await toggle();
    await waitFor(() => server.stt.requests.length > n14, 15000, 50);
    let how = 'Target.closeTarget';
    try {
      await b.send('Target.closeTarget', { targetId: info.targetId });
    } catch (e) {
      how = `ServiceWorker.stopAllWorkers (${e.message})`;
      await panel.send('ServiceWorker.enable');
      await panel.send('ServiceWorker.stopAllWorkers');
    }
    server.stt.delayMs = 0;
    await sleep(1500);
    info = await connect();
    const x14 = await waitEnd((x) => x.request === 'demande qui survit', 20000);
    const hist14 = (await T('return t.tasks.getState().history;')).filter((h) => h.request === 'demande qui survit');
    check('Worker tué pendant la transcription : la demande arrive quand même, une seule fois', x14?.status === 'terminee' && hist14.length === 1, { status: x14?.status, n: hist14.length, requetes: server.stt.requests.length - n14, how });
    measures.workerTue = { how, requetesTranscription: server.stt.requests.length - n14 };

    // 15. Browser speech recognition (option): separate consent, outcome always visible.
    await idle();
    await T('await t.settings.setSettings({ voice: { stt: \'navigateur\' } }); return true;');
    r = await T(`return t.voice.startTake({ windowId: ${windowId} });`);
    check('Reconnaissance du navigateur : demande son propre accord (l\'audio part chez le service du navigateur)', r.code === 'voice_consent_required' && /Google pour Chrome/.test(r.recipient?.what?.[0] ?? ''), r);
    await T("const rec = t.settings.voiceRecipient(await t.settings.getSettings()); return t.settings.giveConsent(rec.origin, rec.whatId, 'voix');");
    await resetLogs();
    await toggle();
    const end15 = await waitFor(async () => { const v = await voice(); return !v.takeId && v.status === 'eteint' && v.message && v; }, 15000);
    check('Reconnaissance du navigateur : une issue visible (texte reconnu ou erreur en clair)', !!end15?.message, end15?.message);
    measures.reconnaissanceNavigateur = end15?.message;
    await T('await t.settings.setSettings({ voice: { stt: \'openai\' } }); return true;');
    await waitEnd(() => true, 8000).catch(() => null);

    // 16. The transcription key: never on disk, never in the panel.
    const dump = await T('return t.storageDump();');
    const local = JSON.parse(dump)[0];
    const panelHtml = await P('return document.documentElement.outerHTML;');
    check('Clé de transcription : absente du disque et du panneau (en mémoire seulement)', !JSON.stringify(local).includes(STT_KEY) && !panelHtml.includes(STT_KEY) && dump.includes(STT_KEY), null);

    sampling = false;
  } finally {
    await teardown(ctx);
  }
}

async function run() {
  mkdirSync(join(ROOT, '.profile'), { recursive: true });
  const wav = join(ROOT, '.profile', 'voix-factice.wav');
  makeWav(wav);
  const dir = buildTestExtension({ name: 'dictation' });
  const first = { id: extIdForPath(dir) }; // derived from the path: no launch needed to read it
  await body('A', dir, first, wav);
  await body('B', dir, first, wav);
}

await run();
save('dictation', { resultats: results, mesures: measures });
const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
process.exitCode = failed ? 1 : 0;
