// Phase 9 exit criterion, end to end:
//   node test/mcp-gateway.mjs
// The real gateway (gateway/mokal-mcp.mjs) is launched the way an MCP client
// (stdio) would; this script plays the MCP client. Dedicated profile, fake model, test
// pairing token (no real key), nothing leaves the machine.

import { spawn } from 'node:child_process';
import net from 'node:net';
import { join } from 'node:path';
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, save, ROOT } from './harness.mjs';
import { buildTestExtension } from './build.mjs';

const TOKEN = 'jeton-test-SENTINELLE-MCP-5d1e0000000000';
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
const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

// Minimal MCP client: the gateway is a child process, one message per line.
function startGatewayProcess(port) {
  const child = spawn(process.execPath, [join(ROOT, 'gateway', 'mokal-mcp.mjs')], {
    env: { ...process.env, MOKAL_MCP_TOKEN: TOKEN, MOKAL_MCP_PORT: String(port) },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const g = { child, stderr: '', stdout: '', pending: new Map(), nextId: 0 };
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d) => { g.stderr += d; });
  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    g.stdout += d;
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const m = JSON.parse(line);
      g.pending.get(m.id)?.(m);
      g.pending.delete(m.id);
    }
  });
  g.request = (method, params, ms = 200000) => new Promise((resolve, reject) => {
    const id = ++g.nextId;
    const timer = setTimeout(() => { g.pending.delete(id); reject(new Error(`pas de réponse à ${method}`)); }, ms);
    g.pending.set(id, (m) => { clearTimeout(timer); resolve(m); });
    child.stdin.write(`${J({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  g.notify = (method, params) => child.stdin.write(`${J({ jsonrpc: '2.0', method, params })}\n`);
  g.call = async (name, args = {}) => {
    const r = await g.request('tools/call', { name, arguments: args });
    const text = r.result?.content?.[0]?.text ?? '';
    let data = null;
    try { data = JSON.parse(text); } catch { /* plain-text message */ }
    return { isError: !!r.result?.isError, text, data, raw: r };
  };
  g.ready = waitFor(async () => g.stderr.includes('waiting for Mokal'), 5000, 20);
  g.stop = () => new Promise((resolve) => { child.once('exit', resolve); child.stdin.end(); setTimeout(() => child.kill(), 2000).unref(); });
  return g;
}

const measures = {};
const PAGE = 'p9=1';

async function run() {
  const port = await freePort();
  let gw = startGatewayProcess(port);
  await gw.ready;
  check('Passerelle lancée (Node seul, aucune dépendance) ; le jeton n\'apparaît pas dans son journal', gw.stderr.includes(`ws://127.0.0.1:${port}/mokal`) && !gw.stderr.includes(TOKEN), gw.stderr);

  // 1. The MCP client sees the gateway and its tools.
  const init = await gw.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'client-test', version: '0' } });
  gw.notify('notifications/initialized', {});
  const list = await gw.request('tools/list', {});
  const names = (list.result?.tools ?? []).map((t) => t.name);
  check('initialize puis tools/list : les 4 outils de Mokal', init.result?.serverInfo?.name === 'mokal' && J(names) === J(['mokal_status', 'mokal_observe', 'mokal_task', 'mokal_stop']), { init: init.result, names });
  let r = await gw.call('mokal_status');
  check('Mokal pas encore connecté : refus dit en clair', r.isError && /is not connected/.test(r.text), r.text);

  const dir = buildTestExtension({ name: 'mcp-gateway' });
  const ctx = await setup({ name: 'mcp-gateway', probe: dir });
  const { b, server } = ctx;
  try {
    const info = await b.extensionWorker(ctx.id);
    const sw = await b.attach(info.targetId);
    await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest').catch(() => '')) === 'object');
    const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
    const M = () => T('return t.mcp.getMcpState();');
    const pageT = await tab(b, server.url(`/pages/order.html?${PAGE}`));
    await sleep(800);
    const ps = await b.attach(pageT.targetId);
    const { windowId } = await T(`return t.tabByUrl(${J(PAGE)});`);
    // Site access (as after a click on the icon): the test page is readable.
    await T(`await t.useDrive(); return true;`);

    // 2. Disabled by default: no connection.
    await sleep(2500);
    let m = await M();
    check('Désactivé par défaut : Mokal ne se connecte pas', m.state === 'off' && !gw.stderr.includes('Mokal connected'), m);

    // 3. Enabled without a token: reported, no connection.
    await T(`return t.settings.setSettings({ mcp: { enabled: true, port: ${port} } });`);
    await T('await t.mcp.sync(true); return true;');
    m = await M();
    check('Activé sans jeton : « sans jeton d\'appairage », aucune connexion', m.state === 'no_token' && !gw.stderr.includes('Mokal connected'), m);

    // 4. Wrong token: Mokal sees that the gateway does not prove it knows Mokal (pairing
    //    in both directions, audit of Dec 18, 2026), disconnects without sending anything, says so; the
    //    MCP client gets nothing.
    await T(`return t.mcp.setToken('mauvais-jeton-0000000000000000');`);
    m = await waitFor(async () => { const x = await M(); return x.state === 'refused' && x; }, 5000);
    r = await gw.call('mokal_status');
    check('Mauvais jeton : refusé par la passerelle, dit dans Mokal, outils toujours refusés', m?.state === 'refused' && /refuse le jeton/.test(m.message) && !gw.stderr.includes('Mokal connected') && r.isError, { m, text: r.text });

    // 5. A web page cannot connect to the gateway (origin refused).
    const fromPage = await ps.evaluate(`new Promise((res) => { const w = new WebSocket('ws://127.0.0.1:${port}/mokal', ['mokal.v1']); w.onopen = () => res('ouvert'); w.onerror = () => res('refusé'); setTimeout(() => res('délai'), 3000); })`);
    check('Une page web (127.0.0.1) qui tente de se brancher : refusée', fromPage === 'refusé' && /connection refused \(origin "http:\/\/127\.0\.0\.1/.test(gw.stderr), { fromPage });

    // 6. Correct token: "connected" only after the gateway's response.
    const t6 = Date.now();
    await T(`return t.mcp.setToken(${J(TOKEN)});`);
    m = await waitFor(async () => { const x = await M(); return x.state === 'connected' && x; }, 5000, 20);
    measures.appairageMs = Date.now() - t6;
    check('Bon jeton : connecté (et dit seulement après l\'accord de la passerelle)', m?.state === 'connected' && gw.stderr.includes(`Mokal connected (chrome-extension://${ctx.id})`), { m, stderr: gw.stderr.slice(-300) });

    // 7. Tools: status and page reading.
    r = await gw.call('mokal_status');
    check('mokal_status : mode Background, page affichée', !r.isError && r.data?.mode === 'drive' && r.data.page?.origin === new URL(server.url('/')).origin, r.data ?? r.text);
    const t7 = Date.now();
    r = await gw.call('mokal_observe');
    measures.observerMs = Date.now() - t7;
    check('mokal_observe : la page lue, éléments numérotés', !r.isError && /Envoyer la commande/.test(r.data?.page ?? '') && /#\d+/.test(r.data.page), r.data ? { summary: r.data.summary } : r.text);

    // 8. A task, in Guide by default (no action), until "done".
    await T(`await t.observation.observe(await t.pin(${J(PAGE)}), { force: true }); return true;`);
    const nSend = await T(`return t.nOf('Envoyer la commande');`);
    await T(`t.fake.setTestScript(['observe', 'click #${nSend}', 'say "Je cliquerais sur Envoyer la commande."', 'done']); return true;`);
    const t8 = Date.now();
    r = await gw.call('mokal_task', { request: 'envoie la commande' });
    measures.tacheGuideMs = Date.now() - t8;
    const submits8 = await ps.evaluate('window.__submits');
    const hist8 = (await T('return t.tasks.getState().history;')).find((h) => h.request === 'envoie la commande');
    check('mokal_task sans mode : Guide jusqu\'à « terminé », rien n\'est fait sur la page', !r.isError && r.data?.status === 'done' && r.data.mode === 'guide' && submits8 === 0 && hist8?.source === 'mcp', { data: r.data, submits8, hist8 });
    check('Le mode choisi par toi n\'a pas changé', (await T('return t.tasks.getState().mode;')) === 'drive', null);

    // 9. Drive refused without the consent given in the panel (the test build gives it at
    // startup: withdrawn here, given again afterwards).
    await T('await t.settings.revokeDriveConsent(); return true;');
    r = await gw.call('mokal_task', { request: 'pilote la page', mode: 'drive' });
    check('mokal_task en Drive sans accord : refusé, dit en clair', r.isError && /Drive/.test(r.text) && /accord|panneau/i.test(r.text), r.text);

    await T('await t.settings.giveDriveConsent(); return true;');

    // 9 bis (lot 1, scenario 6). Background no longer exists: a clear refusal, nothing started.
    r = await gw.call('mokal_task', { request: 'pilote la page', mode: 'background' });
    check('mokal_task en Background : refusé (mode retiré), dit en clair, aucune tâche lancée', r.isError && /Background/.test(r.text) && /drive|guide/i.test(r.text), r.text);

    // 10. What commits goes through the gate; without a panel, immediate refusal.
    await T(`t.fake.setTestScript(['observe', 'click #${nSend}', 'done']); return true;`);
    r = await gw.call('mokal_task', { request: 'envoie vraiment la commande', mode: 'drive' });
    const submits10 = await ps.evaluate('window.__submits');
    const step10 = r.data?.steps?.find((x) => x.line.startsWith('click'));
    check('Envoi : passe la barrière, refusé sans panneau pour confirmer, rien d\'envoyé', submits10 === 0 && step10 && !step10.ok && /confirm/i.test(step10.message), { data: r.data, submits10 });

    // 11. Stop requested by the MCP client.
    await T(`t.fake.setTestScript(['observe', 'wait 3000', 'wait 3000', 'wait 3000', 'wait 3000', 'wait 3000', 'done']); return true;`);
    const long = gw.call('mokal_task', { request: 'attends longtemps', mode: 'guide' });
    await waitFor(async () => (await T('return t.tasks.getState().task?.status;')) === 'en_cours', 5000, 20);
    await sleep(300);
    const t11 = Date.now();
    const stop = await gw.call('mokal_stop');
    const ended = await long;
    measures.arretMs = Date.now() - t11;
    check('mokal_stop : la tâche s\'arrête, le client apprend l\'issue', !stop.isError && ended.data?.status === 'stopped' && /client MCP/.test(ended.data.outcome), { stop: stop.text, ended: ended.data ?? ended.text });

    // 12. Held site: no reading for an MCP client.
    const host = new URL(server.url('/')).hostname;
    await T(`return t.settings.setSettings({ blocked: [${J(host)}] });`);
    r = await gw.call('mokal_observe');
    check('Site retenu : mokal_observe refusé, dit en clair', r.isError && /sites retenus/.test(r.text), r.text);
    await T('return t.settings.setSettings({ blocked: [] });');

    // 13. The gateway stops then comes back: Mokal says so, then reconnects on its own.
    await gw.stop();
    m = await waitFor(async () => { const x = await M(); return x.state === 'waiting' && x; }, 5000, 20);
    check('Passerelle arrêtée : Mokal le dit (« déconnectée… je réessaie »)', m && /déconnectée/.test(m.message), m);
    gw = startGatewayProcess(port);
    await gw.ready;
    const t13 = Date.now();
    m = await waitFor(async () => { const x = await M(); return x.state === 'connected' && x; }, 40000, 100);
    measures.reconnexionMs = Date.now() - t13;
    await gw.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'client-test', version: '0' } });
    r = await gw.call('mokal_status');
    check('Passerelle relancée : Mokal se reconnecte seul, les outils remarchent', m?.state === 'connected' && !r.isError, { m, r: r.text.slice(0, 200) });

    // 14. Disabling cuts the connection.
    await T('return t.settings.setSettings({ mcp: { enabled: false } });');
    await T('await t.mcp.sync(true); return true;');
    await sleep(500);
    r = await gw.call('mokal_status');
    check('MCP désactivé : connexion coupée, le client est refusé', (await M()).state === 'off' && r.isError, r.text);

    // 15. The token: kept locally (pairing secret), never in the panel or the log.
    const dump = JSON.parse(await T('return t.storageDump();'));
    check('Jeton d\'appairage : dans le stockage local de l\'extension seulement (documenté), pas ailleurs', JSON.stringify(dump[0]).includes(TOKEN) && !JSON.stringify(dump[1] ?? {}).includes(TOKEN) && !gw.stderr.includes(TOKEN), null);
  } finally {
    await teardown(ctx);
    await gw.stop();
  }
}

await run();
save('mcp-gateway', { resultats: results, mesures: measures });
const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
process.exitCode = failed ? 1 : 0;
