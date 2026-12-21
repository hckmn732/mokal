// Visual audit: text overflowing buttons, clipped text, elements extending off
// screen, buttons broken across several lines. Discussion (side panel) at
// 5 widths, Settings, and Mokal's in-page elements at 3 widths.
//   node test/audit-visuel.mjs            → test/out/audit/ (screenshots + audit.json)
//   node test/audit-visuel.mjs --accept   → the current defects become the reference
// Verdict (lot 0): a defect absent from test/audit-reference.json fails the suite (code 1).
// Dedicated profile, local pages, Démo brain: nothing goes anywhere.

import { writeFileSync, mkdirSync, readFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, ROOT, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { openDiscussion, openSettings } from './discussion.mjs';

const J = JSON.stringify;
const OUT = join(ROOT, 'test', 'out', 'audit');
mkdirSync(OUT, { recursive: true });
const PANEL_W = [320, 340, 390, 480, 640];
const PAGE_W = [380, 800, 1280];

// Detector, evaluated in the Discussion, Settings and the overlay root.
function detect(root, vw) {
  const issues = [];
  const label = (el) => {
    const me = el.tagName.toLowerCase() + (el.id ? `#${el.id}` : el.classList.length ? `.${[...el.classList].slice(0, 2).join('.')}` : '');
    let p = el.parentElement;
    let up = '';
    for (let i = 0; p && i < 2; i++, p = p.parentElement) {
      if (p.id) { up = `#${p.id} `; break; }
      if (p.classList.length && !up) up = `.${p.classList[0]} `;
    }
    return `${up}${me}`.trim();
  };
  const text = (el) => (el.innerText || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 70);
  const scrolls = (o) => o === 'auto' || o === 'scroll';
  const clipsX = (el) => { for (let p = el.parentElement; p && p !== root; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o !== 'visible') return true; } return false; };
  for (const el of root.querySelectorAll('*')) {
    if (el instanceof SVGElement || ['INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'STYLE', 'SCRIPT', 'BR', 'IMG', 'svg', 'TEMPLATE'].includes(el.tagName)) continue;
    if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true })) continue;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (cs.position === 'absolute' && (cs.clip !== 'auto' || (r.width <= 1 && r.height <= 1))) continue; // screen-reader text
    if (!scrolls(cs.overflowX) && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2) {
      const clip = cs.overflowX === 'hidden' || cs.overflowX === 'clip';
      if (!(clip && cs.textOverflow === 'ellipsis') && text(el) && el.getAttribute('aria-hidden') !== 'true') issues.push({ type: clip ? 'texte coupé net' : 'texte qui déborde', el: label(el), text: text(el), w: Math.round(el.clientWidth), besoin: el.scrollWidth });
    }
    const boxy = el.matches('button, [role=button], .chip, .suggestion, .pill, .tag, .badge, label');
    if (boxy && !scrolls(cs.overflowY) && el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 2) {
      issues.push({ type: 'texte qui déborde en hauteur', el: label(el), text: text(el), h: Math.round(el.clientHeight), besoin: el.scrollHeight });
    }
    if ((r.right > vw + 1 || r.left < -1) && !clipsX(el)) issues.push({ type: 'sort de l\'écran', el: label(el), text: text(el), gauche: Math.round(r.left), droite: Math.round(r.right), largeur: vw });
    if (el.matches('button, [role=button], .chip') && text(el)) {
      // Broken button: its text (not its icons) wraps onto several lines.
      const range = document.createRange();
      const tops = [];
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const pr = n.parentElement.getBoundingClientRect();
        if (!n.data.trim() || pr.width <= 2 || pr.height <= 2 || !n.parentElement.checkVisibility?.({ visibilityProperty: true })) continue;
        if (n.parentElement.closest('[aria-hidden="true"]')) continue; // decorative icon, not the text
        if (n.parentElement.closest('.tag, .badge, .pill') !== el.closest('.tag, .badge, .pill')) continue; // a label in its own box
        range.selectNodeContents(n);
        for (const x of range.getClientRects()) if (x.width > 1) tops.push(x.top);
      }
      // Lines: tops more than 6 px apart (a fixed grid would split two pieces 1 px apart).
      const lines = tops.sort((a, b2) => a - b2).filter((y, i, a) => i === 0 || y - a[i - 1] > 6).length;
      if (lines >= 2) issues.push({ type: 'bouton sur plusieurs lignes', el: label(el), text: text(el), lignes: lines, w: Math.round(r.width) });
    }
  }
  return issues;
}

const found = new Map(); // key → { type, el, text, où, largeurs[] }
function record(where, width, list) {
  for (const x of list) {
    const key = `${where}|${x.type}|${x.el}`;
    const cur = found.get(key) ?? { ...x, ou: where, largeurs: [] };
    if (!cur.largeurs.includes(width)) cur.largeurs.push(width);
    found.set(key, cur);
  }
}

async function run() {
  const dir = buildTestExtension({ name: 'audit' });
  // The detector is added to the test copy of the overlay (closed root, isolated world).
  const ovPath = join(dir, 'lib', 'page-overlay.js');
  writeFileSync(ovPath, readFileSync(ovPath, 'utf8').replace('globalThis.__mokalOverlay = {', 'globalThis.__mokalOverlay = { auditRoot: () => root,'));
  appendFileSync(ovPath, `\nglobalThis.__mokalDetect = ${detect.toString()};\n`);
  const ctx = await setup({ name: 'audit', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
  const { b, server } = ctx;
  try {
    const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
    for (let i = 0; i < 60 && (await sw.evaluate('typeof globalThis.mokalTest')) !== 'object'; i++) await sleep(100);
    const T = (e) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${e} })()`);
    const pageT = await tab(b, server.url('/pages/guide.html'));
    await sleep(900);
    const { windowId, id: tabId } = await T("return t.tabByUrl('guide.html');");
    const { app, A } = await openDiscussion(b, ctx.id, windowId, pageT.targetId);
    const shot = async (sess, name) => { const r = await sess.send('Page.captureScreenshot', { format: 'png' }).catch(() => null); if (r) writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.data, 'base64')); };
    const panelAt = async (w) => { await app.send('Emulation.setDeviceMetricsOverride', { width: w, height: 860, deviceScaleFactor: 1, mobile: false }); await sleep(250); };
    const auditPanel = async (state) => {
      for (const w of PANEL_W) {
        await panelAt(w);
        record(`Discussion · ${state}`, w, await A(`return (${detect.toString()})(document, innerWidth);`));
        if (w === 300 || w === 400) await shot(app, `discussion-${state}-${w}`);
      }
    };
    const task = () => T('return t.tasks.getState().task;');
    const runDemo = async (lines, request, wait = true) => {
      await T(`t.fake.setTestScript(${J(lines)}); return true;`);
      const r = await T(`return t.tasks.startTask({ id: 'audit-' + Date.now(), request: ${J(request)}, windowId: ${windowId} });`);
      if (wait) for (let i = 0; i < 120; i++) { const x = await task(); if (x && !['en_cours', 'en_pause'].includes(x.status)) break; await sleep(100); }
      return r;
    };

    // 1. Home.
    await sleep(1500);
    await auditPanel('accueil');

    // 2. Finished task, long (long text, long URL, several steps).
    const longSay = 'Voici ce que je vois sur la page : un formulaire de demande avec six boutons, dont « Envoyer la demande » en bas à droite, et une zone verte au milieu. https://www.exemple-de-site-tres-long.fr/chemin/vers/une/page/avec/un/nom/interminable?parametre=valeur-encore-plus-longue';
    await runDemo(['observe', `say ${J(longSay)}`, 'scroll down', 'scroll up', `say "Anticonstitutionnellement, la réservation intercontinentale est confirmée."`, 'done'], 'Lis-moi la page entière et dis-moi tout ce qu\'il y a, en détail, avec les adresses complètes et les noms de chaque bouton');
    await auditPanel('tache-finie');

    // 3. Confirmation (committing action) in progress.
    await runDemo(['observe', 'done'], 'lis');
    const nEnvoi = await T("return t.nOf('Envoyer la demande');");
    await runDemo(['observe', `click #${nEnvoi}`, 'done'], 'Envoie la demande', false);
    for (let i = 0; i < 60 && !(await task())?.confirm; i++) await sleep(100);
    await auditPanel('confirmation');
    const c = (await task())?.confirm;
    if (c) await T(`t.tasks.answerConfirm(${J(c.id)}, false); return true;`);
    await sleep(800);

    // 4. Task in progress (waiting): step card, Stop button.
    await runDemo(['observe', 'say "Je regarde la page avant d\'agir, un instant."', 'wait 6000', 'done'], 'Regarde la page et attends un peu avant de répondre', false);
    await sleep(1200);
    await auditPanel('en-cours');
    await T("t.tasks.stopTask('bouton'); return true;");
    await sleep(800);

    // 5. History.
    await A("$('history-btn').click(); return true;");
    await sleep(500);
    await auditPanel('historique');
    await A("$('history-close').click(); return true;");
    await sleep(300);

    // 6. Rare inserts, forced to show with the longest real texts.
    const force = {
      pause: "$('pause-banner').hidden = false; $('pause-title').textContent = 'La page de la tâche n\\'est plus visible (fenêtre réduite ?). Je me mets en pause.';",
      accord: "$('consent').hidden = false; $('consent-to').textContent = 'https://api.anthropic.com'; $('consent-what').replaceChildren(...['ta demande, telle que tu l\\'écris', 'le texte et la structure de la page en cours, jamais les champs secrets', 'l\\'image de la page, quand je la regarde'].map((t) => { const li = document.createElement('li'); li.textContent = t; return li; }));",
      drive: "$('drive-consent').hidden = false;",
      acces: "$('access').hidden = false; $('access-text').textContent = 'Mokal n\\'a pas accès à cette page (chrome://, Web Store ou page protégée) : il ne peut ni la lire ni agir.';",
      erreur: "$('error').hidden = false; $('error').textContent = 'Anthropic (clé API) (claude-opus-5-5, api.anthropic.com) a une panne (500). Réponse : « Internal server error, please retry later ».';",
      voix: "$('voice-line').hidden = false; $('voice-msg').textContent = 'Entendu : « ouvre la page des commandes et télécharge la facture de novembre ». Une tâche est déjà en cours : arrête-la avant d\\'en lancer une autre.'; $('pending-use').hidden = false;",
      guide: "$('guide-step').hidden = false; $('guide-num').textContent = '3'; $('guide-title').textContent = 'Étape 3 sur 12'; $('guide-what').textContent = 'Clique sur « Envoyer la demande d\\'inscription au programme de fidélité » en bas du formulaire.'; $('guide-auto').hidden = false; $('guide-auto').textContent = 'Je passe à la suite dès que tu l\\'as fait.';",
    };
    for (const [name, js] of Object.entries(force)) {
      await A(`${js} return true;`);
      await auditPanel(`force-${name}`);
      await app.send('Page.reload', {});
      await sleep(1200);
    }

    // 7. Settings (tab) at the same widths: the home list, then every screen, "Advanced" open.
    const { s: st, S } = await openSettings(b, ctx.id);
    for (let i = 0; i < 50 && !(await S("return document.body.dataset.screen === 'home';")); i++) await sleep(100);
    await S("document.querySelectorAll('details').forEach((d) => { d.open = true; }); return true;");
    const screens = await S("return [...document.querySelectorAll('#scr-home [data-go]')].map((r) => r.dataset.go);");
    for (const w of [...PANEL_W, 900]) {
      await st.send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false });
      for (const scr of ['home', ...screens]) {
        await S(`window.postMessage({ open: ${J(scr)} }, location.origin); return true;`);
        await sleep(scr === 'home' ? 250 : 320);
        record(scr === 'home' ? 'Réglages' : `Réglages › ${scr}`, w, await S(`return (${detect.toString()})(document, innerWidth);`));
        if ((w === 340 || w === 900) && ['home', 'services', 'brain'].includes(scr)) await shot(st, `reglages-${scr}-${w}`);
      }
    }

    // 8. Mokal's in-page elements, at 3 widths.
    const ps = await b.attach(pageT.targetId);
    await b.send('Target.activateTarget', { targetId: pageT.targetId });
    const fx = (fn, args = []) => T(`return (await chrome.scripting.executeScript({ target: { tabId: ${tabId} }, func: ${fn}, args: ${J(args)} }))[0].result;`);
    await T(`await t.overlayMod.effect(${tabId}, 0, 'scan', []); return true;`);
    const widgets = `(w) => {
      const o = globalThis.__mokalOverlay; const btn = document.getElementById('envoi'); const verte = document.getElementById('verte');
      o.toast({ title: 'Nouvel onglet suivi', text: 'Je continue dans « Formulaire de demande d\\'inscription au programme de fidélité et de parrainage » .', ms: 60000 });
      o.capsule({ title: 'Guide · étape 12', text: 'Clique sur « Envoyer la demande d\\'inscription au programme »', progress: 0.5 });
      o.confirm({ id: 'c-audit', quoi: 'cliquer sur « Envoyer la demande d\\'inscription au programme de fidélité »', raison: 'Ce bouton envoie le formulaire : une fois parti, je ne peux pas le reprendre.', deadline: Date.now() + 60000, remainingMs: 60000, hold: true, champs: [{ nom: 'Adresse électronique professionnelle', valeur: 'prenom.nom@entreprise-exemple.fr' }] });
      o.linkWarn(verte, { annonce: 'Télécharger la facture', vers: 'https://telechargement-securise-factures.exemple-tres-long.com/fichier' });
      o.undoBubble(btn, 'u-audit', '« Adresse électronique professionnelle »', 'prenom.nom@entreprise-exemple.fr');
      o.draw('highlight', btn, 'Clique ici pour envoyer la demande d\\'inscription', {});
      return true; }`;
    const stepCard = `() => { globalThis.__mokalOverlay.confirm(null); globalThis.__mokalOverlay.step({ id: 'g-audit', k: 3, total: 12, consigne: 'Clique sur « Envoyer la demande d\\'inscription au programme de fidélité » en bas du formulaire.', auto: true }); return true; }`;
    const detectPage = '() => globalThis.__mokalDetect(globalThis.__mokalOverlay.auditRoot(), innerWidth)';
    for (const w of PAGE_W) {
      await ps.send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: false });
      await sleep(300);
      await fx(widgets);
      await sleep(900);
      record('Page · widgets', w, await fx(detectPage) ?? []);
      await shot(ps, `page-widgets-${w}`);
      await fx(stepCard);
      await sleep(700);
      record('Page · fiche Guide', w, await fx(detectPage) ?? []);
      await shot(ps, `page-fiche-${w}`);
      await fx("() => { const o = globalThis.__mokalOverlay; o.step(null); o.confirm(null); o.clear?.(); return true; }");
    }
  } finally {
    await teardown(ctx);
  }
}

await run();
const list = [...found.values()].sort((a, b) => a.ou.localeCompare(b.ou) || a.type.localeCompare(b.type));
writeFileSync(join(OUT, 'audit.json'), J(list, null, 2));
for (const x of list) console.log(`- [${x.ou}] ${x.type} : ${x.el} « ${x.text} » (largeurs ${x.largeurs.join(', ')}${x.besoin ? `, besoin ${x.besoin} px pour ${x.w ?? x.h}` : ''}${x.droite ? `, ${x.gauche}→${x.droite} sur ${x.largeur}` : ''})`);
console.log(`\n${list.length} défauts relevés → ${OUT}`);

// Verdict: compared to the accepted reference (missing: it is created, and the run passes).
const REF = join(ROOT, 'test', 'audit-reference.json');
const keyOf = (x) => `${x.ou}|${x.type}|${x.el}`;
let ref = null;
try { ref = JSON.parse(readFileSync(REF, 'utf8')); } catch { /* none yet */ }
if (!ref || process.argv.includes('--accept')) {
  writeFileSync(REF, J(list.map(keyOf).sort(), null, 2) + '\n');
  console.log(`Référence écrite : ${list.length} défaut(s) acceptés.`);
  ref = list.map(keyOf);
}
const known = new Set(ref);
const fresh = list.filter((x) => !known.has(keyOf(x)));
for (const x of fresh) console.log(`ÉCHEC nouveau défaut : [${x.ou}] ${x.type} : ${x.el} « ${x.text} »`);
console.log(`\n${list.length - fresh.length} réussis, ${fresh.length} en échec`);
process.exit(fresh.length ? 1 : 0);
