// Dec 22 2026: a question about what is on screen is answered from the image, without asking for the
// page's text nor citing. The text is asked for only for a source or an exact quote, or when the
// page goes on outside the screen. Scenarios frozen before the code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { systemPrompt } from '../../extension/lib/prompt.js';
import { compose, format, formatCompact } from '../../extension/lib/observation.js';
import { imagesMax } from '../../extension/lib/images-trim.js';
import { setLang } from '../../extension/lib/i18n.js';
import { firstObservation, readKeyOf } from '../../extension/lib/task/opening.js';
import { specUsable } from '../../extension/lib/anticipate.js';

const obs = (viewport) => ({ origin: 'https://exemple.fr', title: 'Page', viewport: { w: 1200, h: 700, scrollY: 0, scrollHeight: 700, ...viewport }, items: [], nonLus: [], text: 'Bonjour', textTruncated: false });
const mention = (viewport) => formatCompact(obs(viewport)).split('\n').at(-2);

for (const ultra of [false, true]) {
  test(`the rule (ultra: ${ultra}): answer from what is there, cite only on request`, () => {
    const p = systemPrompt('fr', { ultra });
    assert.doesNotMatch(p, /back each important fact with a cite/);
    assert.match(p, /question about what is on screen/i);
    assert.match(p, /source or an exact quote/);
    assert.match(p, /passage that cannot be found is refused/); // the guard on made-up quotes stays
  });
}
test('page whole on screen: the mention says to answer from the image', () => {
  for (const [lang, all, more] of [['fr', /toute la page est à l'écran/i, /continue hors de l'écran/i], ['en', /whole page is on screen/i, /goes on outside the screen/i]]) {
    setLang(lang);
    for (const v of [{}, { scrollHeight: 720 }]) { assert.match(mention(v), all); assert.doesNotMatch(mention(v), more); }
    for (const v of [{ scrollHeight: 2400 }, { scrollHeight: 2400, scrollY: 1700 }]) { assert.match(mention(v), more); assert.match(mention(v), /observe/); assert.doesNotMatch(mention(v), all); }
    assert.doesNotMatch(mention({}), /Bonjour/); // the text itself is still not attached
  }
  setLang('fr');
});
test('answer prepared while typing: the same page read a little slower is the same page', () => {
  const read = (ms, payload) => readKeyOf({ message: `J'ai lu 2 éléments et le texte visible (0,4 Ko, ${ms} ms).`, payload }).readKey;
  assert.equal(read(8, 'page A'), read(9, 'page A'));
  assert.notEqual(read(8, 'page A'), read(8, 'page B')); // the page did change: the answer is dropped
  assert.notEqual(read(8, 'page A'), readKeyOf(null).readKey);
});
test('answer prepared while typing: kept when Chrome shows its debugging bar, dropped when the page changes', () => {
  const read = (viewport, more = {}, seen = true) => { const o = { ...obs(viewport), ...more }; return firstObservation({ ok: true, message: 'lu' }, { obs: o, payload: format(o) }, seen); };
  const keep = (a, b) => specUsable({ request: 'x', tabId: 1, mode: 'drive', conv: 'c', at: Date.now(), ...readKeyOf(a) }, { request: 'x', tabId: 1, mode: 'drive', conv: 'c', ...readKeyOf(b) });
  for (const seen of [true, false]) {
    const r = (v, more) => read(v, more, seen);
    const before = r({ h: 703, scrollHeight: 703 });
    assert.equal(keep(before, r({ h: 647, scrollHeight: 647 })), true); // the bar: 56 px
    assert.equal(keep(before, r({ h: 400, scrollHeight: 400 })), false); // a window made smaller
    assert.equal(keep(before, r({ h: 703, scrollHeight: 703, w: 900 })), false);
    assert.equal(keep(before, r({ h: 703, scrollHeight: 703, scrollY: 10 })), false);
    assert.equal(keep(before, r({ h: 647, scrollHeight: 647 }, { title: 'Autre page' })), false);
  }
});
test('content that scrolls inside the page (mail, chat, dashboard): the page is not whole on screen', () => {
  const vp = { w: 1200, h: 700, scrollY: 0, scrollHeight: 700 };
  const frame = (frameId, result) => ({ frameId, result: { viewport: vp, items: [], text: '', frames: [], title: 'x', ...result } });
  const last = (frames) => formatCompact(compose(frames)).split('\n').at(-2);
  const top = { token: 'T', top: true, origin: 'https://exemple.fr' };
  assert.match(last([frame(0, top)]), /toute la page est à l'écran/i);
  assert.match(last([frame(0, { ...top, innerScroll: true })]), /continue hors de l'écran/i);
  // A large frame whose own page goes on; a small one (an ad) does not count.
  const child = frame(3, { token: 'C', origin: 'https://cadre.fr', viewport: { ...vp, h: 600, scrollHeight: 3000 } });
  assert.match(last([frame(0, { ...top, frames: [{ token: 'C', origin: 'https://cadre.fr', r: [0, 50, 1200, 600] }] }), child]), /continue hors de l'écran/i);
  assert.match(last([frame(0, { ...top, frames: [{ token: 'C', origin: 'https://cadre.fr', r: [0, 50, 200, 100] }] }), child]), /toute la page est à l'écran/i);
});
test('old images: the higher limits are for Anthropic only, 8 for the other services', () => {
  for (const [size, n] of [['ultra', 50], ['econome', 30], ['standard', 12]]) {
    assert.equal(imagesMax(size, 'anthropic'), n);
    for (const p of ['openai', 'chatgpt', 'deepseek', undefined]) assert.equal(imagesMax(size, p), 8);
  }
});
