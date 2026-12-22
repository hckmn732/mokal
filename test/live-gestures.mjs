// Live: simple gestures without the brain (mokal_quick, Dec 22 2026):
//   node test/live-gestures.mjs
// Why: "scroll down" took 1.4 s between the voice's call and the result, almost all of it the
// brain's turn; the scroll itself takes 0.2 s. Dedicated profile, local page, fake Fish service
// (realtime protocol), fake brain, test keys only.
// Frozen scenario list, written before the code. "No brain": no request to the brain, no task.
//  Q1. scroll_down: the page scrolls, the result says so, no brain.
//  Q2. scroll_bottom, scroll_up, scroll_top: same. Already at the bottom: said as is, no brain.
//  Q3. One video: media_play, media_pause, media_mute, media_unmute act on it, no brain.
//      Already in that state: said as is, no brain.
//  Q4. Two videos, none playing, media_play: doubt. Neither starts; the brain gets the person's
//      words and its result comes back through the same call.
//  Q5. Two videos, one playing, media_pause: that one is paused, no brain.
//  Q6. No video, media_pause: the brain gets the person's words.
//  Q7. Chrome refuses the play (sound without a click in the page): the brain takes over.
//  Q8. Guide mode: scrolling stays direct; a video gesture goes to a task (Guide shows, never acts).
//  Q9. A task is running: refused like mokal_task, the page does not move.
//  Q10. Tab out of the Mokal group: refused, the page does not move.
//  Q11. Page held back (password field shown): no direct gesture, the usual task and its question.
//  Q12. Doubt and no words given, or an unknown action: refused with what to do next, nothing done.
//  Q13. The tool is declared to OpenAI, Fish and Gemini with its closed list of actions; the
//       instructions name it and keep a named video for mokal_task.
//  Q14. The Live journal has the gesture, its action and its result; no "without Mokal" line.
//  Q15. The only video is in a frame of the page: media_play then media_pause act on it, no brain.
//  Q16. Nothing to scroll in the page: doubt, the brain gets the person's words.

import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { openDiscussion } from './discussion.mjs';

const J = JSON.stringify;
const results = [];
function check(name, cond, detail) {
  results.push({ test: name, ok: !!cond });
  console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 900)}`}`);
}
async function waitFor(fn, ms = 8000, every = 40) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(every);
  }
}

const dir = buildTestExtension({ name: 'live-gestures' });
const ctx = await setup({ name: 'live-gestures', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const { b, server } = ctx;
const { fish } = server;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' },
      live: { provider: 'fish', fish: { baseUrl: ${J(server.url('/fish/v1'))}, model: 'realtime-1-mini', voice: '' }, dailyCapUsd: 0, silenceStopS: 600 } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)}); await t.keys.saveKey('fish', 'fish-test-0000');
    const rec = t.settings.recipient(await t.settings.getSettings()); await t.settings.giveConsent(rec.origin, rec.whatId);
    const lr = t.settings.liveRecipient(await t.settings.getSettings()); await t.settings.giveConsent(lr.origin, lr.whatId, 'live');
    await t.useDrive(); Object.assign(t.live.liveTimings, { relayFirstMs: 6000, noActionMs: 600 }); return true;`);
  const page = await tab(b, server.url('/pages/live-gestures.html?v=1&g=1'));
  await sleep(700);
  const A = await T("return t.tabByUrl('live-gestures.html');");
  await openDiscussion(b, ctx.id, A.windowId, page.targetId, { focus: false });
  await b.send('Target.activateTarget', { targetId: page.targetId });
  const go = async (query) => {
    await T(`await chrome.tabs.update(${A.id}, { url: ${J(server.url(`/pages/live-gestures.html?${query}`))} }); return true;`);
    await waitFor(async () => (await inPage('location.search + document.readyState')) === `?${query}complete`, 5000);
    await sleep(250);
  };
  const inPage = (expr) => T(`return t.page(${A.id}, ${J(expr)});`);
  const y = () => inPage('Math.round(scrollY)');
  const vids = () => inPage('[...document.querySelectorAll("video")].map((v) => ({ playing: !v.paused, muted: v.muted }))');
  const task = () => T('const k = t.tasks.getState().task; return k && { id: k.id, request: k.request, status: k.status, mode: k.mode };');

  const r0 = await T(`return t.live.startLive({ windowId: ${A.windowId} });`);
  const fs = await waitFor(() => fish.current?.received && fish.current);
  await waitFor(async () => (await T('return t.live.getLiveState();')).status === 'connecte');
  const outputOf = (id) => fs.received.find((m) => m.type === 'conversation.item.create' && m.msg.item?.call_id === id);
  let k = 0;
  // One spoken gesture: the voice's call, Mokal's answer, what the brain received meanwhile.
  async function quick(args, { ms = 9000, wait = true, name = 'mokal_quick' } = {}) {
    const id = `q${++k}`;
    const n0 = scripted.requests.length;
    const before = (await task())?.id ?? null;
    fs.send({ type: 'response.function_call_arguments.done', call_id: id, name, arguments: J(args), item_id: `i${id}`, output_index: 0, response_id: `r${id}` });
    if (!wait) return { id };
    const m = await waitFor(() => outputOf(id), ms, 10);
    const after = await task();
    return { id, out: m ? JSON.parse(m.msg.item.output) : null, brain: scripted.requests.length - n0, task: after?.id !== before ? after : null };
  }
  const direct = (r) => r.out?.ok === true && r.brain === 0 && r.task === null;
  const toBrain = (r, words) => r.brain >= 1 && r.task?.request === words;

  // Q1, Q2.
  let r = await quick({ action: 'scroll_down', request: 'Scroll down' });
  const y1 = await y();
  check('Q1. scroll_down : la page défile, le résultat le dit, sans cerveau', direct(r) && y1 > 100 && /bas/i.test(r.out.message ?? ''), { r0, r, y1 });
  r = await quick({ action: 'scroll_bottom', request: 'tout en bas' });
  const yB = await y();
  const again = await quick({ action: 'scroll_down', request: 'descends' });
  const yB2 = await y();
  const up = await quick({ action: 'scroll_up', request: 'remonte' });
  const yU = await y();
  const top = await quick({ action: 'scroll_top', request: 'tout en haut' });
  const yT = await y();
  check('Q2. Tout en bas, vers le haut, tout en haut : sans cerveau ; déjà en bas : dit tel quel, sans cerveau',
    [r, up, top].every(direct) && yB > y1 && yU < yB && yT === 0 && again.brain === 0 && again.task === null && yB2 === yB && /déjà/i.test(again.out?.message ?? ''),
    { r, again, up, top, y1, yB, yB2, yU, yT });

  // Q3.
  const p3 = [];
  for (const [action, want] of [['media_play', { playing: true, muted: true }], ['media_unmute', { muted: false }], ['media_mute', { muted: true }], ['media_pause', { playing: false }], ['media_pause', { playing: false }]]) {
    // Chrome pauses a video unmuted by script without a click: playing is only checked where asked.
    const x = await quick({ action, request: action });
    const [v] = await vids();
    p3.push({ action, ok: direct(x) && Object.entries(want).every(([key, val]) => v[key] === val), x, v });
  }
  check('Q3. Une vidéo : lancer, remettre et couper le son, mettre en pause, déjà en pause ; toujours sans cerveau', p3.every((x) => x.ok) && /déjà/i.test(p3[4].x.out?.message ?? ''), p3.filter((x) => !x.ok).concat(p3[4]));

  // Q14.
  fs.send({ type: 'input_audio_buffer.speech_started', audio_start_ms: 0, item_id: 'in14' });
  await quick({ action: 'scroll_down', request: 'descends encore' });
  fs.send({ type: 'response.output_audio_transcript.done', item_id: 'o14', response_id: 'r', output_index: 0, content_index: 0, transcript: 'Voilà.' });
  await sleep(900);
  const jt = (await T('return t.live.journalText();')) ?? '';
  check('Q14. Journal : le geste, son action, son résultat ; pas de ligne « sans appel à Mokal »',
    /outil mokal_quick : « scroll_down/.test(jt) && /résultat mokal_quick : done — /.test(jt) && !/réponse sans appel à Mokal/.test(jt), jt.slice(-900));

  // Q4, Q5.
  await go('v=2&g=4');
  scripted.replies = ['say "Laquelle des deux ?"\ndone\n'];
  r = await quick({ action: 'media_play', request: 'lance la vidéo' });
  let vs = await vids();
  check('Q4. Deux vidéos à l\'arrêt : aucune ne démarre, le cerveau reçoit les mots de la personne et répond par le même appel',
    toBrain(r, 'lance la vidéo') && vs.every((v) => !v.playing) && J(r.out).includes('Laquelle des deux'), { r, vs });
  await inPage('document.getElementById("v1").play().then(() => 1)');
  await sleep(200);
  r = await quick({ action: 'media_pause', request: 'mets en pause' });
  vs = await vids();
  check('Q5. Deux vidéos dont une joue : c\'est elle qui est mise en pause, sans cerveau', direct(r) && vs.every((v) => !v.playing), { r, vs });

  // Q6.
  await go('v=0&g=6');
  scripted.replies = ['say "Pas de vidéo ici."\ndone\n'];
  r = await quick({ action: 'media_pause', request: 'mets la vidéo en pause' });
  check('Q6. Aucune vidéo : la demande passe au cerveau', toBrain(r, 'mets la vidéo en pause'), r);

  // Q7. A page never clicked: Chrome refuses sound.
  await go('v=1&sound=1&g=7');
  scripted.replies = ['say "Je clique."\ndone\n'];
  r = await quick({ action: 'media_play', request: 'lance la vidéo' });
  vs = await vids();
  check('Q7. Lecture refusée par Chrome : le cerveau prend le relais', toBrain(r, 'lance la vidéo') && !vs[0]?.playing, { r, vs });

  // Q8.
  await go('v=1&g=8');
  await T("await t.tasks.setMode('guide'); return true;");
  const g1 = await quick({ action: 'scroll_down', request: 'descends' });
  const y8 = await y();
  scripted.replies = ['say "Clique sur lecture."\ndone\n'];
  const g2 = await quick({ action: 'media_play', request: 'lance la vidéo' });
  vs = await vids();
  check('Q8. Guide : le défilement reste direct ; la vidéo passe par une tâche et n\'est pas lancée',
    direct(g1) && y8 > 100 && toBrain(g2, 'lance la vidéo') && g2.task?.mode === 'guide' && !vs[0]?.playing, { g1, y8, g2, vs });
  await T('await t.useDrive(); return true;');

  // Q9.
  await go('v=1&g=9');
  scripted.replies = ['wait 2500\n', 'done\n'];
  const busy = await quick({ request: 'tâche longue' }, { wait: false, name: 'mokal_task' });
  await waitFor(async () => (await task())?.request === 'tâche longue');
  const r9 = await quick({ action: 'scroll_down', request: 'descends' });
  const y9 = await y();
  const r9b = await quick({ action: 'scroll_down', request: 'descends' }).then((x) => x.out); // same answer, still running
  check('Q9. Tâche en cours : refusé comme mokal_task, la page ne bouge pas', r9.out?.ok === false && r9.out.status === 'refused' && y9 === 0 && r9b?.ok === false, { r9, y9, r9b });
  await waitFor(() => outputOf(busy.id), 9000);

  // Q12.
  await go('v=2&g=12');
  const n12 = scripted.requests.length;
  const e1 = await quick({ action: 'media_play' });
  const e2 = await quick({ action: 'supprime_tout' });
  vs = await vids();
  check('Q12. Doute sans les mots de la personne, ou action inconnue : refusé, avec la suite à faire, rien de fait',
    [e1, e2].every((x) => x.out?.ok === false && /mokal_task/.test(J(x.out))) && scripted.requests.length === n12 && vs.every((v) => !v.playing) && (await y()) === 0, { e1, e2, vs });

  // Q15.
  await go('v=0&frame=1&g=15');
  await sleep(400);
  const frameVid = () => inPage('(() => { const v = document.getElementById("f").contentDocument.querySelector("video"); return !v.paused; })()');
  const f1 = await quick({ action: 'media_play', request: 'lance la vidéo' });
  const on15 = await frameVid();
  const f2 = await quick({ action: 'media_pause', request: 'pause' });
  const off15 = await frameVid();
  check('Q15. Vidéo dans un cadre : lancée puis mise en pause, sans cerveau', direct(f1) && on15 === true && direct(f2) && off15 === false, { f1, on15, f2, off15 });

  // Q16.
  await go('v=0&short=1&g=16');
  scripted.replies = ['say "Rien à faire défiler."\ndone\n'];
  r = await quick({ action: 'scroll_down', request: 'descends' });
  check('Q16. Page sans rien à faire défiler : la demande passe au cerveau', toBrain(r, 'descends'), r);

  // Q10.
  await go('v=1&g=10');
  await T("await t.settings.setSettings({ portee: 'groupe' }); return true;");
  await sleep(300);
  const inS = await T(`return t.scope.inScope(${A.id});`);
  const r10 = await quick({ action: 'scroll_down', request: 'descends' });
  check('Q10. Onglet hors du groupe Mokal : refusé, la page ne bouge pas', inS === false && r10.out?.ok === false && r10.brain === 0 && (await y()) === 0, { inS, r10 });

  // Q13.
  const sess = fs.received.find((m) => m.type === 'session.update')?.msg.session;
  const d = await T("const C = { openai: { lateResult: true }, fish: { lateResult: false }, gemini: { lateResult: false, vision: true } }; return Object.entries(C).map(([n, c]) => ({ n, tool: t.live.tools(c).find((x) => x.name === 'mokal_quick'), instr: t.live.instructions(c, { vision: n === 'gemini' }) }));");
  const actions = ['scroll_down', 'scroll_up', 'scroll_top', 'scroll_bottom', 'media_play', 'media_pause', 'media_mute', 'media_unmute'];
  check('Q13. Outil déclaré aux trois services avec sa liste fermée ; la consigne le nomme et garde une vidéo nommée pour mokal_task',
    d.every((x) => J(x.tool?.parameters?.properties?.action?.enum) === J(actions) && /mokal_quick/.test(x.instr) && /nomme une vidéo[^.]*mokal_task/.test(x.instr))
      && sess?.tools?.some((x) => x.name === 'mokal_quick'), d.map((x) => ({ n: x.n, tool: x.tool, instr: x.instr.slice(0, 900) })));

  // Last: stopping its task also ends Live.
  // Q11.
  await T("await t.settings.setSettings({ portee: 'partout' }); return true;");
  await go('v=1&secret=1&g=11');
  await sleep(200);
  const w11 = quick({ action: 'scroll_down', request: 'descends' }, { ms: 2500 });
  await sleep(2000);
  const y11 = await y();
  const t11 = await task();
  check('Q11. Page retenue (mot de passe affiché) : pas de geste direct, la tâche habituelle prend la demande', y11 === 0 && t11?.request === 'descends', { y11, t11 });
  await T("t.tasks.stopTask('test'); return true;");
  await w11;
} catch (e) {
  check('Suite sans erreur', false, String(e?.stack ?? e));
} finally {
  await teardown(ctx);
}
const ko = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - ko} réussis, ${ko} en échec`);
process.exit(ko ? 1 : 0);
