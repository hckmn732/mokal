// Attached files read on the spot (lot 5B): the text of Office and OpenDocument files,
// without any library. Runs in the panel and the bar (extension pages), and in Node for
// the unit tests: no DOM, only DecompressionStream and TextDecoder.
//
// Safety (plan v3, lot 5B):
// - home-made ZIP reader: 50 MB unpacked at most, ratio ×100, 10,000 entries; an
//   encrypted ZIP or a ZIP64 is refused ("save the file again");
// - XML with <!DOCTYPE or <!ENTITY is refused (entity expansion);
// - the scanner is linear (indexOf, no backtracking regular expression on the content);
// - content hidden by the structure (sheets, rows and columns hidden, text marked hidden,
//   comments, tracked deletions, hidden slides, speaker notes) is left out, and said.
// Errors are codes (AttachError.code); the pages translate them (attach.* texts).

export const ATTACH_LIMITS = Object.freeze({
  maxFiles: 6, // per discussion
  maxBytes: 20 * 1024 * 1024, // per file
  zipMaxOut: 50 * 1024 * 1024, // unpacked, for the whole file
  zipMaxRatio: 100,
  zipMaxEntries: 10000,
  maxRows: 5000, // per sheet; announced when cut
  maxCols: 200,
  maxTextChars: 1_000_000, // memory guard; the spending alert decides the cost
});

export class AttachError extends Error {
  constructor(code, params = {}) {
    super(code);
    this.code = code;
    this.params = params;
  }
}

const EXT = {
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif'],
  text: ['txt', 'md', 'markdown', 'csv', 'json'],
  pdf: ['pdf'],
  office: ['docx', 'xlsx', 'pptx', 'odt', 'ods'],
  old: ['doc', 'xls', 'ppt'],
};
export const extOf = (name) => (String(name ?? '').toLowerCase().match(/\.([a-z0-9]{1,10})$/) ?? [])[1] ?? '';

// 'image' | 'text' | 'pdf' | 'office' | 'old' | null, from the name (a pasted image has a type, no name).
export function kindOf(name, type = '') {
  const e = extOf(name);
  for (const [k, list] of Object.entries(EXT)) if (list.includes(e)) return k;
  if (/^image\/(png|jpeg|webp|gif)$/.test(type)) return 'image';
  return null;
}

// Accepted extensions, for the file picker.
export const ACCEPT = Object.values(EXT).slice(0, 4).flat().map((e) => `.${e}`).join(',');

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
export const isOle = (b) => b.length >= 8 && OLE.every((x, i) => b[i] === x);
const isZip = (b) => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
export const isPdf = (b) => b.length >= 5 && String.fromCharCode(...b.subarray(0, 5)) === '%PDF-';

// --- ZIP -----------------------------------------------------------------------------

// Central directory: name -> { method, csize, usize, offset }.
export function zipEntries(bytes) {
  const b = bytes;
  const L = ATTACH_LIMITS;
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
    if (u32(b, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new AttachError('attach_corrupt');
  if (eocd >= 20 && u32(b, eocd - 20) === 0x07064b50) throw new AttachError('attach_zip_unreadable');
  const count = u16(b, eocd + 10);
  const cdSize = u32(b, eocd + 12);
  const cdOff = u32(b, eocd + 16);
  if (count === 0xffff || cdOff === 0xffffffff || cdSize === 0xffffffff) throw new AttachError('attach_zip_unreadable');
  if (count > L.zipMaxEntries) throw new AttachError('attach_zip_bomb');
  if (cdOff + cdSize > b.length) throw new AttachError('attach_corrupt');
  const out = new Map();
  const dec = new TextDecoder();
  let p = cdOff;
  for (let n = 0; n < count; n++) {
    if (p + 46 > b.length || u32(b, p) !== 0x02014b50) throw new AttachError('attach_corrupt');
    const flags = u16(b, p + 8);
    const method = u16(b, p + 10);
    const csize = u32(b, p + 20);
    const usize = u32(b, p + 24);
    const nl = u16(b, p + 28);
    const xl = u16(b, p + 30);
    const cl = u16(b, p + 32);
    const offset = u32(b, p + 42);
    if (flags & 1) throw new AttachError('attach_zip_unreadable'); // encrypted
    if (csize === 0xffffffff || usize === 0xffffffff || offset === 0xffffffff) throw new AttachError('attach_zip_unreadable');
    const name = dec.decode(b.subarray(p + 46, p + 46 + nl));
    out.set(name, { method, csize, usize, offset });
    p += 46 + nl + xl + cl;
  }
  return out;
}

// The bytes of one entry, unpacked within the budget (the declared size is not trusted).
async function zipRead(bytes, entry, budget) {
  const L = ATTACH_LIMITS;
  const b = bytes;
  const o = entry.offset;
  if (o + 30 > b.length || u32(b, o) !== 0x04034b50) throw new AttachError('attach_corrupt');
  const start = o + 30 + u16(b, o + 26) + u16(b, o + 28);
  const data = b.subarray(start, start + entry.csize);
  if (data.length < entry.csize) throw new AttachError('attach_corrupt');
  const cap = Math.min(budget.left, Math.max(1, entry.csize) * L.zipMaxRatio + 1024);
  if (entry.usize > budget.left || entry.usize > Math.max(1, entry.csize) * L.zipMaxRatio + 1024) throw new AttachError('attach_zip_bomb');
  if (entry.method === 0) {
    budget.left -= data.length;
    return data;
  }
  if (entry.method !== 8) throw new AttachError('attach_zip_unreadable');
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > cap) { reader.cancel().catch(() => {}); throw new AttachError('attach_zip_bomb'); }
      parts.push(value);
    }
  } catch (e) {
    if (e instanceof AttachError) throw e;
    throw new AttachError('attach_corrupt');
  }
  budget.left -= size;
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

// The texts of an archive (skills, lib/skill-files.js): name -> text, or null for what `only` leaves out.
export async function readZip(bytes, { only, max }) {
  const budget = { left: max };
  const out = new Map();
  for (const [name, entry] of zipEntries(bytes)) {
    if (name.endsWith('/')) continue;
    out.set(name, only(name) ? new TextDecoder().decode(await zipRead(bytes, entry, budget)) : null);
  }
  return out;
}

async function zipText(bytes, entries, name, budget, required = true) {
  const e = entries.get(name);
  if (!e) {
    if (required) throw new AttachError('attach_corrupt');
    return null;
  }
  const xml = new TextDecoder().decode(await zipRead(bytes, e, budget));
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new AttachError('attach_xml_unsafe');
  return xml;
}

// --- XML -----------------------------------------------------------------------------

const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
export const decodeXml = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (m, e) => {
  if (e[0] !== '#') return ENT[e.toLowerCase()];
  const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  try { return String.fromCodePoint(code); } catch { return ''; }
});

// Tokens of an XML text: { open, attrs, self } | { close } | { text }. Linear.
export function* xmlTokens(xml) {
  const n = xml.length;
  let i = 0;
  while (i < n) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) { yield { text: decodeXml(xml.slice(i)) }; return; }
    if (lt > i) yield { text: decodeXml(xml.slice(i, lt)) };
    if (xml.startsWith('<![CDATA[', lt)) {
      const e = xml.indexOf(']]>', lt + 9);
      const end = e < 0 ? n : e;
      yield { text: xml.slice(lt + 9, end) };
      i = end + 3;
      continue;
    }
    if (xml.startsWith('<!--', lt)) { const e = xml.indexOf('-->', lt + 4); i = e < 0 ? n : e + 3; continue; }
    if (xml.startsWith('<?', lt)) { const e = xml.indexOf('?>', lt + 2); i = e < 0 ? n : e + 2; continue; }
    const gt = xml.indexOf('>', lt + 1);
    if (gt < 0) return;
    const raw = xml.slice(lt + 1, gt);
    i = gt + 1;
    if (raw[0] === '/') { yield { close: raw.slice(1).trim() }; continue; }
    if (raw[0] === '!') continue;
    const self = raw.endsWith('/');
    const body = self ? raw.slice(0, -1) : raw;
    const sp = body.search(/\s/);
    yield { open: sp < 0 ? body : body.slice(0, sp), attrs: sp < 0 ? '' : body.slice(sp), self };
  }
}

const attrRe = new Map();
export function attr(attrs, name) {
  if (!attrs) return null;
  let re = attrRe.get(name);
  if (!re) {
    re = new RegExp(`(?:^|\\s)${name.replace(/[.:-]/g, (c) => `\\${c}`)}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
    attrRe.set(name, re);
  }
  const m = attrs.match(re);
  return m ? decodeXml(m[1] ?? m[2] ?? '') : null;
}
const on = (v) => v !== null && !/^(0|false|off)$/i.test(v);

// --- Word (.docx) ---------------------------------------------------------------------

export function docxText(xml, notes) {
  const out = [];
  let para = null;
  let prefix = '';
  let skip = 0; // inside deleted, moved-from or field-code content
  let runHidden = false;
  let inRunProps = false;
  let inParaProps = false; // w:pPr: a vanish there hides the paragraph mark only
  let inText = false;
  const table = []; // stack of { rows, row, cell }
  const pushPara = () => {
    if (para === null) return;
    const text = para.replace(/[ \t]+\n/g, '\n').trim();
    const tb = table.at(-1);
    if (tb?.cell) tb.cell.push(text);
    else if (text) out.push(prefix + text);
    para = null;
    prefix = '';
  };
  for (const tk of xmlTokens(xml)) {
    if (tk.open) {
      const n = tk.open;
      if (n === 'w:del' || n === 'w:moveFrom' || n === 'w:instrText' || n === 'w:delText') {
        if (!tk.self) skip++;
        if (n !== 'w:instrText') notes.add('hidden');
        continue;
      }
      if (skip) continue;
      if (n === 'w:p') { para = ''; prefix = ''; }
      else if (n === 'w:pStyle') {
        const v = attr(tk.attrs, 'w:val') ?? '';
        const h = v.match(/^(?:heading|titre)\s?(\d)$/i);
        if (h) prefix = `${'#'.repeat(Math.min(6, Number(h[1])))} `;
        else if (/^title$/i.test(v)) prefix = '# ';
      } else if (n === 'w:numPr') { if (!prefix) prefix = '- '; }
      else if (n === 'w:pPr') { inParaProps = !tk.self; }
      else if (n === 'w:r') { runHidden = false; }
      else if (n === 'w:rPr') { inRunProps = !tk.self; }
      else if (n === 'w:vanish' && inRunProps && !inParaProps && on(attr(tk.attrs, 'w:val') ?? '1')) { runHidden = true; notes.add('hidden'); }
      else if (n === 'w:t') { inText = !tk.self; }
      else if (n === 'w:tab' && para !== null && !runHidden) para += '\t';
      else if ((n === 'w:br' || n === 'w:cr') && para !== null && !runHidden) para += '\n';
      else if (n === 'w:tbl') table.push({ rows: [], row: null, cell: null });
      else if (n === 'w:tr' && table.length) table.at(-1).row = [];
      else if (n === 'w:tc' && table.length) table.at(-1).cell = [];
    } else if (tk.close) {
      const n = tk.close;
      if (n === 'w:del' || n === 'w:moveFrom' || n === 'w:instrText' || n === 'w:delText') { if (skip) skip--; continue; }
      if (skip) continue;
      if (n === 'w:p') pushPara();
      else if (n === 'w:pPr') inParaProps = false;
      else if (n === 'w:rPr') inRunProps = false;
      else if (n === 'w:t') inText = false;
      else if (n === 'w:r') runHidden = false;
      else if (n === 'w:tc' && table.length) {
        const tb = table.at(-1);
        tb.row?.push((tb.cell ?? []).filter(Boolean).join(' ').replace(/\|/g, '/'));
        tb.cell = null;
      } else if (n === 'w:tr' && table.length) {
        const tb = table.at(-1);
        if (tb.row?.some(Boolean)) tb.rows.push(`| ${tb.row.join(' | ')} |`);
        tb.row = null;
      } else if (n === 'w:tbl' && table.length) {
        const tb = table.pop();
        const parent = table.at(-1);
        if (parent?.cell) parent.cell.push(tb.rows.join(' '));
        else if (tb.rows.length) out.push(tb.rows.join('\n'));
      }
    } else if (tk.text !== undefined && inText && !skip && !runHidden && para !== null) {
      para += tk.text;
    }
  }
  return out.join('\n\n');
}

// --- Excel (.xlsx) --------------------------------------------------------------------

const colIndex = (ref) => {
  let n = 0;
  for (const ch of ref.toUpperCase()) {
    const c = ch.charCodeAt(0);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
};
const cellPos = (ref) => {
  const m = String(ref ?? '').match(/^([A-Za-z]{1,3})(\d+)$/);
  return m ? { c: colIndex(m[1]), r: Number(m[2]) - 1 } : null;
};
const csvCell = (v) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

// Excel date serial -> "YYYY-MM-DD" (with the time when there is one).
export function excelDate(serial, date1904 = false) {
  const n = Number(serial);
  if (!Number.isFinite(n)) return String(serial);
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : n < 61 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
  const ms = epoch + Math.round(n * 86400000);
  const iso = new Date(ms).toISOString();
  return n % 1 ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : iso.slice(0, 10);
}

const BUILTIN_DATES = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);
function dateStyles(stylesXml) {
  const custom = new Map();
  const xfs = [];
  let inCellXfs = false;
  for (const tk of xmlTokens(stylesXml ?? '')) {
    if (tk.open === 'numFmt') custom.set(Number(attr(tk.attrs, 'numFmtId')), attr(tk.attrs, 'formatCode') ?? '');
    else if (tk.open === 'cellXfs') inCellXfs = !tk.self;
    else if (tk.close === 'cellXfs') inCellXfs = false;
    else if (tk.open === 'xf' && inCellXfs) xfs.push(Number(attr(tk.attrs, 'numFmtId') ?? 0));
  }
  return xfs.map((id) => {
    if (BUILTIN_DATES.has(id)) return true;
    const code = custom.get(id);
    if (!code) return false;
    const bare = code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '');
    return /[dy]/i.test(bare) || /m{3,}/i.test(bare);
  });
}

function sharedStrings(xml) {
  const out = [];
  let cur = null;
  let phonetic = 0;
  let inT = false;
  for (const tk of xmlTokens(xml ?? '')) {
    if (tk.open === 'si') cur = '';
    else if (tk.close === 'si') { out.push(cur ?? ''); cur = null; }
    else if (tk.open === 'rPh') { if (!tk.self) phonetic++; }
    else if (tk.close === 'rPh') phonetic = Math.max(0, phonetic - 1);
    else if (tk.open === 't') inT = !tk.self;
    else if (tk.close === 't') inT = false;
    else if (tk.text !== undefined && inT && !phonetic && cur !== null) cur += tk.text;
  }
  return out;
}

const relsMap = (xml) => {
  const m = new Map();
  for (const tk of xmlTokens(xml ?? '')) if (tk.open === 'Relationship') m.set(attr(tk.attrs, 'Id'), attr(tk.attrs, 'Target') ?? '');
  return m;
};
const resolvePath = (base, target) => {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/').slice(0, -1);
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.join('/');
};

// A grid { cells: Map(r -> Map(c -> v)), hiddenRows, hiddenCols } as CSV, merges filled.
function gridCsv(g, merges, notes) {
  for (const { r0, c0, r1, c1 } of merges) {
    const v = g.cells.get(r0)?.get(c0);
    if (v === undefined || v === '') continue;
    for (let r = r0; r <= Math.min(r1, r0 + 1000); r++) {
      for (let c = c0; c <= Math.min(c1, c0 + ATTACH_LIMITS.maxCols); c++) {
        if (!g.cells.has(r)) g.cells.set(r, new Map());
        if (!g.cells.get(r).has(c)) g.cells.get(r).set(c, v);
      }
    }
  }
  const rows = [...g.cells.keys()].filter((r) => !g.hiddenRows.has(r)).sort((a, b) => a - b);
  let maxC = -1;
  for (const r of rows) for (const c of g.cells.get(r).keys()) if (!g.hiddenCols.has(c)) maxC = Math.max(maxC, c);
  maxC = Math.min(maxC, ATTACH_LIMITS.maxCols - 1);
  const lines = [];
  for (const r of rows) {
    const row = g.cells.get(r);
    const vals = [];
    for (let c = 0; c <= maxC; c++) if (!g.hiddenCols.has(c)) vals.push(csvCell(String(row.get(c) ?? '')));
    while (vals.length && vals.at(-1) === '') vals.pop();
    if (vals.length) lines.push(vals.join(','));
  }
  if (g.hiddenRows.size || g.hiddenCols.size) notes.add('hidden');
  return lines.join('\n');
}

function xlsxSheet(xml, strings, dates, date1904, notes) {
  const L = ATTACH_LIMITS;
  const g = { cells: new Map(), hiddenRows: new Set(), hiddenCols: new Set() };
  const merges = [];
  let rowsSeen = 0;
  let rowSkip = false;
  let cell = null;
  let inV = false;
  let inIs = false;
  let inT = false;
  let total = 0;
  for (let i = xml.indexOf('<row'); i >= 0; i = xml.indexOf('<row', i + 4)) total++;
  if (total > L.maxRows) notes.add(`rows:${L.maxRows}`);
  for (const tk of xmlTokens(xml)) {
    if (tk.open === 'col') {
      if (on(attr(tk.attrs, 'hidden'))) {
        const min = Number(attr(tk.attrs, 'min') ?? 1) - 1;
        const max = Math.min(Number(attr(tk.attrs, 'max') ?? min + 1) - 1, min + L.maxCols);
        for (let c = min; c <= max; c++) g.hiddenCols.add(c);
      }
    } else if (tk.open === 'row') {
      rowsSeen++;
      rowSkip = rowsSeen > L.maxRows;
      if (!rowSkip && on(attr(tk.attrs, 'hidden'))) g.hiddenRows.add(Number(attr(tk.attrs, 'r') ?? rowsSeen) - 1);
    } else if (tk.open === 'c' && !rowSkip) {
      const pos = cellPos(attr(tk.attrs, 'r'));
      cell = pos ? { ...pos, t: attr(tk.attrs, 't') ?? 'n', s: Number(attr(tk.attrs, 's') ?? 0), v: '' } : null;
      if (tk.self) cell = null;
    } else if (tk.close === 'c' && cell) {
      let v = cell.v;
      if (cell.t === 's') v = strings[Number(v)] ?? '';
      else if (cell.t === 'b') v = v === '1' ? 'TRUE' : 'FALSE';
      else if (cell.t === 'n' && v !== '' && dates[cell.s]) v = excelDate(v, date1904);
      if (v !== '') {
        if (!g.cells.has(cell.r)) g.cells.set(cell.r, new Map());
        g.cells.get(cell.r).set(cell.c, v);
      }
      cell = null;
    } else if (tk.open === 'v') inV = !tk.self;
    else if (tk.close === 'v') inV = false;
    else if (tk.open === 'is') inIs = !tk.self;
    else if (tk.close === 'is') inIs = false;
    else if (tk.open === 't') inT = !tk.self;
    else if (tk.close === 't') inT = false;
    else if (tk.open === 'rPh' && cell) cell.ph = true;
    else if (tk.close === 'rPh' && cell) cell.ph = false;
    else if (tk.open === 'mergeCell') {
      const [a, b] = String(attr(tk.attrs, 'ref') ?? '').split(':').map(cellPos);
      if (a && b) merges.push({ r0: a.r, c0: a.c, r1: b.r, c1: b.c });
    } else if (tk.text !== undefined && cell && ((inV && !inIs) || (inIs && inT && !cell.ph))) {
      cell.v += tk.text;
    }
  }
  return gridCsv(g, merges, notes);
}

async function xlsxText(bytes, entries, budget, notes) {
  const wb = await zipText(bytes, entries, 'xl/workbook.xml', budget);
  const rels = relsMap(await zipText(bytes, entries, 'xl/_rels/workbook.xml.rels', budget));
  const strings = sharedStrings(await zipText(bytes, entries, 'xl/sharedStrings.xml', budget, false));
  const dates = dateStyles(await zipText(bytes, entries, 'xl/styles.xml', budget, false));
  let date1904 = false;
  const sheets = [];
  for (const tk of xmlTokens(wb)) {
    if (tk.open === 'workbookPr') date1904 = on(attr(tk.attrs, 'date1904'));
    if (tk.open === 'sheet') {
      const state = attr(tk.attrs, 'state');
      if (state === 'hidden' || state === 'veryHidden') { notes.add('hidden'); continue; }
      sheets.push({ name: attr(tk.attrs, 'name') ?? '', target: rels.get(attr(tk.attrs, 'r:id')) ?? '' });
    }
  }
  const out = [];
  for (const sh of sheets) {
    const path = resolvePath('xl/workbook.xml', sh.target);
    const xml = await zipText(bytes, entries, path, budget, false);
    if (xml === null) continue;
    const csv = xlsxSheet(xml, strings, dates, date1904, notes);
    if (csv) out.push(`## ${sh.name}\n${csv}`);
  }
  return out.join('\n\n');
}

// --- PowerPoint (.pptx) ---------------------------------------------------------------

function slideText(xml, notes) {
  const paras = [];
  let para = null;
  let inT = false;
  for (const tk of xmlTokens(xml)) {
    if (tk.open === 'p:sld' && attr(tk.attrs, 'show') === '0') { notes.add('hidden'); return null; }
    if (tk.open === 'a:p') para = '';
    else if (tk.close === 'a:p') { if (para?.trim()) paras.push(para.trim()); para = null; }
    else if (tk.open === 'a:t') inT = !tk.self;
    else if (tk.close === 'a:t') inT = false;
    else if (tk.open === 'a:br' && para !== null) para += '\n';
    else if (tk.text !== undefined && inT && para !== null) para += tk.text;
  }
  return paras.join('\n');
}

async function pptxText(bytes, entries, budget, notes) {
  const pres = await zipText(bytes, entries, 'ppt/presentation.xml', budget);
  const rels = relsMap(await zipText(bytes, entries, 'ppt/_rels/presentation.xml.rels', budget));
  const out = [];
  let n = 0;
  for (const tk of xmlTokens(pres)) {
    if (tk.open !== 'p:sldId') continue;
    const path = resolvePath('ppt/presentation.xml', rels.get(attr(tk.attrs, 'r:id')) ?? '');
    const xml = await zipText(bytes, entries, path, budget, false);
    if (xml === null) continue;
    n++;
    const text = slideText(xml, notes);
    if (text) out.push(`## ${n}\n${text}`);
  }
  if ([...entries.keys()].some((k) => k.startsWith('ppt/notesSlides/'))) notes.add('hidden');
  return out.join('\n\n');
}

// --- OpenDocument (.odt, .ods) --------------------------------------------------------

const ODF_SKIP = new Set(['text:tracked-changes', 'office:annotation', 'text:hidden-text', 'text:hidden-paragraph', 'office:annotation-end']);

function odtText(xml, notes) {
  const out = [];
  let para = null;
  let prefix = '';
  let skip = 0;
  let list = 0;
  const table = [];
  let inBody = false;
  const pushPara = () => {
    if (para === null) return;
    const text = para.trim();
    const tb = table.at(-1);
    if (tb?.cell) tb.cell.push(text);
    else if (text) out.push(prefix + text);
    para = null;
    prefix = '';
  };
  for (const tk of xmlTokens(xml)) {
    if (tk.open) {
      const n = tk.open;
      if (n === 'office:text') inBody = true;
      if (!inBody) continue;
      if (ODF_SKIP.has(n) || (n === 'text:section' && attr(tk.attrs, 'text:display') === 'none')) {
        if (!tk.self) skip++;
        notes.add('hidden');
        continue;
      }
      if (skip) continue;
      if (n === 'text:p' || n === 'text:h') {
        if (para !== null) pushPara();
        para = '';
        prefix = n === 'text:h' ? `${'#'.repeat(Math.min(6, Number(attr(tk.attrs, 'text:outline-level') ?? 1)))} ` : list ? '- ' : '';
        if (tk.self) pushPara();
      } else if (n === 'text:list-item') list++;
      else if (n === 'text:s' && para !== null) para += ' '.repeat(Math.min(50, Number(attr(tk.attrs, 'text:c') ?? 1)));
      else if (n === 'text:tab' && para !== null) para += '\t';
      else if (n === 'text:line-break' && para !== null) para += '\n';
      else if (n === 'table:table') table.push({ rows: [], row: null, cell: null });
      else if (n === 'table:table-row' && table.length) table.at(-1).row = [];
      else if ((n === 'table:table-cell' || n === 'table:covered-table-cell') && table.length) {
        if (tk.self) table.at(-1).row?.push('');
        else table.at(-1).cell = [];
      }
    } else if (tk.close) {
      const n = tk.close;
      if (!inBody) continue;
      if (ODF_SKIP.has(n) || (n === 'text:section' && skip)) { if (skip) skip--; continue; }
      if (skip) continue;
      if (n === 'text:p' || n === 'text:h') pushPara();
      else if (n === 'text:list-item') list = Math.max(0, list - 1);
      else if ((n === 'table:table-cell' || n === 'table:covered-table-cell') && table.length) {
        const tb = table.at(-1);
        tb.row?.push((tb.cell ?? []).filter(Boolean).join(' ').replace(/\|/g, '/'));
        tb.cell = null;
      } else if (n === 'table:table-row' && table.length) {
        const tb = table.at(-1);
        while (tb.row?.length && !tb.row.at(-1)) tb.row.pop();
        if (tb.row?.length) tb.rows.push(`| ${tb.row.join(' | ')} |`);
        tb.row = null;
      } else if (n === 'table:table' && table.length) {
        const tb = table.pop();
        if (tb.rows.length) out.push(tb.rows.join('\n'));
      } else if (n === 'office:text') inBody = false;
    } else if (tk.text !== undefined && para !== null && !skip) {
      para += tk.text;
    }
  }
  return out.join('\n\n');
}

function odsText(xml, notes) {
  const L = ATTACH_LIMITS;
  const hiddenStyles = new Set();
  let style = null;
  for (const tk of xmlTokens(xml)) {
    if (tk.open === 'style:style' && attr(tk.attrs, 'style:family') === 'table') style = attr(tk.attrs, 'style:name');
    else if (tk.close === 'style:style') style = null;
    else if (tk.open === 'style:table-properties' && style && attr(tk.attrs, 'table:display') === 'false') hiddenStyles.add(style);
    else if (tk.open === 'office:body') break;
  }
  const out = [];
  let sheet = null;
  let r = 0;
  let c = 0;
  let rowRep = 1;
  let cell = null;
  let skip = 0;
  let inP = 0;
  let colAt = 0;
  for (const tk of xmlTokens(xml)) {
    if (tk.open) {
      const n = tk.open;
      if (ODF_SKIP.has(n)) { if (!tk.self) skip++; notes.add('hidden'); continue; }
      if (skip) continue;
      if (n === 'table:table') {
        const hidden = hiddenStyles.has(attr(tk.attrs, 'table:style-name'));
        if (hidden) notes.add('hidden');
        sheet = { name: attr(tk.attrs, 'table:name') ?? '', hidden, g: { cells: new Map(), hiddenRows: new Set(), hiddenCols: new Set() }, merges: [] };
        r = 0;
        colAt = 0;
      } else if (n === 'table:table-column' && sheet) {
        const rep = Math.min(Number(attr(tk.attrs, 'table:number-columns-repeated') ?? 1), L.maxCols);
        const vis = attr(tk.attrs, 'table:visibility');
        for (let k = 0; k < rep; k++) { if (vis === 'collapse' || vis === 'filter') sheet.g.hiddenCols.add(colAt); colAt++; }
      } else if (n === 'table:table-row' && sheet) {
        rowRep = Math.max(1, Number(attr(tk.attrs, 'table:number-rows-repeated') ?? 1));
        const vis = attr(tk.attrs, 'table:visibility');
        sheet.rowHidden = vis === 'collapse' || vis === 'filter';
        sheet.rowCells = [];
        c = 0;
      } else if ((n === 'table:table-cell' || n === 'table:covered-table-cell') && sheet) {
        const rep = Math.min(Math.max(1, Number(attr(tk.attrs, 'table:number-columns-repeated') ?? 1)), L.maxCols);
        const type = attr(tk.attrs, 'office:value-type');
        let v = null;
        if (type === 'date') v = (attr(tk.attrs, 'office:date-value') ?? '').replace('T', ' ').replace(/ 00:00(:00)?$/, '').slice(0, 16);
        else if (type === 'boolean') v = on(attr(tk.attrs, 'office:boolean-value')) ? 'TRUE' : 'FALSE';
        else if (type && type !== 'string') v = attr(tk.attrs, 'office:value');
        const cs = Number(attr(tk.attrs, 'table:number-columns-spanned') ?? 1);
        const rs = Number(attr(tk.attrs, 'table:number-rows-spanned') ?? 1);
        if (cs > 1 || rs > 1) sheet.merges.push({ r0: r, c0: c, r1: r + rs - 1, c1: c + cs - 1 });
        cell = { c, rep, v, text: [] };
        if (tk.self) { sheet.rowCells.push(cell); c += rep; cell = null; }
      } else if (n === 'text:p' && cell) { inP++; cell.text.push(''); }
      else if (n === 'text:s' && cell && inP) cell.text[cell.text.length - 1] += ' ';
    } else if (tk.close) {
      const n = tk.close;
      if (ODF_SKIP.has(n)) { if (skip) skip--; continue; }
      if (skip) continue;
      if (n === 'text:p' && inP) inP--;
      else if ((n === 'table:table-cell' || n === 'table:covered-table-cell') && cell) { sheet.rowCells.push(cell); c += cell.rep; cell = null; }
      else if (n === 'table:table-row' && sheet) {
        const filled = sheet.rowCells.filter((x) => (x.v ?? x.text.join('\n')) !== '');
        const reps = filled.length ? Math.min(rowRep, L.maxRows) : rowRep;
        for (let k = 0; k < reps && filled.length; k++) {
          if (r + k >= L.maxRows) { notes.add(`rows:${L.maxRows}`); break; }
          const row = new Map();
          for (const x of filled) {
            const val = x.v ?? x.text.join('\n');
            for (let j = 0; j < x.rep; j++) row.set(x.c + j, val);
          }
          sheet.g.cells.set(r + k, row);
          if (sheet.rowHidden) sheet.g.hiddenRows.add(r + k);
        }
        r += rowRep;
      } else if (n === 'table:table' && sheet) {
        if (!sheet.hidden) {
          const csv = gridCsv(sheet.g, sheet.merges, notes);
          if (csv) out.push(`## ${sheet.name}\n${csv}`);
        }
        sheet = null;
      }
    } else if (tk.text !== undefined && cell && inP && !skip) {
      cell.text[cell.text.length - 1] += tk.text;
    }
  }
  return out.join('\n\n');
}

// --- Entry point ---------------------------------------------------------------------

// Text of an Office or OpenDocument file: { text, notes: ['hidden', 'rows:5000', …] }.
export async function extractOffice(name, input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const e = extOf(name);
  if (isOle(bytes)) throw new AttachError(EXT.old.includes(e) ? 'attach_old' : 'attach_protected');
  if (EXT.old.includes(e)) throw new AttachError('attach_old');
  if (!isZip(bytes)) throw new AttachError('attach_corrupt');
  const entries = zipEntries(bytes);
  const budget = { left: ATTACH_LIMITS.zipMaxOut };
  const notes = new Set();
  let text;
  if (e === 'docx') {
    const xml = await zipText(bytes, entries, 'word/document.xml', budget);
    text = docxText(xml, notes);
    if (entries.has('word/comments.xml')) notes.add('hidden');
  } else if (e === 'xlsx') text = await xlsxText(bytes, entries, budget, notes);
  else if (e === 'pptx') text = await pptxText(bytes, entries, budget, notes);
  else if (e === 'odt') text = odtText(await zipText(bytes, entries, 'content.xml', budget), notes);
  else if (e === 'ods') text = odsText(await zipText(bytes, entries, 'content.xml', budget), notes);
  else throw new AttachError('attach_type', { ext: e });
  text = text.trim();
  if (!text) throw new AttachError('attach_empty');
  if (text.length > ATTACH_LIMITS.maxTextChars) {
    text = text.slice(0, ATTACH_LIMITS.maxTextChars);
    notes.add('cut');
  }
  return { text, notes: [...notes] };
}

// Plain text file (.txt, .md, .csv, .json): UTF-8, without its BOM.
export function extractPlain(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let text = new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
  const notes = [];
  if (text.includes('\u0000')) throw new AttachError('attach_corrupt');
  if (!text.trim()) throw new AttachError('attach_empty');
  if (text.length > ATTACH_LIMITS.maxTextChars) { text = text.slice(0, ATTACH_LIMITS.maxTextChars); notes.push('cut'); }
  return { text, notes };
}

// Estimated input tokens of an attachment (for the spending alert and the chip).
export function estimateTokens({ kind, text, width, height, size }) {
  if (kind === 'image') return Math.max(85, Math.round(((width || 1000) * (height || 1000)) / 750));
  // PDF: no page count without a library; about 2,000 tokens per 60 KB, said as an estimate.
  if (kind === 'pdf') return Math.max(1, Math.round((size || 0) / 60000)) * 2000;
  return Math.ceil(String(text ?? '').length / 3.5);
}
