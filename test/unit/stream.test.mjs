import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSSE, LineSplitter, cleanLine } from '../../extension/lib/models/sse.js';

async function collect(chunks) {
  const out = [];
  async function* gen() { for (const c of chunks) yield c; }
  for await (const e of parseSSE(gen())) out.push(e);
  return out;
}

test('SSE : événements coupés n\'importe où, CRLF coupé entre deux morceaux', async () => {
  const raw = 'event: message_start\r\ndata: {"a":1}\r\n\r\n: ping\r\nevent: content_block_delta\ndata: {"b":\ndata: 2}\n\n';
  for (let cut = 1; cut < raw.length; cut++) {
    const evs = await collect([raw.slice(0, cut), raw.slice(cut)]);
    assert.deepEqual(evs, [
      { event: 'message_start', data: '{"a":1}' },
      { event: 'content_block_delta', data: '{"b":\n2}' },
    ], `coupure ${cut}`);
  }
});

test('SSE : un caractère par morceau', async () => {
  const raw = 'data: [DONE]\n\n';
  assert.deepEqual(await collect([...raw]), [{ event: 'message', data: '[DONE]' }]);
});

test('SSE : dernier événement sans ligne vide finale', async () => {
  assert.deepEqual(await collect(['data: x\n\ndata: y']), [{ event: 'message', data: 'x' }, { event: 'message', data: 'y' }]);
});

test('Lignes : rendues dès qu\'elles sont complètes, la dernière à la fin', () => {
  const s = new LineSplitter();
  assert.deepEqual(s.push('obs'), []);
  assert.deepEqual(s.push('erve\nsay "Je'), ['observe']);
  assert.deepEqual(s.push(' vois."\r\nclick #1\n\n'), ['say "Je vois."', 'click #1']);
  assert.deepEqual(s.push('done'), []);
  assert.deepEqual(s.end(), ['done']);
  assert.deepEqual(s.end(), []);
});

test('Lignes : puces, accents graves et clôtures de code nettoyés', () => {
  assert.equal(cleanLine('- observe'), 'observe');
  assert.equal(cleanLine('`click #3`'), 'click #3');
  assert.equal(cleanLine('```'), '');
  assert.equal(cleanLine('   '), '');
});
