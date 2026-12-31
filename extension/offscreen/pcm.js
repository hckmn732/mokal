// The microphone's samples, for the services that transcribe while you speak (Dec 30 2026).

// Pieces of sound at the microphone's rate → 16-bit samples at `rate`. Each output sample is an
// average of its neighbours (triangle as wide as the step), so high-pitched sounds do not turn into
// noise; the end of a piece is kept for the next one: no jump at the seams.
export function resampler(rate) {
  let kept = new Float32Array(0);
  let pos = 0; // next output sample, in input samples from the start of `kept`
  return (piece, from) => {
    const step = Math.max(1, from / rate);
    const src = new Float32Array(kept.length + piece.length);
    src.set(kept);
    src.set(piece, kept.length);
    const out = [];
    for (; pos + Math.ceil(step) - 1 < src.length; pos += from / rate) {
      let sum = 0;
      let weight = 0;
      for (let i = Math.ceil(pos - step); i <= Math.floor(pos + step); i++) {
        const w = 1 - Math.abs(i - pos) / step;
        if (w <= 0) continue;
        weight += w;
        if (i >= 0 && i < src.length) sum += src[i] * w;
      }
      out.push(weight ? sum / weight : 0);
    }
    const drop = Math.max(0, Math.min(src.length, Math.floor(pos - step)));
    kept = src.slice(drop);
    pos -= drop;
    return Int16Array.from(out, (x) => Math.max(-32768, Math.min(32767, Math.round(x * 32767))));
  };
}

export function join(pieces) {
  const all = new Int16Array(pieces.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of pieces) { all.set(p, o); o += p.length; }
  return all;
}

export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export const bytesOf = (pcm) => new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);

// A sound file (WAV, mono, 16 bits), for the services that take a file.
export function wav(pcm, rate) {
  const b = new Uint8Array(44 + pcm.byteLength);
  const v = new DataView(b.buffer);
  const tag = (o, s) => { for (let i = 0; i < 4; i++) b[o + i] = s.charCodeAt(i); };
  tag(0, 'RIFF'); v.setUint32(4, 36 + pcm.byteLength, true); tag(8, 'WAVE'); tag(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  tag(36, 'data'); v.setUint32(40, pcm.byteLength, true);
  b.set(bytesOf(pcm), 44);
  return b;
}

// Reads a track sample by sample: onFrame(samples, rate, loudness). Returns the function that ends it.
export function readTrack(track, onFrame) {
  const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
  let on = true;
  (async () => {
    while (on) {
      let r;
      try { r = await reader.read(); } catch { break; }
      if (r.done) break;
      const n = r.value.numberOfFrames;
      const buf = new Float32Array(n);
      let read = true;
      try { r.value.copyTo(buf, { planeIndex: 0, format: 'f32-planar' }); } catch { read = false; }
      const rate = r.value.sampleRate;
      r.value.close();
      if (!read || !on) continue;
      let sum = 0;
      for (let i = 0; i < n; i++) sum += buf[i] * buf[i];
      onFrame(buf, rate, Math.sqrt(sum / n));
    }
  })();
  return () => { on = false; reader.cancel().catch(() => {}); };
}
