// One key per service (lot 2, Dec 20 2026): which slot each use takes.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { brainSlot, sttSlot, liveSlot, slotForAddress, customSlot, isSlot } = await import('../../extension/lib/services.js');

const s = {
  provider: 'chatgpt',
  anthropic: { baseUrl: 'https://api.anthropic.com' },
  chatgpt: { baseUrl: 'https://api.openai.com/v1' },
  deepseek: { baseUrl: 'https://api.deepseek.com' },
  openai: { baseUrl: 'http://127.0.0.1:11434/v1' },
  voice: { stt: 'openai', baseUrl: 'https://api.openai.com/v1' },
  live: { provider: 'openai', baseUrl: 'https://api.openai.com/v1', gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta' }, fish: { baseUrl: 'https://api.fish.audio/v1' } },
};

test('la clé OpenAI sert le cerveau ChatGPT, la dictée et Live chez OpenAI', () => {
  assert.equal(brainSlot(s), 'openai');
  assert.equal(sttSlot(s), 'openai');
  assert.equal(liveSlot(s), 'openai');
});

test('une autre adresse a sa propre clé, jamais celle d\'OpenAI', () => {
  assert.equal(slotForAddress(s, 'https://autre.example/v1'), 'custom:autre.example');
  assert.equal(sttSlot({ ...s, voice: { stt: 'openai', baseUrl: 'https://stt.example:8443/v1' } }), 'custom:stt.example:8443');
  assert.equal(brainSlot({ ...s, provider: 'openai' }), 'custom:127.0.0.1:11434');
  // Same host, another port: another service.
  assert.notEqual(customSlot('http://127.0.0.1:1234/v1'), customSlot('http://127.0.0.1:11434/v1'));
});

test('services fixes, reconnaissance navigateur et Démo', () => {
  assert.equal(brainSlot({ ...s, provider: 'anthropic' }), 'anthropic');
  assert.equal(brainSlot({ ...s, provider: 'deepseek' }), 'deepseek');
  assert.equal(brainSlot({ ...s, provider: 'demo' }), null);
  assert.equal(liveSlot({ ...s, live: { ...s.live, provider: 'gemini' } }), 'gemini');
  assert.equal(sttSlot({ ...s, voice: { stt: 'navigateur' } }), null);
});

test('un nom d\'emplacement venu de l\'extérieur est vérifié', () => {
  assert.ok(isSlot('openai'));
  assert.ok(isSlot('custom:api.mistral.ai'));
  assert.ok(!isSlot('custom:'));
  assert.ok(!isSlot('custom:a b'));
  assert.ok(!isSlot('__proto__'));
});
