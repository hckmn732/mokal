// Model lists and key detection (Settings redesign, Dec 19 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = {};
globalThis.chrome ??= {
  storage: {
    local: { get: async (k) => (typeof k === 'string' ? { [k]: store[k] } : { ...store }), set: async (o) => Object.assign(store, o), remove: async () => {} },
    session: { get: async () => ({}), set: async () => {}, remove: async () => {} },
    onChanged: { addListener() {} },
  },
  runtime: { id: 'test', getURL: (p) => p },
};
const { detectService, suggestChatgpt, listModels } = await import('../../extension/lib/models/catalog.js');
const { providerLabel } = await import('../../extension/lib/settings.js');

test('clé : le service se lit à sa forme, sinon on demande', () => {
  assert.equal(detectService('sk-ant-api03-xxxxxxxx'), 'anthropic');
  assert.equal(detectService('  sk-proj-abc123  '), 'chatgpt');
  assert.equal(detectService('AIzaSyA1234567890abcdefghijklmn'), 'gemini');
  // "sk-…" alone: OpenAI, DeepSeek, OpenRouter… share it, so no guess.
  assert.equal(detectService('sk-0123456789abcdef'), null);
  assert.equal(detectService(''), null);
  assert.equal(detectService(undefined), null);
});

test('ChatGPT : le modèle général de la génération courante, ni mini ni pro ni daté', () => {
  const ids = ['gpt-6.1-mini', 'gpt-6.1', 'gpt-6', 'gpt-6.1-pro', 'gpt-6.1-2026-11-02', 'gpt-realtime-2.1', 'o5', 'gpt-6.1-nano', 'gpt-6.1-codex'];
  assert.equal(suggestChatgpt(ids), 'gpt-6.1');
  assert.equal(suggestChatgpt(['gpt-6', 'gpt-5.9']), 'gpt-6');
  assert.equal(suggestChatgpt(['o5']), null);
});

test('listes fixes : transcription en direct de Google et de Fish, avec description', async () => {
  const g = await listModels('stt-gemini');
  assert.equal(g.ok, true);
  assert.deepEqual(g.models.map((m) => m.id), ['gemini-transcribe-live-1']);
  assert.ok(g.models[0].desc.length > 5);
  const f = await listModels('stt-fish');
  assert.deepEqual(f.models.map((m) => m.id), ['transcribe-stream-2']);
  assert.equal((await listModels('inconnu')).ok, false);
});

test('liste à lire : sans clé, rien ne part et la raison est dite', async () => {
  const calls = [];
  globalThis.fetch = async (...a) => { calls.push(a); throw new Error('ne doit pas partir'); };
  const r = await listModels('anthropic');
  assert.equal(r.ok, false);
  assert.equal(r.code, 'no_key');
  assert.equal(calls.length, 0);
});

test('nom d\'un service compatible : le nom donné, sinon l\'hôte', () => {
  const s = { provider: 'openai', openai: { name: '', baseUrl: 'http://127.0.0.1:11434/v1' } };
  assert.equal(providerLabel(s), '127.0.0.1:11434');
  assert.equal(providerLabel({ ...s, openai: { ...s.openai, name: 'Ollama' } }), 'Ollama');
  assert.equal(providerLabel({ provider: 'chatgpt' }), 'ChatGPT');
});
