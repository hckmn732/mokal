// Sending consents: one entry per recipient AND per use (model, voice, Live).
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.chrome ??= { storage: { local: { get: async () => ({}), set: async () => {} }, session: { get: async () => ({}), set: async () => {} }, onChanged: { addListener() {} } }, runtime: { id: 'test', getURL: (p) => p } };
const { consentKey, splitConsentKey } = await import('../../extension/lib/settings.js');

test('accords : la voix et le Live ont leur case, le modèle garde l\'origine seule', () => {
  const o = 'https://api.openai.com';
  assert.equal(consentKey(undefined, o), o);
  assert.equal(consentKey('voix', o), `voix|${o}`);
  assert.equal(consentKey('live', o), `live|${o}`);
  assert.notEqual(consentKey('voix', o), consentKey(undefined, o));
  assert.deepEqual(splitConsentKey(`voix|${o}`), { kind: 'voix', origin: o, usage: 'voix' });
  assert.deepEqual(splitConsentKey(o), { kind: null, origin: o, usage: 'modèle' });
});
