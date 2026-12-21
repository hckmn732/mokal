// Lot 1, scenario 9 (Dec 20 2026): the removed features leave no text behind, in the
// interface, the texts sent to the brain (lib/i18n, French and English) nor the public
// documentation. Generic words ("reading the page", "background tab") stay allowed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
const FILES = [
  ...walk(join(ROOT, 'extension', 'lib', 'i18n')),
  ...walk(join(ROOT, 'extension', 'app')).filter((f) => f.endsWith('.html')),
  join(ROOT, 'extension', 'bar', 'bar.html'),
  join(ROOT, 'extension', 'lib', 'prompt.js'),
  ...['README.md', 'ROADMAP.md', 'SECURITY.md', 'CONTRIBUTING.md'].map((f) => join(ROOT, f)),
  ...walk(join(ROOT, 'store')).filter((f) => f.endsWith('.md')),
];
const REMOVED = [
  [/mode (Background|Lecture)|Background mode|(Reading|Lecture) (mode|\/ Capture)|Mode Capture|« Lecture »|\*\*Background\*\*|\*\*Reading\*\*/, 'modes retirés'],
  [/phrase secrète|passphrase/i, 'coffre à phrase secrète'],
  [/mot d'éveil|wake word|veilleur|Wake-word/i, 'veilleur (mot d\'éveil)'],
  [/propositions? (discrète|spontanée)|discreet proposals?|page suggestions/i, 'propositions et suggestions'],
];

test('aucun texte des fonctions retirées (Background, Lecture, phrase secrète, veilleur, propositions)', () => {
  const found = [];
  for (const f of FILES) {
    const lines = readFileSync(f, 'utf8').split('\n');
    lines.forEach((line, i) => {
      for (const [re, what] of REMOVED) if (re.test(line) && !/'voice\.modeRemoved'/.test(line)) found.push(`${relative(ROOT, f)}:${i + 1} (${what}) ${line.trim().slice(0, 90)}`);
    });
  }
  assert.deepEqual(found, []);
});
