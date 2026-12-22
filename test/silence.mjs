// Dec 22 2026: "it keeps talking, even after I closed Mokal". Frozen scenario list, written
// before the code. Dedicated profile, fake microphone, fake Live service, no real key, speech
// at zero volume.
//  X1. Live running, its voice playing: the side panel is closed → session closed, sound stopped,
//      microphone released, within 2 s.
//  X2. The panel reloads (closed, open again at once): Live goes on.
//  X3. Live begun from the floating bar, no panel in that window: closing the panel of ANOTHER
//      window does not stop it.
//  X4. The worker has lost track of a Live session that still runs (it was put to sleep): the ×
//      of the pill stops it all the same.
//  X5. Spoken answers: the panel is closed while Mokal reads → silence at once, and nothing more is
//      said for that task; the next task speaks again.
//  X6. Stop (button of the panel) during a reading: silence at once, nothing said afterwards.
//  X7. Stop from the floating bar: the same.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, save, ROOT, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { openDiscussion } from './discussion.mjs';

const LIVE_KEY = 'sk-test-SENTINELLE-LIVE-0000000000';
const J = JSON.stringify;
const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond, detail });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 900)}`}`);
}
async function waitFor(fn, ms = 10000, every = 50) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(every);
  }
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
// Ten seconds of a quiet tone, as the service's voice.
const VOICE = Array.from({ length: 20 }, (_, k) => {
  const buf = Buffer.alloc(24000);
  for (let i = 0; i < 12000; i++) buf.writeInt16LE(Math.round(300 * Math.sin(2 * Math.PI * 330 * (k * 12000 + i) / 24000)), i * 2);
  return buf.toString('base64');
});

mkdirSync(join(ROOT, '.profile'), { recursive: true });
const wav = join(ROOT, '.profile', 'silence-factice.wav');
makeWav(wav);
const dir = buildTestExtension({ name: 'silence' });
const ctx = await setup({
  name: 'silence', probe: dir,
  extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`, `--use-file-for-fake-audio-capture=${wav}`, '--use-fake-ui-for-media-stream', '--mute-audio',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE 127.0.0.2, EXCLUDE 127.0.0.3'],
});
const { b, server } = ctx;
const { rt } = server;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' },
      live: { baseUrl: ${J(server.url('/openai/v1'))}, model: 'gpt-realtime-test', voice: 'marin', silenceStopS: 600, dailyCapUsd: 0 }, voice: { reply: 'toujours' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings()); await t.settings.giveConsent(rec.origin, rec.whatId);
    await t.useDrive();
    await t.saveUseKey('live', ${J(LIVE_KEY)});
    const lr = t.settings.liveRecipient(await t.settings.getSettings()); await t.settings.giveConsent(lr.origin, lr.whatId, 'live');
    // Any local voice will do (the test browser may have no French one).
    const any = (await t.tts.localVoices())[0]; if (any) await t.settings.setSettings({ voice: { voiceName: any.name } });
    globalThis.__said = []; globalThis.__stops = 0;
    const real = chrome.tts.speak.bind(chrome.tts); const stop = chrome.tts.stop.bind(chrome.tts);
    chrome.tts.speak = (text, o, cb) => { globalThis.__said.push(String(text)); return real(text, o, cb); };
    chrome.tts.stop = () => { globalThis.__stops++; return stop(); };
    return true;`);
  const page = await tab(b, server.url('/pages/nav-a.html'));
  await sleep(800);
  const A = await T("return t.tabByUrl('nav-a.html');");
  await b.send('Target.activateTarget', { targetId: page.targetId });
  const L = () => T('return t.live.getLiveState();');
  const offLive = () => T("return (await chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'live-status' }).catch(() => null))?.sessionId ?? null;");
  const talk = (s) => { s.send({ type: 'response.created', response: { id: 'r1' } }); for (const d of VOICE) s.send({ type: 'response.output_audio.delta', item_id: 'it1', response_id: 'r1', output_index: 0, content_index: 0, delta: d }); };
  const startLive = async () => {
    const before = rt.current;
    const r = await T(`return t.live.startLive({ windowId: ${A.windowId} });`);
    const s = await waitFor(() => (rt.current && rt.current !== before ? rt.current : null), 8000);
    await waitFor(async () => (await L()).status === 'connecte' || (await L()).listening, 6000);
    if (!s) console.log(`     Live non ouvert : ${J(r)}`);
    return s;
  };
  const endLive = async () => { await T("t.live.stopLive(); return true;"); await waitFor(async () => !(await offLive()), 3000); await sleep(400); };

  // X1.
  let panel = await openDiscussion(b, ctx.id, A.windowId, page.targetId, { focus: false });
  let s = await startLive();
  talk(s);
  const spoke = await waitFor(async () => (await L()).speaking, 4000);
  await b.send('Target.closeTarget', { targetId: panel.appT.targetId });
  const closed1 = await waitFor(() => s.closed, 2000);
  const off1 = await offLive();
  check('X1. Panneau fermé pendant que le Live parle : session fermée, son et micro coupés', !!spoke && !!closed1 && !off1 && !(await L()).sessionId, { spoke, closed1, off1, l: await L() });
  await endLive();

  // X2.
  panel = await openDiscussion(b, ctx.id, A.windowId, page.targetId, { focus: false });
  s = await startLive();
  await panel.app.evaluate('location.reload()').catch(() => {});
  await sleep(2500);
  check('X2. Panneau rechargé : le Live continue', !s.closed && !!(await offLive()), { closed: s.closed });
  await endLive();
  await b.send('Target.closeTarget', { targetId: panel.appT.targetId });
  await sleep(1500);

  // X3: another window's panel (its port's token, as in bar.mjs).
  s = await startLive();
  await T(`globalThis.__tok = {}; t.tasks.panelOpen(globalThis.__tok, ${A.windowId + 9999}); return true;`);
  await sleep(200);
  await T('t.tasks.panelClosed(globalThis.__tok); return true;');
  await sleep(2000);
  check('X3. Panneau d\'une autre fenêtre fermé : le Live lancé depuis la barre continue', !s.closed && !!(await offLive()), { closed: s.closed });
  await endLive();

  // X4: a session the worker does not know, held by the offscreen document.
  const n4 = rt.sessions.length;
  const tok = await T(`const r = await fetch(${J(server.url('/openai/v1/realtime/client_secrets'))}, { method: 'POST', headers: { authorization: 'Bearer ${LIVE_KEY}', 'content-type': 'application/json' }, body: JSON.stringify({ session: { type: 'realtime', model: 'gpt-realtime-test' } }) }); return (await r.json()).value;`);
  await T(`return await chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'live-start', sessionId: 'perdue', wsUrl: ${J(server.url('/openai/v1/realtime?model=gpt-realtime-test').replace(/^http/, 'ws'))}, token: ${J(tok)}, session: { type: 'realtime' }, silenceS: 600, uiLang: 'fr' });`);
  const s4 = await waitFor(() => (rt.sessions.length > n4 ? rt.sessions.at(-1) : null), 5000);
  const lost = await offLive();
  await T(`await chrome.scripting.executeScript({ target: { tabId: ${A.id} }, func: () => { chrome.runtime.sendMessage({ type: 'bar.close' }); } }); return true;`);
  const closed4 = await waitFor(() => s4?.closed, 2500);
  check('X4. Live oublié par le worker : la croix de la pastille l\'arrête quand même', lost === 'perdue' && !(await L()).sessionId && !!closed4 && !(await offLive()), { lost, closed4, tok: !!tok });
  await T("await chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'live-stop' }).catch(() => null); return true;");
  await sleep(500);

  // X5 to X7: reading aloud.
  const task = () => T('return t.tasks.getState().task;');
  let k = 0;
  const run = async (replies) => { scripted.replies = [...replies]; const id = `x-${++k}`; await T(`return t.tasks.startTask(${J({ id, request: 'raconte', windowId: A.windowId, tabId: A.id })});`); return id; };
  const over = (id) => waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, 15000);
  const said = () => T('return globalThis.__said;');
  const reset = () => T('globalThis.__said = []; globalThis.__stops = 0; return true;');
  const stops = () => T('return globalThis.__stops;');
  const LONG = 'Voici une très longue réponse que la voix met du temps à lire, phrase après phrase, sans se presser.';
  const TALE = [`say "${LONG}"\nwait 2500\n`, 'say "Suite de la réponse."\ndone\n'];

  panel = await openDiscussion(b, ctx.id, A.windowId, page.targetId, { focus: false });
  await reset();
  let id = await run(TALE);
  await waitFor(async () => (await said()).length === 1, 6000);
  await b.send('Target.closeTarget', { targetId: panel.appT.targetId });
  const hushed = await waitFor(async () => (await stops()) > 0, 1500);
  let x = await over(id);
  await sleep(500);
  const said5 = await said();
  await reset();
  id = await run(['say "Bonjour."\ndone\n']);
  await over(id);
  const next5 = await waitFor(async () => (await said()).length === 1 && (await said()), 3000);
  check('X5. Panneau fermé pendant la lecture : silence, plus rien pour cette tâche ; la suivante parle', x?.status === 'terminee' && !!hushed && said5.length === 1 && !!next5, { hushed, said5, next5, status: x?.status });

  // X6.
  panel = await openDiscussion(b, ctx.id, A.windowId, page.targetId, { focus: false });
  await reset();
  id = await run(TALE);
  await waitFor(async () => (await said()).length === 1, 6000);
  const n6 = await stops();
  await panel.A("$('stop').click(); return true;");
  x = await over(id);
  await sleep(800);
  check('X6. Stop du panneau pendant la lecture : silence aussitôt, rien ensuite', x?.outcome?.via === 'bouton' && (await stops()) > n6 && J(await said()) === J([LONG]), { stops: await stops(), said: await said(), outcome: x?.outcome });
  await b.send('Target.closeTarget', { targetId: panel.appT.targetId });
  await sleep(1500);

  // X7: the bar's own Stop, from its frame.
  await T(`await chrome.scripting.executeScript({ target: { tabId: ${A.id}, frameIds: [0] }, func: () => globalThis.__mokalBar?.open() }); return true;`);
  await reset();
  id = await run(TALE);
  await waitFor(async () => (await said()).length === 1, 6000);
  const n7 = await stops();
  const frame = await b.waitTarget((f) => f.url.includes('/bar/bar.html') && f.url.includes('part=bar'), 5000).catch(() => null);
  if (frame) { const f = await b.attach(frame.targetId); await f.evaluate("(() => { const p = chrome.runtime.connect({ name: 'bar' }); p.postMessage({ cmd: 'stop', id: 'x7' }); return true; })()"); }
  x = await over(id);
  await sleep(800);
  check('X7. Stop de la barre flottante : silence aussitôt, rien ensuite', !!frame && x?.outcome?.via === 'barre' && (await stops()) > n7 && J(await said()) === J([LONG]), { frame: !!frame, stops: await stops(), said: await said(), outcome: x?.outcome });
} catch (e) {
  check('Suite « silence » menée au bout', false, String(e.stack ?? e).slice(0, 800));
} finally {
  const ok = results.filter((r) => r.ok).length;
  console.log(`${ok}/${results.length} réussis`);
  try { save?.('silence', results); } catch { /* optional */ }
  await teardown(ctx);
}
process.exit(results.every((r) => r.ok) ? 0 : 1);
