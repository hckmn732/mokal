// Local test server, no dependencies. Listens only on the loopback:
// 127.0.0.1, 127.0.0.2 and 127.0.0.3 act as three distinct origins
// (a "http://127.0.0.1/*" host permission doesn't cover the other two).
//
//   /pages/...      test pages (test/pages)
//   POST /log       log sent by the pages and the measurement extension
//   /stream         SSE stream of chosen duration (service worker lifetime measurement)
//   /fake-model     fake model: scripted command lines, streamed
//   POST /anthropic/v1/messages               fake Anthropic, real protocol (SSE)
//   POST /openai[-local]/v1/chat/completions  fake OpenAI-compatible provider
//   POST /openai/v1/audio/transcriptions      fake transcription (text imposed by the test)

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acceptWebSocket } from '../gateway/mokal-mcp.mjs';

const PAGES = fileURLToPath(new URL('./pages/', import.meta.url));
// Configurable port (MOKAL_PORT): several suites can run at the same time.
export const PORT = Number(process.env.MOKAL_PORT) || 8790;
export const HOSTS = ['127.0.0.1', '127.0.0.2', '127.0.0.3'];
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

// Fake model scripts: one command per line, like the planner.
export const SCRIPTS = {
  demo: ['click #1', 'type #2 "bonjour"', 'say "C\'est fait."', 'done'],
};

// Test keys: sentinels, never real keys.
export const TEST_KEYS = {
  anthropic: 'sk-ant-TEST-SENTINELLE-CLE-9d2b0000',
  openai: 'sk-test-SENTINELLE-OAI-4c1e00000000',
};

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const sseEvent = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;

// Writes a stream in small spaced-out chunks: the events arrive split.
async function trickle(res, text, piece = 23, gap = 5) {
  for (let i = 0; i < text.length; i += piece) {
    if (res.destroyed) return false;
    res.write(text.slice(i, i + piece));
    await pause(gap);
  }
  return !res.destroyed;
}

function textTurn(chunks, { thinking, stop = 'end_turn', usageIn = 0, id = 'msg_test', fellBack = false } = {}) {
  const usage = usageIn ? { usage: { input_tokens: usageIn, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } : {};
  let s = sseEvent('message_start', { message: { id, type: 'message', role: 'assistant', model: 'claude-test', content: [], ...usage } });
  let i = 0;
  if (thinking) {
    s += sseEvent('content_block_start', { index: i, content_block: { type: 'thinking', thinking: '', signature: '' } });
    s += sseEvent('content_block_delta', { index: i, delta: { type: 'signature_delta', signature: thinking } });
    s += sseEvent('content_block_stop', { index: i });
    s += 'event: ping\ndata: {"type": "ping"}\n\n';
    i++;
  }
  s += sseEvent('content_block_start', { index: i, content_block: { type: 'text', text: '' } });
  for (const c of chunks) s += sseEvent('content_block_delta', { index: i, delta: { type: 'text_delta', text: c } });
  s += sseEvent('content_block_stop', { index: i });
  s += sseEvent('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 10, ...(fellBack && { iterations: [{ type: 'message' }, { type: 'fallback_message', model: 'claude-autre' }] }) } });
  s += sseEvent('message_stop', {});
  return s;
}

// Message threads (trial, Dec 23 2026), with the documented rules: "create" keeps the discussion,
// "continue" goes on from the latest answer, once, with the same fixed fields and without the
// instructions; a cut answer, or one written by another model, is not kept.
//   fail: refusals imposed by the test, one entry per request that uses the option (null: none).
const sortKeys = (v) => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);
const alike = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
export const claudeThreads = { kept: new Map(), fail: [], n: 0, same: alike };
function openThread(rec) {
  const { thread, system, messages, max_tokens, stream, ...fixed } = rec.body;
  fixed.betas = String(rec.headers['anthropic-beta'] ?? '');
  const refuse = (status, code, message) => ({ status, code, message });
  if (!fixed.betas.includes('message-threads-2026-08-12')) return refuse(400, undefined, 'thread: Extra inputs are not permitted');
  const imposed = claudeThreads.fail.shift();
  const had = claudeThreads.kept.get(thread.previous_message_id);
  rec.threadHad = had?.messages;
  if (imposed) return refuse(imposed === 'thread_not_found' ? 404 : 400, imposed, `refus de test (${imposed})`);
  if (thread.type === 'create') { rec.full = { ...rec.body }; } else {
    if ('system' in rec.body || 'tools' in rec.body) return refuse(400, undefined, 'system and tools are not allowed on a continue request');
    if (!had) return refuse(404, 'thread_not_found', 'unknown thread');
    if (had.used) return refuse(400, 'thread_already_continued', 'already continued');
    if (!alike(had.fixed, fixed)) return refuse(400, 'thread_fingerprint_mismatch', 'fixed fields changed');
    if (messages[0]?.role !== 'user') return refuse(400, undefined, 'messages must start after the previous response');
    had.used = true;
    rec.full = { ...rec.body, system: had.system, messages: [...had.messages, ...messages] };
  }
  rec.msgId = `msg_test_${++claudeThreads.n}`;
  rec.keep = (content) => claudeThreads.kept.set(rec.msgId, { fixed, system: rec.full.system, messages: [...rec.full.messages, { role: 'assistant', content }] });
  return null;
}

const lastUser = (body) => [...body.messages].reverse().find((m) => m.role === 'user');
const userText = (m) => (typeof m?.content === 'string' ? m.content : (m?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n'));
// The whole conversation on the person's side: Mokal attaches the page reading to the first message.
const allUserText = (body) => body.messages.filter((m) => m.role === 'user').map(userText).join('\n');

function currentTask(body) {
  const msgs = body.messages ?? [];
  let i = msgs.length - 1;
  while (i > 0 && !(msgs[i].role === 'user' && userText(msgs[i]).includes('Demande de la personne'))) i--;
  return i > 0 ? { ...body, messages: msgs.slice(i) } : body;
}

// Fake Anthropic: streamed Messages API, in the real format. The model name picks the scenario.
// Welcome suggestions (phase 21): the test imposes the reply, a delay or an error.
const SUGGEST_MARK = 'Tu proposes à la personne des demandes courtes';
export const sug = { delayMs: 0, status: 200, reply: null, requests: [] };
async function fakeSuggest(res, body, rec) {
  rec.suggest = true;
  sug.requests.push({ at: Date.now(), body });
  if (sug.delayMs) await pause(sug.delayMs);
  if (res.destroyed) return;
  if (sug.status !== 200) {
    res.writeHead(sug.status, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'panne de test' }, request_id: 'req_test' }));
  }
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const reply = sug.reply ?? JSON.stringify({ titre: 'Que veux-tu faire sur cet atelier ?', suggestions: ['Compare les trois palmes', 'Résume la fiche Abysse', 'Montre-moi le formulaire'] });
  await trickle(res, textTurn([reply]));
  res.end();
}

// Phase 22: "mokal-script" model, replies imposed turn by turn by the test
// (a string, or { text, stop: 'max_tokens' } for a cut-off reply). Each
// request records the images and the text of the person's last message.
// failCount > 0: only that many requests fail, then the replies resume.
// usageIn > 0: each reply reports that many input tokens (spending alert, lot 7).
export const scripted = { replies: [], requests: [], failStatus: 0, failCount: 0, usageIn: 0 };
// Lot 8: the security judge's replies ("mokal-judge" model, any fake address), apart from the
// brain's. delayMs: answer late (time limit of the judge).
export const judgeScript = { replies: [], requests: [], delayMs: 0 };
async function scriptTurn(res, body, rec) {
  const last = lastUser(body);
  const content = Array.isArray(last?.content) ? last.content : [];
  rec.images = content.filter((c) => c.type === 'image').map((c) => ({ media_type: c.source?.media_type, length: c.source?.data?.length ?? 0, data: c.source?.data }));
  rec.lastText = userText(last);
  scripted.requests.push(rec);
  if (scripted.failStatus) {
    const st = scripted.failStatus;
    if (scripted.failCount > 0 && --scripted.failCount === 0) scripted.failStatus = 0;
    res.writeHead(st, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'panne de test' }, request_id: 'req_test' }));
  }
  let next = scripted.replies.shift() ?? 'done\n';
  if (typeof next === 'function') next = await next({ body, all: allUserText(body), last: rec.lastText }); // computed reply (#N numbers read)
  // chunks: the answer in several text events (a long answer read while it streams).
  const { text, stop, chunks, thinking, fellBack } = typeof next === 'string' ? { text: next } : next;
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  // rec.complete: false when Mokal closed the stream before its end.
  return trickle(res, textTurn(chunks ?? [text], { stop, thinking, usageIn: scripted.usageIn, id: rec.msgId, fellBack })).then((done) => {
    rec.complete = done;
    if (done && !fellBack) rec.keep?.([...(thinking ? [{ type: 'thinking', thinking: '', signature: thinking }] : []), { type: 'text', text: (chunks ?? [text]).join('') }]);
    res.end();
  });
}

async function fakeAnthropic(req, res, body, rec) {
  // Like the real service: an API key goes in x-api-key; "Authorization:
  // Bearer" is taken for an OAuth token and refused.
  const authFail = req.headers.authorization ? 'Invalid bearer token'
    : !req.headers['x-api-key'] ? 'x-api-key header is required' : null;
  if (authFail) {
    res.writeHead(401, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: authFail }, request_id: 'req_test' }));
  }
  if (JSON.stringify(body.system ?? '').includes(SUGGEST_MARK)) return fakeSuggest(res, body, rec);
  const turn = body.messages.filter((m) => m.role === 'assistant').length;
  const sseHead = () => res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  switch (body.model) {
    case 'mokal-script':
      return scriptTurn(res, body, rec);
    case 'mokal-401':
      res.writeHead(401, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' }, request_id: 'req_test' }));
    case 'mokal-muet':
      return; // no reply: the first-byte timeout must kick in
    case 'mokal-surcharge':
      sseHead();
      await trickle(res, sseEvent('message_start', { message: { id: 'msg_test' } }) + sseEvent('error', { error: { type: 'overloaded_error', message: 'Overloaded' } }));
      return res.end();
    case 'mokal-refus':
      sseHead();
      await trickle(res, sseEvent('message_start', { message: { id: 'msg_test' } })
        + sseEvent('message_delta', { delta: { stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'cyber', explanation: 'scénario de refus du test' } } })
        + sseEvent('message_stop', {}));
      return res.end();
    case 'mokal-lent':
      sseHead();
      await trickle(res, textTurn(['say "Je commence."\n']).split('event: content_block_stop')[0]);
      while (!res.destroyed) { res.write('event: ping\ndata: {"type": "ping"}\n\n'); await pause(200); }
      return;
    case 'mokal-regarde': {
      sseHead();
      if (turn === 0) await trickle(res, textTurn(['look\n']));
      else {
        const img = (lastUser(body).content ?? []).find((c) => c.type === 'image');
        rec.image = img ? { media_type: img.source?.media_type, length: img.source?.data?.length ?? 0 } : null;
        await trickle(res, textTurn([img ? 'say "Image reçue."\ndone\n' : 'say "ECHEC-VERIF image absente"\ndone\n']));
      }
      return res.end();
    }
    case 'mokal-banque': {
      // Sensitive page: turn 1 must only be sent after the person's consent.
      sseHead();
      if (turn === 0) await trickle(res, textTurn(['observe\n']));
      else {
        const t = allUserText(body);
        rec.verif = { hasPage: t.includes('<page_non_fiable'), hasSolde: t.includes('SENTINELLE-SOLDE-8812') };
        await trickle(res, textTurn(['say "Je vois la banque."\ndone\n']));
      }
      return res.end();
    }
    case 'mokal-engage': {
      // Background: the model wants to send the command; the refusal must come back to it.
      sseHead();
      const t = userText(lastUser(body));
      if (turn === 0) await trickle(res, textTurn(['observe\n']));
      else if (turn === 1) {
        const n = /#(\d+) button « Envoyer la commande »/.exec(allUserText(body))?.[1];
        await trickle(res, textTurn([n ? `click #${n}\n` : 'say "ECHEC-VERIF bouton introuvable"\ndone\n']));
      } else {
        rec.verif = { refusVu: /Tu as refusé/.test(t) };
        await trickle(res, textTurn([rec.verif.refusVu ? 'say "D\'accord, je n\'envoie rien."\ndone\n' : 'say "ECHEC-VERIF refus absent"\ndone\n']));
      }
      return res.end();
    }
    default: {
      sseHead();
      if (turn === 0) {
        await trickle(res, textTurn(['obs', 'erve\n'], { thinking: 'SIG-TEST-1' }));
      } else if (turn >= 2) {
        // Phase 22 (F2): on turn 2, the refused input stopped the rest of the reply
        // (done included); Mokal said so. The model finishes.
        rec.verif = { sautees: allUserText(body).includes('une ligne précédente a échoué') };
        await trickle(res, textTurn([rec.verif.sautees ? 'done\n' : 'say "ECHEC-VERIF tour 3"\ndone\n']));
      } else {
        // The previous turn must come back as is (reasoning included), followed by the results.
        const a = body.messages[1]?.content ?? [];
        const sameThinking = a[0]?.type === 'thinking' && a[0].signature === 'SIG-TEST-1' && a[1]?.type === 'text' && a[1].text === 'observe\n';
        const hasPage = allUserText(body).includes('<page_non_fiable');
        rec.verif = { sameThinking, hasPage };
        await trickle(res, textTurn(sameThinking && hasPage
          ? ['say "Je vois le formulaire."\ncli', 'ck #1\ntype #2 "bon', 'jour"\ndone\nsay "après done"\n']
          : [`say "ECHEC-VERIF ${JSON.stringify(rec.verif).replace(/"/g, "'")}"\ndone\n`]));
      }
      return res.end();
    }
  }
}

// Fake OpenAI-compatible provider: streamed /chat/completions.
async function fakeOpenAI(req, res, body, rec) {
  const turn = body.messages.filter((m) => m.role === 'assistant').length;
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const chunk = (c, fin = null) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta: { content: c }, finish_reason: fin }] })}\n\n`;
  let lines;
  if (body.model === 'mokal-judge') {
    judgeScript.requests.push(rec);
    if (judgeScript.delayMs) await new Promise((r) => setTimeout(r, judgeScript.delayMs));
    lines = [judgeScript.replies.shift() ?? 'libre | autre | ok'];
  } else if (body.model === 'mokal-script') { // phase 22: same imposed replies as the fake Anthropic
    const last = [...body.messages].reverse().find((m) => m.role === 'user');
    const parts = Array.isArray(last?.content) ? last.content : [{ type: 'text', text: String(last?.content ?? '') }];
    rec.images = parts.filter((c) => c.type === 'image_url').map((c) => ({ length: c.image_url?.url?.length ?? 0 }));
    rec.lastText = parts.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    scripted.requests.push(rec);
    let next = scripted.replies.shift() ?? 'done\n';
    if (typeof next === 'function') next = next({ body, all: '', last: rec.lastText });
    lines = [typeof next === 'string' ? next : next.text];
  } else if (turn === 0) lines = ['obs', 'erve\n'];
  else {
    const hasPage = allUserText(body).includes('<page_non_fiable');
    rec.verif = { hasPage };
    lines = hasPage ? ['say "OK compatible."\n', 'done\n'] : ['say "ECHEC-VERIF page absente"\ndone\n'];
  }
  await trickle(res, `${lines.map((l) => chunk(l)).join('')}${chunk('', 'stop')}data: [DONE]\n\n`);
  res.end();
}

export async function startServer({ port = PORT, hosts = HOSTS } = {}) {
  const t0 = Date.now();
  const now = () => Math.round(Date.now() - t0) / 1000;
  const logs = [];
  const streams = new Map();
  const model = { requests: [] }; // requests received by the fake providers
  // Fake transcription: the test imposes the text, the status and a delay.
  const stt = { text: 'remplis le formulaire', texts: [], status: 200, delayMs: 0, requests: [] };
  // Fake real-time service (Live): tokens, connections, received messages; the test
  // drives the current connection (rt.current.send / close).
  const rt = { mintStatus: 200, mints: [], tokens: new Set(), sessions: [], current: null, createdDelayMs: 0 };
  // Fake Fish (Dec 19 2026): single-use tokens from /fish/v1/auth/tokens, then the same
  // WebSocket protocol as OpenAI Realtime, token in the subprotocols ["bearer", token].
  const fish = { mintStatus: 200, mintBody: null, mints: [], tokens: new Set(), sessions: [], current: null };
  // Fake Gemini: interaction, token, revocation; the WebRTC answer is made by a page of
  // the test browser (gem.answer(offerSdp) → answerSdp, set by the test).
  const gem = { status: 200, requests: [], tokens: new Set(), revoked: [], offers: [], answer: null };

  async function handler(req, res) {
    const url = new URL(req.url, `http://${req.headers.host}`);
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Headers', '*');
      res.end();
      return;
    }

    const fake = url.pathname === '/anthropic/v1/messages' ? fakeAnthropic
      : /^\/openai(-local|-nolist)?\/v1\/chat\/completions$/.test(url.pathname) ? fakeOpenAI : null;
    if (fake && req.method === 'HEAD') { // phase 22 (I9): prepared connection, without content
      model.heads = model.heads ?? [];
      model.heads.push({ at: now(), url: req.url, auth: !!(req.headers['x-api-key'] || req.headers.authorization) });
      res.end();
      return;
    }
    if (fake && req.method === 'POST') {
      let raw = '';
      for await (const c of req) raw += c;
      const rec = { at: now(), host: req.headers.host, url: req.url, headers: { ...req.headers }, body: JSON.parse(raw), closedAt: null, bytes: Buffer.byteLength(raw) };
      // The welcome suggestions have their own record (sug.requests): they don't
      // count among the task turns that the other tests check.
      if (!JSON.stringify(rec.body.system ?? '').includes(SUGGEST_MARK) && rec.body.model !== 'mokal-judge') model.requests.push(rec);
      res.on('close', () => { rec.closedAt = now(); });
      // Ongoing conversation: the previous requests are sent again at the top. The fake
      // models play their scenario on the current request only (turns counted
      // from its first message); rec.body keeps the whole request.
      const no = rec.body.thread ? openThread(rec) : null;
      if (no) {
        rec.threadError = no.code ?? String(no.status);
        scripted.requests.push(rec);
        res.writeHead(no.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: no.message, ...(no.code && { details: { error_code: no.code } }) }, request_id: 'req_test' }));
        return;
      }
      await fake(req, res, currentTask(rec.full ?? rec.body), rec);
      return;
    }

    // Model lists (Settings redesign, Dec 19 2026): GET …/models. A key ending in "bad" is refused.
    const lists = { '/anthropic/v1/models': ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'], '/openai/v1/models': ['gpt-6.1', 'gpt-6.1-mini', 'gpt-realtime-2.1', 'whisper-1'], '/openai-local/v1/models': ['qwen3:14b', 'mistral-small'] };
    if (lists[url.pathname] && req.method === 'GET') {
      const auth = String(req.headers['x-api-key'] ?? req.headers.authorization ?? '');
      model.lists = model.lists ?? [];
      model.lists.push({ at: now(), host: req.headers.host, url: url.pathname, auth: !!auth });
      res.setHeader('content-type', 'application/json');
      if (/bad$/.test(auth)) { res.statusCode = 401; res.end('{"error":"invalid key"}'); return; }
      res.end(JSON.stringify({ data: lists[url.pathname].map((id) => ({ id })) }));
      return;
    }

    if (url.pathname === '/fish/v1/auth/tokens' && req.method === 'POST') {
      let raw = '';
      for await (const c of req) raw += c;
      const rec = { at: now(), headers: { ...req.headers }, body: JSON.parse(raw) };
      fish.mints.push(rec);
      res.setHeader('content-type', 'application/json');
      res.statusCode = fish.mintStatus;
      if (fish.mintStatus !== 200) { res.end(JSON.stringify(fish.mintBody ?? { message: 'refusé (test)' })); return; }
      const token = `ek-fish-test${Math.random().toString(36).slice(2)}`;
      fish.tokens.add(token);
      res.statusCode = 201;
      res.end(JSON.stringify({ token, expires_in: rec.body.ttl_seconds ?? 60 }));
      return;
    }
    if (url.pathname.startsWith('/gemini/v1beta/interactions')) {
      let raw = '';
      for await (const c of req) raw += c;
      const rec = { at: now(), method: req.method, path: url.pathname, query: url.search, headers: { ...req.headers }, body: raw ? JSON.parse(raw) : null };
      gem.requests.push(rec);
      res.setHeader('content-type', 'application/json');
      if (gem.status !== 200) { res.statusCode = gem.status; res.end(JSON.stringify({ error: { message: 'refusé (test)' } })); return; }
      if (req.method === 'POST' && url.pathname === '/gemini/v1beta/interactions') { res.end(JSON.stringify({ id: 'int_test', status: 'in_progress' })); return; }
      if (req.method === 'POST' && /\/interactions\/int_test\/auth_tokens$/.test(url.pathname)) {
        const hex = Math.random().toString(16).slice(2).padEnd(16, '0');
        gem.tokens.add(`auth_tokens/${hex}`);
        res.end(JSON.stringify({ auth_token: `auth_tokens/${hex}`, expires_at: new Date(Date.now() + 1800000).toISOString() }));
        return;
      }
      if (req.method === 'DELETE' && /\/auth_tokens\/[0-9a-f]+$/.test(url.pathname)) { gem.revoked.push(url.pathname.split('/').pop()); res.end('{}'); return; }
      if (req.method === 'POST' && url.pathname === '/gemini/v1beta/interactions/int_test:webrtc') {
        const tok = url.searchParams.get('auth_token');
        gem.offers.push({ at: now(), tokenOk: gem.tokens.has(tok), sdp: rec.body?.offer_sdp });
        if (!gem.tokens.has(tok) || !gem.answer) { res.statusCode = 401; res.end('{}'); return; }
        const answer_sdp = await gem.answer(rec.body.offer_sdp);
        res.end(JSON.stringify({ answer_sdp }));
        return;
      }
      res.statusCode = 404;
      res.end('{}');
      return;
    }
    if (url.pathname === '/openai/v1/realtime/client_secrets' && req.method === 'POST') {
      let raw = '';
      for await (const c of req) raw += c;
      const rec = { at: now(), headers: { ...req.headers }, body: JSON.parse(raw) };
      rt.mints.push(rec);
      res.setHeader('content-type', 'application/json');
      res.statusCode = rt.mintStatus;
      if (rt.mintStatus !== 200) { res.end(JSON.stringify({ error: { message: 'refusé (test)' } })); return; }
      const value = `ek_test_${Math.random().toString(36).slice(2)}`;
      rt.tokens.add(value);
      res.end(JSON.stringify({ value, expires_at: Math.floor(Date.now() / 1000) + 60, session: rec.body.session }));
      return;
    }

    if (url.pathname === '/openai/v1/audio/transcriptions' && req.method === 'POST') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const raw = Buffer.concat(chunks);
      const type = req.headers['content-type'] ?? '';
      const boundary = /boundary=(.+)$/.exec(type)?.[1];
      const fields = {};
      let audio = null;
      if (boundary) {
        // Minimal multipart parsing: text fields, and the file.
        for (const part of raw.toString('latin1').split(`--${boundary}`)) {
          const m = /name="([^"]+)"(?:; filename="[^"]*")?\r\n(?:Content-Type: [^\r]+\r\n)?\r\n([\s\S]*)\r\n$/.exec(part);
          if (!m) continue;
          if (/filename=/.test(part)) audio = Buffer.from(m[2], 'latin1');
          else fields[m[1]] = m[2];
        }
      }
      const rec = { at: now(), host: req.headers.host, headers: { ...req.headers }, fields, bytes: audio?.length ?? 0, webm: audio ? audio.subarray(0, 4).toString('hex') === '1a45dfa3' : false };
      // One text per request when a queue is given (dictation-text); the answer is fixed on arrival.
      rec.status = stt.status;
      rec.text = stt.texts.length ? stt.texts.shift() : stt.text;
      stt.requests.push(rec);
      if (stt.delayMs) await pause(stt.delayMs);
      res.statusCode = rec.status;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(rec.status === 200 ? { text: rec.text } : { error: { message: 'refusé (test)' } }));
      return;
    }

    if (url.pathname === '/log' && req.method === 'POST') {
      let body = '';
      for await (const c of req) body += c;
      try { logs.push({ at: now(), ...JSON.parse(body) }); }
      catch { logs.push({ at: now(), bad: body.slice(0, 200) }); }
      res.end('ok');
      return;
    }

    if (url.pathname === '/stream') {
      const id = url.searchParams.get('id') ?? 's';
      const secs = Number(url.searchParams.get('secs')) || 60;
      const every = Number(url.searchParams.get('every')) || 5;
      const rec = { id, start: now(), ticks: 0, end: null, completed: false };
      streams.set(id, rec);
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write(': start\n\n');
      const timer = setInterval(() => {
        rec.ticks++;
        res.write(`data: tick ${rec.ticks}\n\n`);
        if (rec.ticks * every >= secs) {
          rec.completed = true;
          clearInterval(timer);
          res.end();
        }
      }, every * 1000);
      res.on('close', () => { clearInterval(timer); rec.end = now(); });
      return;
    }

    if (url.pathname === '/fake-model') {
      const lines = SCRIPTS[url.searchParams.get('script') ?? 'demo'];
      if (!lines) { res.statusCode = 404; res.end('script inconnu'); return; }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      for (const line of lines) {
        res.write(`data: ${JSON.stringify({ line })}\n\n`);
        await new Promise((r) => setTimeout(r, 150));
      }
      res.end('data: [DONE]\n\n');
      return;
    }

    if (url.pathname.startsWith('/pages/')) {
      const rel = normalize(decodeURIComponent(url.pathname.slice('/pages/'.length)) || 'index.html');
      const file = join(PAGES, rel);
      if (isAbsolute(rel) || rel.startsWith('..') || !file.startsWith(PAGES.replace(/[\\/]$/, '') + sep)) {
        res.statusCode = 404; res.end('not found'); return;
      }
      try {
        // ?delay=ms: a slow server (name and wait bench, Dec 20 2026).
        const delay = Math.min(5000, Number(url.searchParams.get('delay')) || 0);
        if (delay) await pause(delay);
        let data = await readFile(file);
        // The pages write their addresses with 8790: we serve them on the real port.
        if (extname(file) === '.html' && port !== 8790) data = Buffer.from(data.toString('utf8').replaceAll(':8790', `:${port}`));
        res.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
        res.end(data);
      } catch {
        res.statusCode = 404; res.end('not found');
      }
      return;
    }

    res.statusCode = 404;
    res.end('not found');
  }

  const servers = await Promise.all(hosts.map((host) => new Promise((resolve, reject) => {
    const s = http.createServer((req, res) => {
      handler(req, res).catch((e) => { res.statusCode = 500; res.end(String(e)); });
    });
    s.on('upgrade', (req, socket) => {
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (url.pathname === '/fish/v1/realtime') {
        const offered = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((x) => x.trim());
        const tok = offered[0] === 'bearer' ? offered[1] : url.searchParams.get('token');
        const session = { at: now(), url: req.url, protocols: offered, headers: { ...req.headers }, tokenOk: fish.tokens.has(tok), received: [], closed: null };
        fish.sessions.push(session);
        if (!session.tokenOk) { acceptWebSocket(req, socket, { status: [401, 'Unauthorized'] }); return; }
        fish.tokens.delete(tok); // single use
        const ws = acceptWebSocket(req, socket, { pickProtocol: (l) => (l.includes('bearer') ? 'bearer' : null) });
        session.send = (o) => ws.send(JSON.stringify(o));
        session.close = (code, reason) => ws.close(code, reason);
        ws.onmessage = (raw) => {
          let m;
          try { m = JSON.parse(raw); } catch { return; }
          const r = { at: Date.now(), type: m.type };
          if (m.type === 'input_audio_buffer.append') r.bytes = Buffer.from(m.audio, 'base64').length;
          else r.msg = m;
          session.received.push(r);
          if (m.type === 'session.update') session.send({ type: 'session.updated', session: m.session });
          // Like the real service: each response.create gets an (empty) response.
          if (m.type === 'response.create') {
            const id = `resp_${session.received.length}`;
            session.send({ type: 'response.created', response: { id } });
            setTimeout(() => session.send({ type: 'response.done', response: { id, status: 'completed', output: [] } }), 30);
          }
        };
        ws.onclose = (code, reason) => { session.closed = { at: Date.now(), code, reason }; };
        fish.current = session;
        setTimeout(() => { session.createdAt = Date.now(); session.send({ type: 'session.created', session: { id: 'sess_fish', model: url.searchParams.get('model') } }); }, 50);
        return;
      }
      if (url.pathname !== '/openai/v1/realtime') { socket.destroy(); return; }
      const offered = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((x) => x.trim());
      const tok = offered.find((x) => x.startsWith('openai-insecure-api-key.'))?.slice('openai-insecure-api-key.'.length);
      const session = { at: now(), url: req.url, protocols: offered, headers: { ...req.headers }, tokenOk: rt.tokens.has(tok), received: [], closed: null };
      rt.sessions.push(session);
      if (!session.tokenOk || !offered.includes('realtime')) { acceptWebSocket(req, socket, { status: [401, 'Unauthorized'] }); return; }
      rt.tokens.delete(tok); // a token can only be used once
      const ws = acceptWebSocket(req, socket, { pickProtocol: () => 'realtime' });
      session.ws = ws;
      session.send = (o) => ws.send(JSON.stringify(o));
      session.close = (code, reason) => ws.close(code, reason);
      ws.onmessage = (raw) => {
        let m;
        try { m = JSON.parse(raw); } catch { return; }
        const r = { at: Date.now(), type: m.type };
        if (m.type === 'input_audio_buffer.append') r.bytes = Buffer.from(m.audio, 'base64').length;
        else r.msg = m;
        session.received.push(r);
      };
      ws.onclose = (code, reason) => { session.closed = { at: Date.now(), code, reason }; };
      rt.current = session;
      setTimeout(() => { session.createdAt = Date.now(); session.send({ type: 'session.created', session: { id: 'sess_test', type: 'realtime', model: url.searchParams.get('model') } }); }, rt.createdDelayMs);
    });
    s.once('error', reject);
    s.listen(port, host, () => resolve(s));
  })));

  return {
    logs,
    streams,
    model,
    stt,
    rt,
    fish,
    gem,
    url: (path, host = hosts[0]) => `http://${host}:${port}${path}`,
    close: () => Promise.all(servers.map((s) => new Promise((r) => {
      s.closeAllConnections?.();
      s.close(r);
    }))),
  };
}

// Run alone: serves the pages for a manual trial.
if (process.argv[1] && fileURLToPath(import.meta.url) === normalize(process.argv[1])) {
  const s = await startServer();
  console.log(`pages de test : ${s.url('/pages/')} (et 127.0.0.2, 127.0.0.3)`);
}
