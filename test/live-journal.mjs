// Live journal, firmer voice instructions and the "nothing asked of Mokal" safety net (Dec 21 2026):
//   node test/live-journal.mjs
// Why: with Gemini Live, a spoken "pause the video" got a spoken answer and no action, and
// nothing kept a trace of the session. Dedicated profile, fake microphone, fake local voice
// services (OpenAI Realtime, Fish, Gemini), fake brain, test keys only.
// Frozen scenario list, written before the code:
//  J1. (×3 services) The journal copy has the connection, what the person said (as transcribed
//      by the service), what the voice said, the tool call with its request, Mokal's answer,
//      and the end with its code.
//  J2. Neither key, token, interaction id nor audio in the copy or in its chrome.storage.session entry.
//  J3. A turn "speech → voice answer, no tool" gets the line "réponse sans appel à Mokal".
//  J4. A turn with mokal_task: no such line; nor while the relay runs (running, then mokal_wait),
//      nor when Mokal pushes a result nobody waited for.
//  J5. mokal_task refused (task already running, empty request): a refusal line with its reason.
//  J6. (Gemini) An unknown event_type: its name is noted and counted, never its content.
//  J7. Worker restarted during the session: the earlier lines are still there.
//  J8. After Stop the journal stays copyable (panel button shown); a new Live clears it.
//  J9. (OpenAI) No transcription of the person's speech asked: the journal says
//      "non fournie par ce service" instead of staying silent.
//  J10. Bounds: a text cut at 2000 characters, the number of lines capped, and it says so.
//  I1. (×3 services) The new sentence is in the instructions and in mokal_task's description.
//  I2. (Gemini) Vision on: the instructions no longer say "Tu ne vois pas la page" and say the
//      voice gets images but cannot act; vision off: they say it does not see the page.
//  W1. Turn without a tool: the panel says the voice asked nothing of Mokal, with a button
//      carrying the transcription; a click starts a task with that exact text.
//  W2. Turn with a tool: no message; the message goes away when the person speaks again.
//  W3. No transcription of the person: the message, without the button.
//  R1. test/voices.mjs and test/live-realtime.mjs stay green (run apart).
// Added Dec 21 2026 (second trial: Gemini said it was sending the command, no call came):
//  J11. (Gemini) The service's own state (interaction.status_update, e.g. requires_action) is
//       noted when it changes, once per change.
//  J12. (Gemini) An unknown event's structure is noted: field names and types, the values of
//       type / name / status only when they are short identifiers, nothing else (no argument,
//       text or nested value); one line per distinct structure, 12 at most per session.
// Added Dec 21 2026 (Fish trial: right, but slow to start a video):
//  V1. (Fish, Gemini) The instructions say to pass even an unclear request right away with the
//      words heard, never to read the page first, and to give a result as soon as it arrives.
//  V2. (Fish) A voice response that began while mokal_task runs (a waiting sentence) is cut when
//      the result arrives: response.cancel, then the result, then response.create at once,
//      without waiting for response.done.
//  V3. (Fish) The response that carried the tool call (begun before it) is never cut: the next
//      response waits for its response.done (as before).
//  V4. A turn that answers the voice's own question after a tool call ("is it playing?" "Yes."
//      "Good.") is not flagged: no journal line, no panel message.
//  V5. A turn after a question with no tool ("How can I help?" "Scroll down." "Sure.") is still
//      flagged.
// Added Dec 21 2026 (second Fish trial: it kept talking after the task):
//  V6. (Fish, Gemini) The instructions say to give the result in one short sentence, then be
//      silent, asking a question only when Mokal needs one.
//  V7. (Fish) When Mokal cuts a waiting sentence, the journal says so.
// Added Dec 22 2026 (where does Fish spend its time: thinking or speaking?):
//  J13. (Fish) The end of the person's speech, as told by the service, has its line, and so does
//       the first sound of the voice after it: once, however many audio pieces follow.
//  J14. (Fish) The first sound after a tool's result has its own line.

import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, save, ROOT, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { openDiscussion } from './discussion.mjs';

const FISH_KEY = 'fish-test-SENTINELLE-0000000000';
const GEMINI_KEY = 'AIza-test-SENTINELLE-GEMINI-000000';
const LIVE_KEY = 'sk-test-SENTINELLE-LIVE-0000000000';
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
    v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
    await sleep(every);
  }
  return v;
}
function makeWav(file) {
  const rate = 16000;
  const n = rate * 4;
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(0.2 * Math.sin(2 * Math.PI * 220 * i / rate) * 32767), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(data.length, 40);
  writeFileSync(file, Buffer.concat([head, data]));
}
// A long run of base64 (audio or an image) has nothing to do in a journal.
const hasBlob = (s) => /[A-Za-z0-9+/]{400,}/.test(s);

mkdirSync(join(ROOT, '.profile'), { recursive: true });
const wav = join(ROOT, '.profile', 'live-journal-factice.wav');
makeWav(wav);
const dir = buildTestExtension({ name: 'live-journal' });
const ctx = await setup({
  name: 'live-journal', probe: dir,
  extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`, `--use-file-for-fake-audio-capture=${wav}`, '--use-fake-ui-for-media-stream',
    '--disable-features=WebRtcHideLocalIpsWithMdns',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE 127.0.0.2, EXCLUDE 127.0.0.3'],
});
const { b, server } = ctx;
const { fish, gem, rt } = server;
try {
  let sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  const L = () => T('return t.live.getLiveState();');
  const journal = () => T('return t.live.journalText();');
  // The journal's own entry (the session memory also holds, by design, the unlocked keys of lib/keys.js).
  const stored = () => T("return JSON.stringify(await chrome.storage.session.get('liveJournal'));");
  const setup0 = `await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings()); await t.settings.giveConsent(rec.origin, rec.whatId);
    await t.useDrive();
    Object.assign(t.live.liveTimings, { relayFirstMs: 1500, relayWaitMs: 8000, pushGraceMs: 600, noActionMs: 800 });
    return true;`;
  await T(setup0);
  const page = await tab(b, server.url('/pages/nav-a.html'));
  await sleep(800);
  const A = await T("return t.tabByUrl('nav-a.html');");
  await b.send('Target.activateTarget', { targetId: page.targetId });
  const { app: panel, A: P } = await openDiscussion(b, ctx.id, A.windowId, page.targetId, { focus: false });
  const consentLive = () => T('const rec = t.settings.liveRecipient(await t.settings.getSettings()); return t.settings.giveConsent(rec.origin, rec.whatId, \'live\');');
  const start = () => T(`return t.live.startLive({ windowId: ${A.windowId} });`);
  const stop = () => T('return t.live.stopLive(\'stopped\');');
  const sent = (s, type) => s.received.filter((m) => m.type === type);
  const outputs = (s) => sent(s, 'conversation.item.create').filter((m) => m.msg.item?.type === 'function_call_output').map((m) => ({ call: m.msg.item.call_id, out: JSON.parse(m.msg.item.output) }));
  const call = (s, id, name, args) => s.send({ type: 'response.function_call_arguments.done', call_id: id, name, arguments: J(args), item_id: `fc_${id}`, output_index: 0, response_id: `resp_${id}` });
  // A spoken turn on the realtime protocol: the person, then the voice.
  const youSay = (s, text) => {
    s.send({ type: 'input_audio_buffer.speech_started', audio_start_ms: 0, item_id: `in_${Date.now()}` });
    if (text != null) s.send({ type: 'conversation.item.input_audio_transcription.completed', item_id: `in_${Date.now()}`, content_index: 0, transcript: text });
  };
  const voiceSays = (s, text) => s.send({ type: 'response.output_audio_transcript.done', item_id: `out_${Date.now()}`, response_id: 'r', output_index: 0, content_index: 0, transcript: text });
  const panelMsg = () => P("return { msg: $('voice-line').hidden ? '' : $('voice-msg').textContent, ask: $('live-ask') && !$('live-ask').hidden ? $('live-ask').textContent : null, journal: !!$('live-journal') && !$('live-journal').hidden };");
  const clickPanel = async (id) => {
    const r = await P(`const r = $('${id}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };`);
    for (const type of ['mousePressed', 'mouseReleased']) await panel.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
  };

  // ---------------------------------------------------------------- Fish (realtime protocol)
  await T(`await t.settings.setSettings({ live: { provider: 'fish', fish: { baseUrl: ${J(server.url('/fish/v1'))}, model: 'realtime-1-mini', voice: '' }, dailyCapUsd: 0, silenceStopS: 600 } });
    await t.keys.saveKey('fish', ${J(FISH_KEY)}); return true;`);
  await consentLive();
  let r = await start();
  const fs1 = await waitFor(() => fish.current?.received && fish.current, 8000);
  const upd = await waitFor(async () => fs1 && sent(fs1, 'session.update')[0], 5000);
  await waitFor(async () => (await L()).status === 'connecte', 5000);
  const instrF = upd?.msg.session.instructions ?? '';
  const taskDescF = upd?.msg.session.tools?.find((x) => x.name === 'mokal_task')?.description ?? '';
  check('I1. Fish : la nouvelle phrase est dans la consigne et dans la description de mokal_task',
    /aucun moyen d'agir sur la page sans mokal_task/.test(instrF) && /^Seul moyen d'agir sur la page/.test(taskDescF) && /Tu ne vois pas la page/.test(instrF),
    { r, instrF: instrF.slice(0, 900), taskDescF });

  // J1 / J4: a turn with a tool.
  scripted.replies = ['say "La vidéo est en pause."\ndone\n'];
  youSay(fs1, 'mets la vidéo en pause');
  voiceSays(fs1, "Je m'en occupe.");
  call(fs1, 'c1', 'mokal_task', { request: 'mets la vidéo en pause' });
  await waitFor(() => outputs(fs1).find((x) => x.call === 'c1'), 8000);
  await sleep(1300);
  let jt = await journal();
  const l1 = await L();
  check('J4a. Tour avec mokal_task : aucune ligne « sans appel », aucun message au panneau',
    !/réponse sans appel à Mokal/.test(jt ?? '') && !l1.noAction, { jt, noAction: l1.noAction });

  // J3 / W1: a turn with no tool at all.
  youSay(fs1, 'mets la vidéo en pause');
  voiceSays(fs1, "C'est fait, la vidéo est en pause.");
  const l3 = await waitFor(async () => { const l = await L(); return l.noAction && l; }, 4000);
  jt = await journal();
  check('J3. Tour parole → réponse sans outil : ligne « réponse sans appel à Mokal »', /réponse sans appel à Mokal/.test(jt ?? ''), jt);
  const w1 = await waitFor(async () => { const p = await panelMsg(); return p.ask && p; }, 4000);
  check('W1a. Panneau : « La voix n\'a rien demandé à Mokal » et bouton portant la transcription',
    /n'a rien demandé à Mokal/.test(w1?.msg ?? '') && (w1?.ask ?? '').includes('mets la vidéo en pause') && l3?.noAction?.you === 'mets la vidéo en pause', { w1, noAction: l3?.noAction });
  scripted.replies = ['say "En pause."\ndone\n'];
  if (w1?.ask) await clickPanel('live-ask');
  const tW = await waitFor(async () => { const tk = await T('return t.tasks.getState().task;'); return tk?.request === 'mets la vidéo en pause' && tk.id !== 'live-c1' && !tk.id.startsWith('live-') && tk; }, 6000);
  check('W1b. Un clic lance une tâche avec ce texte exact', !!tW, await T('const tk = t.tasks.getState().task; return tk && { id: tk.id, request: tk.request };'));
  await waitFor(async () => !['en_cours', 'en_pause'].includes((await T('return t.tasks.getState().task?.status;')) ?? ''), 8000);

  // W2: the message goes away when the person speaks again; a turn with a tool shows none.
  youSay(fs1, null);
  const w2a = await waitFor(async () => { const l = await L(); const p = await panelMsg(); return !l.noAction && !p.ask && { l, p }; }, 3000);
  scripted.replies = ['say "Lu."\ndone\n'];
  youSay(fs1, 'lis la page');
  call(fs1, 'c2', 'mokal_read', {});
  voiceSays(fs1, 'La page parle de navigation.');
  await waitFor(() => outputs(fs1).find((x) => x.call === 'c2'), 6000);
  await sleep(1300);
  const w2b = await panelMsg();
  check('W2. Le message part quand la personne reparle ; un tour avec outil n\'en montre aucun',
    !!w2a && !/n'a rien demandé à Mokal/.test(w2b.msg) && !w2b.ask, { w2a, w2b });

  // W3: no transcription of the person.
  youSay(fs1, null);
  voiceSays(fs1, "D'accord.");
  const w3 = await waitFor(async () => { const p = await panelMsg(); return /n'a rien demandé à Mokal/.test(p.msg) && p; }, 4000);
  check('W3. Sans transcription de la personne : le message, sans le bouton', !!w3 && !w3.ask, w3 ?? (await panelMsg()));

  // J4b: relay (running, then mokal_wait) and a pushed result: no "without Mokal" line.
  const before4 = ((await journal()) ?? '').split('réponse sans appel à Mokal').length;
  scripted.replies = ['wait 2500\n', 'say "Fini pendant le relais."\ndone\n'];
  youSay(fs1, 'compare les prix');
  call(fs1, 'c3', 'mokal_task', { request: 'compare les prix' });
  const o3 = await waitFor(() => outputs(fs1).find((x) => x.call === 'c3'), 6000);
  voiceSays(fs1, 'Je regarde, un instant.');
  call(fs1, 'c4', 'mokal_wait', {});
  await waitFor(() => outputs(fs1).find((x) => x.call === 'c4'), 12000);
  voiceSays(fs1, 'Fini pendant le relais.');
  scripted.replies = ['wait 2000\n', 'say "Résultat poussé."\ndone\n'];
  youSay(fs1, 'autre tâche');
  call(fs1, 'c5', 'mokal_task', { request: 'autre tâche' });
  await waitFor(() => outputs(fs1).find((x) => x.call === 'c5'), 6000);
  await waitFor(() => sent(fs1, 'conversation.item.create').find((m) => m.msg.item?.type === 'message' && J(m.msg.item).includes('Résultat poussé')), 10000);
  voiceSays(fs1, 'Voici le résultat poussé.');
  await sleep(1500);
  const after4 = ((await journal()) ?? '').split('réponse sans appel à Mokal').length;
  check('J4b. Relais (running puis mokal_wait) et résultat poussé : pas de ligne « sans appel »',
    o3?.out.status === 'running' && after4 === before4, { o3: o3?.out.status, before4, after4 });

  // J5: refusals.
  scripted.replies = ['wait 3000\n', 'done\n'];
  call(fs1, 'c6', 'mokal_task', { request: 'longue' });
  await waitFor(() => outputs(fs1).find((x) => x.call === 'c6'), 6000);
  call(fs1, 'c7', 'mokal_task', { request: 'deuxième' });
  await waitFor(() => outputs(fs1).find((x) => x.call === 'c7'), 4000);
  call(fs1, 'c8', 'mokal_task', { request: '   ' });
  await waitFor(() => outputs(fs1).find((x) => x.call === 'c8'), 4000);
  jt = await journal();
  check('J5. mokal_task refusé (tâche en cours, demande vide) : une ligne de refus avec sa raison',
    /refus mokal_task : .*(en cours|déjà)/i.test(jt ?? '') && /refus mokal_task : .*(vide|demande)/i.test(jt ?? ''), jt);
  await waitFor(async () => !['en_cours', 'en_pause'].includes((await T('return t.tasks.getState().task?.status;')) ?? ''), 8000);

  // J7: worker restarted during the session.
  const beforeRestart = (await journal()) ?? '';
  try {
    await b.send('Target.closeTarget', { targetId: (await b.extensionWorker(ctx.id)).targetId });
  } catch {
    await panel.send('ServiceWorker.enable');
    await panel.send('ServiceWorker.stopAllWorkers');
  }
  await sleep(600);
  await P("chrome.runtime.sendMessage({ cmd: 'live.state' }).catch(() => null); return true;").catch(() => null);
  sw = await waitFor(async () => b.attach((await b.extensionWorker(ctx.id)).targetId), 8000);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object', 8000);
  await T('Object.assign(t.live.liveTimings, { relayFirstMs: 1500, relayWaitMs: 8000, pushGraceMs: 600, noActionMs: 800 }); return true;');
  await waitFor(async () => (await L()).sessionId, 6000);
  const afterRestart = (await journal()) ?? '';
  check('J7. Worker relancé pendant la session : les lignes d\'avant sont toujours là',
    beforeRestart.length > 200 && afterRestart.includes('vous : « compare les prix »') && afterRestart.includes('outil mokal_task : « mets la vidéo en pause »'),
    { before: beforeRestart.length, after: afterRestart.slice(0, 600) });

  await stop();
  await waitFor(() => fs1.closed, 4000);
  jt = (await journal()) ?? '';
  const store1 = await stored();
  const fishTok = fs1.protocols?.[1] ?? 'ek-fish';
  check('J1. Fish : connexion, paroles, voix, outil avec sa demande, réponse de Mokal, fin avec son code',
    /connecté/.test(jt) && /vous : « /.test(jt) && /voix : « /.test(jt) && /outil mokal_task : « compare les prix »/.test(jt)
      && /résultat mokal_task : done/.test(jt) && /fin : live_stopped/.test(jt), jt.slice(0, 1500));
  check('J2a. Fish : ni clé, ni jeton, ni son dans la copie ni dans storage.session',
    !jt.includes(FISH_KEY) && !store1.includes(FISH_KEY) && !jt.includes(fishTok) && !store1.includes(fishTok) && !hasBlob(jt) && !hasBlob(store1),
    { fishTok: String(fishTok).slice(0, 8), storeLen: store1.length });

  // J8: the journal stays after Stop; a new Live clears it.
  const p8 = await waitFor(async () => { const p = await panelMsg(); return p.journal && p; }, 3000);
  const jAfterStop = (await journal()) ?? '';
  await start();
  const fs8 = await waitFor(() => (fish.current !== fs1 ? fish.current : null), 6000);
  await waitFor(async () => (await L()).status === 'connecte', 5000);
  const jNew = (await journal()) ?? '';
  check('J8. Après Stop le journal reste copiable (bouton au panneau) ; un nouveau Live l\'efface',
    !!p8 && /fin : live_stopped/.test(jAfterStop) && !jNew.includes('compare les prix') && /connecté/.test(jNew), { p8, newHead: jNew.slice(0, 300) });
  // V1: the instructions of this new Fish session.
  const upd8 = sent(fs8, 'session.update')[0];
  const instr8 = upd8?.msg.session.instructions ?? '';
  check('V1a. Fish : transmettre tout de suite même une demande floue, sans lire la page, et donner le résultat aussitôt',
    /transmets-la tout de suite à mokal_task avec les mots entendus/.test(instr8) && /Ne lis jamais la page avant de transmettre une action/.test(instr8)
      && /Dès qu'un résultat arrive, donne-le aussitôt/.test(instr8), instr8.slice(0, 1600));
  check('V6a. Fish : résultat en une phrase courte, puis silence, question seulement si Mokal en a besoin',
    /donne le résultat en une phrase courte, puis tais-toi/.test(instr8) && /ne pose une question que si Mokal en a besoin/.test(instr8), instr8.slice(0, 1800));
  // V2: a waiting response begun after the call is cut when the result arrives.
  scripted.replies = ['say "Vidéo lancée."\ndone\n'];
  youSay(fs8, 'lance la vidéo');
  const n2 = fs8.received.length;
  call(fs8, 'v2', 'mokal_task', { request: 'lance la vidéo' });
  fs8.send({ type: 'response.created', response: { id: 'resp_wait2' } });
  await waitFor(() => outputs(fs8).find((x) => x.call === 'v2'), 8000);
  await sleep(400);
  const after2 = fs8.received.slice(n2).map((m) => m.type === 'conversation.item.create' ? `item:${m.msg.item?.type}` : m.type).filter((x) => x !== 'input_audio_buffer.append');
  const iC = after2.indexOf('response.cancel'); const iO = after2.indexOf('item:function_call_output'); const iR = after2.indexOf('response.create');
  check('V2. Fish : la phrase d\'attente est coupée à l\'arrivée du résultat (cancel, résultat, create sans attendre response.done)',
    iC >= 0 && iO > iC && iR > iO, after2);
  check('V7. Fish : la coupure d\'une phrase d\'attente est notée au journal', /phrase d'attente coupée/.test((await journal()) ?? ''), ((await journal()) ?? '').slice(-600));
  fs8.send({ type: 'response.done', response: { id: 'resp_wait2', status: 'cancelled' } });
  fs8.send({ type: 'response.created', response: { id: 'resp_after2' } });
  fs8.send({ type: 'response.done', response: { id: 'resp_after2', status: 'completed' } });
  await sleep(300);
  // V8 (Dec 22 2026, code review): the person speaks while the task runs and the voice answers
  // them: that answer is not a waiting sentence, the result waits for its end.
  scripted.replies = ['say "Vidéo relancée."\ndone\n'];
  youSay(fs8, 'relance la vidéo');
  const n8 = fs8.received.length;
  call(fs8, 'v8', 'mokal_task', { request: 'relance la vidéo' });
  youSay(fs8, 'tu fais quoi ?');
  fs8.send({ type: 'response.created', response: { id: 'resp_v8' } });
  await waitFor(() => outputs(fs8).find((x) => x.call === 'v8'), 8000);
  await sleep(400);
  const mid8 = fs8.received.slice(n8).map((m) => m.type);
  fs8.send({ type: 'response.done', response: { id: 'resp_v8', status: 'completed' } });
  const create8 = await waitFor(() => fs8.received.slice(n8).find((m) => m.type === 'response.create'), 3000);
  check('V8. Fish : la réponse à une question posée pendant la tâche n\'est pas coupée ; le résultat vient après',
    !mid8.includes('response.cancel') && !mid8.includes('response.create') && !!create8, mid8.filter((x) => x !== 'input_audio_buffer.append'));
  fs8.send({ type: 'response.created', response: { id: 'resp_after8' } });
  fs8.send({ type: 'response.done', response: { id: 'resp_after8', status: 'completed' } });
  // V9: a sentence Mokal kept back is a note for the brain, not a refusal to tell the person.
  await T(`await chrome.scripting.executeScript({ target: { tabId: ${A.id} }, func: () => { const p = document.createElement('p'); p.id = 'v9'; p.textContent = 'Fichier walnut-748e.docx, 719.3 MB'; document.body.prepend(p); } }); return true;`);
  scripted.replies = ['say "Le fichier walnut-748e.docx pèse 719.8 MB."\n', 'say "Le fichier walnut-748e.docx pèse 719.3 MB."\ndone\n'];
  youSay(fs8, 'quel poids ?');
  call(fs8, 'v9', 'mokal_task', { request: 'quel est le poids du fichier ?' });
  const o9 = (await waitFor(() => outputs(fs8).find((x) => x.call === 'v9'), 8000))?.out;
  const kept9 = await T("return (t.tasks.getState().task?.steps ?? []).some((x) => x.result?.code === 'say_doubtful');");
  check('V9. Phrase retenue : absente du résultat donné à la voix', kept9 && /719\.3/.test(J(o9)) && !/719\.8/.test(J(o9)), { kept9, o9 });
  await T(`await chrome.scripting.executeScript({ target: { tabId: ${A.id} }, func: () => document.getElementById('v9')?.remove() }); return true;`);
  fs8.send({ type: 'response.created', response: { id: 'resp_after9' } });
  fs8.send({ type: 'response.done', response: { id: 'resp_after9', status: 'completed' } });
  await sleep(300);
  // V3: the response that carried the call is never cut.
  scripted.replies = ['say "Page défilée."\ndone\n'];
  youSay(fs8, 'fais défiler');
  const n3 = fs8.received.length;
  fs8.send({ type: 'response.created', response: { id: 'resp_v3' } });
  call(fs8, 'v3', 'mokal_task', { request: 'fais défiler' });
  await waitFor(() => outputs(fs8).find((x) => x.call === 'v3'), 8000);
  await sleep(400);
  const mid3 = fs8.received.slice(n3).map((m) => m.type);
  fs8.send({ type: 'response.done', response: { id: 'resp_v3', status: 'completed' } });
  const create3 = await waitFor(() => fs8.received.slice(n3).find((m) => m.type === 'response.create'), 3000);
  check('V3. Fish : la réponse qui portait l\'appel n\'est jamais coupée ; la suite attend son response.done',
    !mid3.includes('response.cancel') && !mid3.includes('response.create') && !!create3, mid3.filter((x) => x !== 'input_audio_buffer.append'));
  // V4: the person answers the voice's own question after a tool call.
  voiceSays(fs8, 'Page défilée. Vous voyez la suite ?');
  await sleep(200);
  const j4before = (((await journal()) ?? '').match(/réponse sans appel à Mokal/g) ?? []).length;
  youSay(fs8, 'Oui.');
  voiceSays(fs8, 'Parfait.');
  await sleep(1300);
  const l4 = await L();
  youSay(fs8, null); // closes the turn
  await sleep(200);
  const j4after = (((await journal()) ?? '').match(/réponse sans appel à Mokal/g) ?? []).length;
  check('V4. Réponse à la question de la voix après un outil : ni ligne « sans appel », ni message au panneau',
    j4after === j4before && !l4.noAction, { j4before, j4after, noAction: l4.noAction });
  // V5: after a question with no tool, a request answered without a tool is still flagged.
  voiceSays(fs8, 'Comment puis-je vous aider ?');
  youSay(fs8, 'fais défiler la page');
  voiceSays(fs8, 'Bien sûr.');
  const l5 = await waitFor(async () => { const l = await L(); return l.noAction && l; }, 4000);
  check('V5. Après une question sans outil, une demande sans outil est toujours signalée', !!l5, await L());
  youSay(fs8, null);
  await sleep(200);

  // J13, J14: end of speech, then the first sound of the voice. 0.1 s of a quiet tone per piece.
  const tone = Buffer.alloc(4800);
  for (let i = 0; i < 2400; i++) tone.writeInt16LE(Math.round(2000 * Math.sin(2 * Math.PI * 330 * i / 24000)), i * 2);
  const sound = (item) => fs8.send({ type: 'response.output_audio.delta', item_id: item, response_id: 'rs', output_index: 0, content_index: 0, delta: tone.toString('base64') });
  const marks = async () => (((await journal()) ?? '').split('\n').filter((x) => /fin de votre phrase|premier son de la voix|résultat mokal_read/.test(x)).map((x) => (/fin de votre/.test(x) ? 'fin' : /premier son/.test(x) ? 'son' : 'résultat')));
  const m0 = (await marks()).length;
  youSay(fs8, null);
  fs8.send({ type: 'input_audio_buffer.speech_stopped', audio_end_ms: 900, item_id: 'in13' });
  await sleep(150);
  sound('o13'); sound('o13');
  await sleep(500); // the sound ends, then a late piece of the same sentence
  sound('o13');
  await sleep(500);
  const m13 = (await marks()).slice(m0);
  check('J13. Fish : fin de la phrase de la personne, puis premier son de la voix, une seule fois', J(m13) === J(['fin', 'son']), m13);
  call(fs8, 'v14', 'mokal_read', {});
  await waitFor(() => outputs(fs8).find((x) => x.call === 'v14'), 6000);
  sound('o14');
  await sleep(500);
  const m14 = (await marks()).slice(m0);
  check('J14. Fish : le premier son après un résultat a sa ligne', J(m14) === J(['fin', 'son', 'résultat', 'son']), m14);
  youSay(fs8, null);
  await sleep(200);

  // J10: bounds (in its own session, so the flood does not push J1's lines out).
  youSay(fs8, 'x'.repeat(2600));
  for (let i = 0; i < 330; i++) voiceSays(fs8, `ligne ${i}`);
  await sleep(2500);
  jt = (await journal()) ?? '';
  const nLines = jt.split('\n').filter((x) => /^\s+\+\d/.test(x)).length;
  check('J10. Bornes : texte coupé à 2000 caractères, nombre de lignes plafonné, et il le dit',
    !jt.includes('x'.repeat(2001)) && nLines > 0 && nLines <= 300 && /lignes plus anciennes retirées/.test(jt), { nLines, len: jt.length, head: jt.slice(0, 400) });

  await stop();
  await waitFor(() => fs8?.closed, 4000);

  // ---------------------------------------------------------------- OpenAI Realtime
  await T(`await t.settings.setSettings({ live: { provider: 'openai', baseUrl: ${J(server.url('/openai/v1'))}, model: 'gpt-realtime-test', voice: 'marin' } });
    await t.saveUseKey('live', ${J(LIVE_KEY)}); return true;`);
  await consentLive();
  r = await start();
  const os = await waitFor(() => rt.current?.received && rt.current, 8000);
  const updO = await waitFor(async () => os && sent(os, 'session.update')[0], 5000);
  await waitFor(async () => (await L()).status === 'connecte', 5000);
  const instrO = updO?.msg.session.instructions ?? '';
  const taskDescO = updO?.msg.session.tools?.find((x) => x.name === 'mokal_task')?.description ?? '';
  check('I1. OpenAI : la nouvelle phrase est dans la consigne et dans la description de mokal_task',
    /aucun moyen d'agir sur la page sans mokal_task/.test(instrO) && /^Seul moyen d'agir sur la page/.test(taskDescO), { r, instrO: instrO.slice(0, 600), taskDescO });
  scripted.replies = ['say "Fait."\ndone\n'];
  youSay(os, null);
  voiceSays(os, 'Je lance la tâche.');
  call(os, 'o1', 'mokal_task', { request: 'mets en pause' });
  await waitFor(() => outputs(os).find((x) => x.call === 'o1'), 8000);
  await sleep(500);
  await stop();
  jt = (await journal()) ?? '';
  check('J1. OpenAI : connexion, voix, outil avec sa demande, réponse de Mokal, fin avec son code',
    /connecté/.test(jt) && /voix : « Je lance la tâche\. »/.test(jt) && /outil mokal_task : « mets en pause »/.test(jt) && /résultat mokal_task : done/.test(jt) && /fin : live_stopped/.test(jt), jt);
  check('J9. OpenAI : la transcription de la personne est dite « non fournie par ce service »', /non fournie par ce service/.test(jt), jt);
  check('J2b. OpenAI : ni clé ni jeton dans la copie', !jt.includes(LIVE_KEY) && !(await stored()).includes(LIVE_KEY), null);

  // ---------------------------------------------------------------- Gemini (WebRTC)
  const helper = await tab(b, server.url('/pages/nav-b.html'));
  const H = await b.attach(helper.targetId);
  await H.evaluate(`window.got = []; window.pcs = [];
    window.answer = async (sdp) => {
      const pc = new RTCPeerConnection();
      window.pcs.push(pc);
      pc.ondatachannel = (e) => { window.dc = e.channel; e.channel.onmessage = (m) => { try { window.got.push(JSON.parse(typeof m.data === 'string' ? m.data : new TextDecoder().decode(m.data))); } catch {} }; };
      await pc.setRemoteDescription({ type: 'offer', sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await new Promise((r) => { if (pc.iceGatheringState === 'complete') r(); pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && r(); setTimeout(r, 2000); });
      return pc.localDescription.sdp;
    };
    window.sendEv = (o) => { window.dc?.send(JSON.stringify(o)); return !!window.dc && window.dc.readyState === 'open'; };
    true`);
  gem.answer = (sdp) => H.evaluate(`window.answer(${J(sdp)})`);
  await b.send('Target.activateTarget', { targetId: page.targetId });
  await T(`await t.settings.setSettings({ live: { provider: 'gemini', gemini: { baseUrl: ${J(server.url('/gemini/v1beta'))}, model: 'gemini-live-duplex-1', voice: 'Fola', thinking: 'low', vision: true, search: true } } });
    await t.keys.saveKey('gemini', ${J(GEMINI_KEY)}); return true;`);
  await consentLive();
  const nCreated = gem.requests.filter((x) => x.method === 'POST' && x.path === '/gemini/v1beta/interactions').length;
  await start();
  const created = await waitFor(() => gem.requests.filter((x) => x.method === 'POST' && x.path === '/gemini/v1beta/interactions')[nCreated], 6000);
  const instrG = String(created?.body?.system_instruction ?? '');
  const taskDescG = (created?.body?.tools ?? []).find((x) => x.name === 'mokal_task')?.description ?? '';
  check('I1. Gemini : la nouvelle phrase est dans la consigne et dans la description de mokal_task',
    /aucun moyen d'agir sur la page sans mokal_task/.test(instrG) && /^Seul moyen d'agir sur la page/.test(taskDescG), { instrG: instrG.slice(0, 600), taskDescG });
  check('V1b. Gemini : transmettre tout de suite même une demande floue, sans lire la page, et donner le résultat aussitôt',
    /transmets-la tout de suite à mokal_task avec les mots entendus/.test(instrG) && /Ne lis jamais la page avant de transmettre une action/.test(instrG)
      && /Dès qu'un résultat arrive, donne-le aussitôt/.test(instrG), instrG.slice(0, 1600));
  check('V6b. Gemini : résultat en une phrase courte, puis silence, question seulement si Mokal en a besoin',
    /donne le résultat en une phrase courte, puis tais-toi/.test(instrG) && /ne pose une question que si Mokal en a besoin/.test(instrG), instrG.slice(0, 1800));
  check('I2a. Gemini, vue allumée : la consigne ne dit plus « Tu ne vois pas la page » et dit qu\'il reçoit des images sans pouvoir agir',
    !/Tu ne vois pas la page/.test(instrG) && /Tu reçois des images de la page/.test(instrG), instrG.slice(0, 900));
  await waitFor(() => gem.offers.length > 0, 8000);
  await waitFor(() => H.evaluate("window.dc?.readyState === 'open'"), 8000);
  await H.evaluate("window.sendEv({ event_type: 'interaction.connected' })");
  await waitFor(async () => (await L()).status === 'connecte', 6000);
  const gSay = (id, source, text) => H.evaluate(`window.sendEv({ event_type: 'output.transcript.start', transcript_id: ${J(id)}, source: ${J(source)} });
    window.sendEv({ event_type: 'output.transcript.delta', transcript_id: ${J(id)}, source: ${J(source)}, text: ${J(text)} });
    window.sendEv({ event_type: 'output.transcript.stop', transcript_id: ${J(id)}, source: ${J(source)} }); true`);
  await gSay('u1', 'user', 'lis la page');
  await gSay('m1', 'model', 'Je lis la page.');
  await H.evaluate("window.sendEv({ event_type: 'function_call', call_id: 'g1', name: 'mokal_read', arguments: {} })");
  await waitFor(() => H.evaluate("window.got.find((x) => x.event_type === 'function_result' && x.call_id === 'g1') ?? null"), 8000);
  await H.evaluate("window.sendEv({ event_type: 'output.mystery', payload: 'CONTENU-SECRET-XYZ' }); window.sendEv({ event_type: 'output.mystery', payload: 'CONTENU-SECRET-XYZ' }); true");
  // J11: the service's state, twice the same then another one.
  await H.evaluate(`window.sendEv({ event_type: 'interaction.status_update', status: 'requires_action', usage: { total_audio_seconds: 3 } });
    window.sendEv({ event_type: 'interaction.status_update', status: 'requires_action', usage: { total_audio_seconds: 4 } });
    window.sendEv({ event_type: 'interaction.status_update', status: 'in_progress' }); true`);
  // J12: two structures of one unknown event, with values that must not show.
  await H.evaluate(`window.sendEv({ event_type: 'output.weird', type: 'function_call', name: 'mokal_task', arguments: { request: 'SECRET-ARG' }, text: 'SECRET-TEXT', nested: { a: 1, b: { c: 'SECRET-DEEP' } } });
    window.sendEv({ event_type: 'output.weird', type: 'function_call', name: 'mokal_task', arguments: { request: 'SECRET-ARG-2' }, text: 'SECRET-TEXT-2', nested: { a: 2, b: { c: 'SECRET-DEEP-2' } } });
    window.sendEv({ event_type: 'output.weird', type: 'pas un id !', other: true }); true`);
  for (let i = 0; i < 15; i++) await H.evaluate(`window.sendEv({ event_type: 'output.flood', k${i}: 1 }); true`);
  await sleep(800);
  await stop();
  jt = (await journal()) ?? '';
  const storeG = await stored();
  check('J1. Gemini : connexion, paroles, voix, outil, réponse de Mokal, fin avec son code',
    /connecté/.test(jt) && /vous : « lis la page »/.test(jt) && /voix : « Je lis la page\. »/.test(jt) && /outil mokal_read/.test(jt) && /résultat mokal_read/.test(jt) && /fin : live_stopped/.test(jt), jt);
  check('J6. Gemini : un event_type inconnu est noté et compté, jamais son contenu',
    /output\.mystery ×2/.test(jt) && !jt.includes('CONTENU-SECRET-XYZ') && !storeG.includes('CONTENU-SECRET-XYZ'), jt.slice(-500));
  check('J11. Gemini : l\'état du service est noté à chaque changement, une fois',
    (jt.match(/état du service : requires_action/g) ?? []).length === 1 && /état du service : in_progress/.test(jt), jt.split('\n').filter((x) => /état|status|forme de interaction/.test(x)));
  const shapes = jt.split('\n').filter((x) => /forme de /.test(x));
  check('J12. Gemini : structure d\'un événement inconnu notée sans ses valeurs, une ligne par structure, 12 au plus',
    shapes.some((x) => /forme de output\.weird : .*arguments:\{request:string\}.*name=mokal_task.*nested:\{a:number, b:object\}.*text:string.*type=function_call/.test(x))
      && shapes.some((x) => /forme de output\.weird : .*other:boolean.*type=\?/.test(x))
      && shapes.filter((x) => /output\.weird/.test(x)).length === 2 && shapes.length <= 12
      && !/SECRET-|pas un id/.test(jt) && !/SECRET-/.test(storeG), shapes);
  const gTok = String([...gem.tokens].at(-1) ?? '').split('/').pop() || null;
  const gId = 'int_test'; // the fake service's interaction id
  check('J2c. Gemini : ni clé, ni jeton, ni identifiant d\'interaction, ni image dans la copie ni dans storage.session',
    !jt.includes(GEMINI_KEY) && !storeG.includes(GEMINI_KEY) && (!gTok || (!jt.includes(gTok) && !storeG.includes(gTok))) && (!gId || !jt.includes(gId)) && !hasBlob(jt) && !hasBlob(storeG),
    { gTok: gTok && String(gTok).slice(0, 8), gId });

  await T('await t.settings.setSettings({ live: { gemini: { vision: false } } }); return true;');
  await consentLive();
  const nCreated2 = gem.requests.filter((x) => x.method === 'POST' && x.path === '/gemini/v1beta/interactions').length;
  await start();
  const created2 = await waitFor(() => gem.requests.filter((x) => x.method === 'POST' && x.path === '/gemini/v1beta/interactions')[nCreated2], 6000);
  const instrG2 = String(created2?.body?.system_instruction ?? '');
  check('I2b. Gemini, vue éteinte : la consigne dit qu\'il ne voit pas la page', /Tu ne vois pas la page/.test(instrG2) && !/Tu reçois des images de la page/.test(instrG2), instrG2.slice(0, 600));
  await stop();
} finally {
  await teardown(ctx);
}
save('live-journal', { resultats: results });
const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
process.exitCode = failed ? 1 : 0;
