// Mokal with every guardrail off (Settings > Guardrails all off).
// The rest of the bench runs with all guardrails on; this suite checks the other
// end: form submitted and password written without confirmation or pause,
// consents granted automatically, Reading and Capture, banner, Guardrails card.
import { join } from 'node:path';
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { openDiscussion } from './discussion.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const dir = buildTestExtension({ name: 'guards-off', guards: false });

const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${JSON.stringify(detail).slice(0, 700)}`}`); };
const J = JSON.stringify;
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(100); } }

const ctx = await setup({ name: 'guards-off', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  // No consent given, no site allowed: Mokal must do without.
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)}); return true;`);
  const view = await T('return t.settings.publicView();');
  check('0. Vue des réglages : neuf garde-fous éteints (lot 10 : « fichiers », 22 déc. : « adresses »), accords du modèle et de Drive donnés d\'office', view.guards.length === 9 && view.guards.every((g) => !g.on) && view.consented === true && view.drive.consented === true, { g: view.guards, c: view.consented, d: view.drive });

  const pageT = await tab(b, server.url('/pages/form.html'));
  await sleep(1200);
  const { windowId, id: tabId } = await T("return t.tabByUrl('form.html');");
  const { A } = await openDiscussion(b, ctx.id, windowId, pageT.targetId);
  // 4. Mode and page view: no longer in the Discussion, but in Settings > Mode (Guide / Background / Drive, Reading / Capture).
  const ui0 = await A("return { card: document.querySelector('.modes-card')?.hidden ?? true, vue: !!document.getElementById('vue-modes') };");
  await waitFor(() => A("return !!document.getElementById('settings-toggle');"), 5000);
  await A("document.getElementById('settings-toggle').click(); return true;");
  await sleep(1500);
  const F = (code) => A(`const f = document.querySelector('#settings-pane iframe').contentDocument; ${code}`);
  const box = await F("const m = f.getElementById('mode-box'); const sec = m.closest('.screen'); return { hidden: m.hidden, inMode: sec?.dataset.screen, vueHere: sec?.contains(f.getElementById('vue')), checked: f.querySelector('#mode-choice input:checked')?.value, labels: [...m.querySelectorAll('#mode-choice span')].map((s) => s.textContent) };");
  await F("f.querySelector('#mode-choice input[value=drive]').click(); return true;");
  await sleep(500);
  const modeAfter = await T('return t.tasks.getState().mode;');
  const modeSaved = await T('return (await t.settings.getSettings()).mode;');
  await F("f.querySelector('#mode-choice input[value=drive]').click(); return true;");
  await sleep(500);
  const modeBack = await T('return t.tasks.getState().mode;');
  // Guardrails card: nine switches, all off; turning one on saves it, off again.
  const gCard = await F("return [...f.querySelectorAll('#guards-list [data-guard] input')].map((i) => i.checked);");
  await F("f.getElementById('guard-confirmations').click(); return true;");
  await sleep(600);
  const gOn = await T('return (await t.settings.getSettings()).guards.confirmations;');
  await F("f.getElementById('guard-confirmations').click(); return true;");
  await sleep(600);
  const gOff = await T('return (await t.settings.getSettings()).guards.confirmations;');
  await A("document.getElementById('settings-toggle').click(); return true;");
  await sleep(400);
  check('4. Mode dans Réglages › Mode (plus dans la discussion) : Guide / Drive, Drive par défaut, gardé dans les réglages ; plus de réglage de vue',
    ui0.card === true && !ui0.vue && !box.hidden && !box.vueHere && box.checked === 'drive' && box.labels.join('/') === 'Guide/Drive'
      && modeAfter === 'drive' && modeSaved === 'drive' && modeBack === 'drive', { ui0, box, modeAfter, modeSaved, modeBack });
  check('4b. Carte Garde-fous : neuf interrupteurs éteints ; « confirmations » s\'allume et s\'éteint, enregistré',
    gCard?.length === 9 && gCard.every((c) => !c) && gOn === true && gOff === false, { gCard, gOn, gOff });
  const banner = await A("return [...document.querySelectorAll('[role=note]')].map((n) => n.textContent).join(' | ');");
  check('5. Bandeau : « garde-fous éteints » (l\'état réel)', /garde-fous éteints/i.test(banner), { banner });
  const page = (expr) => T(`return t.page(${tabId}, ${J(expr)});`);
  const rd = await T("const p = await t.pin('form.html'); await t.observation.observe(p, { force: true }); return t.observation.getLastObservation().obs.items;");
  const n = (name) => rd.find((i) => i.name === name)?.n;
  const task = () => T('return t.tasks.getState().task;');
  let k = 0;
  async function runTask(replies, mode = 'drive') {
    await T(`await t.tasks.setMode(${J(mode)}); return true;`);
    scripted.replies = [...replies];
    const n0 = scripted.requests.length;
    const id = `off-${++k}`;
    let paused = false, confirmSeen = false;
    await T(`return t.tasks.startTask({ id: ${J(id)}, request: 'essai sans garde-fous', windowId: ${windowId} });`);
    const x = await waitFor(async () => {
      const y = await task();
      if (y?.status === 'en_pause') paused = true;
      if (y?.confirm) confirmSeen = true;
      return y?.id === id && !['en_cours', 'en_pause'].includes(y.status) && y;
    }, 30000);
    return { x, paused, confirmSeen, reqs: scripted.requests.slice(n0), lines: (x?.steps ?? []).filter((s) => s.kind === 'line').map((s) => ({ line: s.line, ok: s.result?.ok, code: s.result?.code, msg: s.result?.message })) };
  }

  // 1. Page with password and card ("sensitive"), form submission, writing into the password field.
  for (const mode of ['drive']) {
    await page("document.querySelector('#f').reset(), document.querySelector('#out').textContent = '', true");
    const r1 = await runTask([`type #${n('Nom')} "Ana"\ntype #${n('Mot de passe')} "secret123"\nclick #${n('Envoyer')}\ndone`], mode);
    const out = await page("[document.querySelector('#out').textContent, document.querySelector('#pw').value]");
    check(`1. ${mode} : formulaire envoyé et mot de passe écrit, sans confirmation ni pause`,
      r1.x?.status === 'terminee' && out[0] === 'Envoyé : Ana' && out[1] === 'secret123' && !r1.paused && !r1.confirmSeen,
      { status: r1.x?.status, code: r1.x?.code, out, paused: r1.paused, confirm: r1.confirmSeen, lines: r1.lines });
  }

  // 3. Continuous view (always, Dec 20 2026): image from the first turn, then after each action.
  // Dec 22 2026: a turn that did nothing on the page takes no image, and says so.
  const r3 = await runTask([`type #${n('Nom')} "Bob"`, 'say "deux"', 'done']);
  const imgs = r3.reqs.map((q) => q.images?.length ?? 0);
  check('3. Vue continue : image au premier tour et après une action ; « Pas de nouvelle image » après un tour sans action',
    r3.x?.status === 'terminee' && imgs[0] === 1 && r3.reqs.length === 3 && r3.reqs.slice(0, 2).every((q) => /Vue continue/.test(q.lastText ?? '')) && imgs[2] === 0 && /Pas de nouvelle image/.test(r3.reqs[2].lastText ?? ''),
    { status: r3.x?.status, code: r3.x?.code, imgs, texts: r3.reqs.map((q) => (q.lastText ?? '').slice(-200)) });

  // 6. Senses (phase 26): reflex clicks the red dots at the stream's pace; watch
  // waits for an event from the senses log and hands back at the end of the delay.
  const pts = await tab(b, server.url('/pages/points.html'));
  await sleep(900);
  const ptsTab = await T("return t.tabByUrl('points.html');");
  const r6 = await runTask(['reflex #e53935 max 15 for 8', 'done']);
  const hits = await T(`return t.page(${ptsTab.id}, 'window.__points.hits');`);
  const rl = r6.lines.find((x) => x.line.startsWith('reflex'));
  check('6. reflex : des points rouges cliqués par le flux, fin propre',
    r6.x?.status === 'terminee' && rl?.ok && hits >= 5, { status: r6.x?.status, code: r6.x?.code, hits, rl });
  const r7 = await runTask(['watch page 2', 'done']);
  const wl = r7.lines.find((x) => x.line.startsWith('watch'));
  check('7. watch : rend la main (événement ou délai écoulé), tâche terminée',
    r7.x?.status === 'terminee' && wl?.ok === true, { status: r7.x?.status, code: r7.x?.code, wl });
  await b.send('Target.closeTarget', { targetId: pts.targetId }).catch(() => {});

  // 8. Guardrail turned back on in the Settings: the next task asks for confirmation
  // before submitting the form (answered "no" here); off again: no more confirmation.
  await T('await t.settings.setSettings({ guards: { confirmations: true } }); return true;');
  await page("document.querySelector('#f').reset(), document.querySelector('#out').textContent = '', true");
  const answer = setInterval(() => { T("const c = t.tasks.getState().task?.confirm; if (c) t.tasks.answerConfirm(c.id, false); return !!c;").catch(() => {}); }, 150);
  const r8 = await runTask([`click #${n('Envoyer')}\ndone`], 'drive').finally(() => clearInterval(answer));
  const out8 = await page("document.querySelector('#out').textContent");
  await T('await t.settings.setSettings({ guards: { confirmations: false } }); return true;');
  const r8b = await runTask([`click #${n('Envoyer')}\ndone`], 'drive');
  const out8b = await page("document.querySelector('#out').textContent");
  check('8. « confirmations » rallumé : la tâche demande (refusé, rien envoyé) ; éteint : plus de demande, formulaire envoyé',
    r8.lines.find((x) => x.line.startsWith('click'))?.code === 'confirmation_declined' && out8 === '' && !r8b.confirmSeen && /Envoyé/.test(out8b), { c1: r8.confirmSeen, out8, c2: r8b.confirmSeen, out8b, l1: r8.lines, l2: r8b.lines });

  // 9. Spending alert (lot 7): 600 input tokens per turn, threshold 1 000. After the 2nd
  // turn the task pauses; "Resume" lets it go on to the end.
  await T('await t.settings.setSettings({ spendAlert: 1000 }); return true;');
  scripted.usageIn = 600;
  let spendPause = null;
  const resumeSpend = setInterval(() => {
    T("const x = t.tasks.getState().task; if (x?.pause?.code === 'spend_alert') { const m = x.pause.message; t.tasks.resumeTask(); return m; } return null;")
      .then((m) => { if (m) spendPause = m; }).catch(() => {});
  }, 200);
  const r9 = await runTask(['say "un"\n', 'say "deux"\n', 'say "trois"\ndone\n']).finally(() => clearInterval(resumeSpend));
  scripted.usageIn = 0;
  await T('await t.settings.setSettings({ spendAlert: 200000 }); return true;');
  check('9. Alerte de dépense : pause au seuil avec le nombre de tokens, Reprendre continue jusqu\'au bout',
    r9.paused && /1\s?220 tokens/.test(spendPause ?? '') && r9.x?.status === 'terminee' && r9.reqs.length === 3, { status: r9.x?.status, spendPause, n: r9.reqs.length });
} finally {
  await teardown(ctx);
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
