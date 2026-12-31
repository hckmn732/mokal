// MessagePack, the binary format of Fish's live transcription (Dec 30 2026). Only what JSON-like
// messages need, plus bytes ("bin"), which carry the sound. No extension types.
// A truncated or unknown message throws: it is never half read.

const utf8 = new TextEncoder();
const text = new TextDecoder();

export function encode(value) {
  const parts = [];
  let size = 0;
  const put = (bytes) => { parts.push(bytes); size += bytes.length; };
  const head = (n, tag, width) => {
    const b = new Uint8Array(1 + width);
    b[0] = tag;
    const v = new DataView(b.buffer);
    if (width === 1) v.setUint8(1, n); else if (width === 2) v.setUint16(1, n); else v.setUint32(1, n);
    put(b);
  };
  const sized = (n, short, [t8, t16, t32]) => {
    if (short !== null && n < short.max) put(Uint8Array.of(short.tag | n));
    else if (t8 !== null && n < 0x100) head(n, t8, 1);
    else if (n < 0x10000) head(n, t16, 2);
    else head(n, t32, 4);
  };
  const number = (n) => {
    if (Number.isInteger(n) && n >= 0 && n <= 0xffffffff) {
      if (n < 0x80) put(Uint8Array.of(n)); else sized(n, null, [0xcc, 0xcd, 0xce]);
    } else if (Number.isInteger(n) && n < 0 && n >= -0x80000000) {
      if (n >= -32) put(Uint8Array.of(n & 0xff)); else if (n >= -0x80) head(n & 0xff, 0xd0, 1); else if (n >= -0x8000) head(n & 0xffff, 0xd1, 2); else head(n >>> 0, 0xd2, 4);
    } else {
      const b = new Uint8Array(9);
      b[0] = 0xcb;
      new DataView(b.buffer).setFloat64(1, n);
      put(b);
    }
  };
  const write = (v) => {
    if (v === null || v === undefined) put(Uint8Array.of(0xc0));
    else if (typeof v === 'boolean') put(Uint8Array.of(v ? 0xc3 : 0xc2));
    else if (typeof v === 'number') number(v);
    else if (typeof v === 'string') { const b = utf8.encode(v); sized(b.length, { max: 32, tag: 0xa0 }, [0xd9, 0xda, 0xdb]); put(b); }
    else if (v instanceof Uint8Array) { sized(v.length, null, [0xc4, 0xc5, 0xc6]); put(v); }
    else if (Array.isArray(v)) { sized(v.length, { max: 16, tag: 0x90 }, [null, 0xdc, 0xdd]); v.forEach(write); }
    else {
      const entries = Object.entries(v).filter(([, x]) => x !== undefined);
      sized(entries.length, { max: 16, tag: 0x80 }, [null, 0xde, 0xdf]);
      for (const [k, x] of entries) { write(k); write(x); }
    }
  };
  write(value);
  const out = new Uint8Array(size);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export function decode(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const take = (n) => {
    if (at + n > bytes.length) throw new Error('msgpack: truncated');
    at += n;
    return at - n;
  };
  const uint = (width) => { const p = take(width); return width === 1 ? view.getUint8(p) : width === 2 ? view.getUint16(p) : view.getUint32(p); };
  const str = (n) => { const p = take(n); return text.decode(bytes.subarray(p, p + n)); };
  const bin = (n) => { const p = take(n); return bytes.slice(p, p + n); };
  const list = (n) => { const a = []; for (let i = 0; i < n; i++) a.push(read()); return a; };
  const map = (n) => { const o = {}; for (let i = 0; i < n; i++) { const k = read(); o[String(k)] = read(); } return o; };
  function read() {
    const b = uint(1);
    if (b < 0x80) return b;
    if (b < 0x90) return map(b & 0x0f);
    if (b < 0xa0) return list(b & 0x0f);
    if (b < 0xc0) return str(b & 0x1f);
    if (b >= 0xe0) return b - 0x100;
    switch (b) {
      case 0xc0: return null;
      case 0xc2: return false;
      case 0xc3: return true;
      case 0xc4: return bin(uint(1));
      case 0xc5: return bin(uint(2));
      case 0xc6: return bin(uint(4));
      case 0xca: return view.getFloat32(take(4));
      case 0xcb: return view.getFloat64(take(8));
      case 0xcc: return uint(1);
      case 0xcd: return uint(2);
      case 0xce: return uint(4);
      case 0xcf: return Number(view.getBigUint64(take(8)));
      case 0xd0: return view.getInt8(take(1));
      case 0xd1: return view.getInt16(take(2));
      case 0xd2: return view.getInt32(take(4));
      case 0xd3: return Number(view.getBigInt64(take(8)));
      case 0xd9: return str(uint(1));
      case 0xda: return str(uint(2));
      case 0xdb: return str(uint(4));
      case 0xdc: return list(uint(2));
      case 0xdd: return list(uint(4));
      case 0xde: return map(uint(2));
      case 0xdf: return map(uint(4));
      default: throw new Error(`msgpack: unknown type 0x${b.toString(16)}`);
    }
  }
  const value = read();
  if (at !== bytes.length) throw new Error('msgpack: extra bytes');
  return value;
}
