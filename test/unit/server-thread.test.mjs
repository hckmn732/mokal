// Dec 23 2026, trial: send Claude only the new messages. Decisions, against a fake Claude in memory
// that applies the documented rules. Frozen list, written with test/new-messages.mjs:
//  S1. What Claude received, put end to end, is what Mokal would have sent without the option.
//  S2. Chrome's storage sorts the keys of the messages: the discussion still goes on.
//  S3. Start of the discussion changed (old image removed, summary): everything is sent again.
//  S4. Model, effort or instructions changed: everything is sent again.
//  S5. An ordinary 404 (unknown model) or 401 is shown as before, after one request.
//  S6. Gateway ("Other" service in the Anthropic format), or no discussion given: no option.
//  S7. Stream cut before its end: not continued.
//  S8. Another 400 with the option: asked once more without it.
//  S9. Two discussions do not mix.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as anthropic from '../../extension/lib/models/anthropic.js';
import { forgetServerThreads } from '../../extension/lib/models/server-thread.js';

const realFetch = globalThis.fetch;
let seen = []; let kept = new Map(); let refuse = null; let cut = false;
beforeEach(async () => { seen = []; kept = new Map(); refuse = null; cut = false; await forgetServerThreads(); globalThis.fetch = claude; });
afterEach(() => { globalThis.fetch = realFetch; });

const ev = (type, d) => `event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`;
async function claude(url, init) {
  const body = JSON.parse(init.body);
  const no = refuse?.(body);
  const had = kept.get(body.thread?.previous_message_id);
  const full = had ? [...had, ...body.messages] : body.messages;
  seen.push({ how: body.thread?.type ?? 'sans', n: body.messages.length, system: 'system' in body, full, refused: !!no });
  if (no) return new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: no.message, details: no.code ? { error_code: no.code } : undefined } }), { status: no.status });
  if (body.thread?.type === 'continue' && !had) return new Response(JSON.stringify({ error: { message: 'x', details: { error_code: 'thread_not_found' } } }), { status: 404 });
  const id = `msg_${seen.length}`; const text = `réponse ${seen.length}`;
  if (body.thread) kept.set(id, [...full, { role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: 'S' }, { type: 'text', text }] }]);
  return new Response(ev('message_start', { message: { id, model: 'm' } })
    + ev('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }) + ev('content_block_delta', { index: 0, delta: { type: 'signature_delta', signature: 'S' } })
    + ev('content_block_start', { index: 1, content_block: { type: 'text', text: '' } }) + ev('content_block_delta', { index: 1, delta: { type: 'text_delta', text } })
    + (cut ? '' : ev('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 3 } }) + ev('message_stop', {})));
}
const CFG = { baseUrl: 'http://127.0.0.1:1', model: 'claude-sonnet-5-5', effort: 'medium', threads: true };
const user = (text, image) => ({ role: 'user', parts: [{ text }, ...(image ? [{ image: { mediaType: 'image/jpeg', data: image } }] : [])] });
async function turn(messages, { cfg = CFG, conv = 'c1', system = 'CONSIGNES' } = {}) {
  const out = {};
  for await (const _ of anthropic.turn({ cfg, key: 'k', system, messages, out, conv, who: 'Claude' })) { /* read to the end */ }
  messages.push(out.assistant);
  return out;
}
const hows = () => seen.map((s) => s.how).join(' ');
const whole = (messages) => anthropic.buildRequest({ cfg: CFG, key: 'k', system: 'CONSIGNES', messages }).body.messages;

test('S1. Bout à bout, Claude a reçu exactement ce que Mokal aurait envoyé sans l\'option', async () => {
  const m = [user('un', 'QUJD')];
  await turn(m); m.push(user('deux')); await turn(m); m.push(user('trois', 'REVG')); const out = await turn(m);
  assert.equal(hows(), 'create continue continue');
  assert.deepEqual(seen.map((s) => [s.n, s.system]), [[1, true], [1, false], [1, false]]);
  assert.deepEqual(seen[2].full, whole(m.slice(0, -1)));
  assert.equal(out.net.onlyNew, true);
  assert.ok(out.net.bytes > 0 && out.net.ms !== null);
});
test('S2. Clés remises dans l\'ordre alphabétique par le stockage de Chrome : on continue', async () => {
  const m = [user('un', 'QUJD')]; await turn(m);
  const sort = (v) => (Array.isArray(v) ? v.map(sort) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v);
  await turn([...sort(m), user('deux')]);
  assert.equal(hows(), 'create continue');
});
test('S3. Début de la discussion modifié (ancienne image retirée) : tout est renvoyé', async () => {
  const m = [user('un', 'QUJD')]; await turn(m);
  await turn([{ role: 'user', parts: [{ text: 'un' }, { text: '(image retirée)' }] }, m[1], user('deux')]);
  assert.equal(hows(), 'create create');
  assert.equal(seen[1].n, 3);
});
test('S4. Modèle, effort ou consignes changés : tout est renvoyé', async () => {
  const m = [user('un')]; await turn(m); m.push(user('deux'));
  await turn(m, { cfg: { ...CFG, effort: 'low' } }); m.push(user('trois'));
  await turn(m, { cfg: { ...CFG, effort: 'low', model: 'claude-opus-5-5' } }); m.push(user('quatre'));
  await turn(m, { cfg: { ...CFG, effort: 'low', model: 'claude-opus-5-5' }, system: 'AUTRES' });
  assert.equal(hows(), 'create create create create');
});
test('S5. Une erreur ordinaire (modèle inconnu, clé refusée) est dite comme avant, après un seul envoi', async () => {
  refuse = () => ({ status: 404, message: 'model: claude-x' });
  await assert.rejects(turn([user('un')]), { code: 'model_not_found' });
  refuse = () => ({ status: 401, message: 'invalid x-api-key' });
  await assert.rejects(turn([user('un')]), { code: 'key_rejected' });
  assert.equal(seen.length, 2);
});
test('S6. Passerelle, réglage éteint ou discussion non donnée : pas d\'option', async () => {
  await turn([user('un')], { cfg: { ...CFG, minimal: true } });
  await turn([user('un')], { cfg: { ...CFG, threads: false } });
  await turn([user('un')], { conv: null });
  assert.equal(hows(), 'sans sans sans');
});
test('S7. Flux interrompu avant sa fin : la réponse n\'est pas continuée', async () => {
  const m = [user('un')]; cut = true; await turn(m); cut = false;
  m.push(user('deux')); await turn(m);
  assert.equal(hows(), 'create create');
});
test('S8. Autre refus 400 avec l\'option : une fois sans elle, puis plus d\'option dans cette discussion', async () => {
  refuse = (b) => (b.thread ? { status: 400, message: 'something is not supported' } : null);
  const m = [user('un')]; await turn(m); m.push(user('deux')); await turn(m);
  assert.equal(hows(), 'create sans sans');
});
test('S9. Deux discussions ne se mélangent pas', async () => {
  const a = [user('un')]; const c = [user('un')];
  await turn(a, { conv: 'a' }); await turn(c, { conv: 'c' });
  a.push(user('deux')); c.push(user('trois'));
  await turn(a, { conv: 'a' }); await turn(c, { conv: 'c' });
  assert.equal(hows(), 'create create continue continue');
  assert.equal(seen[2].full[1].content[1].text, 'réponse 1');
  assert.equal(seen[3].full[1].content[1].text, 'réponse 2');
});
