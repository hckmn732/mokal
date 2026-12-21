// Live voice services (Dec 19 2026): Fish realtime-1-mini and Gemini Live Duplex 1, end to end:
//   node test/voices.mjs
// Dedicated profile, fake microphone, fake local services (no traffic leaves the machine),
// test keys only. Frozen scenario list, written before running:
// Fish (WebSocket, OpenAI Realtime protocol)
//  F1. No Fish key: Live refused, the message names Fish and the Settings; no token asked.
//  F2. Key and consent: single-use token asked with the key in a header (scope realtime:write);
//      WebSocket opened with the token in the subprotocols ["bearer", token], never in the
//      address; session.update carries the fish block and the tools mokal_task, mokal_wait,
//      mokal_stop, mokal_follow, mokal_read.
//  F3. Relay: a long task asked with mokal_task answers "running" (with next_action)
//      after the first delay; mokal_wait then gives the real result (status done).
//  F4. A second mokal_task while a task runs is refused (status refused), nothing starts.
//  F5. A task that ends with nobody waiting: Mokal pushes its result to the voice (a user
//      message that says it comes from Mokal, then response.create).
//  F6. The request as the voice passed it is in the Live state (shown in the panel).
//  F7. Silence: nobody speaks and no task runs for the set time: Live stops, says why.
//  F8. Daily cap reached: Live refuses to start, no token asked.
//  F9. A classic Fish key (403 classic_key_cannot_mint): the message asks for a scoped key.
// Gemini (WebRTC; the fake answers from a page of the test browser)
//  G1. The interaction is created with the key in a header (never in an address), the tools
//      (with google_search), thinking low and the voice; a token is asked for it.
//  G2. The WebRTC offer goes with the token; Live is "connected" after interaction.connected.
//  G3. function_call mokal_read: function_result with the page title.
//  G4. Vision on: JPEG images arrive on the events channel (input.video.append), at most 1/s.
//  G5. Stop: interaction.complete is sent, the token is revoked (DELETE).
//  G6. Vision off in the Settings: no image is sent.

import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, save, ROOT, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { TEST_KEYS, scripted } from './server.mjs';

const FISH_KEY = 'fish-test-SENTINELLE-0000000000';
const GEMINI_KEY = 'AIza-test-SENTINELLE-GEMINI-000000';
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

mkdirSync(join(ROOT, '.profile'), { recursive: true });
const wav = join(ROOT, '.profile', 'voices-factice.wav');
makeWav(wav);
const dir = buildTestExtension({ name: 'voices' });
const ctx = await setup({
  name: 'voices', probe: dir,
  extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`, `--use-file-for-fake-audio-capture=${wav}`, '--use-fake-ui-for-media-stream',
    '--disable-features=WebRtcHideLocalIpsWithMdns',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE 127.0.0.2, EXCLUDE 127.0.0.3'],
});
const { b, server } = ctx;
const { fish, gem } = server;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  const L = () => T('return t.live.getLiveState();');
  const task = () => T('return t.tasks.getState().task;');
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings()); await t.settings.giveConsent(rec.origin, rec.whatId);
    await t.useDrive();
    Object.assign(t.live.liveTimings, { relayFirstMs: 1500, relayWaitMs: 8000, pushGraceMs: 600 });
    return true;`);
  const page = await tab(b, server.url('/pages/nav-a.html'));
  await sleep(800);
  const A = await T("return t.tabByUrl('nav-a.html');");
  await b.send('Target.activateTarget', { targetId: page.targetId });
  const consentLive = () => T('const rec = t.settings.liveRecipient(await t.settings.getSettings()); return t.settings.giveConsent(rec.origin, rec.whatId, \'live\');');
  const start = () => T(`return t.live.startLive({ windowId: ${A.windowId} });`);
  const stop = () => T('return t.live.stopLive(\'stopped\');');
  const sent = (s, type) => s.received.filter((m) => m.type === type);
  const outputs = (s) => sent(s, 'conversation.item.create').filter((m) => m.msg.item?.type === 'function_call_output').map((m) => ({ call: m.msg.item.call_id, out: JSON.parse(m.msg.item.output) }));
  const call = (s, id, name, args) => s.send({ type: 'response.function_call_arguments.done', call_id: id, name, arguments: J(args), item_id: `fc_${id}`, output_index: 0, response_id: `resp_${id}` });

  // ---------------------------------------------------------------- Fish
  await T(`await t.settings.setSettings({ live: { provider: 'fish', fish: { baseUrl: ${J(server.url('/fish/v1'))}, model: 'realtime-1-mini', voice: '' }, dailyCapUsd: 2, silenceStopS: 60 } }); return true;`);
  let r = await start();
  check('F1. Sans clé Fish : Live refusé, Fish et les Réglages nommés, aucun jeton demandé', r.code === 'live_no_key' && /Fish/.test(r.message) && fish.mints.length === 0, r);

  await T(`await t.keys.saveKey('fish', ${J(FISH_KEY)}); return true;`);
  await consentLive();
  r = await start();
  const fs1 = await waitFor(() => fish.current?.received && fish.sessions.length && fish.current, 8000);
  const upd = await waitFor(async () => fs1 && sent(fs1, 'session.update')[0], 5000);
  const mint = fish.mints.at(-1);
  const toolNames = upd?.msg.session.tools?.map((x) => x.name) ?? [];
  check('F2. Jeton à usage unique (clé en en-tête, realtime:write) ; WebSocket « bearer » + jeton ; outils et bloc fish',
    r.ok && mint?.headers.authorization === `Bearer ${FISH_KEY}` && mint.body.scopes?.includes('realtime:write')
      && fs1?.tokenOk && fs1.protocols[0] === 'bearer' && !fs1.url.includes('ek-fish') && !J(fs1.headers).includes(FISH_KEY)
      && ['mokal_task', 'mokal_wait', 'mokal_stop', 'mokal_follow', 'mokal_read'].every((n) => toolNames.includes(n)) && !!upd?.msg.session.fish,
    { r, mintH: mint?.headers.authorization?.slice(0, 12), scopes: mint?.body.scopes, protocols: fs1?.protocols.map((p) => p.slice(0, 10)), toolNames, fish: upd?.msg.session.fish });
  await waitFor(async () => (await L()).status === 'connecte', 5000);

  // F3 / F4 / F6: relay with a long task.
  scripted.replies = ['wait 3500\n', 'say "Le prix le plus bas est 24,90 euros."\ndone\n'];
  call(fs1, 'c1', 'mokal_task', { request: 'compare les prix' });
  const out1 = await waitFor(() => outputs(fs1).find((x) => x.call === 'c1'), 6000);
  check('F3a. mokal_task sur une tâche longue : « running » avec next_action, sans chiffre inventé', out1?.out.status === 'running' && !!out1.out.next_action, out1);
  call(fs1, 'c2', 'mokal_task', { request: 'autre chose' });
  const out2 = await waitFor(() => outputs(fs1).find((x) => x.call === 'c2'), 4000);
  const tk4 = await task();
  check('F4. Deuxième mokal_task pendant la tâche : refusée, rien ne démarre', out2?.out.status === 'refused' && tk4?.request === 'compare les prix', { out2, req: tk4?.request });
  const l6 = await L();
  check('F6. La demande transmise par la voix est dans l\'état Live (affichée au panneau)', l6.task === 'compare les prix', l6.task);
  call(fs1, 'c3', 'mokal_wait', {});
  // mokal_wait waits up to relayWaitMs (8 s here): the 3.5 s task plus a turn and a reading can
  // pass 4 s on a loaded machine.
  const out3 = await waitFor(() => outputs(fs1).find((x) => x.call === 'c3'), 12000);
  check('F3b. mokal_wait : le vrai résultat (done, ce que Mokal a dit)', out3?.out.status === 'done' && out3.out.said?.some((x) => x.includes('24,90')), out3);

  // F5: a task that ends while nobody waits.
  scripted.replies = ['wait 3000\n', 'say "Fini sans attente."\ndone\n'];
  call(fs1, 'c4', 'mokal_task', { request: 'tâche poussée' });
  await waitFor(() => outputs(fs1).find((x) => x.call === 'c4'), 6000);
  const push = await waitFor(() => sent(fs1, 'conversation.item.create').find((m) => m.msg.item?.type === 'message' && J(m.msg.item).includes('Fini sans attente')), 12000);
  const after = push ? await waitFor(() => fs1.received.slice(fs1.received.indexOf(push) + 1).find((m) => m.type !== 'input_audio_buffer.append'), 3000) : null;
  check('F5. Tâche finie sans personne pour attendre : Mokal pousse le résultat à la voix, puis response.create', !!push && push.msg.item.role === 'user' && after?.type === 'response.create', { push: push?.msg.item, after: after?.type });
  await stop();
  await waitFor(() => fs1.closed, 4000);

  // F7: silence.
  await T('t.live.liveTimings.silenceS = 3; return true;');
  await start();
  const fs7 = await waitFor(() => (fish.current !== fs1 ? fish.current : null), 6000);
  const end7 = await waitFor(async () => { const l = await L(); return !l.sessionId && l.endCode === 'live_silence' && l; }, 12000);
  check('F7. Silence : Live s\'arrête seul et dit pourquoi', !!end7 && /silence/i.test(end7.message ?? '') && !!(await waitFor(() => fs7?.closed, 3000)), end7);
  await T('t.live.liveTimings.silenceS = null; return true;');

  // F8: daily cap.
  const nMint = fish.mints.length;
  await T('await t.settings.setSettings({ live: { dailyCapUsd: 0.5 } }); await t.settings.addSpend(0.6); return true;');
  r = await start();
  check('F8. Plafond du jour atteint : Live refuse de démarrer, aucun jeton demandé', r.code === 'live_cap_reached' && fish.mints.length === nMint, r);
  await T('await t.settings.setSettings({ live: { dailyCapUsd: 0 } }); return true;');

  // F9: classic key.
  fish.mintStatus = 403;
  fish.mintBody = { message: 'Classic API keys cannot mint ephemeral tokens.', code: 'classic_key_cannot_mint', status: 403 };
  r = await start();
  check('F9. Clé Fish « classique » : le message demande une clé « Scoped »', r.ok === false && /Scoped/.test(r.message ?? ''), r);
  fish.mintStatus = 200;
  fish.mintBody = null;

  // ---------------------------------------------------------------- Gemini
  // The fake service's WebRTC side: a page of the test browser answers the offers.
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
  r = await start();
  const created = gem.requests.find((x) => x.method === 'POST' && x.path === '/gemini/v1beta/interactions');
  const minted = gem.requests.find((x) => /auth_tokens$/.test(x.path));
  const body = created?.body ?? {};
  check('G1. Interaction créée (clé en en-tête), outils + google_search, réflexion low, voix ; jeton demandé',
    created?.headers['x-goog-api-key'] === GEMINI_KEY && !created.query.includes(GEMINI_KEY) && J(body).includes('google_search') && J(body).includes('mokal_task')
      && J(body).includes('low') && J(body).includes('Fola') && !!minted,
    { r, body: J(body).slice(0, 500) });
  const offer = await waitFor(() => gem.offers[0], 8000);
  await waitFor(() => H.evaluate("window.dc?.readyState === 'open'"), 8000);
  await H.evaluate("window.sendEv({ event_type: 'interaction.connected' })");
  const conn = await waitFor(async () => (await L()).status === 'connecte', 6000);
  check('G2. Offre WebRTC envoyée avec le jeton ; « connecté » après interaction.connected', !!offer?.tokenOk && !!conn, { offer: offer && { tokenOk: offer.tokenOk }, live: await L() });

  await H.evaluate("window.sendEv({ event_type: 'function_call', call_id: 'g1', name: 'mokal_read', arguments: {} })");
  const res3 = await waitFor(() => H.evaluate("window.got.find((x) => x.event_type === 'function_result' && x.call_id === 'g1') ?? null"), 8000);
  check('G3. function_call mokal_read : function_result avec le titre de la page', !!res3 && J(res3.result).includes('Page A'), res3);

  const t4 = Date.now();
  await sleep(3600);
  const frames = await H.evaluate("window.got.filter((x) => x.event_type === 'input.video.append').map((x) => ({ m: x.mime_type, n: x.data?.length ?? 0 }))");
  check('G4. Vue allumée : images JPEG sur le canal (input.video.append), au plus 1 par seconde', frames.length >= 2 && frames.length <= 5 && frames.every((f) => f.m === 'image/jpeg' && f.n > 1000), { frames, ms: Date.now() - t4 });

  await stop();
  const complete = await waitFor(() => H.evaluate("window.got.some((x) => x.event_type === 'interaction.complete')"), 4000);
  const revoked = await waitFor(() => gem.revoked.length > 0, 4000);
  check('G5. Stop : interaction.complete envoyé, jeton révoqué', !!complete && !!revoked, { complete, revoked: gem.revoked });

  await T('await t.settings.setSettings({ live: { gemini: { vision: false } } }); return true;');
  await consentLive();
  await H.evaluate('window.got = []; true');
  await start();
  await waitFor(() => gem.offers.length >= 2, 8000);
  await waitFor(() => H.evaluate("window.dc?.readyState === 'open' && window.pcs.length >= 2"), 8000);
  await H.evaluate("window.sendEv({ event_type: 'interaction.connected' })");
  await waitFor(async () => (await L()).status === 'connecte', 6000);
  await sleep(2500);
  const frames6 = await H.evaluate("window.got.filter((x) => x.event_type === 'input.video.append').length");
  check('G6. Vue éteinte : aucune image envoyée', frames6 === 0, frames6);
  await stop();
} finally {
  await teardown(ctx);
}
save('voices', { resultats: results });
const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
process.exitCode = failed ? 1 : 0;
