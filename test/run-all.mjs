// Runs all bench suites and reports how long each one took.
//   node test/run-all.mjs                 all suites
//   node test/run-all.mjs brain-providers overlay   only those
// Workstream T: the bench launches ONE Chrome (port mode, 127.0.0.1, dedicated profile
// .profile/banc), writes its coordinates to .profile/banc/banc.json and passes them
// to migrated suites via MOKAL_ATTACH; they attach to it instead of launching their
// own Chrome (see cdp.mjs, harness.mjs). Suites run one by one, the
// SOLO ones (keyboard, focus, microphone) after the others. The bench's Chrome is closed at the
// end, and only it (by its process ID).
// Log of each suite: test/out/run/<suite>.log; summary: test/out/run/bilan.json.

import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, extIdForPath } from './harness.mjs';
import { BANC_BUILD } from './build.mjs';
import { ATTACH, launch } from './cdp.mjs';

// Solo: real keys (Escape, Space, Enter), focus and field blur, microphone.
const SOLO = new Set(['modes', 'services', 'guards-off', 'tab-sessions', 'hidden-tab', 'bar', 'export', 'own-tabs', 'notes', 'routines', 'skills', 'files', 'keys-draw', 'i18n', 'task-lifecycle', 'dictation', 'dictation-text', 'silence', 'real-site-cases', 'discussion-voice', 'guide-auto-advance', 'welcome-and-pills', 'continuous-view', 'video', 'settings', 'film', 'name-wait', 'panel', 'attach', 'float', 'judge', 'a11y', 'games', 'anticipate', 'scope', 'live-listen', 'media-commands', 'ultra-eco', 'fewer-captures', 'prompt-parts', 'annotations', 'foreign-frame']);
const ALL = ['smoke', 'e2e', 'page-reading', 'brain-providers', 'new-messages', 'confirmations', 'overlay', 'drive', 'mcp-gateway', 'navigation', 'panel-and-shields', 'step-card-and-fill',
  'task-lifecycle', 'dictation', 'dictation-text', 'silence', 'real-site-cases', 'discussion-voice', 'guide-auto-advance', 'welcome-and-pills', 'continuous-view', 'video', 'modes', 'services', 'guards-off', 'tab-sessions', 'tab-return', 'chats', 'hidden-tab', 'bar', 'export', 'own-tabs', 'notes', 'routines', 'skills', 'files', 'keys-draw', 'i18n', 'settings', 'film', 'name-wait', 'panel', 'attach', 'float', 'judge', 'a11y', 'games', 'anticipate', 'scope', 'live-listen', 'media-commands', 'ultra-eco', 'fewer-captures', 'prompt-parts', 'annotations', 'foreign-frame', 'long-discussion', 'audit-visuel'];
// Suites that run in the shared Chrome (T2 extends the list); the others
// still launch their own Chrome, as before.
const SHARED = new Set(['smoke', 'e2e']);
// Suites run one part at a time, each in its own Chrome ("suite:part"): their parts reuse the same sentences.
const PARTS = { 'live-listen': ['fish', 'gemini', 'openai', 'file', 'chrome', 'rules', 'screen', 'end', 'mic'] };
const fileOf = (name) => name.split(':')[0];
const TIMEOUT_MS = 10 * 60 * 1000;
const OUT = join(ROOT, 'test', 'out', 'run');
const BANC = join(ROOT, '.profile', 'banc');
const BANC_FILE = join(BANC, 'banc.json');
if (ATTACH) throw new Error("run-all.mjs lance lui-même le Chrome partagé : retirer MOKAL_ATTACH");
mkdirSync(OUT, { recursive: true });

const wanted = process.argv.slice(2);
const suites = (wanted.length ? ALL.filter((s) => wanted.includes(s)) : ALL).flatMap((s) => PARTS[s]?.map((p) => `${s}:${p}`) ?? [s]);
let nextPort = 8801;

// Options valid for the whole shared Chrome.
const SHARED_ARGS = [`--allowlisted-extension-id=${extIdForPath(BANC_BUILD)}`];

let chrome = null;
async function startChrome() {
  rmSync(BANC, { recursive: true, force: true });
  chrome = await launch({ profile: BANC, extraArgs: SHARED_ARGS, cdp: 'port' });
  const version = (await chrome.send('Browser.getVersion')).product;
  const info = { pid: chrome.proc.pid, port: chrome.endpoint.port, path: chrome.endpoint.path, args: SHARED_ARGS, version, profil: BANC };
  // Chrome's internal extensions start right after launch: we wait
  // for the target list to stop changing (2 s), so as not to count them as leftovers.
  let last = '', stableSince = Date.now();
  for (const end = Date.now() + 15000; Date.now() < end && Date.now() - stableSince < 2000;) {
    const now = (await targets()).map((t) => t.targetId).sort().join();
    if (now !== last) { last = now; stableSince = Date.now(); }
    await new Promise((r) => setTimeout(r, 200));
  }
  writeFileSync(BANC_FILE, JSON.stringify(info, null, 2));
  console.log(`Chrome partagé : ${version}, processus ${info.pid}, port 127.0.0.1:${info.port}\n`);
  return info;
}

async function stopChrome() {
  if (!chrome) return;
  const c = chrome;
  chrome = null;
  await c.close(); // Browser.close, then kill by its process ID if it lingers
  rmSync(BANC_FILE, { force: true });
}

// Ctrl+C: we close the bench's Chrome before exiting.
process.on('SIGINT', () => { stopChrome().finally(() => process.exit(130)); });

// Targets of the shared Chrome (tabs, windows, workers…): compared before/after
// each suite to spot what it may have left behind.
async function targets() {
  const { targetInfos } = await chrome.send('Target.getTargets');
  return targetInfos.filter((t) => t.type !== 'browser' && t.type !== 'browser_ui'); // browser_ui: Chrome's interface
}
// An extension target only counts if the extension comes from the project (build
// folder, extension/, test/ probes): Chrome's internal extensions start
// at their own pace and are not caused by the suites. Any other target counts.
function projectExtIds() {
  const dirs = [join(ROOT, 'extension')];
  for (const base of [join(ROOT, '.profile', 'build'), join(ROOT, 'test')]) {
    try { for (const d of readdirSync(base, { withFileTypes: true })) if (d.isDirectory()) dirs.push(join(base, d.name)); } catch { /* absent */ }
  }
  return new Set(dirs.map(extIdForPath));
}
const extOf = (url) => /^chrome-extension:\/\/([a-p]{32})\//.exec(url)?.[1];

async function leftovers(before) {
  const known = new Set(before.map((t) => t.targetId));
  const ours = projectExtIds();
  const counts = (t) => !known.has(t.targetId) && (!extOf(t.url) || ours.has(extOf(t.url)));
  for (let i = 0; i < 10; i++) { // an uninstalled worker may take a moment to disappear
    const left = (await targets()).filter(counts);
    if (!left.length || i === 9) return left.map((t) => `${t.type} ${t.url.slice(0, 100)}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

async function runOne(name) {
  const port = nextPort++;
  const t0 = Date.now();
  const env = { ...process.env, MOKAL_PORT: String(port) };
  delete env.MOKAL_ATTACH;
  if (SHARED.has(name)) env.MOKAL_ATTACH = BANC_FILE;
  const before = env.MOKAL_ATTACH ? await targets() : null;
  const r = await new Promise((resolve) => {
    const child = spawn(process.execPath, [join(ROOT, 'test', `${fileOf(name)}.mjs`), ...name.split(':').slice(1)], {
      cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => { out += '\nDÉLAI DÉPASSÉ : suite arrêtée\n'; child.kill(); }, TIMEOUT_MS);
    child.on('close', (code) => {
      clearTimeout(timer);
      writeFileSync(join(OUT, `${name.replace(':', '-')}.log`), out);
      const s = Math.round((Date.now() - t0) / 100) / 10;
      const sum = /(\d+) réussis, (\d+) en échec/.exec(out);
      const fails = out.split('\n').filter((l) => /^ÉCHEC|Error|DÉLAI DÉPASSÉ|nettoyage incomplet/.test(l)).map((l) => l.slice(0, 300));
      const r = { suite: name, chrome: env.MOKAL_ATTACH ? 'partagé' : 'propre', secondes: s, code, reussis: sum ? Number(sum[1]) : null, echecs: sum ? Number(sum[2]) : null, details: fails.slice(0, 6) };
      const verdict = code === 0 && !fails.length ? 'OK  ' : 'ÉCHEC';
      console.log(`${verdict} ${name.padEnd(8)} ${String(s).padStart(6)} s  ${sum ? `${sum[1]} réussis, ${sum[2]} en échec` : `code ${code}`}${env.MOKAL_ATTACH ? '  [partagé]' : ''}`);
      for (const f of r.details) console.log(`       ${f}`);
      resolve(r);
    });
  });
  if (before) {
    r.reliquat = await leftovers(before);
    for (const l of r.reliquat) { r.details.push(`RELIQUAT ${l}`); console.log(`       RELIQUAT ${l}`); }
  }
  return r;
}

const t0 = Date.now();
const ordered = [...suites.filter((s) => !SOLO.has(fileOf(s))), ...suites.filter((s) => SOLO.has(fileOf(s)))];
const results = [];
let info = null;
try {
  if (ordered.some((s) => SHARED.has(s))) info = await startChrome();
  console.log(`${ordered.length} suite(s), une à la fois (${ordered.filter((s) => SHARED.has(s)).length} dans le Chrome partagé)\n`);
  for (const s of ordered) results.push(await runOne(s));
} finally {
  await stopChrome();
}
const total = Math.round((Date.now() - t0) / 1000);
const ko = results.filter((r) => r.code !== 0 || r.details.length);
console.log(`\nDurée totale : ${Math.floor(total / 60)} min ${String(total % 60).padStart(2, '0')} s · ${results.length - ko.length}/${results.length} suites vertes`);
writeFileSync(join(OUT, 'bilan.json'), JSON.stringify({ secondes: total, chromePartage: info && { version: info.version, pid: info.pid }, results }, null, 2));
process.exitCode = ko.length ? 1 : 0;
