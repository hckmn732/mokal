// A value the brain read on a small image, compared with the texts the page itself holds
// (every image size). Pure, tested on its own; nothing is sent anywhere.
// Only what holds a digit counts (a reference, a file name, an amount, a size): one wrong
// character there changes the meaning. A value is doubtful when the page does not hold it but
// holds one, and only one, that differs by a character or two that look alike or by one other.
// Mokal never rewrites the brain's sentence: a total it worked out may look like a value of the
// page. It says what the page holds, once, and the brain decides.

const flat = (s) => String(s).normalize('NFKC').replace(/[\u2212\u2010-\u2015]/g, '-').replace(/[\u2018\u2019\u2032`]/g, "'").replace(/\s+/g, ' ').trim();
// Characters that look alike at a small size.
const ALIKE = ['0OQD', '1lI|i!7', '5S', '8B', '803', '6G', '65', '68', '98', '39', '35', '2Z', '4A', 'uv', 'vy', 'UV', 'VW', 'nm', 'ec', 'eo', 'co', 'ao', 'gq', 'hb', 'tf', 'MN', 'HN', 'EF', 'PF', 'PR', 'CG', '.,', ',;', ':;', '-_', 'KM', 'KX', 'df'];
const cost = (a, b) => (a === b ? 0 : a.toLowerCase() === b.toLowerCase() ? 0.4 : ALIKE.some((g) => g.includes(a) && g.includes(b)) ? 0.6 : 1);
function distance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return Infinity;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j - 1] + cost(a[i - 1], b[j - 1]), prev[j] + 1, row[j - 1] + 1);
      if (row[j] < least) least = row[j];
    }
    if (least > limit) return Infinity;
    prev = row;
  }
  return prev[b.length];
}
const limitFor = (n) => (n <= 5 ? 1 : n <= 12 ? 1.6 : Math.max(2, Math.min(4, 0.14 * n)));

// The same value written another way is not a mistake: separators inside a number, French units.
const same = (s) => s.replace(/(?<=\d)[.,'](?=\d)/g, '').replace(/(?<=\d)([KMGT])o\b/gi, '$1B').toLowerCase();
const UNIT = /^(?:[KMGT]i?[BbOo]|[km]?[gmWVAL]|ms|s|h|%|€|\$|£)$/;
// A number the page writes alone, said with its unit or sign ("97.2%" when the sign is drawn apart,
// by the style): not a mistake. If the page gives that number a unit of its own, it stays one.
const bareNumber = (a) => /^[€$£]?([+-]?\d[\d.,]*)(.*)$/.exec(a);
function unitOnly(a, written, runs) {
  const [, n, rest] = bareNumber(a) ?? [];
  if (!n || n === a || (rest && !UNIT.test(rest)) || !written.has(same(n))) return false;
  return ![...runs.keys()].some((k) => { const m = bareNumber(k); return m && k !== n && m[1] === n && (UNIT.test(m[2]) || (!m[2] && /^[€$£]/.test(k))); });
}
const trim = (w) => w.replace(/^[^\p{L}\p{N}#+-]+|[^\p{L}\p{N}%€$£]+$/gu, '');

// The values of a sentence: words with a digit, a number and its unit, a number cut by spaces.
function valuesOf(text) {
  const words = flat(text.replace(/\\n|[*_`|]/g, ' ')).split(' ').map(trim).filter(Boolean);
  const out = [];
  for (let i = 0; i < words.length; i++) {
    if (!/\d/.test(words[i])) continue;
    let v = words[i];
    while (/^\d[\d.,]*$/.test(v.replace(/ /g, '')) && /^\d{3}(?:[.,]\d+)?$/.test(words[i + 1] ?? '') && /^\d{1,3}(?: \d{3})*$/.test(v)) v += ` ${words[++i]}`;
    if (UNIT.test(words[i + 1] ?? '')) v += ` ${words[++i]}`;
    if (v.replace(/ /g, '').length >= 5) out.push(v);
  }
  return out;
}

// Every run of whole words of the page's texts (8 words at most) that holds a digit, once.
function runsOf(texts) {
  const runs = new Map(); // without spaces -> as written
  for (const text of texts) {
    const words = flat(text).split(' ').map(trim).filter(Boolean);
    for (let i = 0; i < words.length; i++) {
      let joined = '';
      for (let j = i; j < Math.min(words.length, i + 8); j++) {
        joined += words[j];
        if (joined.length > 60) break;
        if (/\d/.test(joined) && !runs.has(joined)) runs.set(joined, words.slice(i, j + 1).join(' '));
      }
    }
  }
  return runs;
}

// The first doubtful value of a sentence: { said, page }, or null.
//   texts: what the page holds; known: what may be said as it is (the request).
export function doubtfulValue(sentence, texts, known = '') {
  const values = valuesOf(String(sentence ?? ''));
  if (!values.length) return null;
  const runs = runsOf(texts.filter((x) => typeof x === 'string' && x));
  const written = new Set([...runs.keys(), ...runsOf([known]).keys()].map(same));
  for (const said of values) {
    const a = said.replace(/ /g, '');
    if (written.has(same(a)) || unitOnly(a, written, runs)) continue;
    const limit = limitFor(a.length);
    const near = [];
    for (const [b, page] of runs) {
      const d = distance(a, b, limit);
      if (d <= limit) near.push([d, page]);
    }
    near.sort((x, y) => x[0] - y[0]);
    if (near.length && !(near[1] && near[1][0] < near[0][0] + 0.35)) return { said, page: near[0][1] };
  }
  return null;
}
