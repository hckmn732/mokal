// Anthropic and OpenAI-compatible adapters against a fake fetch (no network,
// no real key: the key is a test sentinel).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as anthropic from '../../extension/lib/models/anthropic.js';
import * as openai from '../../extension/lib/models/openai.js';
import { setDeadlines, deadlines } from '../../extension/lib/models/http.js';

const KEY = 'sk-ant-TEST-SENTINELLE-UNITAIRE-0000';
const realFetch = globalThis.fetch;
const saved = { ...deadlines };
afterEach(() => { globalThis.fetch = realFetch; setDeadlines(saved); });

function sse(events) {
  return events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
}

// Fake fetch: returns the given body, cut into chunks of size `piece`.
function fakeFetch(body, { status = 200, piece = 7, capture } = {}) {
  globalThis.fetch = async (url, init) => {
    capture?.push({ url, init });
    const bytes = new TextEncoder().encode(body);
    const stream = new ReadableStream({
      start(c) {
        for (let i = 0; i < bytes.length; i += piece) c.enqueue(bytes.slice(i, i + piece));
        c.close();
      },
    });
    return new Response(stream, { status });
  };
}

async function runTurn(mod, args) {
  const out = {};
  const texts = [];
  const clocks = {};
  for await (const t of mod.turn({ ...args, out, who: 'Fournisseur', clock: (k, ms) => { clocks[k] = (clocks[k] ?? 0) + ms; } })) texts.push(t);
  return { out, text: texts.join(''), clocks };
}

const CFG_A = { baseUrl: 'http://127.0.0.1:1/anthropic', model: 'claude-opus-5-5', effort: 'medium' };
const USER = [{ role: 'user', parts: [{ text: 'bonjour' }, { image: { mediaType: 'image/jpeg', data: 'QUJD' } }] }];

test('Anthropic : requête (en-têtes, corps) conforme à la doc', () => {
  const { url, headers, body } = anthropic.buildRequest({ cfg: CFG_A, key: KEY, system: 'SYS', messages: USER });
  assert.equal(url, 'http://127.0.0.1:1/anthropic/v1/messages');
  assert.equal(headers['x-api-key'], KEY);
  assert.equal(headers.authorization, undefined, 'Bearer est réservé aux jetons OAuth : refusé avec une clé d\'API');
  assert.equal(headers['anthropic-version'], '2026-10-21');
  assert.equal(headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(headers['anthropic-beta'], 'server-side-fallback-2026-07-01,thinking-binding-controls-2026-08-01');
  assert.equal(body.fallbacks, 'default');
  assert.equal(body.stream, true);
  assert.deepEqual(body.cache_control, { type: 'ephemeral' });
  assert.deepEqual(body.output_config, { effort: 'medium' });
  assert.equal(body.temperature, undefined);
  assert.deepEqual(body.thinking, { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } });
  assert.deepEqual(body.messages[0].content[1], { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } });
  assert.ok(!url.includes(KEY));
  const other = anthropic.buildRequest({ cfg: { ...CFG_A, model: 'claude-haiku-5-5' }, key: KEY, system: 'S', messages: USER });
  assert.equal(other.body.fallbacks, undefined);
  assert.equal(other.headers['anthropic-beta'], 'thinking-binding-controls-2026-08-01');
  const old = anthropic.buildRequest({ cfg: { ...CFG_A, model: 'claude-opus-4-8' }, key: KEY, system: 'S', messages: USER });
  assert.equal(old.headers['anthropic-beta'], undefined);
  assert.equal(old.body.thinking, undefined);
});

test('Anthropic : flux lu en petits morceaux, texte rendu, blocs gardés tels quels', async () => {
  fakeFetch(sse([
    ['message_start', { type: 'message_start', message: { id: 'msg_1', model: 'claude-opus-5-5' } }],
    ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }],
    ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'SIG-ABC' } }],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    ['ping', { type: 'ping' }],
    ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }],
    ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'obs' } }],
    ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'erve\n' } }],
    ['content_block_stop', { type: 'content_block_stop', index: 1 }],
    ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 3 } }],
    ['message_stop', { type: 'message_stop' }],
  ]), { piece: 5 });
  const { out, text, clocks } = await runTurn(anthropic, { cfg: CFG_A, key: KEY, system: 'S', messages: USER });
  assert.equal(text, 'observe\n');
  assert.equal(out.stopReason, 'end_turn');
  assert.deepEqual(out.assistant.anthropic, [
    { type: 'thinking', thinking: '', signature: 'SIG-ABC' },
    { type: 'text', text: 'observe\n' },
  ]);
  assert.ok(clocks.envoyer >= 0 && clocks.penser >= 0);
});

test('Anthropic : bloc de réflexion refusé (signature) : un seul nouvel essai, sans les blocs de réflexion', async () => {
  const OK = sse([
    ['message_start', { type: 'message_start', message: { id: 'msg_2', model: 'claude-sonnet-5-5' } }],
    ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
    ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'done\n' } }],
    ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } }],
  ]);
  const bodies = [];
  let calls = 0;
  globalThis.fetch = async (url, init) => {
    bodies.push(JSON.parse(init.body));
    calls++;
    if (calls === 1) return new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'messages.1.content.0: Invalid `signature` in `thinking` block' } }), { status: 400 });
    return new Response(OK, { status: 200 });
  };
  const history = [
    ...USER,
    { role: 'assistant', anthropic: [{ type: 'thinking', thinking: '', signature: '[jeton masqué]' }, { type: 'text', text: 'observe' }] },
    { role: 'user', parts: [{ text: 'suite' }] },
  ];
  const { text } = await runTurn(anthropic, { cfg: { ...CFG_A, model: 'claude-sonnet-5-5' }, key: KEY, system: 'S', messages: history });
  assert.equal(text, 'done\n');
  assert.equal(calls, 2, 'un seul nouvel essai');
  assert.equal(bodies[0].messages[1].content[0].type, 'thinking');
  assert.deepEqual(bodies[1].messages[1].content, [{ type: 'text', text: 'observe' }]);
  // Any other 400 is not retried.
  calls = 0;
  globalThis.fetch = async () => { calls++; return new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'max_tokens: too large' } }), { status: 400 }); };
  await assert.rejects(runTurn(anthropic, { cfg: CFG_A, key: KEY, system: 'S', messages: history }));
  assert.equal(calls, 1);
});

test('Disque : un bloc de réflexion est gardé intact (sa signature ressemble à un jeton)', async () => {
  const { maskDeepForDisk } = await import('../../extension/lib/redact.js');
  const sig = 'EqQBCkYIBxgCKkB3n1aZ9xQ7c8dK2mPq4rT6vW8yA0bC2dE4fG6hJ8kL0mN2pR4sT6uV8wX0yZ2aB4cD6eF8gH0iJ2kL4mN6';
  const kept = maskDeepForDisk([{ role: 'assistant', anthropic: [{ type: 'thinking', thinking: '', signature: sig }, { type: 'text', text: `clé ${sig}` }] }]);
  assert.equal(kept[0].anthropic[0].signature, sig);
  assert.ok(!kept[0].anthropic[1].text.includes(sig), 'le texte ordinaire reste masqué');
});

test('Anthropic : erreurs HTTP nommées, sans la clé', async () => {
  const cases = [
    [401, 'authentication_error', 'invalid x-api-key', 'key_rejected'],
    [401, 'authentication_error', 'CORS requests are not allowed for this Organization', 'browser_forbidden'],
    [404, 'not_found_error', 'model: x', 'model_not_found'],
    [429, 'rate_limit_error', 'slow down', 'rate_limited'],
    [529, 'overloaded_error', 'Overloaded', 'provider_overloaded'],
    [500, 'api_error', 'boom', 'provider_down'],
  ];
  for (const [status, type, message, code] of cases) {
    fakeFetch(JSON.stringify({ type: 'error', error: { type, message } }), { status });
    await assert.rejects(runTurn(anthropic, { cfg: CFG_A, key: KEY, system: 'S', messages: USER }), (e) => {
      assert.equal(e.code, code, `${status} ${message}`);
      assert.match(e.message, /Fournisseur/);
      assert.ok(!e.message.includes(KEY));
      return true;
    });
  }
});

test('Anthropic : erreur dans le flux (surcharge) et refus du modèle', async () => {
  fakeFetch(sse([
    ['message_start', { type: 'message_start', message: {} }],
    ['error', { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }],
  ]));
  await assert.rejects(runTurn(anthropic, { cfg: CFG_A, key: KEY, system: 'S', messages: USER }), { code: 'provider_overloaded' });
  fakeFetch(sse([
    ['message_start', { type: 'message_start', message: {} }],
    ['message_delta', { type: 'message_delta', delta: { stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'cyber', explanation: 'raison de test' } } }],
    ['message_stop', { type: 'message_stop' }],
  ]));
  await assert.rejects(runTurn(anthropic, { cfg: CFG_A, key: KEY, system: 'S', messages: USER }), (e) => e.code === 'model_refusal' && /raison de test/.test(e.message));
});

test('Délai du premier octet : erreur nommée « model_silent », délai dit en secondes', async () => {
  setDeadlines({ firstByteMs: 80 });
  globalThis.fetch = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
  await assert.rejects(runTurn(anthropic, { cfg: CFG_A, key: KEY, system: 'S', messages: USER }), (e) => e.code === 'model_silent' && /0,1 s|0,08 s/.test(e.message));
});

test('Arrêt de la tâche : la requête est annulée, code « annulee »', async () => {
  const ctl = new AbortController();
  globalThis.fetch = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
  setTimeout(() => ctl.abort(), 20);
  await assert.rejects(runTurn(anthropic, { cfg: CFG_A, key: KEY, system: 'S', messages: USER, signal: ctl.signal }), { code: 'aborted' });
});

test('Réseau injoignable : code « reseau », fournisseur nommé', async () => {
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(runTurn(anthropic, { cfg: CFG_A, key: KEY, system: 'S', messages: USER }), (e) => e.code === 'network' && /joindre Fournisseur/.test(e.message));
});

const CFG_O = { baseUrl: 'http://127.0.0.1:1/v1', model: 'm', images: false };

test('Compatible OpenAI : requête, images seulement si le modèle les voit', () => {
  const r = openai.buildRequest({ cfg: CFG_O, key: 'sk-test-SENTINELLE-OAI-000000', system: 'SYS', messages: USER });
  assert.equal(r.url, 'http://127.0.0.1:1/v1/chat/completions');
  assert.equal(r.headers.authorization, 'Bearer sk-test-SENTINELLE-OAI-000000');
  assert.deepEqual(r.body.messages[0], { role: 'system', content: 'SYS' });
  assert.deepEqual(r.body.messages[1], { role: 'user', content: 'bonjour' });
  const withImg = openai.buildRequest({ cfg: { ...CFG_O, images: true }, key: null, system: 'S', messages: USER });
  assert.equal(withImg.headers.authorization, undefined);
  assert.equal(withImg.body.messages[1].content[1].image_url.url, 'data:image/jpeg;base64,QUJD');
});

test('Compatible OpenAI : flux, [DONE], erreur dans le flux', async () => {
  const chunk = (c, fin = null) => `data: ${JSON.stringify({ model: 'm', choices: [{ delta: { content: c }, finish_reason: fin }] })}\n\n`;
  fakeFetch(`${chunk('obs')}${chunk('erve\n')}${chunk('', 'stop')}data: [DONE]\n\n`, { piece: 3 });
  const { out, text } = await runTurn(openai, { cfg: CFG_O, key: null, system: 'S', messages: USER });
  assert.equal(text, 'observe\n');
  assert.equal(out.stopReason, 'stop');
  assert.deepEqual(out.assistant, { role: 'assistant', text: 'observe\n' });
  fakeFetch(`data: ${JSON.stringify({ error: { message: 'quota', type: 'insufficient_quota' } })}\n\n`);
  await assert.rejects(runTurn(openai, { cfg: CFG_O, key: null, system: 'S', messages: USER }), { code: 'provider_failure' });
});
