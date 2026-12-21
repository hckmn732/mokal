// Phase 26: Mokal's senses during tab capture.
//   - ear: the tab's sound is played back on the speakers (Chrome mutes
//     a captured tab), its volume is tracked, speech is cut into chunks
//     then transcribed: locally by Chrome's speech recognition if it is
//     already installed (never any download), otherwise by the transcription service
//     from the settings (sent to the worker), otherwise just "parole entendue";
//   - screen gate: the image luminance (32 × 20) compared frame after frame;
//     a clear change becomes a "screen" event, the rest is not reported;
//   - reflex: a data-driven rule (color to spot, action, limits) applied
//     to each frame of the stream, without going back through the brain.
// Everything goes to the worker (lib/senses.js), which keeps the timestamped log.

import { t as tr } from '../lib/i18n.js'; // `t` is a time in this file
import { createZone, zoneFrame, createFreeze, freezeFrame, ZONE_GW, ZONE_GH } from '../lib/zone-rule.js';

const toWorker = (msg) => chrome.runtime.sendMessage({ target: 'worker', ...msg }).catch(() => {});
const now = () => Date.now();

// --- ear ---------------------------------------------------------------------------
let ear = null;

export async function earStart(track, { lang = 'fr', transcribe = true } = {}) {
  earStop();
  const ctx = new AudioContext();
  const source = ctx.createMediaStreamSource(new MediaStream([track]));
  source.connect(ctx.destination); // the person still hears the page
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  ear = { ctx, source, analyser, buf, track, floor: 0.004, speaking: false, quietSince: 0, seg: null, mode: 'aucune', rec: null, levelMax: 0, lang, transcribe };
  ear.mode = transcribe ? await localSpeech(track, lang) : 'aucune';
  if (ear.mode === 'aucune' && transcribe) ear.mode = 'nuage';
  ear.timer = setInterval(earTick, 30);
  toWorker({ cmd: 'senses-event', kind: 'oreille', at: now(), text: ear.mode === 'local' ? tr('voice.earLocal') : ear.mode === 'nuage' ? tr('voice.earCloud') : tr('voice.earNone') });
  return { ok: true, mode: ear.mode };
}

// Chrome speech recognition, locally only and only if the language pack
// is already there: we never trigger its download.
async function localSpeech(track, lang) {
  const SR = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
  if (!SR || typeof SR.available !== 'function') return 'aucune';
  try {
    const st = await SR.available({ langs: [lang], processLocally: true });
    if (st !== 'available') { toWorker({ cmd: 'senses-event', kind: 'note', at: now(), text: tr('voice.localRecoState', { state: String(st) }) }); return 'aucune'; }
    const rec = new SR();
    rec.lang = lang;
    rec.processLocally = true;
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) toWorker({ cmd: 'senses-event', kind: 'parole', at: now(), text: e.results[i][0].transcript.trim(), via: 'local' });
      }
    };
    rec.onerror = (e) => toWorker({ cmd: 'senses-event', kind: 'note', at: now(), text: tr('voice.localRecoError', { error: String(e.error) }) });
    rec.onend = () => { if (ear?.rec === rec) try { rec.start(track); } catch { /* end */ } };
    rec.start(track);
    ear && (ear.rec = rec);
    return 'local';
  } catch (e) {
    toWorker({ cmd: 'senses-event', kind: 'note', at: now(), text: tr('voice.localRecoImpossible', { name: String(e.name) }) });
    return 'aucune';
  }
}

function earTick() {
  const e = ear;
  if (!e) return;
  e.analyser.getFloatTimeDomainData(e.buf);
  let sum = 0;
  for (const v of e.buf) sum += v * v;
  const rms = Math.sqrt(sum / e.buf.length);
  e.levelMax = Math.max(e.levelMax * 0.97, rms);
  // Noise floor that slowly follows silence; speech = clearly above it.
  if (!e.speaking) e.floor = e.floor * 0.995 + Math.min(rms, 0.05) * 0.005;
  const loud = rms > Math.max(0.012, e.floor * 3.5);
  const t = now();
  if (loud && !e.speaking) {
    e.speaking = true;
    e.quietSince = 0;
    startSegment(t);
  } else if (e.speaking) {
    if (loud) e.quietSince = 0;
    else if (!e.quietSince) e.quietSince = t;
    const long = e.seg && t - e.seg.t0 > 12000;
    if ((e.quietSince && t - e.quietSince > 650) || long) {
      endSegment(t);
      if (long && loud) startSegment(t);
      else e.speaking = false;
    }
  }
}

function startSegment(t0) {
  const e = ear;
  const seg = { t0, chunks: [], rec: null };
  e.seg = seg;
  if (e.mode !== 'nuage') return;
  try {
    seg.rec = new MediaRecorder(new MediaStream([e.track]), { mimeType: 'audio/webm;codecs=opus' });
    seg.rec.ondataavailable = (ev) => { if (ev.data.size) seg.chunks.push(ev.data); };
    seg.rec.start();
  } catch { seg.rec = null; }
}

async function endSegment(t1) {
  const e = ear;
  const seg = e?.seg;
  if (!seg) return;
  e.seg = null;
  const ms = t1 - seg.t0;
  if (ms < 350) { seg.rec?.stop(); return; } // a click sound, not speech
  if (!seg.rec) { toWorker({ cmd: 'senses-event', kind: 'son', at: seg.t0, text: tr('voice.soundFor', { s: (ms / 1000).toFixed(1) }) }); return; }
  const blob = await new Promise((resolve) => {
    seg.rec.onstop = () => resolve(new Blob(seg.chunks, { type: 'audio/webm' }));
    seg.rec.stop();
  });
  const audio = await new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
  toWorker({ cmd: 'senses-segment', t0: seg.t0, t1, audio, mime: 'audio/webm', bytes: blob.size });
}

export function earStop() {
  if (!ear) return;
  clearInterval(ear.timer);
  try { ear.rec && (ear.rec.onend = null, ear.rec.abort()); } catch { /* */ }
  try { ear.seg?.rec?.stop(); } catch { /* */ }
  ear.ctx.close().catch(() => {});
  ear = null;
}

export const earStatus = () => (ear ? { on: true, mode: ear.mode, speaking: ear.speaking, level: +ear.levelMax.toFixed(4) } : { on: false });

// --- screen gate -------------------------------------------------------------------
let gate = { prev: null, last: 0, lastEvent: 0, buf: null, still: true, movingSince: 0, lastMove: 0 };

async function lumaGrid(frame, gw = 32, gh = 20) {
  const fmt = frame.format;
  if (!fmt || !/^(I4|NV12)/.test(fmt)) return null;
  const size = frame.allocationSize();
  if (!gate.buf || gate.buf.byteLength < size) gate.buf = new Uint8Array(size);
  const layout = await frame.copyTo(gate.buf);
  const { offset, stride } = layout[0];
  const W = frame.codedWidth;
  const H = frame.codedHeight;
  const out = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) {
    const row = offset + Math.floor(((y + 0.5) * H) / gh) * stride;
    for (let x = 0; x < gw; x++) out[y * gw + x] = gate.buf[row + Math.floor(((x + 0.5) * W) / gw)];
  }
  return out;
}

// Called on each frame of the stream; works at most every 100 ms.
export async function gateTick(frame) {
  const t = now();
  if (t - gate.last < 100) return;
  gate.last = t;
  const g = await lumaGrid(frame).catch(() => null);
  if (!g) return;
  const prev = gate.prev;
  gate.prev = g;
  if (!prev) return;
  let diff = 0;
  let moved = 0;
  for (let i = 0; i < g.length; i++) {
    const d = Math.abs(g[i] - prev[i]);
    diff += d;
    if (d > 12) moved++;
  }
  diff /= g.length;
  const share = moved / g.length;
  // Clear change (cut, new screen): one event, at most every 0.8 s.
  if ((diff > 22 || share > 0.45) && t - gate.lastEvent > 800) {
    gate.lastEvent = t;
    toWorker({ cmd: 'senses-event', kind: 'ecran', at: t, text: tr('voice.screenChange', { pct: Math.round(share * 100) }), strong: true });
  }
  // Animated or frozen screen: we only report the switch from one to the other.
  const moving = share > 0.02;
  if (moving && gate.still) { if (!gate.movingSince) gate.movingSince = t; if (t - gate.movingSince > 600) { gate.still = false; toWorker({ cmd: 'senses-event', kind: 'ecran', at: t, text: tr('voice.screenMoving') }); } }
  if (!moving) { gate.movingSince = 0; if (!gate.still && t - gate.lastMove > 1500) { gate.still = true; toWorker({ cmd: 'senses-event', kind: 'ecran', at: t, text: tr('voice.screenStill') }); } }
  if (moving) gate.lastMove = t;
}
export const gateReset = () => { gate = { prev: null, last: 0, lastEvent: 0, buf: gate.buf, still: true, movingSince: 0, lastMove: 0 }; };

// --- reflex ------------------------------------------------------------------------
// { rgb: [r,g,b], tol, max, until, gapMs }: spots the blobs of this color in
// the image (scaled to 192 px wide) and reports the center of each new blob.
let reflex = null;

export function reflexStart({ rgb, tol = 40, max = 200, ms = 20000, zone = null, lead = null }) {
  reflex = { rgb, tol, max, until: now() + ms, hits: 0, recent: [], frames: 0, scanMs: 0, zone, rule: zone ? createZone({ lead }) : null, freeze: zone ? createFreeze() : null };
  return { ok: true };
}
export function reflexStop() {
  const r = reflex;
  reflex = null;
  return r ? { hits: r.hits, frames: r.frames, scanMs: r.frames ? +(r.scanMs / r.frames).toFixed(2) : 0 } : null;
}
export const reflexOn = () => !!reflex;

// Color searched directly in the Y, U, V planes of the image (I420/NV12): a
// memory copy (~1 ms) instead of drawing on a canvas and reading it back (~25 ms).
let rbuf = null;
const toYUV = ([R, G, B]) => [0.257 * R + 0.504 * G + 0.098 * B + 16, -0.148 * R - 0.291 * G + 0.439 * B + 128, 0.439 * R - 0.368 * G - 0.071 * B + 128];

export async function reflexTick(frame, frameAt) {
  const r = reflex;
  if (!r || r.scanning) return;
  const t = now();
  if (t > r.until || r.hits >= r.max) { toWorker({ cmd: 'reflex-end', ...reflexStop(), why: t > r.until ? 'temps' : 'max' }); return; }
  const fmt = frame.format;
  if (!fmt || !/^(I420|I420A|NV12)/.test(fmt)) return;
  r.scanning = true;
  const t0 = performance.now();
  try {
    const size = frame.allocationSize();
    if (!rbuf || rbuf.byteLength < size) rbuf = new Uint8Array(size);
    const layout = await frame.copyTo(rbuf);
    const nv12 = fmt.startsWith('NV12');
    const CW = Math.ceil(frame.codedWidth / 2);
    const CH = Math.ceil(frame.codedHeight / 2);
    const vw = frame.visibleRect?.width ?? frame.codedWidth;
    const vh = frame.visibleRect?.height ?? frame.codedHeight;
    if (r.zone) { zoneScan(r, frame, layout[0], vw, vh, t, frameAt); return; }
    const W = 192;
    const H = Math.max(1, Math.round((W * vh) / vw));
    const [ty, tu, tv] = toYUV(r.rgb);
    const mask = new Uint8Array(W * H);
    const Y = layout[0];
    const U = layout[1];
    const V = nv12 ? layout[1] : layout[2];
    for (let gy = 0; gy < H; gy++) {
      const py = Math.min(frame.codedHeight - 1, Math.floor(((gy + 0.5) * vh) / H));
      const cy = Math.min(CH - 1, py >> 1);
      for (let gx = 0; gx < W; gx++) {
        const px = Math.min(frame.codedWidth - 1, Math.floor(((gx + 0.5) * vw) / W));
        const cx = Math.min(CW - 1, px >> 1);
        const y = rbuf[Y.offset + py * Y.stride + px];
        const u = nv12 ? rbuf[U.offset + cy * U.stride + cx * 2] : rbuf[U.offset + cy * U.stride + cx];
        const v = nv12 ? rbuf[V.offset + cy * V.stride + cx * 2 + 1] : rbuf[V.offset + cy * V.stride + cx];
        if (Math.abs(y - ty) * 0.5 + Math.abs(u - tu) + Math.abs(v - tv) <= r.tol) mask[gy * W + gx] = 1;
      }
    }
    const blobs = findBlobs(mask, W, H);
    r.frames++;
    r.scanMs += performance.now() - t0;
    r.recent = r.recent.filter((p) => t - p.at < 450);
    for (const b of blobs) {
      if (r.hits >= r.max) break;
      if (r.recent.some((p) => Math.hypot(p.x - b.x, p.y - b.y) < 0.03)) continue; // already targeted, the page hasn't reacted yet
      r.recent.push({ ...b, at: t });
      r.hits++;
      toWorker({ cmd: 'reflex-hit', x: b.x, y: b.y, frameAt, seenAt: t });
    }
  } finally { r.scanning = false; }
}

// Zone rule (2.1): the zone's brightness on a 32 × 16 grid goes to the decision (lib/zone-rule.js),
// and the whole image on a 96 × 60 grid to the freeze watch: a game that stopped moving ends the
// rule (Dec. 20 2026: 241 s spent waiting on a finished game).
function zoneScan(r, frame, Y, vw, vh, t, frameAt) {
  const z = r.zone;
  const px = (fx, fy) => rbuf[Y.offset + Math.min(frame.codedHeight - 1, Math.floor(fy * vh)) * Y.stride + Math.min(frame.codedWidth - 1, Math.floor(fx * vw))];
  const cur = new Uint8Array(ZONE_GW * ZONE_GH);
  for (let gy = 0; gy < ZONE_GH; gy++) for (let gx = 0; gx < ZONE_GW; gx++) cur[gy * ZONE_GW + gx] = px(z.x + ((gx + 0.5) * z.w) / ZONE_GW, z.y + ((gy + 0.5) * z.h) / ZONE_GH);
  // Dense enough that a small moving thing (an obstacle, a jump) always changes a few points.
  const all = new Uint8Array(96 * 60);
  for (let gy = 0; gy < 60; gy++) for (let gx = 0; gx < 96; gx++) all[gy * 96 + gx] = px((gx + 0.5) / 96, (gy + 0.5) / 60);
  r.frames++;
  const frozen = freezeFrame(r.freeze, all, t);
  if (frozen) { toWorker({ cmd: 'reflex-end', ...reflexStop(), why: 'fige', frozenAt: frozen.frozenAt }); return; }
  if (zoneFrame(r.rule, cur, t, frameAt) && r.hits < r.max) { // frameAt: the same for an image served again
    r.hits++;
    toWorker({ cmd: 'reflex-hit', zone: true, frameAt, seenAt: t });
  }
}

function findBlobs(mask, W, H) {
  const blobs = [];
  const stack = [];
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== 1) continue;
    let n = 0; let sx = 0; let sy = 0;
    mask[i] = 2; stack.push(i);
    while (stack.length) {
      const k = stack.pop();
      const x = k % W; const y = (k - x) / W;
      n++; sx += x; sy += y;
      if (x > 0 && mask[k - 1] === 1) { mask[k - 1] = 2; stack.push(k - 1); }
      if (x < W - 1 && mask[k + 1] === 1) { mask[k + 1] = 2; stack.push(k + 1); }
      if (y > 0 && mask[k - W] === 1) { mask[k - W] = 2; stack.push(k - W); }
      if (y < H - 1 && mask[k + W] === 1) { mask[k + W] = 2; stack.push(k + W); }
    }
    if (n >= 3) blobs.push({ x: (sx / n + 0.5) / W, y: (sy / n + 0.5) / H, n });
  }
  return blobs;
}
