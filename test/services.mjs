// Lot 2 (Dec 20 2026): one key per service. Frozen scenario list (written before running):
//  1. A key pasted is tested, kept (its recognition by shape: settings.mjs R2); it appears in every use its service can serve.
//  2. A refused key (401): clear message, nothing is kept.
//  3. Two services on two origins (fake server): each key only goes to its own origin.
//  4. "Other" in the Anthropic format: a task completes with a minimal request.
//  5. "Other" in http:// to a remote address: refused.
//  6. Model list unavailable: the model named by hand is tested and kept.
//  7. Service removed: the uses that relied on it show "to choose".
//  8. (Dec 21 2026) Shared OpenAI key: the key is the consent, the first dictation asks nothing.
//  9. The old Settings page adds and removes a key normally (names by use).
import { sleep } from './cdp.mjs';
import { setup, teardown, tab } from './harness.mjs';
import { scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const dir = buildTestExtension({ name: 'services' });
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 800)}`}`); };
const J = JSON.stringify;
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(100); } }

const KEY_A = 'sk-test-SENTINELLE-SVC-A-1111';
const KEY_B = 'sk-test-SENTINELLE-SVC-B-2222';
const KEY_C = 'sk-ant-test-SENTINELLE-SVC-C-3333';
const KEY_BAD = 'sk-test-SENTINELLE-SVC-bad';

const ctx = await setup({ name: 'services', probe: dir });
const { b, server } = ctx;
const { model } = server;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  // The fixed OpenAI service, its dictation and Live point at the fake server (127.0.0.1).
  await T(`await t.settings.setSettings({
    chatgpt: { baseUrl: ${J(server.url('/openai/v1'))} },
    voice: { stt: 'openai', baseUrl: ${J(server.url('/openai/v1'))}, model: 'whisper-1' },
    live: { provider: 'openai', baseUrl: ${J(server.url('/openai/v1'))} } }); return true;`);
  const pageT = await tab(b, server.url('/pages/hidden.html?services=1'));
  await sleep(800);
  const { windowId } = await T("return t.tabByUrl('hidden.html');");
  const view = () => T('return t.settings.publicView();');
  const task = () => T('return t.tasks.getState().task;');
  let k = 0;
  const runTask = async (replies) => {
    scripted.replies = [...replies];
    const id = `svc-${++k}`;
    const r = await T(`return t.tasks.startTask(${J({ id, request: 'essai des services', windowId, mode: 'guide' })});`);
    const end = await waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, 20000);
    return { r, end };
  };
  const consentBrain = () => T('const rec = t.settings.recipient(await t.settings.getSettings()); return t.settings.giveConsent(rec.origin, rec.whatId);');

  // 1. Key pasted, recognized, tested, kept, shared by the uses of its service.
  const s1 = await T(`return t.connect.saveConnection('chatgpt', { key: ${J(KEY_A)}, model: 'mokal-script' });`);
  const v1 = await view();
  check('1. Clé testée puis gardée dans le service OpenAI ; dictée et Live la trouvent', s1.ok && s1.slot === 'openai' && v1.services.some((x) => x.slot === 'openai') && v1.uses.brain === 'pret' && v1.uses.stt === 'pret' && v1.uses.live === 'pret', { s1, services: v1.services, uses: v1.uses });

  // 2. Refused key: clear message, nothing kept.
  const before2 = (await view()).services.length;
  const s2 = await T(`return t.connect.saveConnection('other', { baseUrl: ${J(server.url('/openai-local/v1', '127.0.0.2'))}, key: ${J(KEY_BAD)} });`);
  const v2 = await view();
  check('2. Clé refusée (401) : message clair, rien de gardé', !s2.ok && s2.code === 'key_refused' && /clé/i.test(s2.message) && v2.services.length === before2 && !v2.services.some((x) => x.slot === 'custom:127.0.0.2:' + new URL(server.url('/')).port), { s2, services: v2.services });

  // 3. Two services, two origins: each key goes to its own origin only.
  await T(`await t.settings.setSettings({ provider: 'chatgpt', chatgpt: { model: 'mokal-script' } }); return true;`);
  await consentBrain();
  const n3 = model.requests.length;
  const t3a = await runTask(['done\n']);
  const reqA = model.requests.slice(n3);
  const s3 = await T(`return t.connect.saveConnection('other', { baseUrl: ${J(server.url('/openai-local/v1', '127.0.0.2'))}, key: ${J(KEY_B)}, model: 'mokal-script', name: 'Local B' });`);
  await consentBrain();
  const n3b = model.requests.length;
  const t3b = await runTask(['done\n']);
  const reqB = model.requests.slice(n3b);
  const authOf = (rs) => [...new Set(rs.map((x) => `${x.host} ${x.headers.authorization ?? ''}`))];
  check('3. Deux services sur deux origines : chaque clé ne va qu\'à son origine', t3a.end?.status === 'terminee' && t3b.end?.status === 'terminee' && s3.ok
    && reqA.length && reqA.every((x) => x.host.startsWith('127.0.0.1') && x.headers.authorization === `Bearer ${KEY_A}`)
    && reqB.length && reqB.every((x) => x.host.startsWith('127.0.0.2') && x.headers.authorization === `Bearer ${KEY_B}`), { a: authOf(reqA), b: authOf(reqB), s3 });

  // 4. "Other" in the Anthropic format: minimal request.
  const s4 = await T(`return t.connect.saveConnection('other-anthropic', { baseUrl: ${J(server.url('/anthropic', '127.0.0.3'))}, key: ${J(KEY_C)}, model: 'mokal-script', name: 'Passerelle' });`);
  await consentBrain();
  const n4 = model.requests.length;
  const t4 = await runTask(['done\n']);
  const r4 = model.requests.slice(n4).at(-1);
  check('4. « Autre » au format Anthropic : tâche terminée, requête minimale (ni effort, ni cache, ni réflexion, ni bêta)', s4.ok && t4.end?.status === 'terminee' && r4 && r4.host.startsWith('127.0.0.3') && r4.headers['x-api-key'] === KEY_C
    && !('output_config' in r4.body) && !('cache_control' in r4.body) && !('thinking' in r4.body) && !r4.headers['anthropic-beta'], { s4, status: t4.end?.status, body: r4 && Object.keys(r4.body), beta: r4?.headers['anthropic-beta'] });

  // 5. "Other" in http:// to a remote address: refused.
  const s5 = await T(`return t.connect.testConnection('other', { baseUrl: 'http://modele.example.com/v1', key: 'sk-test-x' });`);
  check('5. « Autre » en http:// vers une adresse distante : refusé', !s5.ok && s5.code === 'url_invalid', s5);

  // 6. No model list: the model named by hand is tested and kept.
  const nolist = server.url('/openai-nolist/v1', '127.0.0.2');
  const s6a = await T(`return t.connect.testConnection('other', { baseUrl: ${J(nolist)}, key: ${J(KEY_B)} });`);
  const s6 = await T(`return t.connect.saveConnection('other', { baseUrl: ${J(nolist)}, key: ${J(KEY_B)}, model: 'mokal-script' });`);
  const v6 = await view();
  check('6. Liste des modèles indisponible : saisie libre, modèle testé puis gardé', !s6a.ok && s6a.code === 'model_needed' && s6.ok && v6.settings.openai.model === 'mokal-script' && v6.settings.customs.length === 2, { s6a, s6, customs: v6.settings.customs });

  // 7. Service removed: the uses that relied on it show "to choose".
  await T(`await t.settings.setSettings({ provider: 'chatgpt' }); return t.keys.forgetKey('openai');`);
  const v7 = await view();
  check('7. Service retiré : cerveau, dictée et Live affichent « À choisir »', v7.uses.brain === 'a_choisir' && v7.uses.stt === 'a_choisir' && v7.uses.live === 'a_choisir', v7.uses);

  // 8. Shared OpenAI key: the key is the consent for the dictation too.
  await T(`await t.connect.saveConnection('chatgpt', { key: ${J(KEY_A)}, model: 'mokal-script' }); return true;`);
  await consentBrain();
  const s8 = await T(`return t.voice.startTake({ windowId: ${windowId}, geste: 'bascule' });`);
  await T('t.voice.stopAll(); return true;');
  check('8. Clé OpenAI partagée : la première dictée ne demande pas d\'accord (la clé vaut accord)', s8?.code !== 'voice_consent_required', s8);

  // 9. The page names a key by its service's slot; a slot never seen is refused.
  const st = await tab(b, `chrome-extension://${ctx.id}/app/settings.html`);
  const sp = await b.attach(st.targetId);
  await sleep(500);
  const P = (cmd) => sp.evaluate(`new Promise((resolve) => { const id = crypto.randomUUID(); const port = chrome.runtime.connect({ name: 'panel' });
    port.onMessage.addListener((m) => { if (m.type === 'reply' && m.id === id) { port.disconnect(); resolve(m.result); } });
    port.postMessage({ ...${J(cmd)}, id }); })`);
  await T(`await t.settings.setSettings({ voice: { baseUrl: ${J(server.url('/openai/v1', '127.0.0.3'))} } }); return true;`);
  const slot9 = 'custom:127.0.0.3:' + new URL(server.url('/')).port;
  const a9 = await P({ cmd: 'key.save', slot: slot9, key: KEY_B });
  const in9 = await T(`return t.keys.keyState('custom:127.0.0.3:' + ${J(new URL(server.url('/')).port)});`);
  const f9 = await P({ cmd: 'key.forget', slot: slot9 });
  const old9 = await P({ cmd: 'key.save', provider: 'stt', key: KEY_B });
  const out9 = await T(`return t.keys.keyState('custom:127.0.0.3:' + ${J(new URL(server.url('/')).port)});`);
  const bad9 = await P({ cmd: 'key.save', slot: 'custom:a b', key: KEY_B });
  check('9. Clé par nom de service : celle d\'une adresse saisie s\'ajoute puis se retire ; un nom inventé ou un ancien nom par usage est refusé', a9?.ok && in9 !== 'absente' && f9?.ok && out9 === 'absente' && !bad9?.ok && !old9?.ok, { a9, in9, f9, out9, bad9, old9 });
} finally {
  await teardown(ctx);
}
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
process.exitCode = failed ? 1 : 0;
