// Dec 21 2026 ("au lieu de Envoyé à Claude, dis plutôt Claude réfléchit… ; généralise"). Frozen
// scenarios, written before the code: the brain's short name, and the waiting line built from it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brainName } from '../../extension/lib/brand.js';
import { t } from '../../extension/lib/i18n.js';

test('N1. Nom court du cerveau : Claude, ChatGPT, DeepSeek', () => {
  assert.equal(brainName({ provider: 'anthropic', model: 'claude-opus-5-5' }), 'Claude');
  assert.equal(brainName({ provider: 'chatgpt', model: 'gpt-x' }), 'ChatGPT');
  assert.equal(brainName({ provider: 'deepseek', model: 'deepseek-chat' }), 'DeepSeek');
});

test('N2. Service compatible : Gemini reconnu, sinon le nom du modèle, sinon l\'hôte', () => {
  assert.equal(brainName({ provider: 'openai', model: 'gemini-3-flash', origin: 'https://generativelanguage.googleapis.com' }), 'Gemini');
  assert.equal(brainName({ provider: 'openai', model: 'llama3.2', origin: 'http://127.0.0.1:11434' }), 'llama3.2');
  assert.equal(brainName({ provider: 'openai', model: '', origin: 'http://127.0.0.1:11434' }), '127.0.0.1');
});

test('N3. Démo ou rien : pas de nom (Mokal parle en son nom)', () => {
  assert.equal(brainName({ provider: 'demo' }), null);
  assert.equal(brainName(null), null);
});

test('N4. Libellé d\'attente : « Claude réfléchit… », sur la page et dans le panneau', () => {
  assert.equal(t('task.sentTo', { who: 'Claude' }), 'Claude réfléchit…');
  assert.equal(t('panel.doWaitBrain', { label: 'Claude' }), 'Claude réfléchit…');
});
