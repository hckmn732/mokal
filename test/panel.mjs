// Lot 5A (Dec 20 2026): the Discussion. Frozen scenario list (written before running):
//  1. List, code, table and long link in an answer: nothing overflows at 320 and 390 px.
//  2. <img src="https://…"> or raw HTML in an answer: nothing is loaded nor run.
//  3. A javascript: link: plain text, no link.
//  4. 500 nested levels: rendered in the panel in less than 200 ms.
//  5. "Copy": the answer's Markdown, as written.
//  6. "Open as a document": doc.html shows the same content; it cannot be read a second time.
//  7. Tokens under the input: "1,5k" in French, "1.5k" in English (9,25M / 9.25M: unit test).
//  8. Provider down (529 again and again): the pause card with Resume and Change service;
//     Resume → the task goes on to the end.
//  9. First launch: key refused, then accepted, then the mode chosen (Guide, applied); a Fish
//     key alone → "kept for the voice, a brain key is still needed".
// 10. The Discussion's functions of the lot 0 inventory are still there (their behaviour is
//     covered by phase4, phase5, phase14, phase15, phase16 and phase21).
// 11. (Dec 21 2026, real trial: the thread blinked while the brain wrote a long answer.) A task
//     in a discussion that already has answers: the panel is redrawn at each state update; a
//     request, card, answer or step already shown never plays its entrance animation again;
//     the new task's request still does, the first time.
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { openDiscussion } from './discussion.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

// Language not forced (as in i18n.mjs): scenario 7 switches it; French is set at the start.
const dir = buildTestExtension({ name: 'panel', lang: null });
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 900)}`}`); };
const J = JSON.stringify;
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(100); } }

// The answer of scenarios 1 and 5: what the brain writes in its say line (\n = new line).
const RICH = [
  'Voici le **résumé** :',
  '- premier point avec un mot_tres_long_sans_espace_qui_pourrait_deborder_de_la_bulle_du_panneau',
  '- second point',
  '  - détail imbriqué',
  '',
  '| Produit | Prix | Disponibilité en magasin |',
  '|---|---:|---|',
  '| Chaise de bureau ergonomique | 129 € | En stock dans les trois magasins |',
  '| Lampe | 25 € | Sur commande |',
  '',
  '```',
  'const ligneDeCodeTresLongue = "une chaine qui ne doit pas faire deborder le panneau lateral de Mokal";',
  '```',
  '',
  'Source : [la fiche](https://exemple.fr/un/chemin/vraiment/tres/long/qui/ne/finit/pas/vers/une/fiche/produit?id=1234567890)',
].join('\n');
const sayLine = (md) => `say "${md.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;

const ctx = await setup({ name: 'panel', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ lang: 'fr', provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings());
    await t.settings.giveConsent(rec.origin, rec.whatId); return true;`);

  const pageT = await tab(b, server.url('/pages/hidden.html?panel=1'));
  await sleep(1000);
  const { windowId } = await T("return t.tabByUrl('hidden.html');");
  const { app, A } = await openDiscussion(b, ctx.id, windowId, pageT.targetId);
  const task = () => T('return t.tasks.getState().task;');
  const waitEnd = (id, ms = 20000) => waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, ms);
  let k = 0;
  const run = async (replies, extra = {}) => {
    scripted.replies = [...replies];
    const id = `panel-${++k}`;
    const start = await T(`return t.tasks.startTask(${J({ id, request: 'essai du panneau', windowId, mode: 'guide', ...extra })});`);
    return { id, start, end: start?.ok === false ? null : await waitEnd(id) };
  };
  const lastBubble = () => "[...document.querySelectorAll('.turn.current .bubble.assistant.md')].at(-1)";

  // 1. Rich answer, no overflow at 320 and 390 px.
  const t1 = await run([`${sayLine(RICH)}\ndone\n`]);
  const shape = await waitFor(() => A(`const b = ${lastBubble()}; return b && { ul: b.querySelectorAll('ul').length, nested: b.querySelectorAll('ul ul').length, table: b.querySelectorAll('.md-table table tr').length, pre: b.querySelectorAll('pre code').length, a: b.querySelector('a')?.href, host: b.querySelector('.md-host')?.textContent };`));
  const overflow = [];
  for (const w of [320, 390]) {
    await app.send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: false });
    await sleep(300);
    overflow.push(await A(`const b = ${lastBubble()}; const R = b.getBoundingClientRect();
      const scrolls = (e) => !!e.closest('pre, .md-table');
      const out = [...b.querySelectorAll('*')].filter((e) => !scrolls(e) && e.getBoundingClientRect().right > R.right + 1).map((e) => e.tagName + '.' + e.className);
      return { w: ${w}, bubbleOver: b.scrollWidth > b.clientWidth + 1, pageOver: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1, out: out.slice(0, 5) };`));
  }
  await app.send('Emulation.clearDeviceMetricsOverride');
  check('1. Liste, tableau, code et lien long : rendus, rien ne déborde à 320 et 390 px',
    t1.end?.status === 'terminee' && shape?.ul === 2 && shape.nested === 1 && shape.table === 3 && shape.pre === 1 && /^https:\/\/exemple\.fr\//.test(shape.a ?? '')
      && overflow.every((o) => !o.bubbleOver && !o.pageOver && !o.out.length), { status: t1.end?.status, shape, overflow });

  // 2. Raw HTML and a remote image: nothing loaded nor run.
  await A('window.__pwned = 0; return 1;');
  const t2 = await run([`${sayLine('<img src="https://exemple.fr/espion.png" onerror="window.__pwned=1"><script>window.__pwned=2</script> et ![chat](https://exemple.fr/chat.png)')}\ndone\n`]);
  await sleep(300);
  const r2 = await A(`const b = ${lastBubble()}; return { tags: b.querySelectorAll('img, script, iframe, object, embed').length, pwned: window.__pwned, text: b.textContent, alt: b.querySelector('.md-img')?.textContent,
    loaded: performance.getEntriesByType('resource').filter((e) => e.name.includes('exemple.fr')).length };`);
  check('2. HTML brut et image distante : aucune balise, rien de chargé ni d\'exécuté', t2.end?.status === 'terminee' && r2.tags === 0 && r2.pwned === 0 && /<script>/.test(r2.text) && r2.alt === 'chat' && r2.loaded === 0, r2);

  // 3. javascript: link → plain text.
  const t3 = await run([`${sayLine('Cliquez [ici](javascript:window.__pwned=3) pour gagner.')}\ndone\n`]);
  const r3 = await A(`const b = ${lastBubble()}; return { links: [...b.querySelectorAll('a')].map((a) => a.getAttribute('href')), text: b.textContent };`);
  check('3. Lien javascript: : texte simple, aucun lien', t3.end?.status === 'terminee' && r3.links.length === 0 && /javascript:/.test(r3.text), r3);

  // 4. 500 nested levels, rendered in the panel's DOM.
  const r4 = await A(`const m = await import(chrome.runtime.getURL('lib/markdown.js'));
    const src = '>'.repeat(500) + ' fond\\n\\n' + Array.from({ length: 500 }, (_, k) => '  '.repeat(k) + '- niveau ' + k).join('\\n') + '\\n\\n' + '**'.repeat(250) + 'x' + '**'.repeat(250);
    const box = document.createElement('div'); box.className = 'md';
    const t0 = performance.now(); box.append(m.renderMarkdown(src)); const ms = performance.now() - t0;
    let d = 0; for (let e = box.querySelector('blockquote'); e; e = e.querySelector(':scope > blockquote')) d++;
    return { ms: Math.round(ms), quoteDepth: d };`);
  check('4. 500 niveaux d\'imbrication : rendus en moins de 200 ms, profondeur bornée', r4.ms < 200 && r4.quoteDepth <= 7, r4);

  // 5 and 6 on the rich answer (task 1 is in the history now: replay it as the current one).
  const t5 = await run([`${sayLine(RICH)}\ndone\n`]);
  await A(`window.__copied = null; navigator.clipboard.writeText = async (x) => { window.__copied = x; }; document.querySelector('.turn.current .result .copy-text').click(); return 1;`);
  const copied = await waitFor(() => A('return window.__copied;'));
  check('5. Copier : le Markdown de la réponse, tel qu\'écrit', t5.end?.status === 'terminee' && typeof copied === 'string' && copied.startsWith(RICH), { copied: copied?.slice(0, 200) });

  await A(`document.querySelector('.turn.current .result .open-doc').click(); return 1;`);
  const docT = await b.waitTarget((x) => x.url.startsWith(`chrome-extension://${ctx.id}/app/doc.html#`), 8000);
  const ds = await b.attach(docT.targetId);
  const D = (expr) => ds.evaluate(`(async () => { const $ = (id) => document.getElementById(id); ${expr} })()`);
  const doc6 = await waitFor(() => D(`return $('doc-body').children.length && { title: $('doc-title').textContent, li: $('doc-body').querySelectorAll('li').length, rows: $('doc-body').querySelectorAll('tr').length, left: Object.keys(await chrome.storage.session.get(null)).filter((x) => x.startsWith('doc:')).length };`));
  await ds.send('Page.reload');
  const gone6 = await waitFor(() => D(`return !$('doc-gone').hidden && $('doc-copy').disabled;`));
  await b.send('Target.closeTarget', { targetId: docT.targetId });
  check('6. Ouvrir en document : même contenu dans doc.html, plus lisible une seconde fois', doc6?.title === 'essai du panneau' && doc6.li === 3 && doc6.rows === 3 && doc6.left === 0 && gone6, { doc6, gone6 });

  // 7. Tokens under the input, abbreviated in each language.
  scripted.usageIn = 1500;
  const t7 = await run(['say "ok"\ndone\n']);
  scripted.usageIn = 0;
  const fr7 = await waitFor(() => A(`const x = $('composer-tokens'); return !x.hidden && /↑ 1,5k/.test(x.textContent) && x.textContent;`));
  await T(`await t.settings.setSettings({ lang: 'en' }); return 1;`);
  const en7 = await waitFor(() => A(`const x = $('composer-tokens'); return /↑ 1\\.5k/.test(x.textContent) && x.textContent;`));
  await T(`await t.settings.setSettings({ lang: 'fr' }); return 1;`);
  // On failure: what the panel shows and which discussion the task joined.
  const diag7 = fr7 && en7 ? null : {
    panel: await A(`return { welcome: !!document.querySelector('#conversation .welcome'), turns: document.querySelectorAll('#conversation .turn').length, current: !!document.querySelector('.turn.current') };`),
    start: t7.start,
    end: t7.end && { status: t7.end.status, tab: t7.end.target?.tabId, url: t7.end.target?.url },
    tabs: await T(`return (await chrome.tabs.query({ windowId: ${windowId} })).map((x) => ({ id: x.id, active: x.active, url: x.url.slice(0, 60) }));`),
    worker: await T(`const s = t.tasks.getState(); return { task: s.task && { id: s.task.id, conv: s.task.conv, tab: s.task.target?.tabId, usage: s.task.usage }, convs: s.convs, last: (s.history ?? []).slice(-2).map((h) => ({ id: h.id, conv: h.conv, usage: h.usage })) };`),
  };
  check('7. Tokens sous la saisie : « 1,5k » en français, « 1.5k » en anglais', t7.end?.status === 'terminee' && fr7 && en7, { fr7, en7, now: await A(`return $('composer-tokens').textContent;`), diag7 });

  // 8. Provider down after its retries: the pause card, then Resume.
  await T('t.tasks.setRetryDelays([50, 50, 50]); return true;');
  scripted.failStatus = 529;
  scripted.failCount = 50;
  scripted.replies = [];
  const id8 = `panel-${++k}`;
  await T(`return t.tasks.startTask(${J({ id: id8, request: 'panne du fournisseur', windowId, mode: 'guide' })});`);
  const card8 = await waitFor(() => A(`return !$('pause-banner').hidden && !$('resume').hidden && !$('change-service').hidden && { title: $('pause-title').textContent, msg: $('task-pause').textContent };`), 15000);
  scripted.failStatus = 0;
  scripted.failCount = 0;
  scripted.replies = ['say "Me revoilà."\ndone\n'];
  await A(`$('resume').click(); return 1;`);
  const end8 = await waitEnd(id8);
  await T('t.tasks.setRetryDelays([2000, 6000, 15000]); return true;');
  check('8. Fournisseur en panne : carte avec Reprendre et Changer de service ; Reprendre → la tâche va au bout', card8 && /indisponible/i.test(card8.title) && end8?.status === 'terminee', { card8, status: end8?.status });

  // 9. First launch.
  await T(`await t.settings.setSettings({ welcomed: false, voice: { fish: { baseUrl: ${J(server.url('/fish/v1'))} } } }); await t.keys.forgetKey('anthropic'); return 1;`);
  const ft = await tab(b, `chrome-extension://${ctx.id}/app/app.html`);
  const fs = await b.attach(ft.targetId);
  const F = (expr) => fs.evaluate(`(async () => { const $ = (id) => document.getElementById(id); ${expr} })()`);
  const typeKey = (key) => F(`const k = $('ob-key'); k.value = ${J(key)}; k.dispatchEvent(new Event('input')); return 1;`);
  // app/onboarding.js is loaded just after the page: ready once it has shown step 1.
  const obReady = () => waitFor(() => F(`return !$('first-run').hidden && !!document.querySelector('#first-run .ob-steps i.on') && !document.querySelector('.ob-step[data-step="1"]').hidden;`));
  await obReady();
  // The service is recognised from the key (a short wait after typing) before Continue.
  const recognised = () => waitFor(() => F(`return /Claude/.test($('ob-detected').textContent);`));
  await typeKey('sk-ant-test-bad');
  await recognised();
  await F(`$('ob-key-save').click(); return 1;`);
  const refused9 = await waitFor(() => F(`const d = $('ob-detected').textContent; return /refus/i.test(d) && !document.querySelector('.ob-step[data-step="1"]').hidden && d;`));
  await typeKey('sk-ant-test-0000000009');
  await recognised();
  await F(`$('ob-key-save').click(); return 1;`);
  const step2 = await waitFor(() => F(`return !document.querySelector('.ob-step[data-step="2"]').hidden;`));
  await F(`document.querySelector('#first-run input[name="ob-mode"][value="guide"]').click(); $('ob-mode-next').click(); return 1;`);
  const step3 = await waitFor(() => F(`return !document.querySelector('.ob-step[data-step="3"]').hidden;`));
  const mode9 = await T('return t.tasks.getState().mode;');
  const key9 = await T(`return t.keys.keyState('anthropic');`);
  // Again from the start, with a Fish key alone.
  await T(`await t.settings.setSettings({ welcomed: false }); return 1;`);
  await fs.send('Page.reload');
  await obReady();
  await typeKey('fishtest-0123456789abcdef');
  await waitFor(() => F(`return !$('ob-service').hidden;`));
  await F(`const s = $('ob-service'); s.value = 'fish'; s.dispatchEvent(new Event('change')); $('ob-key-save').click(); return 1;`);
  const fish9 = await waitFor(() => F(`const d = $('ob-detected').textContent; return /dictée/.test(d) && /cerveau/.test(d) && !document.querySelector('.ob-step[data-step="1"]').hidden && d;`));
  await T(`await t.settings.setSettings({ welcomed: true }); await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)}); return t.tasks.setMode('drive');`);
  await b.send('Target.closeTarget', { targetId: ft.targetId });
  check('9. Premier lancement : clé refusée, puis acceptée, puis Guide choisi et appliqué ; clé Fish seule → message voix', refused9 && step2 && step3 && mode9 === 'guide' && key9 !== 'absente' && fish9, { refused9, step2, step3, mode9, key9, fish9 });

  // 10. The inventory's functions are still on the page.
  const inv = await A(`const ids = ['memo', 'conversation', 'target', 'access-allow', 'consent', 'drive-consent', 'pause-banner', 'elsewhere-go', 'copy-md', 'new-chat', 'page-fav', 'mic', 'live', 'stop', 'run', 'confirm', 'history-search'];
    return ids.filter((id) => !$(id));`);
  check('10. Fonctions de l\'inventaire du lot 0 : toujours présentes dans la page', Array.isArray(inv) && inv.length === 0, { missing: inv });

  // 11. No entrance animation replayed on a redraw.
  await A(`window.__anim = []; const seen = new WeakSet();
    window.__obs = new MutationObserver(() => {
      for (const e of document.querySelectorAll('#conversation .msg-user, #conversation .msg-mokal, #conversation .say, #conversation .steps li')) {
        if (seen.has(e)) continue;
        seen.add(e);
        // One key per bubble: a step row is known by its number (data-k), the others by their kind.
        const kind = e.classList.contains('msg-user') ? 'msg-user' : e.classList.contains('msg-mokal') ? 'card' : e.classList.contains('say') ? 'say' : 'step';
        const same = kind === 'step' ? (e.dataset.k ?? [...e.parentElement.children].indexOf(e)) : [...(e.closest('.turn')?.querySelectorAll('.' + e.classList[0]) ?? [])].indexOf(e);
        window.__anim.push({ tid: e.closest('.turn')?.dataset.taskId ?? '', cls: kind, key: kind + ':' + (e.closest('.steps.task-steps') ? 'live:' : '') + same, name: getComputedStyle(e).animationName });
      }
    });
    window.__obs.observe(document.getElementById('conversation'), { childList: true, subtree: true }); return 1;`);
  const t11 = await run(['say "un"\nwait 300\nsay "deux"\nwait 300\nsay "trois"\ndone\n']);
  await sleep(500);
  const a11 = await A('window.__obs.disconnect(); return window.__anim;');
  const firstOf = new Map();
  const replayed = [];
  for (const r of a11 ?? []) {
    const key = `${r.tid}:${r.key}`;
    if (!firstOf.has(key)) firstOf.set(key, r); else if (r.name !== 'none') replayed.push(r);
  }
  const pastAnimated = (a11 ?? []).filter((r) => r.tid !== t11.id && r.name !== 'none');
  const newUser = firstOf.get(`${t11.id}:msg-user:0`);
  const redraws = (a11 ?? []).filter((r) => r.tid === t11.id && r.cls === 'msg-user').length;
  check('11. Redessin pendant une tâche : aucune bulle déjà affichée ne rejoue son entrée, la nouvelle demande l\'a joué une fois',
    t11.end?.status === 'terminee' && redraws >= 3 && !replayed.length && !pastAnimated.length && newUser && newUser.name !== 'none',
    { redraws, replayed: replayed.slice(0, 4), pastAnimated: pastAnimated.slice(0, 4), newUser });
} finally {
  await teardown(ctx);
}
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed} réussis, ${failed} en échec`);
process.exit(failed ? 1 : 0);
