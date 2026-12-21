// Quick checks before a commit (npm test runs them before the unit tests).
// No dependencies. Runs on Windows, macOS and Linux.
//   - syntax of every JavaScript file (node --check);
//   - manifest readable, and every file it names exists;
//   - relative imports: every imported module exists;
//   - lib/features.js: switches well-formed;
//   - no hard-coded French text in the extension: texts live in lib/i18n/;
//   - dead exports: an export of extension/ that no file uses (itself included) is refused;
//   - ratchet on hard-coded colors: their number per folder may only go down
//     (target: zero in app/ and bar/, named constants in the page overlay).
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', 'results', 'out', '.profile', 'build', 'dist', '.git']);
const problems = [];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const rel = (p) => relative(ROOT, p).replaceAll('\\', '/');
const js = ['extension', 'gateway', 'tools', 'test'].flatMap((d) => walk(join(ROOT, d))).filter((p) => /\.(m?js)$/.test(p));

// 1. Syntax.
for (const f of js) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) problems.push(`${rel(f)}: ${(r.stderr.split('\n').find((l) => /Error/.test(l)) ?? 'syntax error').trim()}`);
}

// 2. Relative imports.
for (const f of js) {
  const text = readFileSync(f, 'utf8');
  for (const m of text.matchAll(/(?:^|\n)\s*(?:import|export)\s[^'"]*?from\s+['"](\.{1,2}\/[^'"]+)['"]|import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) {
    const spec = m[1] ?? m[2];
    // test-hooks.js is copied to the root of the test extension: its imports start from there.
    const base = rel(f) === 'test/test-hooks.js' ? join(ROOT, 'extension') : dirname(f);
    if (!existsSync(resolve(base, spec))) problems.push(`${rel(f)}: imports "${spec}", not found`);
  }
}

// 3. Manifest.
const EXT = join(ROOT, 'extension');
let mf = null;
try { mf = JSON.parse(readFileSync(join(EXT, 'manifest.json'), 'utf8')); } catch (e) { problems.push(`manifest.json unreadable: ${e.message}`); }
if (mf) {
  const named = [
    mf.background?.service_worker, mf.side_panel?.default_path, mf.action?.default_popup, mf.options_page,
    ...Object.values(mf.icons ?? {}), ...Object.values(mf.action?.default_icon ?? {}),
    ...(mf.content_scripts ?? []).flatMap((c) => [...(c.js ?? []), ...(c.css ?? [])]),
    ...(mf.web_accessible_resources ?? []).flatMap((w) => w.resources ?? []).filter((r) => !r.includes('*')),
  ].filter(Boolean);
  for (const f of named) if (!existsSync(join(EXT, f.split('?')[0]))) problems.push(`manifest.json names "${f}", not found`);
}

// 4. Switches.
const feat = readFileSync(join(EXT, 'lib', 'features.js'), 'utf8');
const guards = [...feat.matchAll(/^\s{2}(\w+): (true|false),$/gm)];
if (guards.length < 7) problems.push(`lib/features.js: ${guards.length} guardrails read, 7 expected`);

// 5. Panel → worker protocol: every command sent by the interface (cmd: '…')
// is handled in sw.js (case '…'). Nothing drifts without this check catching it.
{
  const sw = readFileSync(join(EXT, 'sw.js'), 'utf8');
  const handled = new Set([...sw.matchAll(/case '([\w.\-]+)'/g)].map((m) => m[1]));
  const ui = walk(join(EXT, 'app')).filter((p) => p.endsWith('.js'));
  for (const f of ui) {
    for (const m of readFileSync(f, 'utf8').matchAll(/cmd: '([\w.\-]+)'/g)) {
      if (!handled.has(m[1])) problems.push(`${rel(f)} sends "${m[1]}", which sw.js does not handle`);
    }
  }
}

// 6. Texts: everything a person sees lives in lib/i18n/<lang>/*.js. A French
// sentence written straight into the code (string literal, template, HTML text or
// title/placeholder/aria-label without data-i18n) is refused. Detection
// vocabularies (words Mokal looks for in pages) stay in the code: mark the line
// with an "i18n-exempt" comment, on the line itself or the one before.
const FRENCH = /[àâçéèêëîïôûùœÀÂÇÉÈÊÎÔÛ]|\b(le|la|les|des|une|est|pas|pour|dans|avec|ton|ta|tes|je|tu|ou|du|sur|qui|que|cette)\b/i;
const looksFrench = (s) => /[a-zà-ÿ]{2}/i.test(s) && /\s/.test(s.trim()) && FRENCH.test(s);
// Literal strings and template text of a JavaScript source, with their line.
function literals(src) {
  const out = [];
  let i = 0;
  let line = 1;
  let last = '';
  const regexOk = () => !last || /[(,=:[!&|?{};+\-*%<>~^]$/.test(last) || /^(return|typeof|case|do|else|in|of|yield|await|throw|new|delete|void)$/.test(last);
  const adv = (n) => { for (let k = 0; k < n; k++) if (src[i + k] === '\n') line++; i += n; };
  function str(q) {
    const start = line;
    let j = i + 1;
    while (j < src.length && src[j] !== q && src[j] !== '\n') { if (src[j] === '\\') j++; j++; }
    out.push([src.slice(i + 1, j), start]);
    adv(j + 1 - i);
    last = q;
  }
  function template() {
    let start = line;
    let text = '';
    adv(1);
    while (i < src.length) {
      const c = src[i];
      if (c === '\\') { text += src.slice(i, i + 2); adv(2); continue; }
      if (c === '`') { adv(1); break; }
      if (c === '$' && src[i + 1] === '{') {
        out.push([text, start]);
        text = '';
        adv(2);
        let depth = 1;
        let prev = '{';
        while (i < src.length && depth > 0) {
          const d = src[i];
          if (d === '`') { template(); prev = '`'; continue; }
          if (d === '"' || d === "'") { str(d); prev = d; continue; }
          if (d === '/' && /[(,=:[!&|?{};]/.test(prev)) { // regex inside ${…}
            let j = i + 1;
            let cls = false;
            while (j < src.length && src[j] !== '\n') {
              if (src[j] === '\\') { j += 2; continue; }
              if (src[j] === '[') cls = true; else if (src[j] === ']') cls = false; else if (src[j] === '/' && !cls) break;
              j++;
            }
            adv(j + 1 - i);
            prev = '/';
            continue;
          }
          if (d === '{') depth++;
          else if (d === '}') depth--;
          if (!/\s/.test(d)) prev = d;
          adv(1);
        }
        start = line;
        continue;
      }
      text += c;
      adv(1);
    }
    out.push([text, start]);
    last = '`';
  }
  while (i < src.length) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); adv((e < 0 ? src.length : e + 2) - i); continue; }
    if (c === '"' || c === "'") { str(c); continue; }
    if (c === '`') { template(); continue; }
    if (c === '/' && regexOk()) {
      let j = i + 1;
      let cls = false;
      while (j < src.length && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '[') cls = true; else if (src[j] === ']') cls = false; else if (src[j] === '/' && !cls) break;
        j++;
      }
      adv(j + 1 - i);
      while (/[a-z]/i.test(src[i] ?? '')) i++;
      last = '/re/';
      continue;
    }
    if (/\s/.test(c)) { adv(1); continue; }
    if (/[\w$]/.test(c)) { let j = i; while (j < src.length && /[\w$]/.test(src[j])) j++; last = src.slice(i, j); i = j; continue; }
    last = c;
    adv(1);
  }
  return out;
}
const exempt = (lines, n) => /i18n-exempt/.test(lines[n - 1] ?? '') || /i18n-exempt/.test(lines[n - 2] ?? '');
const textFiles = walk(EXT).filter((p) => /\.(m?js|html)$/.test(p) && !rel(p).startsWith('extension/lib/i18n/'));
const hardCoded = [];
for (const f of textFiles) {
  const src = readFileSync(f, 'utf8');
  const lines = src.split('\n');
  if (f.endsWith('.html')) {
    for (const m of src.matchAll(/<([a-z][\w-]*)\b([^>]*)>([^<]+)</gi)) {
      const n = src.slice(0, m.index).split('\n').length;
      if (looksFrench(m[3]) && !/data-i18n/.test(m[2]) && !/^(script|style)$/i.test(m[1]) && !exempt(lines, n)) hardCoded.push(`${rel(f)}:${n} « ${m[3].trim().slice(0, 50)} »`);
    }
    for (const m of src.matchAll(/\s(title|placeholder|aria-label)="([^"]+)"/g)) {
      const n = src.slice(0, m.index).split('\n').length;
      if (looksFrench(m[2]) && !lines[n - 1].includes(`data-i18n-${m[1]}`) && !exempt(lines, n)) hardCoded.push(`${rel(f)}:${n} ${m[1]} « ${m[2].slice(0, 50)} »`);
    }
    continue;
  }
  for (const [text, n] of literals(src)) {
    if (looksFrench(text) && !exempt(lines, n)) hardCoded.push(`${rel(f)}:${n} « ${text.trim().slice(0, 50)} »`);
  }
}
if (hardCoded.length) problems.push(`${hardCoded.length} French text(s) written in the code (move them to lib/i18n/):\n    ${hardCoded.join('\n    ')}`);

// Dead exports (lot 1, Dec 20 2026): code nobody calls is removed, not kept "just in case".
{
  const all = ['extension', 'test', 'gateway', 'tools'].flatMap((d) => walk(join(ROOT, d))).filter((p) => /\.(m?js|html)$/.test(p));
  const text = new Map(all.map((p) => [p, readFileSync(p, 'utf8')]));
  for (const f of all.filter((p) => rel(p).startsWith('extension/') && p.endsWith('.js') && !/[\\/]i18n[\\/]/.test(p))) {
    for (const m of text.get(f).matchAll(/^export (?:async )?(?:function\*?|const|let|class) ([A-Za-z_$][\w$]*)/gm)) {
      const pattern = `\\b${m[1].replace('$', '\\$')}\\b`;
      const own = (text.get(f).match(new RegExp(pattern, 'g')) ?? []).length;
      const word = new RegExp(pattern);
      if (own <= 1 && ![...text].some(([g, src]) => g !== f && word.test(src))) problems.push(`${rel(f)}: "${m[1]}" is exported but nothing uses it`);
    }
  }
}

// Ratchet on hard-coded colors (lot 3, Dec 20 2026). Colors live in app/tokens.css; the page
// overlay and the bar frame, which cannot read it, use named constants. The ceilings below
// may only be lowered: a new hard-coded color fails the check.
const COLOR_CEILING = { 'extension/app': 0, 'extension/bar': 0, 'extension/lib': 65, 'extension/offscreen': 7, 'extension/micro': 2 };
const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\(\s*\d/g;
for (const [dir, max] of Object.entries(COLOR_CEILING)) {
  let n = 0;
  for (const f of walk(join(ROOT, dir))) {
    if (!/\.(css|js|html)$/.test(f) || /tokens\.css$/.test(f) || /[\\/]i18n[\\/]/.test(f)) continue;
    const src = readFileSync(f, 'utf8').replace(/^\s*\/\/.*$/gm, '');
    n += (src.match(COLOR_RE) ?? []).length;
  }
  if (n > max) problems.push(`${dir}: ${n} hard-coded colors, ceiling ${max} (use the variables of app/tokens.css)`);
}

if (problems.length) {
  console.error(`Checks: ${problems.length} problem(s)\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log(`Checks: ${js.length} JavaScript files, manifest, imports, guardrails and texts in order (${guards.map((g) => `${g[1]} ${g[2] === 'true' ? 'on' : 'off'}`).join(', ')}).`);
