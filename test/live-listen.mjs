// Live = listening and live transcription, never a spoken conversation (Dec 30 2026):
//   node test/live-listen.mjs fish       one part: fish, gemini, openai, file, chrome, rules, screen, end, mic
//   node test/run-all.mjs live-listen    every part, each on its own (they reuse the same sentences)
// Dedicated profile, local page, fake microphone driven by the test (modulated sounds made here, no
// real voice), fake local services that speak each provider's documented protocol
// (Fish: MessagePack; Google and OpenAI: JSON), fake brain, test keys only.
//
// Frozen scenarios (written before the code):
//  A. For each of the five ways to transcribe (Fish, Google, OpenAI live, OpenAI by file, Chrome):
//   A1. Live open, a sentence spoken: its words show in the request box before the sentence is over
//       (by file: at the first pause), then exactly one task starts with the final text, the box is
//       empty again and Live is still listening.
//   A2. A second sentence, without touching anything: a second task, once.
//   A3. (services with a token) The sound received covers the whole sentence, its beginning
//       included: at least 95 % of the spoken time.
//   A4, A5. (added Dec 30 2026, after the first real trial with Google: no text) Google's token
//       carries the whole setup, the only one in force; no answer: the log says how much sound left
//       and which messages came.
//  B. Rules, whatever the service (run with Fish):
//   B1. "Descends": the page scrolls, no request to the brain, no task.
//   B2. "Mets la vidéo en pause": the page's only video is paused, no request to the brain.
//   B3. A sentence during a task: it waits, shown in the panel with its own ✕; it starts by itself,
//       once, when the task is over.
//   B4. ✕ on a waiting sentence: it never starts.
//   B5. "Stop" during a task: the task stops, the waiting sentences are dropped, Live goes on.
//   B6. "Stop" with nothing running: Live ends.
//   B7. The first message to the brain says the words come from an open microphone and that it ends
//       with "done" alone when they are not addressed to it; a typed request does not say so.
//   B8. Five sentences in a row that the brain leaves aside: Live ends and says why.
//   B9. "Spoken replies: always": nothing is said aloud while Live is open, not even with "Listen".
//   B10. You correct the text in the box while speaking: that sentence does not leave, your text
//        stays, Live goes on. Enter instead: it leaves at once, without waiting for the silence.
//   B11. The microphone button while Live is open: refused with the reason. Live during a dictation:
//        the same.
//   B12. The floating bar shows the words and the waiting sentence too.
//   B13. "Oui" while a task waits for your confirmation: never taken as the answer, nor kept for
//        later; the panel says to answer on screen.
//  C. Fish only: a sound judged not to be the user (user_turn false): nothing runs, the box is empty,
//     the journal says so.
//  D. End, cost, failures:
//   D1. Silence: Live ends after the delay set, not while a task runs, and says so.
//   D2. Cost: the time of sound really sent × the service's price; the daily cap ends Live, and the
//       next start is refused with the reason.
//   D3. The service closes the connection in the middle of a sentence (Google's 10 minutes, a Fish
//       restart): another token, another connection, the sentence complete, one task.
//   D4. Key refused, or a Fish key without the right: Live goes off, the message says what to do
//       (it names stt:write), the microphone is released.
//   D5. The key is in no message to the offscreen document, no WebSocket address or subprotocol, and
//       not in the journal; each token opens one connection.
//   D6. The worker restarts while Live listens: Live is still shown as open, the next sentence starts
//       one task.
//   D7. Mokal closed (× of the bar): microphone released, connection closed.
//   D8. The Live journal: connected, each sentence and what became of it, the end with its reason;
//       no key, token or sound.
//  E. The microphone button (one request) with Fish, Google and OpenAI live:
//   E1. Held: the words show while you speak; released: one task with the final text.
//   E2. The connection cut in the middle: opened again, the request is complete.
//   E3. The service stops answering after some words: no task, these words can be put back.

import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, ROOT, extIdForPath } from './harness.mjs';
import { openDiscussion } from './discussion.mjs';
import { buildTestExtension } from './build.mjs';
import { TEST_KEYS, scripted } from './server.mjs';

const J = JSON.stringify;
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 1100)}`}`); };
async function waitFor(fn, ms = 8000, every = 40) {
  const end = Date.now() + ms;
  for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(every); }
}

const KEYS = { fish: 'fish-test-SENTINELLE-0000', gemini: 'AIza-test-SENTINELLE-0000', openai: 'sk-test-SENTINELLE-STT-0000' };
const ALL_PARTS = ['fish', 'gemini', 'openai', 'file', 'chrome', 'rules', 'screen', 'end', 'mic'];
const PARTS = process.argv.slice(2).filter((x) => ALL_PARTS.includes(x));
const parts = PARTS.length ? PARTS : ALL_PARTS;
const NAMES = { fish: 'Fish', gemini: 'Google', openai: 'OpenAI en direct', file: 'OpenAI par fichier', chrome: 'Chrome' };

const name = `live-listen${PARTS.length === 1 ? `-${PARTS[0]}` : ''}`;
const dir = buildTestExtension({ name, mic: true });
const ctx = await setup({ name, probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`, '--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
const { b, server } = ctx;
const { voices, stt } = server;

let sw;
const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
async function connect() {
  sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
}
let off = null;
const O = async (expr) => {
  off ??= await b.attach((await b.waitTarget((x) => x.url.endsWith('/offscreen/offscreen.html'))).targetId);
  return off.evaluate(`(async () => { const mic = globalThis.benchMic; ${expr} })()`);
};
const speak = (pattern, text = '') => O(`return mic.speak(${J([pattern].flat())}, ${J(text)});`);
const micOpen = () => O('return mic.open();');

try {
  await connect();
  const page = await tab(b, server.url('/pages/media.html?v=1'));
  await sleep(700);
  let why = null;
  const { windowId, id: tabId } = (await waitFor(() => T("return t.tabByUrl('media.html');").catch((e) => { why = e.message; }), 12000))
    ?? (() => { throw new Error(`page de test introuvable : ${why}`); })();
  const go = async (path) => {
    await T(`await chrome.tabs.update(${tabId}, { url: ${J(server.url(path))} }); return true;`);
    await waitFor(async () => (await inPage('location.pathname + location.search + document.readyState')) === `${path}complete`, 5000);
    await sleep(250);
  };
  const inPage = (expr) => T(`return t.page(${tabId}, ${J(expr)});`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' },
      voice: { stt: 'navigateur', lang: 'fr', reply: 'jamais', fish: { baseUrl: ${J(server.url('/fish/v1'))} }, gemini: { baseUrl: ${J(server.url('/gemini/v1beta'))} }, baseUrl: ${J(server.url('/openai/v1'))}, model: 'gpt-live-transcribe' },
      live: { silenceStopS: 600, dailyCapUsd: 0 } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings()); await t.settings.giveConsent(rec.origin, rec.whatId);
    await t.useDrive(); return true;`);
  // The dictation service, its key and its consents.
  const use = async (way) => {
    const patch = { fish: { stt: 'fish' }, gemini: { stt: 'gemini' }, openai: { stt: 'openai', model: 'gpt-live-transcribe' }, file: { stt: 'openai', model: 'gpt-transcribe' }, chrome: { stt: 'navigateur' } }[way];
    await T(`await t.settings.setSettings({ voice: ${J(patch)} });
      ${way === 'chrome' ? '' : `await t.saveUseKey('stt', ${J(KEYS[way === 'file' ? 'openai' : way])});`}
      const s = await t.settings.getSettings();
      for (const [r, kind] of [[t.settings.voiceRecipient(s), 'voix'], [t.settings.liveRecipient(s), 'live']]) await t.settings.giveConsent(r.origin, r.whatId, kind);
      return true;`);
  };
  await b.send('Target.activateTarget', { targetId: page.targetId });
  const { app, A } = await openDiscussion(b, ctx.id, windowId, page.targetId, { focus: true });
  await A("window.__box = []; let last = null; setInterval(() => { const v = $('request').value; if (v !== last) { last = v; window.__box.push(v); } }, 15); return true;");
  const shot = async (n) => {
    const r = await app.send('Page.captureScreenshot', { format: 'png' }).catch(() => null);
    mkdirSync(join(ROOT, 'test', 'out'), { recursive: true });
    if (r?.data) writeFileSync(join(ROOT, 'test', 'out', `${n}.png`), Buffer.from(r.data, 'base64'));
  };
  const box = () => A("return $('request').value;");
  const line = () => A("return $('voice-line').hidden ? '' : $('voice-msg').textContent;");
  const L = () => T('return t.live.getLiveState();');
  const tasks = () => T('const s = t.tasks.getState(); return [s.task, ...s.history].filter(Boolean).map((x) => ({ id: x.id, request: x.request, status: x.status, source: x.source }));');
  const ids = async (request) => [...new Set((await tasks()).filter((x) => !request || x.request === request).map((x) => x.id))];
  const running = async (request) => (await tasks()).some((x) => x.request === request && x.status === 'en_cours');
  const ended = (request) => waitFor(async () => (await tasks()).some((x) => x.request === request && !['en_cours', 'en_pause'].includes(x.status)), 15000);
  const quiet = () => waitFor(async () => !(await tasks()).some((x) => ['en_cours', 'en_pause'].includes(x.status)), 15000);
  const listening = () => waitFor(async () => { const l = await L(); return l.status === 'connecte' && l.listening; }, 9000);
  const journal = async () => (await T('return t.live.journalText();')) ?? '';
  // Live from the panel's button, like a person.
  const start = async () => {
    if ((await L()).sessionId) await stop();
    await A("$('live').click(); return true;");
    return listening();
  };
  const stop = async () => { await T('t.live.stopLive(); return true;'); await waitFor(async () => !(await micOpen()), 3000); await sleep(150); };
  const reply = (...r) => { scripted.replies = r.length ? r : Array(4).fill('say "fait"\ndone\n'); };

  // --- A, C: each way to transcribe -------------------------------------------------------
  for (const way of ['fish', 'gemini', 'openai', 'file', 'chrome'].filter((x) => parts.includes(x))) {
    const svc = voices[way] ?? null;
    const W = NAMES[way];
    const S1 = 'ouvre la page des commandes du jour';
    const S2 = 'montre les retards';
    await use(way);
    reply();
    if (svc) svc.say(S1, S2);
    if (way === 'file') stt.texts = ['ouvre la page', 'des commandes du jour', S2];
    const on = await start();
    await A('window.__box.length = 0; return true;');
    const n0 = (await ids()).length;
    const said = speak(way === 'file' ? [900, -700, 900] : [1600], S1);
    await sleep(way === 'file' ? 1500 : 1300);
    const early = { box: await box(), tasks: (await ids()).length - n0 };
    if (way === 'fish') await shot('live-listen-words');
    await said;
    const one = await ended(S1);
    const empty = await waitFor(async () => (await box()) === '', 2000);
    const still = await L();
    check(`A1. ${W} : les mots s'écrivent pendant que tu parles, puis une seule tâche ; Live écoute toujours`,
      on && early.box && S1.startsWith(early.box) && early.tasks === 0 && one && empty && (await ids()).length === n0 + 1 && still.status === 'connecte' && still.listening,
      { on, early, one, box: await box(), seen: await A('return window.__box;'), tasks: await tasks(), live: still, line: await line() });
    const spoke2 = await speak(900, S2);
    const two = await ended(S2);
    await sleep(500);
    check(`A2. ${W} : deuxième phrase sans rien toucher, une deuxième tâche`, two && (await ids(S2)).length === 1 && (await ids()).length === n0 + 2, { spoke2, two, tasks: await tasks(), live: await L() });
    if (svc) {
      const heard = svc.heard.filter((x) => x.text);
      check(`A3. ${W} : le service reçoit toute la phrase, début compris (≥ 95 %)`, heard[0]?.speechMs >= 1600 * 0.95 && heard[1]?.speechMs >= 900 * 0.95, { heard, types: svc.current?.types, mauvais: svc.current?.badFrames });
    }
    if (way === 'gemini') {
      const locked = svc.mints.at(-1).body.bidiGenerateContentSetup;
      check('A4. Google : les réglages donnés avec le jeton sont complets (seuls valables pour Google)', J(locked) === J(svc.current?.config) && locked.realtimeInputConfig?.automaticActivityDetection?.disabled === true, { locked, config: svc.current?.config });
      svc.say('sans réponse');
      svc.mute = true;
      await speak(700);
      await waitFor(async () => /sans réponse|pas de réponse/.test((await L()).message ?? ''), 12000);
      svc.mute = false;
      svc.queue.length = 0;
      const j = await journal();
      check('A5. Google ne répond pas : le journal dit la durée du son et ce qui a été reçu', /erreur.*phrase de \d.*interimInputTranscription ×\d/.test(j), j);
    }
    if (way === 'fish') {
      svc.say({ text: 'et maintenant la météo', user: false });
      const n = (await ids()).length;
      const n1 = scripted.requests.length;
      await speak(1200);
      await waitFor(() => svc.heard.some((x) => x.text === 'et maintenant la météo'), 4000);
      await sleep(700);
      const j = await journal();
      check('C. Fish : une voix qui n\'est pas la tienne ne lance rien, la zone reste vide, le journal le dit', (await ids()).length === n && scripted.requests.length === n1 && (await box()) === '' && /météo/.test(j) && !(await L()).waiting.length, { box: await box(), journal: j });
    }
    await stop();
  }

  // --- B: the rules ------------------------------------------------------------------------
  if (parts.includes('rules')) {
    const { fish } = voices;
    await use('fish');
    await go('/pages/media.html?v=1&b=1');
    reply();
    await start();
    const say = async (text, ms = 700) => { fish.say(text); await speak(ms); };

    // B1, B2.
    const r1 = scripted.requests.length;
    const n1 = (await ids()).length;
    await say('Descends.');
    const y1 = await waitFor(async () => (await inPage('Math.round(scrollY)')) > 100, 4000);
    await inPage('document.querySelector("video").play().then(() => 1)');
    check('B1. « Descends » : la page défile, sans cerveau ni tâche', y1 && scripted.requests.length === r1 && (await ids()).length === n1, { y1, live: await L(), journal: await journal() });
    await say('Mets la vidéo en pause.', 900);
    const p2 = await waitFor(() => inPage('document.querySelector("video").paused'), 4000);
    check('B2. « Mets la vidéo en pause » : elle s\'arrête, sans cerveau', p2 && scripted.requests.length === r1 && (await ids()).length === n1, { p2, live: await L() });

    // B7, B3, B4.
    reply('wait 4500\n', 'done\n', 'say "deux"\ndone\n');
    const from = scripted.requests.length;
    await say('première demande');
    await waitFor(() => running('première demande'));
    await say('deuxième demande');
    const shown = await waitFor(async () => { const x = await A("return [...document.querySelectorAll('#live-waiting li .w-text')].map((e) => e.textContent);"); return x.length === 1 && x; }, 4000);
    await say('troisième demande');
    await waitFor(async () => (await A("return document.querySelectorAll('#live-waiting li').length;")) === 2, 4000);
    await shot('live-listen-waiting');
    const early3 = (await ids('deuxième demande')).length;
    await A("[...document.querySelectorAll('#live-waiting li')].find((li) => li.textContent.includes('troisième'))?.querySelector('button').click(); return true;");
    const two = await ended('deuxième demande');
    await sleep(900);
    check('B3. Phrase dite pendant une tâche : elle attend, visible, puis part seule, une fois', shown?.[0] === 'deuxième demande' && early3 === 0 && two && (await ids('deuxième demande')).length === 1, { shown, early3, two, tasks: await tasks(), journal: await journal() });
    check('B4. ✕ sur une phrase en attente : elle ne part jamais', (await ids('troisième demande')).length === 0 && !(await L()).waiting.length, { tasks: await tasks() });
    const first = J(scripted.requests[from]?.body?.messages ?? '');
    const typedAt = scripted.requests.length;
    reply();
    await T(`return t.tasks.startTask({ id: 'tapee', request: 'demande tapée', windowId: ${windowId}, tabId: ${tabId} });`);
    await ended('demande tapée');
    const typed = J(scripted.requests[typedAt]?.body?.messages?.at(-1) ?? '');
    check('B7. Le cerveau sait que les mots viennent d\'un micro ouvert ; pas pour une demande tapée', /micro qui reste ouvert/.test(first) && typed.length > 50 && !/micro qui reste ouvert/.test(typed), { first: first.slice(0, 500), typed: typed.slice(0, 300) });

    // B5.
    reply('wait 9000\n', 'done\n');
    await say('tâche longue');
    await waitFor(() => running('tâche longue'));
    await say('jamais lancée');
    await waitFor(async () => (await L()).waiting.length === 1, 4000);
    await say('Stop.');
    const end5 = await ended('tâche longue');
    await sleep(900);
    const l5 = await L();
    check('B5. « Stop » pendant une tâche : elle s\'arrête, l\'attente est vidée, Live continue', end5 && (await tasks()).find((x) => x.request === 'tâche longue')?.status === 'arretee' && !l5.waiting.length && (await ids('jamais lancée')).length === 0 && l5.status === 'connecte', { end5, l5, tasks: await tasks() });

    // B9.
    await T(`await t.settings.setSettings({ voice: { reply: 'toujours' } }); globalThis.__said = 0; const real = chrome.tts.speak.bind(chrome.tts); chrome.tts.speak = (...a) => { globalThis.__said++; return real(...a); }; return true;`);
    reply();
    await say('raconte une histoire');
    await ended('raconte une histoire');
    const listen = await T("return t.voice.speakNow('bonjour');");
    await sleep(500);
    check('B9. « Réponses parlées : toujours » : rien à voix haute tant que Live est ouvert, même avec « Écouter »', (await T('return globalThis.__said;')) === 0 && listen.code === 'live_running', { said: await T('return globalThis.__said;'), listen });
    await T("await t.settings.setSettings({ voice: { reply: 'jamais' } }); return true;");

    // B11.
    const mic11 = await T(`return t.voice.startTake({ windowId: ${windowId}, geste: 'maintien' });`);
    await say('Stop.');
    const off6 = await waitFor(async () => !(await L()).sessionId, 4000);
    check('B6. « Stop » sans rien en cours : Live se ferme, micro rendu', off6 && !(await micOpen()), await L());
    await T(`return t.voice.startTake({ windowId: ${windowId}, geste: 'maintien' });`);
    await waitFor(async () => (await T('return t.voice.getVoiceState();')).status === 'ecoute');
    const live11 = await T(`return t.live.startLive({ windowId: ${windowId} });`);
    await T('await t.voice.stopTake({ cancel: true }); return true;');
    check('B11. Micro pendant Live, et Live pendant une dictée : refusés, avec la raison', mic11.code === 'live_running' && live11.code === 'take_in_progress' && mic11.message && live11.message, { mic11, live11 });
    await waitFor(async () => !(await micOpen()), 3000);

    // B8.
    await start();
    scripted.replies = Array(5).fill('done\n');
    for (let i = 1; i <= 5; i++) { await say(`bavardage numéro ${i}`, 600); if (i < 5) await ended(`bavardage numéro ${i}`); }
    const off8 = await waitFor(async () => !(await L()).sessionId, 9000);
    const l8 = await L();
    check('B8. Cinq phrases de suite laissées de côté : Live se ferme et dit pourquoi', off8 && l8.endCode === 'live_aside' && /5/.test(l8.message ?? ''), { l8, journal: (await journal()).slice(-900) });
  }

  // --- B10, B12, B13: on screen --------------------------------------------------------------
  if (parts.includes('screen')) {
    const { fish } = voices;
    await use('fish');
    reply();
    await start();
    // B10: a correction, then Enter.
    fish.say('achète du pin');
    const n = (await ids()).length;
    const s10 = speak(1500);
    await waitFor(async () => (await box()) === 'achète du pin', 3000);
    await A("const r = $('request'); r.focus(); r.setSelectionRange(r.value.length, r.value.length); return true;");
    await app.send('Input.insertText', { text: ' complet' });
    await s10;
    await sleep(1600);
    const kept = await box();
    const on10 = (await L()).status === 'connecte';
    check('B10a. Corriger pendant que tu parles : la phrase ne part pas, ton texte reste, Live continue', kept === 'achète du pin complet' && (await ids()).length === n && on10, { kept, on10, tasks: await tasks() });
    await A("$('request').value = ''; $('request').dispatchEvent(new Event('input', { bubbles: true })); return true;");
    fish.say('cherche les horaires');
    const s10b = speak(1100);
    await waitFor(async () => (await box()) === 'cherche les horaires', 3000);
    await A("$('request').focus(); return true;");
    const t10 = Date.now();
    await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    const sent = await waitFor(async () => (await ids('cherche les horaires')).length === 1, 4000, 15);
    const ms10 = Date.now() - t10;
    console.log(`     Entrée → service ${fish.finalizedAt - t10} ms, → tâche visible ${ms10} ms`);
    await s10b;
    await ended('cherche les horaires');
    await sleep(900);
    check('B10b. Entrée : la phrase part aussitôt, une seule fois', sent && ms10 < 700 && (await ids('cherche les horaires')).length === 1 && (await box()) === '', { sent, ms10, box: await box(), tasks: await tasks() });

    // B13: a confirmation on screen.
    await go('/pages/order.html?b13');
    reply('click "Envoyer la commande"\n', 'done\n', 'done\n');
    fish.say('envoie la commande');
    await speak(800);
    const asked = await waitFor(() => T('return !!t.tasks.getState().task?.confirm;'), 9000);
    fish.say('Oui.');
    await speak(500);
    await sleep(1500);
    const l13 = await L();
    const still = await T('return !!t.tasks.getState().task?.confirm;');
    const sent13 = await inPage('window.__submits');
    check('B13. « Oui » pendant une confirmation : jamais pris pour la réponse, rien en attente, « réponds à l\'écran »', asked && still && sent13 === 0 && !l13.waiting.length && /écran/.test(l13.message ?? ''), { asked, still, sent13, l13 });
    await T("t.tasks.stopTask('test'); return true;");
    await quiet();

    // B12: the floating bar.
    await go('/pages/media.html?b12');
    await stop();
    await b.send('Target.closeTarget', { targetId: (await b.waitTarget((x) => x.url.endsWith('/app/app.html'))).targetId });
    await sleep(400);
    await T(`await t.command('bar', await chrome.tabs.get(${tabId})); return true;`);
    const barI = await b.waitTarget((x) => x.url.includes('/bar/bar.html') && x.url.includes('part=bar'), 8000).catch(() => null);
    const bar = await b.attach(barI.targetId);
    const B = (expr) => bar.evaluate(`(() => { const $ = (id) => document.getElementById(id); return ${expr}; })()`);
    await waitFor(() => B("!$('ask').hidden"), 4000);
    await B("($('live').click(), true)");
    await listening();
    reply('wait 4000\n', 'done\n', 'done\n');
    fish.say('ouvre le menu du soir');
    const s12 = speak(1300);
    const words = await waitFor(async () => { const x = await B("$('q').value"); return x && 'ouvre le menu du soir'.startsWith(x) && x; }, 3000);
    await s12;
    await waitFor(() => running('ouvre le menu du soir'));
    fish.say('et le dessert du jour');
    const s12b = speak(1300);
    const words2 = await waitFor(async () => { const x = await B("$('heard').hidden ? '' : $('heard').textContent"); return x && 'et le dessert du jour'.startsWith(x) && x; }, 3000);
    await s12b;
    const wait12 = await waitFor(async () => { const x = await B("$('live-waiting').hidden ? '' : $('live-waiting').textContent"); return x && x; }, 4000);
    const both = await ended('et le dessert du jour');
    check('B12. Barre flottante : les mots, puis la phrase en attente, s\'y affichent aussi', words && words2 && /dessert/.test(wait12 ?? '') && both, { words, words2, wait12, both, live: await L() });
    await stop();
  }

  // --- D: end, cost, failures --------------------------------------------------------------
  if (parts.includes('end')) {
    const { fish } = voices;
    await use('fish');
    reply();
    // D5: every message to the offscreen document.
    await T(`globalThis.__sent = []; const real = chrome.runtime.sendMessage.bind(chrome.runtime); chrome.runtime.sendMessage = (m, ...a) => { globalThis.__sent.push(JSON.stringify(m)); return real(m, ...a); }; return true;`);

    // D3.
    for (const way of ['fish', 'gemini', 'openai']) {
      const svc = voices[way];
      await use(way);
      reply();
      await start();
      const text = `coupure au milieu chez ${way}`;
      svc.say(text);
      svc.dropAfterMs = 600;
      await speak(1500);
      const done = await ended(text);
      await sleep(700);
      const mine = (await tasks()).filter((x) => x.source === 'live' && x.request.includes('coupure'));
      check(`D3. ${NAMES[way]} coupe au milieu d'une phrase : nouvelle connexion, phrase complète, une tâche`, done && svc.sessions.length === 2 && svc.mints.length === 2 && svc.sessions.every((x) => x.tokenOk) && (await ids(text)).length === 1 && svc.heard.at(-1).speechMs >= 1500 * 0.95 && mine.every((x) => /chez (fish|gemini|openai)$/.test(x.request)) && (await L()).status === 'connecte',
        { done, sessions: svc.sessions.map((x) => ({ ok: x.tokenOk, closed: x.closed, types: x.types })), mints: svc.mints.length, mine, heard: svc.heard, journal: (await journal()).slice(-700) });
      await stop();
    }

    // D5.
    const wire = await T('return globalThis.__sent.join("\\n");');
    const conns = ['fish', 'gemini', 'openai'].flatMap((x) => voices[x].sessions.map((s) => `${s.url} ${s.protocols} ${J(s.headers)}`)).join('\n');
    const j5 = await journal();
    const headers = ['fish', 'gemini', 'openai'].every((x) => J(voices[x].mints[0].headers).includes(KEYS[x]) && !voices[x].mints[0].url.includes(KEYS[x]));
    check('D5. La clé n\'est que dans l\'en-tête de la demande de jeton : ni document offscreen, ni adresse, ni journal', headers && [wire, conns, j5].every((x) => x.length > 50 && !/SENTINELLE/.test(x)), { headers, wire: /SENTINELLE/.test(wire), conns: /SENTINELLE/.test(conns), j5 });

    // D2.
    await use('fish');
    await T('await chrome.storage.local.remove("liveSpend"); return true;');
    await start();
    await sleep(3000);
    const bytes = fish.current.bytes;
    await stop();
    const spent = await T('return t.settings.spentToday();');
    const perMin = Date.now() < Date.UTC(2027, 0, 1) ? 0.12 / 60 : 0.26 / 60;
    const want = (bytes / 32000 / 60) * perMin;
    await T('await t.settings.setSettings({ live: { dailyCapUsd: 0.01 } }); await t.settings.addSpend(0.00995 - (await t.settings.spentToday())); return true;');
    await start();
    const capped = await waitFor(async () => (await L()).endCode === 'live_cap' && L(), 9000);
    const again = await T(`return t.live.startLive({ windowId: ${windowId} });`);
    check('D2. Coût = son vraiment envoyé × prix ; plafond du jour : Live se ferme, puis refuse de s\'ouvrir', spent > 0 && Math.abs(spent - want) < want * 0.15 && capped && /0,01|0\.01/.test(capped.message) && again.code === 'live_cap_reached', { spent, want, bytes, capped, again });
    await T('await t.settings.setSettings({ live: { dailyCapUsd: 0 } }); return true;');

    // D1.
    await T('t.live.liveTimings.silenceS = 2; return true;');
    await start();
    reply('wait 4000\n', 'done\n');
    fish.say('une tâche de quatre secondes');
    await speak(900);
    await waitFor(() => running('une tâche de quatre secondes'));
    await sleep(3000);
    const during = (await L()).status;
    await ended('une tâche de quatre secondes');
    const l1 = await waitFor(async () => { const l = await L(); return !l.sessionId && l; }, 5000);
    check('D1. Silence : Live se ferme après le délai, pas pendant une tâche, et le dit', during === 'connecte' && l1?.endCode === 'live_silence' && /silence/.test(l1.message) && !(await micOpen()), { during, l1 });
    await T('t.live.liveTimings.silenceS = null; return true;');

    // D4.
    fish.mintStatus = 401;
    await A("$('live').click(); return true;");
    const l4 = await waitFor(async () => { const l = await L(); return l.endCode === 'transcription_refused' && l; }, 9000);
    const free4 = !(await micOpen());
    fish.mintStatus = 403; fish.mintBody = { code: 'api_key_scope_forbidden', message: 'missing scope' };
    await A("$('live').click(); return true;");
    const l4b = await waitFor(async () => { const l = await L(); return !l.sessionId && l.error && /stt:write/.test(l.message ?? '') && l; }, 9000);
    const line4 = await line();
    await shot('live-listen-refused');
    check('D4. Clé refusée, ou sans le bon droit : Live s\'éteint, dit quoi faire, rend le micro', l4 && /clé/i.test(l4.message) && free4 && l4b && /stt:write/.test(line4) && !(await micOpen()), { l4, l4b, line4, free4 });
    fish.mintStatus = 200; fish.mintBody = null;

    // D8, D7 (the ✕ of the bar's pill).
    await start();
    reply();
    fish.say('dernière phrase');
    await speak(800);
    await ended('dernière phrase');
    await sleep(400);
    await T(`await chrome.scripting.executeScript({ target: { tabId: ${tabId} }, func: () => { chrome.runtime.sendMessage({ type: 'bar.close' }); } }); return true;`);
    const closed7 = await waitFor(() => fish.current.closed, 3000);
    check('D7. Mokal fermé : connexion coupée, micro rendu', closed7 && !(await L()).sessionId && !(await micOpen()), { closed7, l: await L() });
    const j8 = await journal();
    check('D8. Journal : connexion, phrase entendue, ce qu\'elle devient, fin et sa raison', /Fish/.test(j8) && /dernière phrase/.test(j8) && j8.split('\n').length >= 9 && !/ek_test|SENTINELLE/.test(j8), j8);
    console.log(j8.split('\n').map((x) => `     | ${x}`).join('\n'));

    // D6: last, the worker's hooks are lost with it.
    reply();
    await start();
    const helperT = await tab(b, `chrome-extension://${ctx.id}/app/settings.html`);
    const helper = await b.attach(helperT.targetId);
    await sleep(500);
    const born = await T('return globalThis.__born ??= Date.now();');
    try { await b.send('Target.closeTarget', { targetId: (await b.extensionWorker(ctx.id)).targetId }); } catch { /* the other way, below */ }
    await helper.send('ServiceWorker.enable').catch(() => {}); await helper.send('ServiceWorker.stopAllWorkers').catch(() => {});
    await sleep(500);
    await b.send('Target.closeTarget', { targetId: helperT.targetId });
    await b.send('Target.activateTarget', { targetId: page.targetId });
    fish.say('après le réveil');
    await speak(900);
    await connect();
    const woken = (await T('return globalThis.__born ?? 0;')) !== born;
    const done6 = await ended('après le réveil');
    const l6 = await L();
    check('D6. Mokal mis en veille par Chrome pendant Live : toujours affiché ouvert, la phrase suivante part une fois', woken && done6 && l6.status === 'connecte' && (await ids('après le réveil')).length === 1, { woken, done6, l6, tasks: await tasks() });
    await stop();
  }

  // --- E: the microphone button ----------------------------------------------------------------
  if (parts.includes('mic')) {
    const V = () => T('return t.voice.getVoiceState();');
    const hold = async () => { await T(`return t.voice.startTake({ windowId: ${windowId}, geste: 'maintien' });`); return waitFor(async () => (await V()).status === 'ecoute'); };
    const release = () => T('return t.voice.stopTake({});');
    for (const way of ['fish', 'gemini', 'openai']) {
      const svc = voices[way];
      await use(way);
      reply();
      const text = `demande au micro avec ${way}`;
      svc.say(text);
      await hold();
      const sp = speak(1500);
      const seen = await waitFor(async () => { const x = await box(); return x && text.startsWith(x) && x; }, 3000);
      await sp;
      const before = (await ids(text)).length;
      await release();
      const done = await ended(text);
      check(`E1. ${NAMES[way]}, micro maintenu : les mots s'écrivent, une tâche au relâchement`, seen && before === 0 && done && (await ids(text)).length === 1 && (await box()) === '' && !(await micOpen()), { seen, before, done, v: await V(), types: svc.current?.types });

      const text2 = `coupure au micro avec ${way}`;
      const s0 = svc.sessions.length;
      svc.say(text2);
      svc.dropAfterMs = 600;
      await hold();
      await speak(1400);
      await release();
      const done2 = await ended(text2);
      check(`E2. ${NAMES[way]}, connexion coupée au milieu : rouverte, demande complète`, done2 && svc.sessions.length === s0 + 2 && (await ids(text2)).length === 1, { done2, sessions: svc.sessions.slice(s0).map((x) => ({ closed: x.closed, types: x.types })), v: await V() });

      const n3 = (await ids()).length;
      svc.say('garde ces mots');
      svc.mute = true;
      await hold();
      await speak(900);
      await release();
      const v3 = await waitFor(async () => { const v = await V(); return v.pending?.text && v; }, 14000);
      svc.mute = false;
      svc.queue.length = 0;
      check(`E3. ${NAMES[way]} ne répond plus : pas de tâche, les mots entendus peuvent être repris`, v3?.pending.text === 'garde ces mots' && v3.error && (await ids()).length === n3, { v3: v3 ?? await V(), tasks: (await ids()).length - n3 });
      await T('t.voice.clearPending(); return true;');
    }
    // Added with the code (Dec 30 2026): a refused key is said as such, even before a word.
    await use('fish');
    voices.fish.mintStatus = 401;
    const at4 = Date.now();
    await T(`t.voice.startTake({ windowId: ${windowId}, geste: 'maintien' }); return true;`);
    const v4 = await waitFor(async () => { const v = await V(); return v.error && !v.takeId && v.at > at4 && v; }, 9000);
    check('E4. Clé refusée au bouton micro : dit comme tel, pas « rien entendu »', /clé/i.test(v4?.message ?? ''), v4);
    voices.fish.mintStatus = 200;
  }
} catch (e) {
  check('Déroulement de la suite', false, e.stack);
} finally {
  await teardown(ctx);
}
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length}`);
process.exit(ok === results.length ? 0 : 1);
