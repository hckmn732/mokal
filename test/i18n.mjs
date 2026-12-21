// The interface in English, and switching language live.
// The rest of the bench runs in French (lib/i18n/forced.js); this suite builds
// Mokal without a forced language, sets "English" in the settings, and checks the
// panel, the Settings page, a task (steps, confirmation, outcome) and what the
// brain receives. Then it switches to French and back, without reloading.
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, ROOT } from './harness.mjs';
import { openDiscussion, openSettings } from './discussion.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const dir = buildTestExtension({ name: 'i18n', lang: null });
const dict = async (lang) => (await import(pathToFileURL(join(ROOT, 'extension', 'lib', 'i18n', `${lang}.js`)).href)).default;
const FR = await dict('fr');
const EN = await dict('en');
// English text of a French one (same key), to compare what is on screen.
const enOf = (fr) => { const k = Object.keys(FR).find((x) => FR[x] === fr); return k ? EN[k] : null; };

const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${JSON.stringify(detail).slice(0, 900)}`}`); };
const J = JSON.stringify;
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(100); } }

// Elements carrying data-i18n*: none may still show the other language's text
// (some are rewritten by the page's script: only a leftover counts). Raw keys left visible.
const DOM_CHECK = `const out = { bad: [], n: 0 };
  const wrong = (key, shown) => typeof O[key] === 'string' && O[key] !== D[key] && shown === O[key];
  for (const el of document.querySelectorAll('[data-i18n]')) { out.n++; if (wrong(el.dataset.i18n, el.textContent)) out.bad.push([el.dataset.i18n, el.textContent.slice(0, 60)]); }
  for (const [attr, data] of [['title', 'i18nTitle'], ['placeholder', 'i18nPlaceholder'], ['aria-label', 'i18nAriaLabel']]) {
    for (const el of document.querySelectorAll('[data-i18n-' + attr + ']')) { out.n++; if (wrong(el.dataset[data], el.getAttribute(attr))) out.bad.push([el.dataset[data], el.getAttribute(attr)]); }
  }
  out.keys = (document.body.innerText.match(/\\b(panel|settings|task|worker|page|voice|prompt)\\.[a-z][A-Za-z0-9]+\\b/g) ?? []).slice(0, 8);
  out.lang = document.documentElement.lang;
  return out;`;
const domIn = (dictionary) => `const D = ${J(dictionary)}; const O = ${J(dictionary === EN ? FR : EN)}; ${DOM_CHECK}`;

const ctx = await setup({ name: 'i18n', probe: dir });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ lang: 'en', provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings());
    return t.settings.giveConsent(rec.origin, rec.whatId);`);

  const pageT = await tab(b, server.url('/pages/order.html?i18n=1'));
  await sleep(1200);
  const { windowId } = await T("return t.tabByUrl('order.html');");
  const { A } = await openDiscussion(b, ctx.id, windowId, pageT.targetId);

  // 1. Panel in English: every translated element shows the English text, no key left.
  const p1 = await waitFor(async () => { const r = await A(domIn(EN)); return r.lang === 'en' && !r.bad.length && r; }, 6000) ?? await A(domIn(EN));
  check(`1. Panneau en anglais (${p1.n} textes), aucune clé brute à l'écran`, p1.lang === 'en' && !p1.bad.length && p1.n > 20 && !p1.keys.length, p1);

  // 2. Settings page in English, with the language selector set to English.
  const { S } = await openSettings(b, ctx.id, { background: true });
  const s2 = await waitFor(async () => { const r = await S(domIn(EN)); return r.lang === 'en' && !r.bad.length && r; }, 6000) ?? await S(domIn(EN));
  const sel = await S("return $('lang')?.value;");
  check(`2. Réglages en anglais (${s2.n} textes), sélecteur sur English`, s2.lang === 'en' && !s2.bad.length && s2.n > 40 && !s2.keys.length && sel === 'en', { ...s2, sel });

  // 3. A task: steps, confirmation and outcome in English; the brain is told to speak English.
  const rd = await T("const p = await t.pin('order.html'); await t.observation.observe(p, { force: true }); return t.observation.getLastObservation().obs.items;");
  const n = (name) => rd.find((i) => i.name === name)?.n;
  await T("await t.useDrive(); return true;");
  scripted.replies = [`type #${n('Nom')} "Ana"\nclick #${n('Envoyer la commande')}\ndone`];
  const n0 = scripted.requests.length;
  await T(`return t.tasks.startTask({ id: 'i18n-1', request: 'fill in the form', windowId: ${windowId} });`);
  const conf = await waitFor(() => A("return !$('confirm').hidden && { what: $('confirm-what').textContent, why: $('confirm-why').textContent, status: document.body.innerText };"), 15000);
  const waitingEn = enOf('En attente de ta confirmation');
  check('3a. Confirmation affichée en anglais', !!conf && (!waitingEn || conf.status.includes(waitingEn)) && !/[àâçéèêîôû]|\b(ton|ta|tu|je)\b/i.test(`${conf.what} ${conf.why}`), { conf: conf && { what: conf.what, why: conf.why }, waitingEn });
  await A("const b = $('confirm-yes'); if (b.classList.contains('hold')) { b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); return 'hold'; } b.click(); return 'click';").then((how) => how === 'hold' && sleep(1300));
  const x = await waitFor(async () => { const y = await T('return t.tasks.getState().task;'); return y?.id === 'i18n-1' && !['en_cours', 'en_pause'].includes(y.status) && y; }, 20000);
  const ui = await waitFor(async () => { const r = await A('return { steps: stepTexts(), outcome: outcome() };'); return r.outcome && r; }, 6000);
  const frOnly = new Set(Object.keys(FR).filter((k) => typeof FR[k] === 'string' && FR[k] !== EN[k] && FR[k].length > 12).map((k) => FR[k]));
  const frLeft = (ui?.steps ?? []).filter((s) => [...frOnly].some((f) => !/\{/.test(f) && s.includes(f)));
  check('3b. Tâche terminée, étapes et issue en anglais', x?.status === 'terminee' && ui && !frLeft.length && !/J'ai|Tâche terminée/.test(ui.steps.join(' ') + ui.outcome), { status: x?.status, ui, frLeft });
  const req = scripted.requests[n0]?.body;
  const sys = req?.system?.[0]?.text ?? '';
  const first = JSON.stringify(req?.messages?.[0] ?? '');
  check('3c. Le cerveau reçoit les consignes en anglais et doit parler anglais', /You are Mokal/.test(sys) && /The person speaks English/.test(sys) && /The person's request/.test(first), { sys: sys.slice(0, 200), first: first.slice(0, 200) });

  // 4. Switch to French from the worker: panel and Settings follow, without reloading.
  await A('window.__sameDoc = true; return true;');
  await T("await t.settings.setSettings({ lang: 'fr' }); return true;");
  const p4 = await waitFor(async () => { const r = await A(domIn(FR)); return r.lang === 'fr' && !r.bad.length && r; }, 6000) ?? await A(domIn(FR));
  const s4 = await waitFor(async () => { const r = await S(domIn(FR)); return r.lang === 'fr' && !r.bad.length && r; }, 6000) ?? await S(domIn(FR));
  const same = await A('return window.__sameDoc === true;');
  const outcomeFr = await A('return outcome();');
  check('4. Passage au français en direct : panneau et réglages suivent, sans rechargement', !p4.bad.length && p4.lang === 'fr' && !s4.bad.length && s4.lang === 'fr' && same, { p4: p4.bad.slice(0, 5), s4: s4.bad.slice(0, 5), same, outcomeFr });

  // 5. Back to English from the Settings page's selector.
  await S("const l = $('lang'); l.value = 'en'; l.dispatchEvent(new Event('change', { bubbles: true })); return true;");
  const saved = await waitFor(async () => (await T('return (await t.settings.getSettings()).lang;')) === 'en', 5000);
  const p5 = await waitFor(async () => { const r = await A(domIn(EN)); return r.lang === 'en' && !r.bad.length && r; }, 6000) ?? await A(domIn(EN));
  check('5. Sélecteur des réglages : enregistré, et le panneau repasse en anglais', saved && !p5.bad.length && p5.lang === 'en', { saved, bad: p5.bad.slice(0, 5) });
} catch (e) {
  check(`Exception : ${e.message}`, false, e.stack);
} finally {
  await teardown(ctx);
}
const ok = results.filter(Boolean).length;
console.log(`\n${ok} réussis, ${results.length - ok} en échec`);
process.exit(results.length - ok ? 1 : 0);
