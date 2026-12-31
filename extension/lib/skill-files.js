// A skill as a file (Dec 30 2026): the same format as Claude's skills, a header (name, description)
// then the text, with one more field, `sites`. One skill is a .md; a group is a .zip with a folder:
// SKILL.md for the group, one .md per sub-skill. Only texts are read: a script is never kept nor run.
// Pure, tested on its own. The errors are texts for the person ({ ok: false, code, message }).
import { normalizeHost } from './gate.js';
import { readZip } from './extract.js';
import { t } from './i18n.js';

export const LIMITS = Object.freeze({
  name: 60,
  when: 1024, // as in Claude's skills
  text: 6000, // about one page
  sites: 20,
  total: 60, // skills kept
  file: 2_000_000, // bytes, of a file and of all the texts of an archive
});

// What cannot be seen is removed: the person must be able to read everything they keep, and a text
// can hide orders in characters that no screen shows (zero width, direction, "tag" characters).
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF]|[\u{E0000}-\u{E0FFF}]/gu;
const visible = (s) => String(s ?? '').replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(INVISIBLE, '');
const oneLine = (s) => visible(s).replace(/\s+/g, ' ').trim();

// "https://www.example.com/x" → "example.com": a site covers its sub-domains.
export function siteOf(raw) {
  const s = String(raw ?? '').trim();
  if (/^(https?:\/\/)?localhost([:/]|$)/i.test(s)) return 'localhost';
  return normalizeHost(s)?.replace(/^www\./, '') ?? null;
}
export const sitesOf = (raw) => [...new Set((Array.isArray(raw) ? raw : String(raw ?? '').split(/[\s,;]+/)).map((x) => String(x).trim()).filter(Boolean).map((x) => siteOf(x) ?? x))];

// One skill, cleaned. The checks (missing, too long…) are in skills.js.
export const cleanSkill = (s) => ({ name: oneLine(s.name), when: oneLine(s.when), sites: sitesOf(s.sites), text: visible(s.text).trim() });

// --- .md ------------------------------------------------------------------------------

function unquote(v) {
  if (/^"[\s\S]*"$/.test(v) && v.length > 1) return v.slice(1, -1).replace(/\\(["\\n])/g, (m, c) => (c === 'n' ? '\n' : c));
  if (/^'[\s\S]*'$/.test(v) && v.length > 1) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}
// The header, just what these files use: `key: value`, a list, a text on several lines.
function header(src) {
  const out = {};
  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^([A-Za-z_][\w-]*):(?:\s+(.*?))?\s*$/);
    if (!m) continue;
    const more = [];
    while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || /^-\s/.test(lines[i + 1]))) more.push(lines[++i].trim());
    const v = m[2] ?? '';
    const key = m[1].toLowerCase();
    if (/^[|>][+-]?$/.test(v)) out[key] = more.join(v[0] === '|' ? '\n' : ' ');
    else if (!v && more.length && more.every((x) => x.startsWith('- '))) out[key] = more.map((x) => unquote(x.slice(2).trim()));
    else if (/^\[.*\]$/.test(v)) out[key] = v.slice(1, -1).split(',').map((x) => unquote(x.trim())).filter(Boolean);
    else out[key] = unquote([v, ...more].join(' ').trim());
  }
  return out;
}

export function parseSkill(raw, fileName = '') {
  let src = visible(raw).trim();
  const fence = src.match(/^(`{3,})[a-z]*\n([\s\S]*)\n?\1$/i); // copied with its code block
  if (fence) src = fence[2].trim();
  const m = src.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  const h = m ? header(m[1]) : {};
  const text = m ? src.slice(m[0].length) : src;
  const title = text.match(/^\s*#{1,3}[ \t]+(.+)/)?.[1];
  return cleanSkill({
    name: h.name || (m ? '' : title) || String(fileName).split(/[\\/]/).at(-1).replace(/\.[a-z0-9]+$/i, ''),
    when: h.description ?? h.when ?? '', sites: h.sites ?? h.site ?? [], text,
  });
}

const quoted = (s) => (/^[\w\p{L}][^:#"'\\]*$/u.test(s) ? s : `"${s.replace(/[\\"]/g, '\\$&')}"`);
export function skillFile(s) {
  return `---\nname: ${quoted(s.name)}\ndescription: ${quoted(s.when)}\n${s.sites.length ? `sites: ${s.sites.join(', ')}\n` : ''}---\n\n${s.text}\n`;
}
export const fileName = (name) => name.replace(/[\\/:*?"<>|]+/g, '-').replace(/^\.+/, '').trim() || 'skill';

// --- .zip -----------------------------------------------------------------------------

const refuse = (code, params) => ({ ok: false, code, message: t(`settings.${code}`, params) });
const KINDS = { md: 'text', markdown: 'text', txt: 'text', zip: 'zip', skill: 'zip' };
export const ACCEPT = Object.keys(KINDS).map((x) => `.${x}`).join(',');
const byName = (a, b) => a.name.localeCompare(b.name);

// A file chosen by the person → { ok, list: [{ name, when, sites, text, children }], ignored: [names] }.
export async function readSkillFile(name, bytes) {
  const kind = KINDS[String(name).toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]];
  if (!kind) return refuse('skill_kind');
  if (bytes.length > LIMITS.file) return refuse('skill_file_big');
  if (kind === 'text') return { ok: true, list: [{ ...parseSkill(new TextDecoder().decode(bytes), name), children: [] }], ignored: [] };
  let files;
  try {
    files = await readZip(bytes, { only: (n) => /\.(md|markdown)$/i.test(n), max: LIMITS.file });
  } catch { return refuse('skill_unreadable'); }
  const ignored = [];
  const found = []; // { dir: [folders], main: is a SKILL.md, skill }
  for (const [path, text] of files) {
    const dir = path.split(/[\\/]+/).filter((x) => x && x !== '.' && x !== '..');
    const base = dir.pop() ?? '';
    if (!base || base.startsWith('.') || dir[0] === '__MACOSX') continue;
    // A note joined to a skill has no header: it is not a skill.
    const main = /^skill\.md$/i.test(base);
    if (text === null || !(main || /^\uFEFF?---[ \t]*\r?\n[\s\S]*?^name:/m.test(text))) { ignored.push(base); continue; }
    const skill = parseSkill(text, main ? dir.at(-1) ?? name : base);
    found.push({ dir, main, skill: { ...skill, children: [] } });
  }
  if (!found.length) return refuse('skill_none');
  // One level: the SKILL.md closest to the root holds everything under its folder.
  const list = [];
  const roots = found.filter((x) => x.main).sort((a, b) => a.dir.length - b.dir.length);
  const heads = [];
  for (const x of roots) if (!heads.some((h) => h.dir.every((d, i) => x.dir[i] === d))) heads.push(x);
  const folders = new Map();
  for (const x of found) {
    if (heads.includes(x)) { list.push(x.skill); continue; }
    const head = heads.find((h) => h.dir.every((d, i) => x.dir[i] === d));
    if (head) head.skill.children.push(x.skill);
    else folders.set(x.dir[0] ?? '', [...(folders.get(x.dir[0] ?? '') ?? []), x.skill]);
  }
  // A folder of skills without a SKILL.md: a group without basics.
  for (const [folder, skills] of folders) {
    if (folder && skills.length > 1) list.push({ ...cleanSkill({ name: folder }), children: skills });
    else list.push(...skills);
  }
  for (const g of list) g.children.sort(byName);
  return { ok: true, list: list.sort(byName), ignored: ignored.sort((a, b) => a.localeCompare(b)) };
}

let table = null;
function crc32(b) {
  table ??= Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  let c = 0xffffffff;
  for (const x of b) c = table[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
// An archive without compression (a few texts), readable by any tool.
function zip(files) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let at = 0;
  const block = (sizes, values) => { const v = new DataView(new ArrayBuffer(sizes.reduce((a, b) => a + b, 0))); let o = 0; sizes.forEach((n, i) => { if (n === 4) v.setUint32(o, values[i], true); else v.setUint16(o, values[i], true); o += n; }); return new Uint8Array(v.buffer); };
  for (const [name, text] of files) {
    const n = enc.encode(name);
    const data = enc.encode(text);
    // version, flags (UTF-8 names), no compression, time, date (Jan 1 1980), checksum, sizes, name.
    const common = [20, 0x0800, 0, 0, 0x21, crc32(data), data.length, data.length, n.length, 0];
    const local = block([4, 2, 2, 2, 2, 2, 4, 4, 4, 2, 2], [0x04034b50, ...common]);
    parts.push(local, n, data);
    central.push(block([4, 2, 2, 2, 2, 2, 2, 4, 4, 4, 2, 2, 2, 2, 2, 4, 4], [0x02014b50, 20, ...common, 0, 0, 0, 0, at]), n);
    at += local.length + n.length + data.length;
  }
  const size = central.reduce((a, b) => a + b.length, 0);
  const all = [...parts, ...central, block([4, 2, 2, 2, 2, 4, 4, 2], [0x06054b50, 0, 0, files.length, files.length, size, at, 0])];
  const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
  let o = 0;
  for (const p of all) { out.set(p, o); o += p.length; }
  return out;
}
export function groupZip(group, children) {
  const folder = fileName(group.name);
  const used = new Set(['skill']);
  const files = children.map((c) => {
    let n = fileName(c.name);
    for (let k = 2; used.has(n.toLowerCase()); k++) n = `${fileName(c.name)} ${k}`;
    used.add(n.toLowerCase());
    return [`${folder}/${n}.md`, skillFile(c)];
  });
  return zip([[`${folder}/SKILL.md`, skillFile(group)], ...files]);
}
