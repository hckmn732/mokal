// Markdown of the answers (lot 5A, lib/markdown.js): the parsed tree, without a browser.
// Scenarios frozen before the run:
//   1 list, nested list, numbered list starting at 3
//   2 table: header and rows, cells with escaped pipes
//   3 code block keeps its text as is (no Markdown inside)
//   4 link http(s): kept, the domain shown when the text says something else
//   5 javascript: / data: link → plain text; image → its description, nothing loaded
//   6 raw HTML stays text
//   7 500 nested quotes, 500 nested lists, 5 000 unmatched "*": parsed in < 200 ms, depth capped
//   8 more than MD_MAX_CHARS: cut, with "…"
//   9 emphasis: **bold**, *italic*, ~~struck~~, snake_case left alone
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { parseMarkdown, parseInline, MD_MAX_DEPTH, MD_MAX_CHARS, looksLikeMarkdown } = await import('../../extension/lib/markdown.js');

const text = (nodes) => nodes.map((n) => n.v ?? (n.c ? text(n.c) : n.alt ?? '')).join('');
const depthOf = (blocks, kind, d = 0) => Math.max(d, ...blocks.map((b) => {
  if (b.t === kind && kind === 'quote') return depthOf(b.c, kind, d + 1);
  if (b.t === kind && kind === 'list') return Math.max(d + 1, ...b.items.map((it) => depthOf(it.c, kind, d + 1)));
  return d;
}));

test('1. listes : à puces, imbriquée, numérotée à partir de 3', () => {
  const [ul] = parseMarkdown('- un\n- deux\n  - deux a\n  - deux b\n- trois');
  assert.equal(ul.t, 'list');
  assert.equal(ul.ordered, false);
  assert.equal(ul.items.length, 3);
  assert.equal(ul.items[1].c[1].t, 'list');
  assert.equal(ul.items[1].c[1].items.length, 2);
  const [ol] = parseMarkdown('3. trois\n4. quatre');
  assert.equal(ol.ordered, true);
  assert.equal(ol.start, 3);
});

test('2. tableau : en-tête et lignes, barre échappée', () => {
  const [tb] = parseMarkdown('| Nom | Prix |\n|---|---:|\n| a \\| b | 3 € |\n| c | 4 € |');
  assert.equal(tb.t, 'table');
  assert.deepEqual(tb.head.map(text), ['Nom', 'Prix']);
  assert.deepEqual(tb.rows.map((r) => r.map(text)), [['a | b', '3 €'], ['c', '4 €']]);
});

test('3. bloc de code : texte gardé tel quel', () => {
  const [c] = parseMarkdown('```js\nconst a = **b**;\n<b>x</b>\n```');
  assert.equal(c.t, 'code');
  assert.equal(c.lang, 'js');
  assert.equal(c.v, 'const a = **b**;\n<b>x</b>');
});

test('4. lien http(s) gardé ; le domaine affiché quand le texte dit autre chose', () => {
  const [a] = parseInline('[ma banque](https://www.exemple-piege.com/login)');
  assert.equal(a.t, 'a');
  assert.equal(a.href, 'https://www.exemple-piege.com/login');
  assert.equal(a.host, 'exemple-piege.com');
  const [b] = parseInline('[exemple.fr/doc](https://exemple.fr/doc)');
  assert.equal(b.host, '');
  const [c] = parseInline('voir https://exemple.fr/page.');
  assert.equal(c.t, 'text');
  assert.equal(parseInline('voir https://exemple.fr/page.')[1].href, 'https://exemple.fr/page');
  const [idn] = parseInline('[ici](https://еxample.com/)'); // Cyrillic "е"
  assert.match(idn.host, /^xn--/);
});

test('5. lien javascript: ou data: → texte ; image → sa description, rien de chargé', () => {
  for (const src of ['[clic](javascript:alert(1))', '[clic](data:text/html,x)', '[clic](file:///c:/x)']) {
    const nodes = parseInline(src);
    assert.ok(nodes.every((n) => n.t === 'text'), src);
  }
  const [img] = parseInline('![un chat](https://exemple.fr/chat.png)');
  assert.deepEqual(img, { t: 'img', alt: 'un chat' });
});

test('6. HTML brut : reste du texte', () => {
  const [p] = parseMarkdown('<img src="https://exemple.fr/x.png" onerror="alert(1)"><script>alert(1)</script>');
  assert.equal(p.t, 'p');
  // Only text, and the bare address as an http(s) link (a link loads nothing).
  assert.ok(p.c.every((n) => n.t === 'text' || (n.t === 'a' && /^https:/.test(n.href))), JSON.stringify(p.c));
  assert.match(text(p.c), /<script>alert\(1\)<\/script>/);
});

test('7. 500 niveaux d\'imbrication et 5 000 « * » : moins de 200 ms, profondeur bornée', () => {
  const quotes = `${'>'.repeat(500)} fond`;
  const lists = Array.from({ length: 500 }, (_, k) => `${'  '.repeat(k)}- niveau ${k}`).join('\n');
  const stars = '*a '.repeat(5000);
  const nested = `${'**'.repeat(250)}x${'**'.repeat(250)}`;
  const t0 = performance.now();
  const q = parseMarkdown(quotes);
  const l = parseMarkdown(lists);
  parseMarkdown(stars);
  parseMarkdown(nested);
  const ms = performance.now() - t0;
  assert.ok(ms < 200, `${ms} ms`);
  assert.ok(depthOf(q, 'quote') <= MD_MAX_DEPTH + 1, `quote depth ${depthOf(q, 'quote')}`);
  assert.ok(depthOf(l, 'list') <= MD_MAX_DEPTH, `list depth ${depthOf(l, 'list')}`);
});

test('8. au-delà de la longueur maximale : coupé, avec « … »', () => {
  const blocks = parseMarkdown('a'.repeat(MD_MAX_CHARS + 500));
  assert.equal(text(blocks.at(-1).c), '…');
  assert.equal(text(blocks[0].c).length, MD_MAX_CHARS);
});

test('9. emphase : gras, italique, barré ; snake_case laissé tel quel', () => {
  const nodes = parseInline('**gras** et *italique* et ~~barré~~ et nom_de_variable');
  assert.deepEqual(nodes.filter((n) => n.t !== 'text').map((n) => [n.t, text(n.c)]), [['b', 'gras'], ['i', 'italique'], ['s', 'barré']]);
  assert.match(text(nodes), /nom_de_variable/);
  assert.equal(looksLikeMarkdown('Une phrase simple.'), false);
  assert.equal(looksLikeMarkdown('- un\n- deux'), true);
});
