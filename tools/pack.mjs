// Builds the package to upload to the Chrome Web Store (and Edge Add-ons):
//   node tools/pack.mjs
// Zip written by hand (no dependency) from extension/ only, into
// dist/mokal-<version>.zip. First checks what the Store rejects or what we
// reject: remote code, eval, test files, keys.
// Publishes nothing: the upload is done by hand, with your consent.

import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { join, relative, dirname, resolve } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// Folder to package: extension/ (another folder as argument, for the check).
const SRC = process.argv[2] ? resolve(process.argv[2]) : join(ROOT, 'extension');

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

// --- Checks ------------------------------------------------------------------
const files = walk(SRC).sort();
const problems = [];
const manifest = JSON.parse(readFileSync(join(SRC, 'manifest.json'), 'utf8'));
for (const f of files) {
  const rel = relative(SRC, f).replaceAll('\\', '/');
  if (/(^|\/)(test-hooks|.*\.map|\.DS_Store|Thumbs\.db)$/.test(rel) || rel.startsWith('.')) problems.push(`${rel}: test or stray file`);
  if (!/\.(js|html|css|json)$/.test(rel)) continue;
  const text = readFileSync(f, 'utf8');
  if (/\beval\s*\(|new\s+Function\s*\(/.test(text)) problems.push(`${rel}: eval or new Function`);
  if (/<script[^>]+src\s*=\s*["']https?:/i.test(text)) problems.push(`${rel}: remotely loaded script`);
  if (/import\s*\(\s*["']https?:|from\s+["']https?:/.test(text)) problems.push(`${rel}: remotely loaded module`);
  if (/\bsk-(ant-)?[A-Za-z0-9_-]{16,}/.test(text)) problems.push(`${rel}: looks like an API key`);
}
for (const size of ['16', '48', '128']) if (!manifest.icons?.[size]) problems.push(`manifest: ${size} px icon missing`);
if ((manifest.description ?? '').length > 132) problems.push('manifest: description longer than 132 characters');
if (problems.length) {
  console.error('Package refused:\n- ' + problems.join('\n- '));
  process.exit(1);
}

// State of the package's guardrails (lib/features.js), stated before writing it.
{
  const feat = readFileSync(join(SRC, 'lib', 'features.js'), 'utf8');
  const on = [...feat.matchAll(/^\s*(\w+): (true|false),/gm)].map((m) => `${m[1]} ${m[2] === 'true' ? 'on' : 'off'}`);
  console.log(`Guardrails: ${on.join(' · ') || 'not found'}`);
}

// --- Zip -----------------------------------------------------------------------
const locals = [];
const centrals = [];
let offset = 0;
const DOS_TIME = 0; // 1980-01-01 00:00: an identical package from one time to the next
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
// The Apache license travels with the package (section 4a), and the NOTICE (4d).
const entries = [
  ...files.map((f) => ({ f, name: relative(SRC, f).replaceAll('\\', '/') })),
  { f: join(ROOT, 'LICENSE'), name: 'LICENSE' },
  { f: join(ROOT, 'NOTICE'), name: 'NOTICE' },
];
for (const { f, name: entryName } of entries) {
  const name = Buffer.from(entryName, 'utf8');
  const data = readFileSync(f);
  const comp = deflateRawSync(data, { level: 9 });
  const useDeflate = comp.length < data.length;
  const body = useDeflate ? comp : data;
  const crc = crc32(data);
  const head = Buffer.alloc(30);
  head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6);
  head.writeUInt16LE(useDeflate ? 8 : 0, 8); head.writeUInt16LE(DOS_TIME, 10); head.writeUInt16LE(DOS_DATE, 12);
  head.writeUInt32LE(crc, 14); head.writeUInt32LE(body.length, 18); head.writeUInt32LE(data.length, 22);
  head.writeUInt16LE(name.length, 26); head.writeUInt16LE(0, 28);
  locals.push(head, name, body);
  const cen = Buffer.alloc(46);
  cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8);
  cen.writeUInt16LE(useDeflate ? 8 : 0, 10); cen.writeUInt16LE(DOS_TIME, 12); cen.writeUInt16LE(DOS_DATE, 14);
  cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(body.length, 20); cen.writeUInt32LE(data.length, 24);
  cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(offset, 42);
  centrals.push(cen, name);
  offset += head.length + name.length + body.length;
}
const cenBuf = Buffer.concat(centrals);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
end.writeUInt32LE(cenBuf.length, 12); end.writeUInt32LE(offset, 16);
const zip = Buffer.concat([...locals, cenBuf, end]);
mkdirSync(join(ROOT, 'dist'), { recursive: true });
const out = join(ROOT, 'dist', `mokal-${manifest.version}.zip`);
writeFileSync(out, zip);
console.log(`${relative(ROOT, out)}: ${entries.length} files, ${(zip.length / 1024).toFixed(1)} KB`);
console.log(`SHA-256 ${createHash('sha256').update(zip).digest('hex')}`);
console.log('Nothing is published: the upload is done by hand, with your consent.');
