// Fake live transcription services (Dec 30 2026): Fish, Google and OpenAI, each speaking its
// documented protocol, on the local loop only. No real key, nothing leaves the machine.
//
//  - The text of each sentence comes from a queue filled by the test (`say`). It is only written
//    while sound really arrives: one more word per 170 ms of speech received, so a sentence whose
//    beginning is lost shows in `heard` (speech received, in ms).
//  - A sentence cut by a closed connection goes back to the head of the queue.
//  - Failures are asked for by the test: mintStatus/mintBody (key refused), dropAfterMs (closes in
//    the middle of a sentence, once), mute (no answer any more after the words).
import { acceptWebSocket } from '../gateway/mokal-mcp.mjs';
import { encode, decode } from '../extension/lib/msgpack.js';

const LOUD = 0.02;
const WORD_MS = 170;
const QUIET_MS = 700; // Fish: silence that ends a sentence

function frame(op, payload) {
  const n = payload.length;
  const head = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : null;
  if (!head) throw new Error('message trop long pour le faux service');
  return Buffer.concat([head, payload]);
}

// 16-bit samples → speech and silence, per block of 20 ms.
function meter(rate, onBlock) {
  const size = rate / 50;
  let rest = Buffer.alloc(0);
  return (bytes) => {
    rest = Buffer.concat([rest, bytes]);
    while (rest.length >= size * 2) {
      let sum = 0;
      for (let i = 0; i < size; i++) { const x = rest.readInt16LE(i * 2) / 32768; sum += x * x; }
      rest = rest.subarray(size * 2);
      onBlock(Math.sqrt(sum / size) > LOUD);
    }
  };
}

export function sttFakes({ now }) {
  const service = () => ({ mintStatus: 200, mintBody: null, mints: [], tokens: new Set(), locked: new Map(), sessions: [], heard: [], queue: [], dropAfterMs: 0, mute: false, get current() { return this.sessions.at(-1) ?? null; }, say(...texts) { this.queue.push(...texts.map((x) => (typeof x === 'string' ? { text: x } : x))); } });
  const S = { fish: service(), gemini: service(), openai: service() };

  // One sentence, as the service hears it.
  function turn(svc) {
    const item = svc.queue.shift() ?? { text: '' };
    const words = item.text.split(' ');
    return {
      item, speechMs: 0, shown: 0, final: false,
      // One more block of speech: the words so far when there is a new one, null otherwise.
      grow() {
        this.speechMs += 20;
        const n = Math.min(words.length, Math.floor(this.speechMs / WORD_MS));
        if (n <= this.shown || !item.text) return null;
        this.shown = n;
        return words.slice(0, n).join(' ');
      },
      last() { return words[this.shown - 1]; },
      close() { this.final = true; svc.heard.push({ text: item.text, speechMs: this.speechMs, at: Date.now() }); return item; },
      giveBack() { if (!this.final && item.text) svc.queue.unshift(item); },
    };
  }

  async function body(req) { let raw = ''; for await (const c of req) raw += c; return raw ? JSON.parse(raw) : null; }

  // The key is exchanged for a token that opens one connection.
  async function mint(req, res, svc, ok, refused) {
    const rec = { at: now(), headers: { ...req.headers }, url: req.url, body: await body(req) };
    svc.mints.push(rec);
    res.setHeader('content-type', 'application/json');
    if (svc.mintStatus !== 200) { res.statusCode = svc.mintStatus; res.end(JSON.stringify(svc.mintBody ?? refused)); return; }
    const token = `ek_test_${Math.random().toString(36).slice(2)}`;
    svc.tokens.add(token);
    if (rec.body?.bidiGenerateContentSetup) svc.locked.set(token, rec.body.bidiGenerateContentSetup);
    res.end(JSON.stringify(ok(token, rec.body)));
  }
  async function http(req, res, url) {
    if (req.method !== 'POST') return false;
    if (url.pathname === '/fish/v1/auth/tokens') await mint(req, res, S.fish, (token, b) => ({ token, expires_in: b.ttl_seconds ?? 60 }), { message: 'refusé (test)' });
    else if (url.pathname === '/gemini/v1beta/auth_tokens') await mint(req, res, S.gemini, (name) => ({ name }), { error: { message: 'refusé (test)' } });
    else if (url.pathname === '/openai/v1/realtime/client_secrets') await mint(req, res, S.openai, (value, b) => ({ value, session: b.session }), { error: { message: 'refusé (test)' } });
    else return false;
    return true;
  }

  // Opens the connection, or refuses it: unknown token, or already used.
  function open(req, socket, svc, token, pickProtocol) {
    const x = { at: Date.now(), url: req.url, protocols: String(req.headers['sec-websocket-protocol'] ?? ''), headers: { ...req.headers }, tokenOk: svc.tokens.delete(token), types: [], bytes: 0, badFrames: 0, closed: null, turn: null };
    svc.sessions.push(x);
    if (!x.tokenOk) { acceptWebSocket(req, socket, { status: [401, 'Unauthorized'] }); return null; }
    const ws = acceptWebSocket(req, socket, { pickProtocol });
    x.close = (code, reason = '') => { x.gone = true; x.turn?.giveBack(); x.turn = null; ws.close(code, reason); };
    x.json = (o) => ws.send(JSON.stringify(o));
    x.binary = (buf) => { if (!ws.closed) socket.write(frame(2, Buffer.from(buf))); };
    x.got = (type) => { if (x.types.at(-1) !== type) x.types.push(type); };
    ws.onclose = (code, reason) => { x.turn?.giveBack(); x.turn = null; x.closed ??= { at: Date.now(), code, reason }; };
    x.ws = ws;
    return x;
  }
  const dropNow = (svc, t) => { if (!svc.dropAfterMs || t.speechMs < svc.dropAfterMs) return false; svc.dropAfterMs = 0; return true; };

  // Fish: MessagePack in binary frames. "auto": it hears where a sentence ends; "manual": we say.
  function fish(req, socket, url) {
    const svc = S.fish;
    const [scheme, token] = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((s) => s.trim());
    const x = open(req, socket, svc, scheme === 'bearer' ? token : null, (l) => (l.includes('bearer') ? 'bearer' : null));
    if (!x) return;
    x.model = url.searchParams.get('model');
    const send = (m) => x.binary(encode(m));
    let index = 0;
    let quiet = 0;
    let taken = false;
    let doubt = 0; // speech not long enough to open a sentence yet
    const auto = () => x.config.turn_detection?.mode === 'auto';
    const commit = (reason) => {
      const t = x.turn;
      if (!t || (svc.mute && reason !== 'restart')) return;
      const user = !auto() || t.item.user !== false;
      if (auto() && user && !taken) send({ type: 'user_turn_taken', turn_index: index, audio_ms: 0 });
      if (reason === 'restart') { t.giveBack(); send({ type: 'committed', turn_index: index, text: t.item.text.split(' ').slice(0, t.shown).join(' '), reason: 'finalize', degraded: false, user_turn: user, turn_kind: user ? 'user' : 'other' }); }
      else send({ type: 'committed', turn_index: index, text: t.close().text, reason, degraded: false, user_turn: user, turn_kind: user ? 'user' : 'other' });
      x.turn = null;
      index++;
    };
    const hear = meter(16000, (loud) => {
      if (x.gone) return;
      if (loud) {
        quiet = 0;
        if (!x.turn) {
          doubt += 20;
          if (doubt < 60) return;
          x.turn = turn(svc);
          x.turn.speechMs = doubt - 20;
          taken = false;
          send({ type: 'speech_start', turn_index: index, audio_ms: 0 });
        }
        const t = x.turn;
        const text = t.grow();
        if (auto() && !taken && t.speechMs >= 300 && t.item.user !== false) { taken = true; send({ type: 'user_turn_taken', turn_index: index, audio_ms: t.speechMs }); }
        if (text && x.config.results?.drafts) send({ type: 'draft', turn_index: index, text, settled_text: '', audio_ms: t.speechMs });
        if (dropNow(svc, t)) { // a restart, as documented
          send({ type: 'error', code: 503, error_type: 'server_restarting', message: 'server restarting (test)', recoverable: true });
          commit('restart');
          x.close(1012);
        }
      } else {
        doubt = 0;
        if (x.turn && auto() && (quiet += 20) >= QUIET_MS) commit('eot');
      }
    });
    x.ws.onmessage = (text, raw) => {
      let m = null;
      try { m = raw ? decode(new Uint8Array(raw)) : null; } catch { /* unreadable */ }
      if (!m) { x.badFrames++; if (!x.config) x.close(4400, 'invalid_config'); return; }
      x.got(m.type);
      if (m.type === 'finalize') svc.finalizedAt = Date.now();
      if (!x.config) {
        if (m.type !== 'config') { x.badFrames++; x.close(4400, 'invalid_config'); return; }
        x.config = m;
        send({ type: 'session_started', session_id: 'sess_fish', request_id: 'req_test', config: m, limits: {} });
      } else if (m.type === 'audio') { x.bytes += m.data.length; hear(Buffer.from(m.data)); }
      else if (m.type === 'finalize') commit('finalize');
      else if (m.type === 'audio_done') {
        if (svc.mute) return;
        commit('audio_done');
        send({ type: 'session_done', stats: {} });
        x.close(1000);
      }
    };
  }

  // Google: JSON; its answers come as bytes. We say where a sentence starts and ends, if the setup in
  // force turns its own detection off. As its reference says, a setup given with the token is the only
  // one in force: the connection's is ignored (Dec 30 2026: this fake did not do it, and the first
  // real trial got no text). Its own detection waits for silence in the sound it receives.
  function gemini(req, socket, url) {
    const svc = S.gemini;
    const x = open(req, socket, svc, url.searchParams.get('access_token'), () => null);
    if (!x) return;
    const send = (m) => x.binary(Buffer.from(JSON.stringify(m)));
    const manual = () => x.config?.realtimeInputConfig?.automaticActivityDetection?.disabled === true;
    let quiet = 0;
    const end = () => {
      const { text } = x.turn.close();
      x.turn = null;
      if (text) send({ serverContent: { inputTranscription: { text } } });
      // Both ends, one after the other.
      send({ serverContent: { generationComplete: true } });
      setTimeout(() => send({ serverContent: { turnComplete: true } }), 60);
    };
    const hear = meter(16000, (loud) => {
      if (!manual()) {
        if (loud) { x.turn ??= turn(svc); quiet = 0; } else if (x.turn && ++quiet >= 40) { quiet = 0; end(); return; }
      }
      const t = x.turn;
      if (!t || !loud) return;
      const text = t.grow();
      if (text) send({ serverContent: { interimInputTranscription: { text } } });
      if (dropNow(svc, t)) { send({ goAway: { timeLeft: '0.2s' } }); setTimeout(() => x.close(1000, 'session over'), 200); }
    });
    x.ws.onmessage = (raw) => {
      const m = JSON.parse(raw);
      const r = m.realtimeInput;
      x.got(m.setup ? 'setup' : Object.keys(r ?? { inconnu: 1 })[0]);
      if (m.setup) { x.config = svc.locked.get(url.searchParams.get('access_token')) ?? m.setup; send({ setupComplete: {} }); }
      else if (r?.activityStart && manual()) { x.turn?.giveBack(); x.turn = turn(svc); }
      else if (r?.audio) { const b = Buffer.from(r.audio.data, 'base64'); x.bytes += b.length; hear(b); }
      else if (r?.activityEnd && manual() && x.turn && !svc.mute) end();
    };
  }

  // OpenAI: JSON. The first sound opens an item, "commit" ends it.
  function openai(req, socket, url) {
    const svc = S.openai;
    const offered = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((s) => s.trim());
    const token = offered.find((p) => p.startsWith('openai-insecure-api-key.'))?.slice('openai-insecure-api-key.'.length);
    const x = open(req, socket, svc, offered.includes('realtime') && url.searchParams.get('intent') === 'transcription' ? token : null, () => 'realtime');
    if (!x) return;
    let n = 0;
    const hear = meter(24000, (loud) => {
      const t = x.turn;
      if (!loud || !t) return;
      const had = t.shown;
      const text = t.grow();
      if (text) x.json({ type: 'conversation.item.input_audio_transcription.delta', item_id: t.id, delta: `${had ? ' ' : ''}${t.last()}` });
      if (dropNow(svc, t)) x.close(1001, 'session expired');
    });
    x.ws.onmessage = (raw) => {
      const m = JSON.parse(raw);
      x.got(m.type);
      if (m.type === 'input_audio_buffer.append') {
        if (!x.turn) { x.turn = turn(svc); x.turn.id = `item_${++n}`; }
        const b = Buffer.from(m.audio, 'base64');
        x.bytes += b.length;
        hear(b);
      } else if (m.type === 'input_audio_buffer.commit') {
        if (!x.turn) { x.json({ type: 'error', error: { code: 'input_audio_buffer_commit_empty', message: 'buffer empty' } }); return; }
        const { id } = x.turn;
        if (svc.mute) return;
        const { text } = x.turn.close();
        x.turn = null;
        x.json({ type: 'input_audio_buffer.committed', item_id: id });
        setTimeout(() => x.json({ type: 'conversation.item.input_audio_transcription.completed', item_id: id, transcript: text }), 80);
      }
    };
    x.json({ type: 'session.created', session: { type: 'transcription' } });
  }

  function upgrade(req, socket, url) {
    if (url.pathname === '/fish/v1/asr/realtime') fish(req, socket, url);
    else if (/^\/gemini\/ws\/google\..*BidiGenerateContentConstrained$/.test(url.pathname)) gemini(req, socket, url);
    else if (url.pathname === '/openai/v1/realtime') openai(req, socket, url);
    else return false;
    return true;
  }

  return { ...S, http, upgrade };
}
