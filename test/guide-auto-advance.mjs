// Phase 17: the Guide moves on to the next step by itself when the
// person performs the step on the highlighted element.
//   node test/guide-auto-advance.mjs
// Dedicated profile, local pages, fake model with an imposed script, real gestures via CDP
// (mouse, keyboard). No real key, nothing sent outside the local loop.

import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, ROOT, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';

const J = JSON.stringify;
const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond, detail });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 900)}`}`);
}
async function waitFor(fn, ms = 10000, every = 60) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) {
    v = await fn().catch(() => null);
    if (v) return v;
    await sleep(every);
  }
  return v;
}
const PAGE = 'guide-auto.html';
const SECRET = 'SECRET-P17-mdp-7731';

async function run() {
  const dir = buildTestExtension({ name: 'guide-auto-advance' });
  const first = { id: extIdForPath(dir) }; // derived from the path: no launch needed to read it
  const ctx = await setup({ name: 'guide-auto-advance', probe: dir, extraArgs: [`--allowlisted-extension-id=${first.id}`] });
  const { b, server } = ctx;
  try {
    const info = await b.extensionWorker(ctx.id);
    const sw = await b.attach(info.targetId);
    await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
    const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);

    let pageT = await tab(b, server.url(`/pages/${PAGE}`));
    await sleep(900);
    const { windowId, id: tabId } = await T(`return t.tabByUrl(${J(PAGE)});`);
    let ps = await b.attach(pageT.targetId);
    await ps.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 760, deviceScaleFactor: 1, mobile: false });
    const front = () => b.send('Target.activateTarget', { targetId: pageT.targetId });
    const pageEval = (expr) => T(`return t.page(${tabId}, ${J(expr)});`);
    const task = () => T('return t.tasks.getState().task;');
    const guide = async () => (await task())?.guide ?? null;
    const card = async () => (await T(`return t.overlay(${tabId});`)).find((f) => f.frameId === 0)?.pills?.step ?? null;
    const fxIn = (frameMatch) => T(`return (await chrome.scripting.executeScript({ target: { tabId: ${tabId}, allFrames: true }, func: () => ({ url: location.pathname, fx: globalThis.__mokalOverlay?.fxState() ?? null }) })).map((x) => x.result).find((x) => x.url.includes(${J(frameMatch)}))?.fx ?? null;`);
    let k = 0;
    const start = async (lines) => {
      // A task left open by a failed test must not skew the following ones.
      if (['en_cours', 'en_pause'].includes((await task())?.status)) { await T("await t.command('stop'); return true;"); await sleep(800); }
      await T(`await t.tasks.setMode('guide'); t.fake.setTestScript(${J(lines)}); return true;`);
      const id = `p17-${++k}`;
      const r = await T(`return t.tasks.startTask({ id: ${J(id)}, request: 'guide-moi', windowId: ${windowId}, tabId: ${tabId} });`);
      return { id, r };
    };
    const waitEnd = async (id, ms = 20000) => {
      const x = await waitFor(async () => { const t = await task(); return t?.id === id && !['en_cours', 'en_pause'].includes(t.status) && t; }, ms);
      if (!x) { const t = await task(); console.log('BLOQUÉE', J({ id, status: t?.status, pause: t?.pause, guide: t?.guide, last: (t?.steps ?? []).slice(-3).map((s) => s.result?.message ?? s.line) })); }
      return x;
    };
    const stepResults = (x) => (x?.steps ?? []).filter((s) => s.kind === 'line' && s.line.startsWith('step')).map((s) => s.result);
    const waitGuide = (pred, ms = 6000) => waitFor(async () => { const g = await guide(); return g && pred(g) && g; }, ms);
    // Real gestures (CDP) on the foreground page.
    const rectOf = (sel) => pageEval(`(() => { const r = document.querySelector(${J(sel)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const clickAt = async (pt, clickCount = 1) => {
      await ps.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
      await ps.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount });
      await ps.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount });
    };
    const click = async (sel) => clickAt(await rectOf(sel));
    const away = () => clickAt({ x: 150, y: 260 }); // empty area (#vide)
    const typeText = (text) => ps.send('Input.insertText', { text });
    const pressKey = async (key, code, vk) => {
      await ps.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk });
      if (key === 'Enter') await ps.send('Input.dispatchKeyEvent', { type: 'char', text: '\r', key, code, windowsVirtualKeyCode: vk });
      await ps.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
    };
    const reset = () => pageEval("document.getElementById('nom').value = ''; document.getElementById('mdp').value = ''; document.getElementById('pays').value = 'fr'; document.activeElement?.blur(); window.__clicks = 0; true");
    // Tracks the step's state for ms (to see "✓ Fait" then the next step).
    const trace = async (ms) => {
      const out = [];
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const [g, c] = await Promise.all([guide(), card()]);
        const s = `${g ? `${g.k}${g.fait ? '+fait' : ''}` : 'aucune'}|${c?.auto ?? ''}`;
        if (out.at(-1) !== s) out.push(s);
        await sleep(40);
      }
      return out;
    };

    await T('t.autoAllowSensitive(true); return true;');
    await front();
    const nOf = async (name) => T(`await t.observation.observe(await t.pinTab(${tabId}), { force: true }); return t.nOf(${J(name)});`);
    const N = {};
    for (const [key, name] of Object.entries({ principal: 'Bouton principal', nom: 'Nom', pays: 'Pays', mdp: 'Mot de passe', lien: 'Page suivante', cadre: 'Bouton du cadre' })) N[key] = await nOf(name);
    check('Page de test : éléments trouvés', Object.values(N).every((n) => n > 0), N);

    // 1-3. Click on the element; click next to it; click synthesized by the page.
    await reset();
    let { id } = await start(['observe', `step #${N.principal} "Clique sur le bouton principal"`, `step #${N.nom} "Écris ton nom"`, 'done']);
    const g1 = await waitGuide((g) => g.k === 1);
    const c1 = await waitFor(async () => { const c = await card(); return c?.auto && c; }, 4000);
    await sleep(800);
    await away();
    await sleep(1200);
    const after2 = await guide();
    await pageEval("document.getElementById('principal').click(); true");
    await sleep(1200);
    const after3 = await guide();
    const clicks3 = await pageEval('window.__clicks');
    check('2. Un vrai clic à côté de l\'élément ne fait rien', after2?.k === 1 && !after2.fait, after2);
    check('3. Un clic fabriqué par la page (isTrusted faux) ne fait rien', clicks3 === 1 && after3?.k === 1 && !after3.fait, { after3, clicks3 });
    const tr1p = trace(2500);
    await click('#principal');
    const tr1 = await tr1p;
    const g1b = await guide();
    check('1. Vrai clic sur le bouton : « ✓ Fait » puis l\'étape suivante, sans « Fait, suivant »', g1?.auto && /dès que c'est fait/.test(c1?.auto ?? '') && tr1.some((s) => s.startsWith('1+fait|✓ Fait')) && g1b?.k === 2 && tr1.indexOf(tr1.find((s) => s.startsWith('1+fait'))) < tr1.findIndex((s) => s.startsWith('2')), { c1: c1?.auto, tr1, g1b });

    // 4 (field) + 7 (last step): typing does not advance; leaving the modified field advances.
    await click('#nom');
    await typeText('Camille');
    await sleep(1200);
    const typing4 = await guide();
    await away();
    const x4 = await waitEnd(id);
    const r4 = stepResults(x4);
    check('4a. Champ : taper n\'avance pas ; quitter le champ après l\'avoir modifié avance', typing4?.k === 2 && !typing4.fait && r4[1]?.auto === true, { typing4, r4 });
    check('7. Dernière étape faite : le Guide rend la main au modèle (tâche terminée)', x4?.status === 'terminee' && /je l'ai vue la faire/.test(r4[1]?.message ?? ''), { status: x4?.status, r4 });

    // 4b. Enter in a modified field advances.
    await reset();
    ({ id } = await start(['observe', `step #${N.nom} "Écris ton nom"`, 'done']));
    await waitGuide((g) => g.k === 1);
    await sleep(500);
    await click('#nom');
    await typeText('Lou');
    await pressKey('Enter', 'Enter', 13);
    const x4b = await waitEnd(id, 8000);
    check('4b. Entrée dans le champ modifié avance', x4b?.status === 'terminee' && stepResults(x4b)[0]?.auto === true, stepResults(x4b));

    // 5 + 12a. Leaving the field without modifying it does not advance; the card in the page has
    // no "Suivant" button (single step card, Dec 20 2026): the task waits for the real gesture.
    await reset();
    ({ id } = await start(['observe', `step #${N.nom} "Écris ton nom"`, 'done']));
    await waitGuide((g) => g.k === 1);
    await sleep(500);
    await click('#nom');
    await sleep(300);
    await away();
    await sleep(1200);
    const g5 = await guide();
    check('5. Quitter le champ sans l\'avoir modifié n\'avance pas', g5?.k === 1 && !g5.fait, g5);
    const c5 = await card();
    check('12a. Fiche dans la page : pas de bouton « Suivant », la tâche attend le vrai geste', c5 && (!c5.next || !c5.next.w) && (await guide())?.k === 1, c5);
    await T("t.tasks.stopTask('bouton'); return true;");
    await waitEnd(id, 8000);

    // 6. Drop-down list: choosing an option advances (keyboard, real gesture).
    await reset();
    ({ id } = await start(['observe', `step #${N.pays} "Choisis Belgique"`, 'done']));
    await waitGuide((g) => g.k === 1);
    await sleep(500);
    await pageEval("document.getElementById('pays').focus(); true");
    await pressKey('ArrowDown', 'ArrowDown', 40);
    const x6 = await waitEnd(id, 8000);
    check('6. Liste déroulante : choisir une option avance', x6?.status === 'terminee' && stepResults(x6)[0]?.auto === true && (await pageEval("document.getElementById('pays').value")) === 'be', stepResults(x6));

    // 8. Previous then redo the action: a single step, never two (double-click included).
    await reset();
    ({ id } = await start(['observe', `step #${N.principal} "Clique sur le bouton principal"`, `step #${N.nom} "Écris ton nom"`, 'done']));
    await waitGuide((g) => g.k === 1);
    await sleep(500);
    await click('#principal');
    const g8a = await waitGuide((g) => g.k === 2 && !g.fait);
    await T(`return t.tasks.answerGuide(${J(g8a.id)}, 'prev');`);
    await waitGuide((g) => g.k === 1);
    await sleep(500);
    await clickAt(await rectOf('#principal'), 1);
    await clickAt(await rectOf('#principal'), 2);
    await sleep(1800);
    const g8 = await guide();
    check('8. Après « Précédent », refaire l\'action avance d\'une seule étape (double-clic compris)', g8?.k === 2 && (await task())?.status === 'en_cours', g8);
    await T("await t.command('stop'); return true;");
    await waitEnd(id, 6000);

    // 9. Element in a frame; signals from another tab, another frame, or stale ones are ignored.
    await reset();
    ({ id } = await start(['observe', `step #${N.cadre} "Clique dans le cadre"`, `step #${N.principal} "Puis le bouton principal"`, 'done']));
    await waitGuide((g) => g.k === 1);
    const tok = await waitFor(async () => (await fxIn('guide-frame'))?.watch, 4000);
    // Other tab: same token, sent by our script in another tab.
    const otherT = await tab(b, server.url('/pages/nav-a.html'));
    await sleep(600);
    const otherId = (await T("return t.tabByUrl('nav-a.html');")).id;
    await T(`await chrome.scripting.executeScript({ target: { tabId: ${otherId} }, func: (tk) => chrome.runtime.sendMessage({ type: 'guide.done', token: tk, via: 'clic' }), args: [${J(tok)}] }); return true;`);
    await b.send('Target.closeTarget', { targetId: otherT.targetId });
    await front();
    // Other frame of the task's tab (the page itself, frame 0).
    await T(`await chrome.scripting.executeScript({ target: { tabId: ${tabId}, frameIds: [0] }, func: (tk) => chrome.runtime.sendMessage({ type: 'guide.done', token: tk, via: 'clic' }), args: [${J(tok)}] }); return true;`);
    await sleep(1200);
    const g9forged = await guide();
    const fr = await pageEval("(() => { const r = document.querySelector('iframe').getBoundingClientRect(); return { x: r.x + 4, y: r.y + 4 }; })()");
    const inner = await T(`return (await chrome.scripting.executeScript({ target: { tabId: ${tabId}, allFrames: true }, func: () => { if (!location.pathname.includes('guide-frame')) return null; const r = document.getElementById('cadre').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; } })).map((x) => x.result).find(Boolean);`);
    await clickAt({ x: fr.x + inner.x, y: fr.y + inner.y });
    const g9 = await waitGuide((g) => g.k === 2 && !g.fait, 4000);
    // Stale token, from the right frame: ignored.
    await T(`await chrome.scripting.executeScript({ target: { tabId: ${tabId}, allFrames: true }, func: (tk) => { if (location.pathname.includes('guide-frame')) chrome.runtime.sendMessage({ type: 'guide.done', token: tk, via: 'clic' }); }, args: [${J(tok)}] }); return true;`);
    await sleep(1200);
    const g9stale = await guide();
    check('9a. Élément dans un cadre : le vrai clic dans le cadre avance', !!tok && !!g9, { tok: !!tok, g9 });
    check('9b. Signal d\'un autre onglet, d\'un autre cadre ou périmé : ignoré', g9forged?.k === 1 && !g9forged.fait && g9stale?.k === 2 && !g9stale.fait, { g9forged, g9stale });
    await T("await t.command('stop'); return true;");
    await waitEnd(id, 6000);

    // 10. Password: advances when it has changed; the value appears nowhere.
    await reset();
    ({ id } = await start(['observe', `step #${N.mdp} "Écris ton mot de passe"`, 'done']));
    await waitGuide((g) => g.k === 1);
    await sleep(500);
    await click('#mdp');
    await typeText(SECRET);
    await away();
    const x10 = await waitEnd(id, 8000);
    const dump = await T('return JSON.stringify([t.tasks.getState(), await chrome.storage.local.get(null), await chrome.storage.session.get(null)]);');
    const fx10 = J(await fxIn(PAGE));
    check('10. Mot de passe : avance quand il a changé ; la valeur n\'est ni dans l\'état, ni dans le stockage, ni dans le calque', x10?.status === 'terminee' && stepResults(x10)[0]?.auto === true && !dump.includes(SECRET) && !fx10.includes(SECRET), { status: x10?.status, inDump: dump.includes(SECRET), inFx: fx10.includes(SECRET) });

    // 12b. Stop while waiting.
    await reset();
    ({ id } = await start(['observe', `step #${N.principal} "Clique sur le bouton principal"`, 'done']));
    await waitGuide((g) => g.k === 1);
    await T("await t.command('stop'); return true;");
    const x12 = await waitEnd(id, 6000);
    const card12 = await waitFor(async () => (await card()) === null && 'partie', 3000);
    check('12b. Stop pendant l\'attente arrête le Guide (fiche retirée)', x12 && x12.status !== 'terminee' && !!card12, { status: x12?.status, card12 });

    // 11. Link that changes page: the step advances on click, the task does not get stuck.
    await reset();
    ({ id } = await start(['observe', `step #${N.lien} "Ouvre la page suivante"`, 'observe', 'done']));
    await waitGuide((g) => g.k === 1);
    await sleep(500);
    await click('#lien');
    const x11 = await waitEnd(id, 15000);
    const url11 = await T(`return (await chrome.tabs.get(${tabId})).url;`);
    check('11. Lien : l\'étape avance au clic, avant le départ de la page, et la tâche se termine', /nav-b\.html/.test(url11) && stepResults(x11)[0]?.auto === true && x11?.status === 'terminee', { url11, status: x11?.status, pause: x11?.pause, r: stepResults(x11) });
  } finally {
    await teardown(ctx);
  }
  const ok = results.filter((r) => r.ok).length;
  console.log(`\n${ok} réussis, ${results.length - ok} en échec`);
  mkdirSync(join(ROOT, 'test', 'out'), { recursive: true });
  writeFileSync(join(ROOT, 'test', 'out', 'phase17.json'), J(results, null, 2));
  process.exitCode = ok === results.length ? 0 : 1;
}

run().catch((e) => { console.error(e); process.exitCode = 1; });
