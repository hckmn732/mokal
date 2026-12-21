// The two languages must offer the same texts, with the same placeholders.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { DICTS, t, format, strings, setLang, getLang } from '../../extension/lib/i18n.js';

const AREAS = readdirSync(new URL('../../extension/lib/i18n/fr/', import.meta.url)).map((f) => f.replace(/\.js$/, ''));
const area = async (lang, a) => (await import(`../../extension/lib/i18n/${lang}/${a}.js`)).default;
const holes = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

test('fr et en : mêmes fichiers, mêmes clés, mêmes paramètres', async () => {
  const enAreas = readdirSync(new URL('../../extension/lib/i18n/en/', import.meta.url)).map((f) => f.replace(/\.js$/, ''));
  assert.deepEqual(enAreas.sort(), [...AREAS].sort());
  for (const a of AREAS) {
    const fr = await area('fr', a);
    const en = await area('en', a);
    assert.deepEqual(Object.keys(en).sort(), Object.keys(fr).sort(), `clés différentes dans ${a}`);
    for (const k of Object.keys(fr)) {
      assert.equal(typeof en[k], typeof fr[k], `${k} : type différent`);
      if (typeof fr[k] === 'string') assert.equal(holes(en[k]), holes(fr[k]), `${k} : paramètres différents`);
      else assert.equal(typeof en[k]({}), 'string', `${k} : la fonction doit rendre un texte`);
    }
  }
});

test('chaque clé est préfixée par son fichier, sans doublon entre fichiers', async () => {
  const seen = new Map();
  for (const a of AREAS) {
    for (const k of Object.keys(await area('fr', a))) {
      assert.ok(k.startsWith(`${a}.`), `${k} devrait commencer par « ${a}. »`);
      assert.ok(!seen.has(k), `${k} en double (${seen.get(k)} et ${a})`);
      seen.set(k, a);
    }
  }
  assert.equal(Object.keys(DICTS.fr).length, seen.size);
});

test('t() : paramètres, repli sur l\'anglais puis sur la clé', () => {
  assert.equal(format('{a} et {b}', { a: 1, b: 'x' }), '1 et x');
  assert.equal(format('{a} et {b}', { a: 1 }), '1 et {b}');
  assert.equal(t('cle.inconnue'), 'cle.inconnue');
  const before = getLang();
  setLang('en');
  assert.equal(getLang(), 'en');
  setLang(before);
  assert.equal(typeof strings('page'), 'object');
});
