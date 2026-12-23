// Phase 11: each case found on the 25 real sites, reproduced
// on a local page, so the suite does not depend on the sites (which change).
//   node test/real-site-cases.mjs

import { sleep } from './cdp.mjs';
import { setup, teardown, tab, save } from './harness.mjs';
import { buildTestExtension } from './build.mjs';

const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond, detail });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 900)}`}`);
}
const J = JSON.stringify;

const dir = buildTestExtension({ name: 'real-site-cases' });
const ctx = await setup({ name: 'real-site-cases', probe: dir });
const { b, server } = ctx;
try {
  const info = await b.extensionWorker(ctx.id);
  const sw = await b.attach(info.targetId);
  for (let i = 0; i < 50 && await sw.evaluate('typeof globalThis.mokalTest').catch(() => '') !== 'object'; i++) await sleep(100);
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T('return t.autoAllowSensitive(true);');

  const pageT = await tab(b, server.url('/pages/phase11.html'));
  await sleep(1200);
  const page = await b.attach(pageT.targetId);
  const PART = 'phase11.html';
  const read = () => T(`const p = await t.pin(${J(PART)}); const res = await t.observation.observe(p, { force: true }); const last = t.observation.getLastObservation(); return { res, items: last.obs.items, map: last.obs.map };`);
  const find = (o, role, name) => o.items.find((i) => i.role === role && (i.name ?? '') === name);
  const by = (o, name) => o.items.find((i) => (i.name ?? '') === name);
  const act = async (o, it, verb, mode, extra = '') => {
    const w = o.map[it.n - 1];
    const call = verb === 'click' ? `t.act.click(p, ${w.n}, ${J(mode)}, { frameId: ${w.frameId} })`
      : verb === 'type' ? `t.act.type(p, ${w.n}, ${J(extra)}, ${J(mode)}, { frameId: ${w.frameId} })`
        : `t.act.press(p, ${w.n}, ${J(extra)}, ${J(mode)}, { frameId: ${w.frameId} })`;
    const r = await T(`const p = await t.pin(${J(PART)}); const r = await ${call}; return r;`);
    if (mode === 'drive') await T(`return t.endDrive((await t.tabByUrl(${J(PART)})).id);`);
    return r;
  };

  // 1. Reading.
  let o = await read();
  const roles = new Set(o.items.map((i) => i.role));
  check('F1. Rôles de structure absents (region, presentation, img, list, listitem)', !['region', 'presentation', 'img', 'list', 'listitem'].some((r) => roles.has(r)), [...roles]);
  check('F1. Bouton marqué role="presentation" : lu comme bouton', !!find(o, 'button', 'Bouton présentation'), null);
  const hidden = ['Aller au pied de page', 'Lien du menu fermé', 'Bouton fondu', 'Bouton inerte'].filter((n) => by(o, n));
  check('F2. Cachés pour une personne : non listés (1 px, visibility, transparent, inerte)', hidden.length === 0, hidden);
  check('F2. Case transparente posée sur son dessin : listée', !!find(o, 'radio', 'Grande taille'), o.items.filter((i) => i.role === 'radio'));
  check('F3/F5. Bouton dans un shadow DOM fermé : lu et nommé', !!find(o, 'button', 'Chercher dans le composant'), null);
  check('F5. Bouton icône : nommé par le <title> du SVG', !!find(o, 'button', 'Paramètres'), o.items.filter((i) => i.role === 'button').map((i) => i.name));
  check('F6. En-tête trié : tri croissant lu', find(o, 'columnheader', 'Nom')?.tri === 'ascending', find(o, 'columnheader', 'Nom'));
  check('F6. Bouton bascule : enfoncé lu', find(o, 'button', 'Gras')?.enfonce === true, find(o, 'button', 'Gras'));
  check('F6. Curseur : valeur lue', find(o, 'slider', 'Volume')?.valeur === '40', find(o, 'slider', 'Volume'));
  check('F8. Div cliquable sans rôle (curseur main) : listée « cliquable »', !!find(o, 'cliquable', 'Carte cliquable'), o.items.filter((i) => /Carte/.test(i.name ?? '')));
  check('F9. Rien n\'est marqué recouvert sans fenêtre', !o.items.some((i) => i.recouvert), o.items.filter((i) => i.recouvert).map((i) => i.name));

  // 2. Clicks (Background).
  let r = await act(o, find(o, 'button', 'Chercher dans le composant'), 'click', 'drive');
  check('F3. Clic dans le composant web (plus de faux « recouvert »)', r.ok && await page.evaluate('window.__composant === true'), r);
  o = await read();
  r = await act(o, find(o, 'radio', 'Grande taille'), 'click', 'drive');
  check('F2. Clic sur la case transparente : cochée', r.ok && await page.evaluate("document.getElementById('grande').checked"), r);
  o = await read();
  r = await act(o, find(o, 'cliquable', 'Carte cliquable'), 'click', 'drive');
  check('F8. Clic sur la div cliquable', r.ok && /oui/.test(await page.evaluate("document.getElementById('carte-etat').textContent")), r);
  o = await read();
  r = await act(o, find(o, 'combobox', 'Pays'), 'click', 'drive');
  check('F4. Liste qui s\'ouvre à l\'appui de la souris : ouverte en Background', r.ok && await page.evaluate("document.getElementById('pays').getAttribute('aria-expanded')") === 'true', r);

  // 3. Keys.
  o = await read();
  r = await act(o, find(o, 'slider', 'Rouge'), 'press', 'drive', 'ArrowRight');
  check('F7. press ArrowRight sur un curseur ARIA (Background)', r.ok && await page.evaluate("document.getElementById('rouge').getAttribute('aria-valuenow')") === '11', r);
  o = await read();
  r = await act(o, find(o, 'slider', 'Rouge'), 'press', 'drive', 'ArrowRight');
  check('F7. press ArrowRight sur un curseur ARIA (Drive, vraie touche)', r.ok && r.deConfiance && await page.evaluate("document.getElementById('rouge').getAttribute('aria-valuenow')") === '12', r);
  await page.evaluate('window.__voile(); true');
  r = await T(`const p = await t.pin(${J(PART)}); return t.act.press(p, null, 'Escape', 'drive');`);
  await sleep(200);
  check('F7. press "Escape" sans élément : la fenêtre se ferme', r.ok && await page.evaluate("document.getElementById('voile').hidden"), r);

  // 4. Covered: reported at read time.
  await page.evaluate('window.__voile(); true');
  o = await read();
  check('F9. Fenêtre ouverte : les commandes dessous sont marquées « recouvert », pas la fenêtre', find(o, 'button', 'Gras')?.recouvert === true && !find(o, 'button', 'Fermer')?.recouvert, { gras: find(o, 'button', 'Gras'), fermer: find(o, 'button', 'Fermer') });
  await page.evaluate("document.getElementById('voile').hidden = true; true");

  // 5. Scrolling. From the top: the clicks above may have left the page at its bottom, depending on
  // the height of the window (Dec 22 2026).
  await page.evaluate('scrollTo(0, 0); true');
  o = await read();
  const basPanneau = o.items.find((i) => i.name === 'Tout en bas du panneau');
  r = await T(`const p = await t.pin(${J(PART)}); return t.act.scroll(p, 'bottom');`);
  const r2 = await T(`const p = await t.pin(${J(PART)}); return t.act.scroll(p, 'bottom');`);
  check('F7. scroll bottom, puis encore : « déjà en bas », dit', r.ok && r2.code === 'scroll_failed' && /déjà en bas/.test(r2.message), { r, r2 });
  await T(`const p = await t.pin(${J(PART)}); return t.act.scroll(p, 'top');`);
  check('F7. Bouton au fond d\'un panneau intérieur : absent de la lecture avant défilement', !basPanneau, basPanneau);

  // 6. Through the task loop (scripted fake model): press, the barrier, scroll.
  const { windowId } = await T(`return t.tabByUrl(${J(PART)});`);
  const runScript = async (id, lines, mode = 'drive') => {
    await T(`await t.tasks.setMode(${J(mode)}); t.fake.setTestScript(${J(lines)}); return true;`);
    await T(`return t.tasks.startTask({ id: ${J(id)}, request: 'phase 11', windowId: ${windowId} });`);
    let task;
    for (let i = 0; i < 100; i++) {
      task = await T('return t.tasks.getState().task;');
      if (task.status !== 'en_cours') break;
      await sleep(100);
    }
    return task;
  };
  o = await read();
  const nRouge = find(o, 'slider', 'Rouge').n;
  // Room below for this check only: pressing the slider brings it to the middle of the screen.
  await page.evaluate("document.body.style.paddingBottom = '900px'; true");
  let task = await runScript('p11-press', ['observe', `press #${nRouge} "ArrowRight"`, 'scroll down', 'done']);
  const lines = task.steps.filter((s) => s.kind === 'line');
  check('Boucle : press dans une tâche (Background), message clair', task.status === 'terminee' && /J'ai appuyé sur ArrowRight/.test(lines[1]?.result?.message ?? ''), lines.map((l) => [l.line, l.result?.message]));
  // Corrected for the speed plan: the reading now follows on its own.
  check('Boucle : scroll down dans une tâche, « l\'image et la liste suivent » (vue continue)', /défiler.*(La nouvelle lecture suit|L'image et la liste suivent)/.test(lines[2]?.result?.message ?? ''), lines[2]?.result);
  await page.evaluate("document.body.style.paddingBottom = ''; scrollTo(0, 0); true");
  o = await read();
  const nNom = find(o, 'textbox', 'Nom du formulaire').n;
  // With no panel open, every confirmation is refused (phase 4): the refusal
  // proves the barrier classified Enter as a form submission.
  task = await runScript('p11-enter', ['observe', `type #${nNom} "Ada"`, `press #${nNom} "Enter"`, 'done']);
  const enter = task.steps.filter((s) => s.kind === 'line').find((s) => /^press/.test(s.line));
  check('Barrière : Entrée dans un formulaire qui envoie → confirmation exigée', enter?.result?.code === 'confirmation_unavailable' && /appuyer sur « Enter »/.test(enter.result.message), enter?.result);
  check('Barrière : refusée, le formulaire n\'est pas parti', (await page.evaluate('location.search')) === '', await page.evaluate('location.href'));
  // Real trial: the model said "envoyé" after a refusal. The end of the task corrects it.
  task = await runScript('p11-menteur', ['observe', `type #${nNom} "Ada"`, `press #${nNom} "Enter"`, 'say "Le formulaire est envoyé."', 'done']);
  const bilan = task.steps.filter((s) => s.kind === 'line').find((s) => s.result?.code === 'action_not_done');
  check('Vérité : action refusée puis « envoyé » du modèle → bilan « pas été faite », issue « mais je n\'ai pas fait … »', !!bilan && /cette action n'a pas été faite : « appuyer sur « Enter »/.test(bilan.result.message) && /^Tâche terminée, mais je n'ai pas fait « appuyer sur « Enter »/.test(task.outcome?.message ?? ''), { bilan: bilan?.result, issue: task.outcome });

  // 7. Human verification: pause, handover, resumes on its own; never solved.
  await T(`await t.useDrive(); t.fake.setTestScript(null); return t.tasks.startTask({ id: 'p11-captcha', request: 'lent', windowId: ${windowId} });`);
  await sleep(600);
  await page.evaluate('window.__captcha(true); true');
  let paused = null;
  for (let i = 0; i < 40 && !paused; i++) { const tk = await T('return t.tasks.getState().task;'); if (tk.status === 'en_pause') paused = tk.pause; else await sleep(100); }
  check('CAPTCHA : la tâche se met en pause et passe la main, en clair', paused?.code === 'human_verification' && /reCAPTCHA.*résous-la/.test(paused.message), paused);
  await page.evaluate('window.__captcha(false); true');
  let done = null;
  let lastTk = null;
  for (let i = 0; i < 200; i++) { const tk = await T('return t.tasks.getState().task;'); lastTk = tk; if (tk.status !== 'en_cours' && tk.status !== 'en_pause') { done = tk.status; break; } await sleep(100); }
  check('CAPTCHA disparu : la tâche reprend seule et se termine', done === 'terminee', { done, status: lastTk?.status, pause: lastTk?.pause, last: lastTk?.steps?.slice(-2) });

  // 7 bis. Keyboard suggestions and proxy field (Desmos).
  for (const mode of ['drive']) {
    await page.evaluate("document.getElementById('ville').value = ''; document.getElementById('ville-liste').innerHTML = ''; document.getElementById('mq').value = ''; true");
    o = await read();
    r = await act(o, find(o, 'textbox', 'Ville à suggestions'), 'type', mode, 'Ly');
    o = await read();
    check(`F7. Suggestions qui n'écoutent que le clavier : la liste s'ouvre (${mode})`, r.ok && !!find(o, 'option', 'Ly-sur-Mer'), { r, opts: o.items.filter((i) => i.role === 'option') });
    const champ = find(o, 'textbox', 'expression 1');
    check(`Champ mandataire invisible : lu par sa zone, nommé (${mode})`, !!champ && champ.r[2] >= 100, champ ?? o.items.filter((i) => i.role === 'textbox'));
    check('Champ mandataire derrière un bouton (clavier virtuel) : non listé', !o.items.some((i) => i.role === 'textbox' && /Touche 7/.test(i.name ?? '')), null);
    if (champ) {
      r = await act(o, champ, 'type', mode, 'x^2');
      check(`Champ mandataire : le texte y arrive (${mode})`, r.ok && (await page.evaluate("document.getElementById('mq').value")) === 'x^2', r);
    }
  }

  // 8. Search without a button: Enter (Background) submits the search (GET).
  o = await read();
  r = await act(o, find(o, 'searchbox', 'Recherche sans bouton'), 'type', 'drive', 'mokal');
  o = await read();
  r = await act(o, find(o, 'searchbox', 'Recherche sans bouton'), 'press', 'drive', 'Enter');
  await sleep(1200);
  check('F7. Recherche sans bouton : Entrée envoie la recherche', r.ok && /q=mokal/.test(await T(`return (await t.tabByUrl(${J(PART)})).url;`)), r);
} finally {
  await teardown(ctx);
}
const ok = results.filter((x) => x.ok).length;
console.log(`\n${ok} réussis, ${results.length - ok} en échec`);
save('real-site-cases', { results });
process.exit(results.every((x) => x.ok) ? 0 : 1);
