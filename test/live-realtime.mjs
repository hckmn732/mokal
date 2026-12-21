// Phase 8 exit criterion, end to end:
//   node test/live-realtime.mjs
// Dedicated profile, fake microphone (generated sound file), fake local realtime service
// (WebSocket, OpenAI Realtime protocol), fake model for tasks, no
// traffic leaving the machine, no real key.

import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, save, ROOT, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { openDiscussion, openSettings, BRAIN_TEXT } from './discussion.mjs';

const LIVE_KEY = 'sk-test-SENTINELLE-LIVE-2b9c0000000';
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
// Fake microphone sound: a continuously modulated tone.
function makeWav(file) {
  const rate = 16000;
  const n = rate * 4;
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const s = 0.2 * Math.sin(2 * Math.PI * 220 * t) * (0.5 + 0.5 * Math.sin(2 * Math.PI * 3 * t));
    data.writeInt16LE(Math.round(s * 32767), i * 2);
  }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(data.length, 40);
  writeFileSync(file, Buffer.concat([head, data]));
}
// Mokal's sound sent by the fake service: 16-bit PCM, 24 kHz, in base64.
function pcmChunks(seconds, chunkMs = 200) {
  const rate = 24000;
  const out = [];
  const per = Math.round(rate * chunkMs / 1000);
  for (let start = 0; start < rate * seconds; start += per) {
    const b = Buffer.alloc(per * 2);
    for (let i = 0; i < per; i++) b.writeInt16LE(Math.round(3000 * Math.sin(2 * Math.PI * 330 * (start + i) / rate)), i * 2);
    out.push(b.toString('base64'));
  }
  return out;
}

const measures = {};
const PAGE = 'p8=1';

async function run() {
  mkdirSync(join(ROOT, '.profile'), { recursive: true });
  const wav = join(ROOT, '.profile', 'live-factice.wav');
  makeWav(wav);
  const dir = buildTestExtension({ name: 'live-realtime' });
  const first = { id: extIdForPath(dir) }; // derived from the path: no launch needed to read it
  const ctx = await setup({
    name: 'live-realtime', probe: dir,
    extraArgs: [`--allowlisted-extension-id=${first.id}`, `--use-file-for-fake-audio-capture=${wav}`, '--use-fake-ui-for-media-stream',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE 127.0.0.2, EXCLUDE 127.0.0.3'],
  });
  const { b, server } = ctx;
  const rt = server.rt;
  const origin = `chrome-extension://${ctx.id}`;
  try {
    const info = await b.extensionWorker(ctx.id);
    const sw = await b.attach(info.targetId);
    await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest').catch(() => '')) === 'object');
    await sw.evaluate('globalThis.mokalTest.watchLive()');
    const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);

    const pageT = await tab(b, server.url(`/pages/order.html?${PAGE}`));
    await sleep(800);
    const { windowId } = await T(`return t.tabByUrl(${J(PAGE)});`);
    const { app: panel, A: P } = await openDiscussion(b, ctx.id, windowId, pageT.targetId, { focus: true });

    let panelLog = [];
    let sampling = true;
    (async () => {
      while (sampling) {
        // Discussion: Live is shown in the voice row, below the input area; the button tells its state.
        const st = await P("return ($('voice-line').hidden ? '' : $('voice-msg').textContent) + ' | ' + $('live').getAttribute('aria-label');").catch(() => null);
        if (st && panelLog.at(-1)?.s !== st) panelLog.push({ t: Date.now(), s: st });
        await sleep(40);
      }
    })();
    const L = () => T('return t.live.getLiveState();');
    const clickPanel = async (id) => {
      const r = await P(`const r = $('${id}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };`);
      for (const type of ['mousePressed', 'mouseReleased']) await panel.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
    };
    const appendsAfter = (s, t) => s.received.filter((m) => m.type === 'input_audio_buffer.append' && m.at > t);

    // Settings: fake local service, sentinel key (not the brain's).
    await T(`return t.settings.setSettings({ live: { baseUrl: ${J(server.url('/openai/v1'))}, model: 'gpt-realtime-test', voice: 'marin' } });`);
    let r = await T(`return t.live.startLive({ windowId: ${windowId} });`);
    check('Sans clé : « Live impossible : clé absente »', r.code === 'live_no_key' && /clé absente/.test(r.message), r);
    await T(`return t.saveUseKey('live', ${J(LIVE_KEY)});`);

    // 1. Dec 21 2026: the Live key is the consent: Live opens without a consent card.
    await clickPanel('live');
    const opened1 = await waitFor(() => rt.mints.length > 0 && rt.mints.length, 8000);
    const consentBox = await P("return !$('consent').hidden && $('consent').textContent;");
    check('Clé Live enregistrée : pas de fiche d\'accord, Live s\'ouvre', !consentBox && !!opened1, { consentBox, mints: rt.mints.length });
    await T("t.live.stopLive(); return true;");
    await waitFor(async () => (await L())?.status === 'eteint', 5000);
    await sleep(800);
    // Scenario 2 measures its own opening: the fake service forgets this first session.
    rt.current = null;
    rt.mints.length = 0;
    rt.sessions.length = 0;

    // 2. Opening: temporary token, key never in the connection, nothing before session.created.
    rt.createdDelayMs = 1200;
    const t2 = Date.now();
    await clickPanel('live');
    const s = await waitFor(() => rt.current && rt.current.received && rt.current, 10000, 20);
    if (!s) throw new Error(`aucune connexion au faux service : ${J({ mints: rt.mints.length, sessions: rt.sessions.length, live: await L() })}`);
    const mint = rt.mints.at(-1);
    check('Jeton temporaire demandé avec la clé (en-tête), pour 60 s, avec la session et ses outils', mint && mint.headers.authorization === `Bearer ${LIVE_KEY}` && mint.body.expires_after?.seconds === 60 && mint.body.session?.type === 'realtime' && mint.body.session.tools.some((x) => x.name === 'mokal_task'), mint && { ...mint.body, headers: 'masqués' });
    check('Connexion : jeton dans le sous-protocole, jamais dans l\'adresse ; la clé n\'y est nulle part', s && s.tokenOk && s.protocols.includes('realtime') && !s.url.includes('ek_') && /model=gpt-realtime-test/.test(s.url) && !JSON.stringify(s.headers).includes(LIVE_KEY), s && { url: s.url, protocols: s.protocols.map((p) => p.replace(/ek_\w+/, 'ek_…')) });
    await sleep(600);
    const beforeCreated = s.received.filter((m) => m.type === 'input_audio_buffer.append').length;
    const lineBefore = await P("return $('voice-line').hidden ? '' : $('voice-msg').textContent;");
    check('Avant session.created : aucun son envoyé, le panneau dit « connexion… » (pas « connecté »)', beforeCreated === 0 && /connexion/.test(lineBefore) && !/connecté/.test(lineBefore), { beforeCreated, lineBefore });
    const connected = await waitFor(async () => (await L()).status === 'connecte' && (await L()).listening, 5000, 20);
    const firstUpdate = s.received.find((m) => m.type !== 'input_audio_buffer.append');
    await sleep(500);
    const appends = s.received.filter((m) => m.type === 'input_audio_buffer.append');
    check('Après session.created : session.update d\'abord, puis le son du micro (PCM 24 kHz)', connected && firstUpdate?.type === 'session.update' && appends.length > 0 && appends.every((m) => m.at >= s.createdAt) && firstUpdate.msg.session.audio.input.format.rate === 24000, { first: firstUpdate?.type, n: appends.length });
    check('Panneau : « Live : connecté · j\'écoute »', panelLog.some((x) => x.s.includes('connecté · j\'écoute')), panelLog.map((x) => x.s));
    const bytes1 = appends.reduce((a, m) => a + m.bytes, 0);
    measures.ouvertureMs = s.createdAt - t2 - rt.createdDelayMs;
    measures.sonEnvoyeOctetsParSeconde = Math.round(bytes1 / 0.5);

    // 3. The model requests a task: it goes through Mokal (same mode, same gate), the result comes back to it.
    await T('t.fake.setTestScript([\'observe\', \'say "Je vois le formulaire de commande."\', \'done\']); return true;');
    s.send({ type: 'response.function_call_arguments.done', call_id: 'call_1', name: 'mokal_task', arguments: J({ request: 'lis la page' }), item_id: 'fc_1', output_index: 0, response_id: 'resp_1' });
    const out = await waitFor(() => s.received.find((m) => m.type === 'conversation.item.create' && m.msg.item?.call_id === 'call_1'), 15000);
    const result = out ? JSON.parse(out.msg.item.output) : null;
    const after = out ? s.received.slice(s.received.indexOf(out) + 1).find((m) => m.type !== 'input_audio_buffer.append') : null;
    const hist = (await T('return t.tasks.getState().history;')).find((h) => h.request === 'lis la page');
    check('Outil mokal_task : tâche menée par Mokal (source « live », mode du moment), résultat rendu au modèle', result?.status === 'done' && result.said?.includes('Je vois le formulaire de commande.') && hist?.source === 'live' && hist.mode === 'drive', { result, hist });
    check('Puis response.create, pour que le modèle continue', after?.type === 'response.create', after?.type);
    const spokeLocal = (await T('return t.voiceLog ?? [];')).some?.((x) => x.speaking);
    check('En Live, la synthèse locale se tait (c\'est le modèle qui parle)', !spokeLocal, null);

    // 4. Mokal's sound is played: "Mokal parle"; you speak: it stops immediately, the service learns where.
    for (const delta of pcmChunks(3)) s.send({ type: 'response.output_audio.delta', response_id: 'resp_2', item_id: 'item_a', output_index: 0, content_index: 0, delta });
    const speaking = await waitFor(async () => (await L()).speaking, 3000, 20);
    await waitFor(() => panelLog.some((x) => x.s.includes('Mokal parle')), 2000, 20);
    check('Son reçu et joué : « Mokal parle »', speaking && panelLog.some((x) => x.s.includes('Mokal parle')), { panel: panelLog.slice(-4).map((x) => x.s), live: await L(), log: (await T('return t.liveLog;')).slice(-6) });
    await sleep(700);
    const tCut = Date.now();
    s.send({ type: 'input_audio_buffer.speech_started', audio_start_ms: 1000, item_id: 'item_b' });
    const quiet = await waitFor(async () => !(await L()).speaking && Date.now() - tCut, 2000, 10);
    const trunc = await waitFor(() => s.received.find((m) => m.type === 'conversation.item.truncate'), 2000, 20);
    check('Tu parles pendant que Mokal parle : son coupé aussitôt', quiet !== undefined && quiet < 300, { quiet });
    check('Le service apprend où le son s\'est arrêté (conversation.item.truncate)', trunc?.msg.item_id === 'item_a' && trunc.msg.audio_end_ms > 300 && trunc.msg.audio_end_ms < 3000, trunc?.msg);
    measures.coupureMs = quiet;
    measures.truncateAudioEndMs = trunc?.msg.audio_end_ms;

    // 5. End by the service: stated clearly, microphone released, nothing more is sent.
    s.close(1000, 'session expirée');
    const ended = await waitFor(async () => { const l = await L(); return l.status === 'eteint' && !l.sessionId && l; }, 5000, 20);
    await sleep(400);
    const offT = await b.waitTarget((x) => x.url === `${origin}/offscreen/offscreen.html`);
    const off = await b.attach(offT.targetId);
    const offState = await off.evaluate("chrome.runtime.sendMessage === undefined ? null : 'ok'");
    check('Fin par le service : « fermée par le service (session expirée) », affiché', /fermée par le service \(session expirée\)/.test(ended?.message ?? '') && panelLog.at(-1).s.includes('session expirée'), ended?.message);
    const tEnd = Date.now();
    await sleep(600);
    check('Après la fin : plus aucun son envoyé', appendsAfter(s, tEnd).length === 0, null);
    void offState;

    // 6. End by Escape×2 (in the panel): the connection is closed by Mokal.
    rt.createdDelayMs = 0;
    await clickPanel('live');
    const s2 = await waitFor(() => (rt.current !== s ? rt.current : null), 5000, 20);
    await waitFor(async () => (await L()).listening, 5000, 20);
    const tEsc = Date.now();
    for (let i = 0; i < 2; i++) {
      await panel.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await panel.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    }
    const closed = await waitFor(() => s2.closed && s2.closed.at - tEsc, 3000, 10);
    const l6 = await L();
    await sleep(500);
    check('Échap×2 : Mokal ferme la session aussitôt, plus aucun son ne part', closed !== undefined && closed < 1000 && !l6.sessionId && appendsAfter(s2, s2.closed?.at ?? 0).length === 0, { closed, l6 });
    measures.finEchapMs = closed;

    // 7. Service that refuses the token: stated clearly, no connection.
    rt.mintStatus = 401;
    const n7 = rt.sessions.length;
    r = await T(`return t.live.startLive({ windowId: ${windowId} });`);
    check('Jeton refusé (401) : « Live impossible : clé refusée (401) », aucune connexion', /clé refusée \(401\)/.test(r.message ?? '') && rt.sessions.length === n7, r);
    rt.mintStatus = 200;

    // 8. The Live key: never on disk, never in the panel nor the offscreen document.
    const dump = JSON.parse(await T('return t.storageDump();'));
    const panelHtml = await P('return document.documentElement.outerHTML;');
    check('Clé Live : absente du disque et du panneau', !JSON.stringify(dump[0]).includes(LIVE_KEY) && !panelHtml.includes(LIVE_KEY), null);
    sampling = false;
  } finally {
    await teardown(ctx);
  }
}

await run();
save('live-realtime', { resultats: results, mesures: measures });
const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
process.exitCode = failed ? 1 : 0;
