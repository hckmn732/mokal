// Test version of the extension: copy of extension/ into .profile/build with,
// in addition, "tabs" (the debugger permission is in the real manifest since decision 4), access to the
// pages (to do without the click on the icon) and test-hooks.js. The real extension
// is never modified.
//   hosts: <all_urls> by default; the "narrow" variant only covers 127.0.0.1,
//   to try pages and frames that are not allowed.

import { cpSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './harness.mjs';

// The bench checks Mokal with ALL guardrails on by default (starting values of a new
// installation in the copy), so that each guardrail's code stays verified.
// lib/features.js in the copy is fully rewritten (same keys as the real version).
const real = await import(pathToFileURL(join(ROOT, 'extension', 'lib', 'features.js')).href);
export function classicFeatures({ guards = true } = {}) {
  const g = Object.fromEntries(Object.keys(real.GUARDS).map((k) => [k, typeof guards === 'object' ? !!guards[k] : guards]));
  return `// Banc d'essai (test/build.mjs) : copie de lib/features.js réglée pour les suites.\nexport const GUARDS = Object.freeze(${JSON.stringify(g)});\nexport const GUARD_LABELS = ${JSON.stringify(real.GUARD_LABELS)};\n`;
}

// Shared Chrome (MOKAL_ATTACH): --allowlisted-extension-id only accepts one
// id, so a single build folder for the whole bench, rewritten by each
// suite (the previous extension is uninstalled first, see harness.mjs).
export const BANC_BUILD = join(ROOT, '.profile', 'build', 'banc');
const SHARED = !!process.env.MOKAL_ATTACH;
export const BUILD = SHARED ? BANC_BUILD : join(ROOT, '.profile', 'build', 'extension');

export function buildTestExtension({ hosts = ['<all_urls>'], name = 'extension', guards = true, lang = 'fr', mic = false } = {}) {
  const out = SHARED ? BANC_BUILD : join(ROOT, '.profile', 'build', name);
  rmSync(out, { recursive: true, force: true });
  cpSync(join(ROOT, 'extension'), out, { recursive: true });
  writeFileSync(join(out, 'lib', 'features.js'), classicFeatures({ guards }));
  // The bench checks the French texts, whatever the language of Chrome or of the CI machine.
  writeFileSync(join(out, 'lib', 'i18n', 'forced.js'), `export const FORCED_LANG = ${JSON.stringify(lang)};\n`);
  const mf = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
  mf.name = 'Mokal (version de test)';
  // The side panel stays the real version's: the Discussion (app/app.html).
  mf.permissions = [...new Set([...mf.permissions, 'debugger', 'tabs'])];
  mf.host_permissions = hosts;
  // Variant without all sites: like a person who has restricted Mokal's
  // access in Chrome ("Accès aux sites"); the panel then offers to
  // restore it, which requests the real manifest's hosts.
  if (!hosts.includes('<all_urls>')) mf.optional_host_permissions = ['http://*/*', 'https://*/*'];
  writeFileSync(join(out, 'manifest.json'), JSON.stringify(mf, null, 2));
  copyFileSync(join(ROOT, 'test', 'test-hooks.js'), join(out, 'test-hooks.js'));
  // mic: a microphone driven by the test (offscreen-hooks.js), instead of Chrome's file-fed one.
  if (mic) {
    copyFileSync(join(ROOT, 'test', 'offscreen-hooks.js'), join(out, 'offscreen', 'offscreen-hooks.js'));
    const page = join(out, 'offscreen', 'offscreen.html');
    writeFileSync(page, readFileSync(page, 'utf8').replace('<script src="offscreen.js"', '<script src="offscreen-hooks.js"></script>\n<script src="offscreen.js"'));
  }
  writeFileSync(join(out, 'sw.js'), `${readFileSync(join(out, 'sw.js'), 'utf8')}\nimport './test-hooks.js';\n`);
  return out;
}
