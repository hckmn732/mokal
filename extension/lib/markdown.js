// Markdown of the brain's answers (lot 5A): parsed here, never through innerHTML.
//
// parseMarkdown(text) gives a small tree; renderMarkdown(tree or text, doc) builds DOM nodes
// from a fixed list of elements. Raw HTML stays text. Links: http and https only, the
// domain shown when the text says something else (punycode, as URL gives it). No image is
// ever loaded: an image becomes its description. Depth and length are bounded, so an
// answer of any shape renders in a few milliseconds.

export const MD_MAX_CHARS = 20000;
export const MD_MAX_DEPTH = 6;

// --- Inline ---------------------------------------------------------------------------------

const safeHref = (raw) => {
  try {
    const u = new URL(String(raw).trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : null;
  } catch { return null; }
};
const norm = (s) => String(s).toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');

function link(textNodes, rawHref, plain) {
  const u = safeHref(rawHref);
  if (!u) return plain;
  const text = textNodes.map((n) => n.v ?? '').join('');
  const host = u.hostname.replace(/^www\./, '');
  // The domain is shown when the text does not already say where the link goes.
  const says = norm(text) === norm(u.href) || norm(text).startsWith(norm(host));
  return { t: 'a', href: u.href, c: textNodes, host: says ? '' : host };
}

const DELIMS = ['**', '__', '~~', '*', '_'];
const KIND = { '**': 'b', __: 'b', '~~': 's', '*': 'i', _: 'i' };
const wordChar = (ch) => !!ch && /[\p{L}\p{N}]/u.test(ch);

export function parseInline(src, depth = 0) {
  const out = [];
  let buf = '';
  const flush = () => { if (buf) { out.push({ t: 'text', v: buf }); buf = ''; } };
  const miss = new Set(); // delimiters with no closing one further on: never searched again
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    // Backslash escape.
    if (ch === '\\' && i + 1 < src.length && /[\\`*_~[\]()<>#!|-]/.test(src[i + 1])) { buf += src[i + 1]; i += 2; continue; }
    // Inline code.
    if (ch === '`') {
      const j = src.indexOf('`', i + 1);
      if (j > i) { flush(); out.push({ t: 'code', v: src.slice(i + 1, j) }); i = j + 1; continue; }
    }
    // Image: its description only, never loaded.
    if (ch === '!' && src[i + 1] === '[') {
      const m = /^!\[([^\]\n]{0,500})\]\(([^)\s]{0,2000})(?:\s+"[^"]*")?\)/.exec(src.slice(i, i + 2600));
      if (m) { flush(); out.push({ t: 'img', alt: m[1] }); i += m[0].length; continue; }
    }
    // Link [text](url).
    if (ch === '[') {
      const m = /^\[([^\]\n]{0,1000})\]\(([^)\s]{0,2000})(?:\s+"[^"]*")?\)/.exec(src.slice(i, i + 3100));
      if (m) {
        flush();
        const inner = depth < MD_MAX_DEPTH ? parseInline(m[1], depth + 1) : [{ t: 'text', v: m[1] }];
        out.push(link(inner, m[2], { t: 'text', v: m[0] }));
        i += m[0].length;
        continue;
      }
    }
    // Autolink <https://…> and bare addresses.
    if (ch === '<') {
      const m = /^<(https?:\/\/[^\s>]{1,2000})>/.exec(src.slice(i, i + 2010));
      if (m) { flush(); out.push(link([{ t: 'text', v: m[1] }], m[1], { t: 'text', v: m[0] })); i += m[0].length; continue; }
    }
    if ((ch === 'h' || ch === 'H') && !wordChar(src[i - 1])) {
      const m = /^https?:\/\/[^\s<>()]{1,2000}/i.exec(src.slice(i, i + 2010));
      if (m) {
        const url = m[0].replace(/[.,;:!?'"»)]+$/, '');
        flush(); out.push(link([{ t: 'text', v: url }], url, { t: 'text', v: url })); i += url.length; continue;
      }
    }
    // Emphasis: ** __ ~~ * _
    const d = DELIMS.find((x) => src.startsWith(x, i));
    if (d && depth < MD_MAX_DEPTH && !miss.has(d)) {
      const opensOk = src[i + d.length] && !/\s/.test(src[i + d.length]) && !(d[0] === '_' && wordChar(src[i - 1]));
      if (opensOk) {
        let j = src.indexOf(d, i + d.length + 1);
        // "*" must not take the first half of a "**".
        while (j > 0 && d.length === 1 && src[j + 1] === d) j = src.indexOf(d, j + 2);
        if (j < 0) miss.add(d);
        else if (!/\s/.test(src[j - 1]) && !(d[0] === '_' && wordChar(src[j + d.length]))) {
          flush();
          out.push({ t: KIND[d], c: parseInline(src.slice(i + d.length, j), depth + 1) });
          i = j + d.length;
          continue;
        }
      }
    }
    // Hard line break inside a paragraph.
    if (ch === '\n') { flush(); out.push({ t: 'br' }); i++; continue; }
    buf += ch;
    i++;
  }
  flush();
  return out;
}

// --- Blocks ---------------------------------------------------------------------------------

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+-]{0,30})\s*$/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const cells = (line) => {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
};

function parseBlocks(lines, depth) {
  const blocks = [];
  let i = 0;
  const para = [];
  const endPara = () => { if (para.length) { blocks.push({ t: 'p', c: parseInline(para.join('\n'), 0) }); para.length = 0; } };
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { endPara(); i++; continue; }
    let m;
    if ((m = FENCE.exec(line))) {
      endPara();
      const close = m[1];
      const body = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(close)) body.push(lines[i++]);
      i++;
      blocks.push({ t: 'code', lang: m[2], v: body.join('\n') });
      continue;
    }
    if ((m = HEADING.exec(line))) { endPara(); blocks.push({ t: 'h', level: m[1].length, c: parseInline(m[2], 0) }); i++; continue; }
    if (RULE.test(line) && !para.length) { blocks.push({ t: 'hr' }); i++; continue; }
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
      endPara();
      const head = cells(line);
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]));
      blocks.push({ t: 'table', head: head.map((c) => parseInline(c, 0)), rows: rows.map((r) => head.map((_, k) => parseInline(r[k] ?? '', 0))) });
      continue;
    }
    if (QUOTE.test(line)) {
      endPara();
      const body = [];
      while (i < lines.length && (m = QUOTE.exec(lines[i]))) { body.push(m[1]); i++; }
      blocks.push(depth < MD_MAX_DEPTH
        ? { t: 'quote', c: parseBlocks(body, depth + 1) }
        : { t: 'p', c: parseInline(body.join('\n'), 0) });
      continue;
    }
    if (ITEM.test(line)) {
      endPara();
      const items = [];
      while (i < lines.length) {
        const l = lines[i];
        if ((m = ITEM.exec(l))) { items.push({ indent: m[1].replace(/\t/g, '  ').length, ordered: /\d/.test(m[2]), start: parseInt(m[2], 10), text: [m[3]] }); i++; continue; }
        if (l.trim() && /^\s{2,}/.test(l) && items.length) { items.at(-1).text.push(l.trim()); i++; continue; }
        break;
      }
      blocks.push(buildList(items, depth));
      continue;
    }
    para.push(line);
    i++;
  }
  endPara();
  return blocks;
}

// Nested lists from the indentation, at most MD_MAX_DEPTH levels (deeper items stay at the last level).
function buildList(items, depth) {
  const root = { t: 'list', ordered: items[0].ordered, start: items[0].start, items: [] };
  const stack = [{ list: root, indent: items[0].indent }];
  for (const it of items) {
    while (stack.length > 1 && it.indent < stack.at(-1).indent) stack.pop();
    let top = stack.at(-1);
    if (it.indent > top.indent && top.list.items.length && depth + stack.length < MD_MAX_DEPTH) {
      const sub = { t: 'list', ordered: it.ordered, start: it.start, items: [] };
      top.list.items.at(-1).c.push(sub);
      stack.push({ list: sub, indent: it.indent });
      top = stack.at(-1);
    }
    top.list.items.push({ c: [{ t: 'p', c: parseInline(it.text.join('\n'), 0) }] });
  }
  return root;
}

export function parseMarkdown(text) {
  let src = String(text ?? '').replace(/\r\n?/g, '\n');
  let cut = false;
  if (src.length > MD_MAX_CHARS) { src = src.slice(0, MD_MAX_CHARS); cut = true; }
  const blocks = parseBlocks(src.split('\n'), 0);
  if (cut) blocks.push({ t: 'p', c: [{ t: 'text', v: '…' }] });
  return blocks;
}

// --- DOM ------------------------------------------------------------------------------------

// A number and its unit stay on one line (129 €, 25 %, 3 km): a no-break space between them.
const keepUnit = (s) => s.replace(/(\d) (?=(?:€|\$|£|%|k€|M€|km|kg|cm|mm|ms|Mo|Go|Ko|h|min|s)(?![\p{L}\p{N}]))/gu, '$1\u00a0');

function inlineNodes(doc, nodes, parent) {
  for (const n of nodes) {
    switch (n.t) {
      case 'text': parent.append(doc.createTextNode(keepUnit(n.v))); break;
      case 'br': parent.append(doc.createElement('br')); break;
      case 'code': { const c = doc.createElement('code'); c.textContent = n.v; parent.append(c); break; }
      case 'b': case 'i': case 's': {
        const e = doc.createElement({ b: 'strong', i: 'em', s: 'del' }[n.t]);
        inlineNodes(doc, n.c, e);
        parent.append(e);
        break;
      }
      case 'img': { const e = doc.createElement('span'); e.className = 'md-img'; e.textContent = n.alt || '…'; parent.append(e); break; }
      case 'a': {
        const a = doc.createElement('a');
        a.href = n.href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        inlineNodes(doc, n.c, a);
        parent.append(a);
        if (n.host) { const h = doc.createElement('span'); h.className = 'md-host'; h.textContent = ` (${n.host})`; parent.append(h); }
        break;
      }
      default: break;
    }
  }
}

function blockNodes(doc, blocks, parent) {
  for (const b of blocks) {
    let e;
    switch (b.t) {
      case 'p': e = doc.createElement('p'); inlineNodes(doc, b.c, e); break;
      case 'h': e = doc.createElement(`h${Math.min(6, b.level + 2)}`); e.className = 'md-h'; inlineNodes(doc, b.c, e); break;
      case 'hr': e = doc.createElement('hr'); break;
      case 'code': {
        e = doc.createElement('pre');
        const c = doc.createElement('code');
        if (b.lang) c.dataset.lang = b.lang;
        c.textContent = b.v;
        e.append(c);
        break;
      }
      case 'quote': e = doc.createElement('blockquote'); blockNodes(doc, b.c, e); break;
      case 'list': {
        e = doc.createElement(b.ordered ? 'ol' : 'ul');
        if (b.ordered && b.start > 1) e.start = b.start;
        for (const it of b.items) { const li = doc.createElement('li'); blockNodes(doc, it.c, li); e.append(li); }
        break;
      }
      case 'table': {
        e = doc.createElement('div');
        e.className = 'md-table';
        const table = doc.createElement('table');
        const thead = doc.createElement('thead');
        const tr = doc.createElement('tr');
        for (const c of b.head) { const th = doc.createElement('th'); inlineNodes(doc, c, th); tr.append(th); }
        thead.append(tr);
        const tbody = doc.createElement('tbody');
        for (const row of b.rows) {
          const r = doc.createElement('tr');
          for (const c of row) { const td = doc.createElement('td'); inlineNodes(doc, c, td); r.append(td); }
          tbody.append(r);
        }
        table.append(thead, tbody);
        e.append(table);
        break;
      }
      default: continue;
    }
    parent.append(e);
  }
}

export function renderMarkdown(src, doc = globalThis.document) {
  const frag = doc.createDocumentFragment();
  blockNodes(doc, Array.isArray(src) ? src : parseMarkdown(src), frag);
  return frag;
}

// True when the text uses Markdown at all (a plain sentence keeps its simple bubble).
export const looksLikeMarkdown = (s) => /(^|\n)\s*([-*+]|\d+[.)])\s|(^|\n)#{1,6}\s|```|\*\*|__|`[^`]+`|\[[^\]]+\]\(|\|.*\|\s*\n\s*\|?\s*:?-{2,}/.test(String(s ?? ''));

// The same answer as plain text (speech, previews): no marks, links as their text.
export function plainText(src) {
  const inl = (nodes) => nodes.map((n) => (n.t === 'br' ? '\n' : n.v ?? n.alt ?? (n.c ? inl(n.c) : ''))).join('');
  const blk = (blocks) => blocks.map((b) => {
    if (b.t === 'p' || b.t === 'h') return inl(b.c);
    if (b.t === 'code') return b.v;
    if (b.t === 'quote') return blk(b.c);
    if (b.t === 'list') return b.items.map((it) => blk(it.c)).join('\n');
    if (b.t === 'table') return [b.head, ...b.rows].map((r) => r.map(inl).join(', ')).join('\n');
    return '';
  }).filter(Boolean).join('\n');
  return blk(parseMarkdown(src));
}
