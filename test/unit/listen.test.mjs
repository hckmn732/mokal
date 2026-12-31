// Pure parts of the listening (Dec 30 2026): node --test test/unit/listen.test.mjs
// Frozen scenarios (written before the code):
//  U1. MessagePack: known byte sequences of the specification are written and read exactly; bytes
//      stay bytes ("bin", never text or a list), which Fish requires for the sound.
//  U2. MessagePack: a truncated or unknown message is refused, never half read.
//  U3. Resampling 48 kHz → 16 and 24 kHz, piece by piece: right length (±1 sample), no jump at the
//      seams between pieces.
//  U4. Which way to transcribe follows from the settings: Chrome, by file, or live.
//  U5. Price per minute of each service and model; Fish's changes on Jan 1 2027; unknown: null.
//  U6. Speech gate: a click of the mouse opens nothing; a sentence opens a turn with the sound just
//      before it; a short pause does not end it; 1.3 s of silence does.
//  U7. Waiting list: order kept, 5 at most, one can be removed, a sentence already there is not
//      added twice.
//  U8. Spoken media commands recognized in full ("mets la vidéo en pause", "pause", "coupe le son"…);
//      a named video ("mets en pause la vidéo de Kheiron") goes to the brain.
//  U9. whisper-1 at OpenAI's own address becomes the current model; elsewhere it stays.
import test from 'node:test';
import assert from 'node:assert/strict';
import { encode, decode } from '../../extension/lib/msgpack.js';
import { resampler } from '../../extension/offscreen/pcm.js';
import { speechGate } from '../../extension/offscreen/speech-gate.js';
import { sttWay, pricePerMin, currentModel } from '../../extension/lib/stt.js';
import { waitingList } from '../../extension/lib/waiting-list.js';
import { match } from '../../extension/lib/instant.js';

const hex = (u) => Buffer.from(u).toString('hex');
const bytes = (h) => new Uint8Array(Buffer.from(h, 'hex'));

test('U1. MessagePack : octets exacts de la spécification', () => {
  const cases = [
    [null, 'c0'], [false, 'c2'], [true, 'c3'], [0, '00'], [127, '7f'], [128, 'cc80'], [256, 'cd0100'], [65536, 'ce00010000'],
    [-1, 'ff'], [-32, 'e0'], [-33, 'd0df'], [-129, 'd1ff7f'], [1.5, 'cb3ff8000000000000'],
    ['', 'a0'], ['a', 'a161'], ['é', 'a2c3a9'], ['x'.repeat(32), `d920${'78'.repeat(32)}`],
    [[1, 'a'], '9201a161'], [{ a: 1 }, '81a16101'], [new Uint8Array([1, 2, 3]), 'c403010203'],
  ];
  for (const [value, want] of cases) {
    assert.equal(hex(encode(value)), want, `écrire ${JSON.stringify(value)}`);
    assert.deepEqual(decode(bytes(want)), value, `lire ${want}`);
  }
  const sound = new Uint8Array(70000).fill(7);
  const m = encode({ type: 'audio', data: sound });
  assert.ok(hex(m.subarray(0, 40)).includes('c600011170'), 'long son : bin 32');
  const back = decode(m);
  assert.ok(back.data instanceof Uint8Array && back.data.length === 70000 && back.data[69999] === 7);
  assert.deepEqual(decode(encode({ a: { b: [true, null, 'ok', -5, 3.25] } })), { a: { b: [true, null, 'ok', -5, 3.25] } });
  assert.equal(hex(encode({ a: undefined, b: 1 })), '81a16201', 'un champ absent n\'est pas envoyé');
  // Forms a server may use and Mokal never writes.
  assert.equal(decode(bytes('ca3fc00000')), 1.5);
  assert.equal(decode(bytes('cf0000000100000000')), 4294967296);
  assert.deepEqual(decode(bytes('de0001a16101')), { a: 1 });
  assert.deepEqual(decode(bytes('dc000101')), [1]);
});

test('U2. MessagePack : message coupé ou inconnu refusé', () => {
  for (const h of ['81a161', 'a5616263', 'c40501', '9201', 'c1', '', '0101']) assert.throws(() => decode(bytes(h)), undefined, h);
});

test('U3. Rééchantillonnage par morceaux, sans saut aux jointures', () => {
  for (const rate of [16000, 24000]) {
    const r = resampler(rate);
    const out = [];
    for (let k = 0; k < 100; k++) {
      const f = new Float32Array(480);
      for (let i = 0; i < 480; i++) f[i] = 0.5 * Math.sin((2 * Math.PI * 200 * (k * 480 + i)) / 48000);
      out.push(...r(f, 48000));
    }
    assert.ok(Math.abs(out.length - rate) <= 2, `${out.length} pour ${rate}`);
    let worst = 0;
    for (let i = 0; i < out.length; i++) worst = Math.max(worst, Math.abs(out[i] / 32767 - 0.5 * Math.sin((2 * Math.PI * 200 * i) / rate)));
    assert.ok(worst < 0.01, `écart ${worst}`);
  }
});

const S = (voice) => ({ voice: { stt: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-live-transcribe', lang: 'fr', fish: { baseUrl: 'https://api.fish.audio/v1', model: 'transcribe-stream-2' }, gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-transcribe-live-1' }, ...voice } });

test('U4. Façon de transcrire selon les réglages', () => {
  assert.equal(sttWay(S({ stt: 'navigateur' })), 'navigateur');
  assert.equal(sttWay(S({})), 'direct');
  assert.equal(sttWay(S({ model: 'gpt-transcribe' })), 'fichier');
  assert.equal(sttWay(S({ baseUrl: 'http://127.0.0.1:9000/v1', model: 'whisper-large' })), 'fichier');
  assert.equal(sttWay(S({ stt: 'fish' })), 'direct');
  assert.equal(sttWay(S({ stt: 'gemini' })), 'direct');
});

test('U5. Prix par minute', () => {
  const dec = Date.UTC(2026, 11, 30); const jan = Date.UTC(2027, 0, 2);
  assert.equal(pricePerMin(S({ stt: 'fish' }), dec), 0.12 / 60);
  assert.equal(pricePerMin(S({ stt: 'fish' }), jan), 0.26 / 60);
  assert.equal(pricePerMin(S({ stt: 'gemini' }), dec), 0.0064);
  assert.equal(pricePerMin(S({}), dec), 0.017);
  assert.equal(pricePerMin(S({ model: 'gpt-transcribe' }), dec), 0.0045);
  assert.equal(pricePerMin(S({ stt: 'navigateur' }), dec), 0);
  assert.equal(pricePerMin(S({ baseUrl: 'https://ailleurs.example/v1', model: 'gpt-transcribe' }), dec), null);
  assert.equal(pricePerMin(S({ model: 'modele-inconnu' }), dec), null);
});

test('U6. Porte de parole', () => {
  const run = (parts) => {
    const g = speechGate({ level: 0.03, openMs: 120, silenceMs: 1300, preMs: 500 });
    const ev = [];
    let now = 0;
    for (const [ms, level] of parts) for (let i = 0; i < ms; i += 10) { const e = g.push(level, 10, now); if (e) ev.push([e, now]); now += 10; }
    return ev;
  };
  assert.deepEqual(run([[1000, 0], [40, 0.3], [3000, 0]]), [], 'un clic n\'ouvre rien');
  const one = run([[1000, 0], [800, 0.2], [500, 0], [600, 0.2], [2000, 0]]);
  assert.deepEqual(one.map((x) => x[0]), ['open', 'end']);
  assert.ok(one[0][1] >= 1100 && one[0][1] <= 1150, `ouverture à ${one[0][1]}`);
  assert.ok(one[1][1] >= 4180 && one[1][1] <= 4230, `fin à ${one[1][1]}`);
  assert.deepEqual(run([[300, 0.2], [1400, 0], [300, 0.2], [1400, 0]]).map((x) => x[0]), ['open', 'end', 'open', 'end']);
});

test('U7. Liste d\'attente', () => {
  const q = waitingList(5);
  for (let i = 1; i <= 5; i++) assert.equal(q.add({ id: `t${i}`, text: `demande ${i}` }), true);
  assert.equal(q.add({ id: 't6', text: 'une de trop' }), false);
  assert.equal(q.add({ id: 't2', text: 'demande 2' }), true, 'déjà là : rien de plus');
  assert.equal(q.list().length, 5);
  assert.equal(q.remove('t3'), true);
  assert.equal(q.remove('t3'), false);
  assert.deepEqual(q.list().map((x) => x.id), ['t1', 't2', 't4', 't5']);
  assert.equal(q.next().id, 't1');
  q.clear();
  assert.equal(q.next(), null);
});

test('U8. Commandes de lecture reconnues en entier', () => {
  const kind = (x) => match(x)?.kind ?? null;
  for (const x of ['pause', 'Mets la vidéo en pause.', 'mets en pause la vidéo', 'mets pause', 'pause the video']) assert.equal(kind(x), 'media_pause', x);
  for (const x of ['lecture', 'Lance la vidéo', 'relance la vidéo', 'play', 'play the video']) assert.equal(kind(x), 'media_play', x);
  for (const x of ['coupe le son', 'mute']) assert.equal(kind(x), 'media_mute', x);
  for (const x of ['remets le son', 'unmute']) assert.equal(kind(x), 'media_unmute', x);
  for (const x of ['mets en pause la vidéo de Kheiron', 'lance la vidéo du chat', 'fais une pause dans le texte', 'coupe le son de la première vidéo']) assert.equal(kind(x), null, x);
  assert.equal(kind('stop'), 'stop');
  assert.equal(kind('Descends'), 'down');
});

test('U9. Modèle OpenAI qui ferme remplacé, ailleurs inchangé', () => {
  assert.equal(currentModel('https://api.openai.com/v1', 'whisper-1'), 'gpt-live-transcribe');
  assert.equal(currentModel('https://api.openai.com/v1', 'gpt-transcribe'), 'gpt-transcribe');
  assert.equal(currentModel('http://127.0.0.1:9000/v1', 'whisper-1'), 'whisper-1');
  assert.equal(currentModel('', 'whisper-1'), 'whisper-1');
});
