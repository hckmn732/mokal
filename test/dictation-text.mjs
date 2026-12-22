// Dec 22 2026: the text appears in the request box while you dictate.
//   node test/dictation-text.mjs
// Dedicated profile, local pages, Chrome fake microphone fed with a file made here (modulated
// sounds, no real voice), fake local transcription (one text per piece), simulated Chrome
// recognition. No real microphone, no real key, nothing sent outside the local loop.
//
// Frozen scenarios (written before the code):
//  D1. Held microphone: after a first pause the piece heard is in the box, before the release; the
//      second piece is added behind it. No task, nothing sent to the brain before the release,
//      even with "think ahead" on.
//  D2. Release: one task with the whole text, and the box is empty again.
//  D3. Shortcut (open microphone): the text is in the box before the take ends; the pieces are not
//      sent a second time as a whole; the task leaves by itself.
//  D4. The box already holds typed text: it is not touched, the dictated text shows on the line
//      under it; the task holds the dictated text only.
//  D5. Stop during the dictation: the box is empty again, no task, and a piece that comes back
//      late is not written.
//  D6. You correct the text while speaking: the microphone closes, your corrected text stays,
//      no task starts.
//  D7. Enter while speaking: the take ends and leaves once (one task, not two).
//  D8. One piece fails: the whole audio is sent instead, the request is complete.
//  D9. The service fails after a first piece: no task, and the text already heard can be put back.
// D10. Chrome recognition: the words not final yet show, then the final ones replace them; the
//      request holds the final text.
// D11. Chrome recognition: last words never made final: what you saw is what is sent.
// D12. A take of another window writes nothing in this panel.
// D14. (added after the first run) Chrome recognized words our own level reading missed: they are
//      sent, never "nothing heard" with your words on screen.
// Corrected after the first run: D4 dictated an instant voice command, which starts no task.
// D13. Floating bar: the text shows in the bar while speaking; the box is empty once the task runs.

import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, ROOT, extIdForPath } from './harness.mjs';
import { openDiscussion } from './discussion.mjs';
import { buildTestExtension } from './build.mjs';
import { TEST_KEYS, scripted } from './server.mjs';

const J = JSON.stringify;
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 900)}`}`); };
async function waitFor(fn, ms = 10000, every = 40) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(every); }
}

// 5 s loop: two "sentences" of 1 s separated by 0.9 s (a pause cuts a piece), then 2.1 s of silence.
function makeWav(file) {
  const rate = 16000; const n = rate * 5; const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / rate; let s = 0;
    if (t < 1 || (t >= 1.9 && t < 2.9)) {
      for (let h = 1; h <= 6; h++) s += Math.sin(2 * Math.PI * 150 * h * t) / h;
      s *= 0.25 * (0.5 + 0.5 * Math.sin(2 * Math.PI * 4 * t));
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

const dir = buildTestExtension({ name: 'dictation-text' });
const wav = join(dir, '..', 'dictation-text-micro.wav');
makeWav(wav);
const ctx = await setup({ name: 'dictation-text', probe: dir,
  extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`, `--use-file-for-fake-audio-capture=${wav}`, '--use-fake-ui-for-media-stream'] });
const { b, server } = ctx;
const { stt } = server;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' }, anticipate: { thinkAhead: true },
      voice: { stt: 'openai', baseUrl: ${J(server.url('/openai/v1'))}, model: 'whisper-test', lang: 'fr', reply: 'jamais' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings()); await t.settings.giveConsent(rec.origin, rec.whatId);
    await t.saveUseKey('stt', 'sk-test-SENTINELLE-STT-22d000000000');
    const vr = t.settings.voiceRecipient(await t.settings.getSettings()); await t.settings.giveConsent(vr.origin, vr.whatId, 'voix');
    await t.useDrive(); t.watchVoice(); return true;`);

  const pageT = await tab(b, server.url('/pages/nav-a.html'));
  await sleep(800);
  const { windowId, id: tabId } = await T("return t.tabByUrl('nav-a.html');");
  const { app, A } = await openDiscussion(b, ctx.id, windowId, pageT.targetId, { focus: true });
  // Every value the box takes, and the line under it.
  await A("window.__box = []; let last = null; setInterval(() => { const v = $('request').value; if (v !== last) { last = v; window.__box.push(v); } }, 15); return true;");
  const shot = async (name) => {
    const r = await app.send('Page.captureScreenshot', { format: 'png' }).catch(() => null);
    mkdirSync(join(ROOT, 'test', 'out'), { recursive: true });
    if (r?.data) writeFileSync(join(ROOT, 'test', 'out', `${name}.png`), Buffer.from(r.data, 'base64'));
  };
  const box = () => A("return $('request').value;");
  const seen = () => A('return window.__box;');
  const line = () => A("return $('voice-line').hidden ? '' : $('voice-msg').textContent;");
  const voice = () => T('return t.voice.getVoiceState();');
  const tasks = () => T('const s = t.tasks.getState(); return [s.task, ...s.history].filter(Boolean).map((x) => ({ id: x.id, request: x.request, status: x.status }));');
  const count = async (request) => new Set((await tasks()).filter((x) => x.request === request).map((x) => x.id)).size;
  const ended = (request) => waitFor(async () => (await tasks()).some((x) => x.request === request && !['en_cours', 'en_pause'].includes(x.status)), 15000);
  const idle = async () => { await waitFor(async () => { const v = await voice(); return !v.takeId && v.status === 'eteint'; }, 15000); await sleep(150); };
  const start = (geste, win = windowId) => T(`return t.voice.startTake({ windowId: ${win}, geste: ${J(geste)} });`);
  const stop = (cancel = false) => T(`return t.voice.stopTake({ cancel: ${cancel} });`);
  const clear = async (texts) => { await idle(); stt.texts = [...texts]; stt.delayMs = 0; stt.status = 200; await A("$('request').value = ''; window.__box.length = 0; return true;"); };
  const stats = () => T('return { ...t.voice.segmentStats };');
  scripted.replies = [];
  const reply = () => { scripted.replies = Array(6).fill('say "fait"\ndone\n'); };

  // D1, D2.
  reply();
  await clear(['ouvre la page', 'des commandes', 'maintenant', 'et vite', 'merci']);
  const m1 = scripted.requests.length;
  await start('maintien');
  const first = await waitFor(async () => (await box()) === 'ouvre la page', 9000);
  const second = await waitFor(async () => (await box()).startsWith('ouvre la page des commandes'), 9000);
  await shot('dictation-text-1');
  await sleep(1200); // longer than the pause after which "think ahead" would prepare a turn
  const quiet = scripted.requests.length === m1 && (await tasks()).length === 0;
  const still = (await voice()).status;
  check('D1. Micro maintenu : chaque morceau s\'écrit dans la zone avant de relâcher, rien ne part', first && second && quiet && still === 'ecoute', { first, second, quiet, still, seen: await seen(), v: await voice() });
  await stop();
  const x2 = await waitFor(async () => (await tasks()).find((x) => x.request.startsWith('ouvre la page des commandes')), 9000);
  const empty2 = await waitFor(async () => (await box()) === '', 4000);
  check('D2. Relâcher : une seule tâche, avec tout le texte, et la zone est vide', x2 && empty2 && (await count(x2.request)) === 1 && (await tasks()).length === 1, { x2, box: await box(), tasks: await tasks() });
  await ended(x2?.request);

  // D3. Open microphone (shortcut).
  reply();
  await clear([]);
  stt.text = 'lis';
  const n3 = stt.requests.length; const s3 = await stats();
  await T('t.voiceLog.length = 0; return true;');
  await start('bascule');
  const early = await waitFor(async () => (await box()).startsWith('lis') && (await voice()).status === 'ecoute', 9000, 20);
  const x3 = await waitFor(async () => (await tasks()).find((x) => /^lis( lis)*$/.test(x.request)), 9000);
  const s3b = await stats();
  const pieces = s3b.sent - s3.sent;
  check('D3. Raccourci : texte affiché pendant l\'écoute, aucun envoi en double, la tâche part seule', early && x3 && pieces >= 1 && stt.requests.length - n3 === pieces && s3b.joined === s3.joined + 1 && (await waitFor(async () => (await box()) === '', 4000)),
    { early, x3, pieces, envois: stt.requests.length - n3, s3, s3b, seen: await seen() });
  await ended(x3?.request);

  // D4. Typed text in the box.
  reply();
  await clear(['résume cet article']);
  stt.text = 'encore';
  await A("$('request').value = 'mon brouillon'; return true;");
  await start('maintien');
  const line4 = await waitFor(async () => /résume cet article/.test(await line()) && line(), 9000);
  const kept4 = await box();
  await shot('dictation-text-4');
  await stop();
  const x4 = await waitFor(async () => (await tasks()).find((x) => x.request.startsWith('résume cet article')), 9000);
  check('D4. Zone déjà remplie : ton texte reste, la dictée s\'affiche dessous, seule la dictée part', line4 && kept4 === 'mon brouillon' && (await box()) === 'mon brouillon' && x4 && !/brouillon/.test(x4.request), { line4, kept4, x4, box: await box() });
  await ended(x4?.request);

  // D5. Stop, and a late piece.
  await clear(['premier morceau', 'morceau tardif', 'morceau tardif']);
  const before5 = (await tasks()).length;
  await start('maintien');
  const on5 = await waitFor(async () => (await box()) === 'premier morceau', 9000);
  stt.delayMs = 1500;
  const n5 = stt.requests.length;
  await waitFor(async () => stt.requests.length > n5, 9000, 20); // the second piece is on its way
  await T("await t.command('stop'); return true;");
  const empty5 = await waitFor(async () => (await box()) === '', 2000);
  await sleep(2200);
  check('D5. Stop : la zone redevient vide, rien ne part, le morceau en retard n\'est pas écrit', on5 && empty5 && (await box()) === '' && !(await seen()).some((x) => /tardif/.test(x)) && (await tasks()).length === before5 && !(await voice()).partial, { on5, empty5, seen: await seen(), n: [before5, (await tasks()).length] });

  // D6. Correction while speaking (real keyboard).
  await clear(['achète du pin']);
  stt.text = 'suite';
  const before6 = (await tasks()).length;
  await start('maintien');
  const on6 = await waitFor(async () => (await box()) === 'achète du pin', 9000);
  await A("const r = $('request'); r.focus(); r.setSelectionRange(r.value.length - 1, r.value.length); return true;");
  await app.send('Input.insertText', { text: 'n complet' });
  const closed6 = await waitFor(async () => !(await voice()).takeId, 2000);
  await sleep(1800);
  check('D6. Corriger pendant la dictée : le micro se ferme, ton texte corrigé reste, rien ne part', on6 && closed6 && (await box()) === 'achète du pin complet' && (await tasks()).length === before6, { on6, closed6, box: await box(), v: await voice(), n: [before6, (await tasks()).length] });

  // D7. Enter while speaking.
  reply();
  await clear(['cherche les horaires']);
  stt.text = '';
  await start('maintien');
  const on7 = await waitFor(async () => (await box()) === 'cherche les horaires', 9000);
  await A("$('request').focus(); return true;");
  await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  const x7 = await ended('cherche les horaires');
  await sleep(1200);
  check('D7. Entrée pendant la dictée : la prise se termine et part une seule fois', on7 && x7 && (await count('cherche les horaires')) === 1 && (await box()) === '' && !(await voice()).takeId, { on7, x7, tasks: await tasks(), box: await box() });

  // D8. A piece refused, then the service is back.
  reply();
  await clear([]);
  stt.text = 'texte complet';
  stt.status = 500;
  const n8 = stt.requests.length; const s8 = await stats();
  await start('maintien');
  await waitFor(async () => stt.requests.length > n8, 9000, 20);
  await sleep(150);
  stt.status = 200;
  await stop();
  const x8 = await ended('texte complet');
  check('D8. Un morceau échoue : tout l\'enregistrement est renvoyé, la demande est complète', x8 && (await stats()).fallback === s8.fallback + 1, { x8, s8, apres: await stats(), tasks: await tasks() });

  // D9. The service stops answering after a first piece.
  await clear(['garde ce début']);
  stt.text = 'suite';
  const before9 = (await tasks()).length;
  await start('maintien');
  const on9 = await waitFor(async () => (await box()) === 'garde ce début', 9000);
  stt.status = 500;
  const n9 = stt.requests.length;
  await waitFor(async () => stt.requests.length > n9, 9000, 20);
  await stop();
  const back9 = await waitFor(() => A("return !$('pending-use').hidden;"), 9000);
  await A("$('pending-use').click(); return true;");
  const val9 = await waitFor(box, 3000);
  check('D9. Service en panne en route : rien ne part, le début entendu peut être repris', on9 && back9 && val9 === 'garde ce début' && (await tasks()).length === before9, { on9, back9, val9, v: await voice() });

  // D10, D11. Chrome recognition, simulated in the offscreen document.
  await clear([]);
  await T(`await t.settings.setSettings({ voice: { stt: 'navigateur' } });
    const vr = t.settings.voiceRecipient(await t.settings.getSettings()); await t.settings.giveConsent(vr.origin, vr.whatId, 'voix'); return true;`);
  const off = await b.attach((await b.waitTarget((x) => x.url.endsWith('/offscreen/offscreen.html'))).targetId);
  await off.evaluate(`globalThis.SpeechRecognition = class { start() { globalThis.__sr = this; this.all = []; } stop() { this.onend?.(); }
    say(from, items) { this.all.length = from; for (const [transcript, isFinal] of items) this.all.push(Object.assign([{ transcript }], { isFinal })); this.onresult?.({ resultIndex: from, results: this.all }); } }; true`);
  const say = (from, items) => off.evaluate(`globalThis.__sr.say(${from}, ${J(items)}); true`);
  const heard = () => waitFor(async () => (await voice()).heardSpeech, 9000);
  reply();
  await start('maintien');
  await waitFor(() => off.evaluate('!!globalThis.__sr'), 4000);
  await heard();
  await say(0, [['mon tre', false]]);
  const a10 = await waitFor(async () => (await box()) === 'mon tre', 3000);
  await say(0, [['montre le panier', true]]);
  const b10 = await waitFor(async () => (await box()) === 'montre le panier', 3000);
  await say(1, [['du site', false]]);
  const c10 = await waitFor(async () => (await box()) === 'montre le panier du site', 3000);
  await say(1, [['du client', true]]);
  await stop();
  const x10 = await ended('montre le panier du client');
  check('D10. Reconnaissance de Chrome : mots provisoires affichés puis corrigés, la demande porte le texte final', a10 && b10 && c10 && x10 && (await waitFor(async () => (await box()) === '', 3000)), { a10, b10, c10, x10, seen: await seen(), tasks: await tasks() });

  reply();
  await clear([]);
  await off.evaluate('globalThis.__sr = null; true');
  await start('maintien');
  await waitFor(() => off.evaluate('!!globalThis.__sr'), 4000);
  await heard();
  await say(0, [['ferme', true], ['la fenêtre', false]]);
  await waitFor(async () => (await box()) === 'ferme la fenêtre', 3000);
  await stop();
  check('D11. Derniers mots jamais confirmés : ce que tu as vu est ce qui part', await ended('ferme la fenêtre'), { tasks: await tasks(), v: await voice() });

  // D14. Words recognized before our level reading heard 0.2 s of speech.
  reply();
  await clear([]);
  await off.evaluate('globalThis.__sr = null; true');
  await start('maintien');
  await waitFor(() => off.evaluate('!!globalThis.__sr'), 4000, 10);
  await say(0, [['voix basse', true]]);
  await stop();
  check('D14. Voix trop basse pour notre vumètre mais reconnue par Chrome : la demande part', await ended('voix basse'), { tasks: await tasks(), v: await voice() });

  // D12. A take of another window.
  await clear([]);
  await off.evaluate('globalThis.__sr = null; true');
  await start('maintien', windowId + 1000);
  await waitFor(() => off.evaluate('!!globalThis.__sr'), 4000);
  await say(0, [['autre fenêtre', false]]);
  const there = await waitFor(async () => (await voice()).partial === 'autre fenêtre', 3000);
  await sleep(300);
  check('D12. Dictée d\'une autre fenêtre : rien n\'est écrit ici', there && (await box()) === '' && !/autre fenêtre/.test(await line()), { there, box: await box(), line: await line() });
  await stop(true);
  await idle();

  // D13. Floating bar (panel closed).
  await b.send('Target.closeTarget', { targetId: (await b.waitTarget((x) => x.url.endsWith('/app/app.html'))).targetId });
  await sleep(500);
  await b.send('Target.activateTarget', { targetId: pageT.targetId });
  await T(`await t.command('bar', await chrome.tabs.get(${tabId})); return true;`);
  const barI = await b.waitTarget((x) => x.url.includes('/bar/bar.html') && x.url.includes('part=bar'), 8000).catch(() => null);
  const bar = barI && await b.attach(barI.targetId);
  const q = () => bar.evaluate("document.getElementById('q').value");
  await waitFor(() => bar.evaluate("!document.getElementById('ask').hidden"), 4000);
  reply();
  await off.evaluate('globalThis.__sr = null; true');
  await bar.evaluate("document.getElementById('mic').click(); true");
  await waitFor(() => off.evaluate('!!globalThis.__sr'), 4000);
  await heard();
  await say(0, [['va au', false]]);
  const a13 = await waitFor(async () => (await q()) === 'va au', 3000);
  await say(0, [['va au menu', true]]);
  const b13 = await waitFor(async () => (await q()) === 'va au menu', 3000);
  const x13 = await ended('va au menu'); // the open microphone ends on the silence
  check('D13. Barre flottante : le texte s\'y écrit pendant la dictée, puis la barre est vide', a13 && b13 && x13 && (await waitFor(async () => (await q()) === '', 4000)), { a13, b13, x13, q: bar ? await q() : null, tasks: await tasks() });
} catch (e) {
  check('Déroulement de la suite', false, e.stack);
} finally {
  await teardown(ctx);
}
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length}`);
process.exitCode = ok === results.length ? 0 : 1;
