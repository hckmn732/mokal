// Dec 23 2026, trial (idea 10): Claude keeps the discussion for a few minutes, Mokal sends only the
// new messages ("message threads", beta).
//   node test/new-messages.mjs
// Dedicated profile, local page, fake Claude that applies the documented rules (test/server.mjs).
// What a fake service can show: what is sent, and that nothing is lost. Not the time saved.
// Frozen scenario list, written before the code:
//  T1. Setting off (default): requests as before, no "thread" field, no beta header.
//  T2. Setting on: the first turn sends everything, the next ones only what is new, without the
//      instructions; the service refuses none of them.
//  T3. What is sent over a task of six turns: at least two times less than with the setting off.
//  T4. The next request of the same discussion goes on the same way, even if Chrome put the
//      extension to sleep in between.
//  T5. Claude forgot the discussion (404 thread_not_found): everything is sent again, once; it is
//      exactly the conversation Claude had; no action is done twice; no error is shown.
//  T6. Forgotten again right after: the discussion goes on without the option.
//  T7. Option refused (400 thread_unsupported_request): same, and it is not asked again.
//  T8. Answer cut by Mokal in the middle: everything is sent again at the next turn.
//  T9. Another model answered in place of the chosen one: everything is sent again.
//  T10. The log says, at each turn, how much was sent, whether it was all or only the new messages,
//       and how long the first answer took; also with the setting off, to compare.
//  T11. The setting is in Settings, off, and says how long Claude keeps the discussion.
//  T12. History erased: Mokal forgets the links to Claude's copies too.
// The rest (old images removed, summary, model or effort changed, an ordinary 404, a gateway, other
// services, key order changed by Chrome's storage): test/unit/server-thread.test.mjs

import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { buildTestExtension } from './build.mjs';
import { TEST_KEYS, scripted, claudeThreads } from './server.mjs';

const J = JSON.stringify;
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(J(detail)).slice(0, 900)}`}`); };
async function waitFor(fn, ms = 10000, every = 40) {
  const end = Date.now() + ms;
  for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(every); }
}
const dir = buildTestExtension({ name: 'new-messages' });
const ctx = await setup({ name: 'new-messages', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  let sw = null;
  const connect = async () => {
    sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
    return waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  };
  await connect();
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings()); await t.settings.giveConsent(rec.origin, rec.whatId);
    await t.useDrive(); return true;`);
  const pageT = await tab(b, server.url('/pages/dessin.html'));
  await sleep(900);
  const { windowId, id: tabId } = await T("return t.tabByUrl('dessin.html');");
  await b.send('Target.activateTarget', { targetId: pageT.targetId });
  await sleep(300);

  const option = (on) => T(`await t.settings.setSettings({ anthropic: { threads: ${on} } }); return true;`);
  const fresh = () => T(`await t.tasks.resetThread(${tabId}); return true;`);
  // One request, its answers imposed. The last answer has no line break after "done", as with Claude.
  async function ask(id, replies) {
    scripted.requests.length = 0;
    scripted.replies = [...replies];
    await T(`return t.tasks.startTask({ id: ${J(id)}, request: 'demande ${id}', windowId: ${windowId}, tabId: ${tabId} });`);
    const end = await waitFor(async () => { const x = await T('const x = t.tasks.getState().task; return x && { id: x.id, status: x.status, message: x.message, steps: x.steps };'); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, 40000);
    const sent = scripted.requests.map((r) => ({ thread: r.body.thread ?? null, beta: r.headers['anthropic-beta'] ?? '', system: 'system' in r.body, n: r.body.messages.length, bytes: r.bytes, refused: r.threadError ?? null, before: r.threadHad ?? null, body: r.body, full: r.full ?? r.body }));
    const log = (await T(`return t.tasks.journal(${J(id)});`))?.text ?? '';
    return { end, sent, log, steps: end?.steps ?? [] };
  }
  const strokes = (k) => Array.from({ length: 6 }, (_, j) => `drag ${150 + j * 20} ${140 + k * 20} ${190 + j * 20} ${170 + k * 20}`).join('\n');
  const SIX = [{ text: `${strokes(0)}\n`, thinking: 'réflexion' }, strokes(1), strokes(2), strokes(3), strokes(4), 'say "Fini."\ndone'];
  const total = (x) => x.sent.reduce((n, s) => n + s.bytes, 0);
  const kinds = (x) => x.sent.map((s) => (s.thread?.type ?? 'sans') + (s.refused ? `!${s.refused}` : '')).join(' ');
  const drags = (x) => x.steps.filter((s) => /^drag/.test(s.line ?? '') && s.ok !== false).length;

  // T1, T3 (reference), T10
  const off = await ask('t1', SIX);
  check('T1. Réglage éteint (par défaut) : envois comme avant', off.end?.status === 'terminee' && off.sent.length === 6 && off.sent.every((s) => !s.thread && s.system && !/message-threads/.test(s.beta)), { fin: off.end?.status, envois: kinds(off) });

  await option(true); await fresh();
  const on = await ask('t2', SIX);
  console.log(`  envois : ${kinds(on)} ; messages : ${on.sent.map((s) => s.n).join(' ')} ; Ko : ${on.sent.map((s) => (s.bytes / 1000).toFixed(1)).join(' ')} (éteint : ${off.sent.map((s) => (s.bytes / 1000).toFixed(1)).join(' ')})`);
  check('T2. Réglage allumé : tout au premier tour, puis seulement le nouveau, sans les consignes', on.end?.status === 'terminee' && kinds(on) === 'create continue continue continue continue continue'
    && on.sent[0].system && on.sent.slice(1).every((s) => !s.system && s.n === 1 && s.body.messages[0].role === 'user') && on.sent.every((s) => /message-threads-2026-08-12/.test(s.beta)) && drags(on) === 30, { fin: on.end, envois: kinds(on), traits: drags(on) });
  check('T3. Six tours : au moins deux fois moins envoyé', total(on) * 2 <= total(off), { avec: total(on), sans: total(off) });

  // T4
  const helperT = await tab(b, `chrome-extension://${ctx.id}/app/settings.html`);
  const helper = await b.attach(helperT.targetId);
  await sleep(500);
  const born = await T('return globalThis.__born ??= Date.now();');
  try { await b.send('Target.closeTarget', { targetId: (await b.extensionWorker(ctx.id)).targetId }); } catch { /* the other way, below */ }
  await helper.send('ServiceWorker.enable').catch(() => {}); await helper.send('ServiceWorker.stopAllWorkers').catch(() => {});
  await sleep(500);
  await helper.evaluate("chrome.runtime.sendMessage({ cmd: 'live.state' }).catch(() => null).then(() => true)");
  await connect();
  const woken = (await T('return globalThis.__born ?? 0;')) !== born;
  await b.send('Target.closeTarget', { targetId: helperT.targetId });
  await b.send('Target.activateTarget', { targetId: pageT.targetId });
  const next = await ask('t4', [strokes(0), 'say "Fini."\ndone']);
  check('T4. Demande suivante : seulement le nouveau, même après la mise en sommeil', woken && next.end?.status === 'terminee' && kinds(next) === 'continue continue' && next.sent.every((s) => s.n === 1), { woken, fin: next.end?.message, envois: kinds(next), n: next.sent.map((s) => s.n) });

  // T5
  await fresh(); claudeThreads.fail = [null, null, 'thread_not_found'];
  const lost = await ask('t5', [strokes(0), strokes(1), strokes(2), 'say "Fini."\ndone']);
  const back = lost.sent[3];
  const had = lost.sent[2]?.before;
  check('T5. Discussion oubliée : tout est renvoyé une fois, à l\'identique, sans refaire d\'action ni montrer d\'erreur', lost.end?.status === 'terminee' && kinds(lost) === 'create continue continue!thread_not_found create continue'
    && !!had && claudeThreads.same(back.body.messages.slice(0, had.length), had) && back.body.messages.length === had.length + 1 && drags(lost) === 18 && !/thread|404/i.test(lost.log.replace(/^.*(Demande|Request).*$/m, '')), { fin: lost.end?.message, envois: kinds(lost), traits: drags(lost) });

  // T6
  await fresh(); claudeThreads.fail = [null, 'thread_not_found', null, 'thread_not_found'];
  const twice = await ask('t6', [strokes(0), strokes(1), strokes(2), strokes(3), 'say "Fini."\ndone']);
  check('T6. Oubliée deux fois de suite : la discussion continue sans l\'option', twice.end?.status === 'terminee' && kinds(twice) === 'create continue!thread_not_found create continue!thread_not_found sans sans sans' && drags(twice) === 24, { fin: twice.end?.message, envois: kinds(twice), traits: drags(twice) });

  // T7
  await fresh(); claudeThreads.fail = ['thread_unsupported_request'];
  const no = await ask('t7', [strokes(0), strokes(1), 'say "Fini."\ndone']);
  check('T7. Option refusée : sans elle, et elle n\'est plus demandée', no.end?.status === 'terminee' && kinds(no) === 'create!thread_unsupported_request sans sans sans' && drags(no) === 12, { fin: no.end?.message, envois: kinds(no) });

  // T8: after a failed line, Mokal stops reading the answer.
  await fresh();
  const cut = await ask('t8', [strokes(0), `click "Bouton inexistant"\n${Array.from({ length: 40 }, (_, i) => `press "a"\nwait ${i + 1}`).join('\n')}\n`, strokes(1), 'say "Fini."\ndone']);
  check('T8. Réponse coupée par Mokal : tout est renvoyé au tour suivant', cut.end?.status === 'terminee' && kinds(cut) === 'create continue create continue', { fin: cut.end?.message, envois: kinds(cut) });

  // T9
  await fresh();
  const other = await ask('t9', [strokes(0), { text: strokes(1), fellBack: true }, strokes(2), 'say "Fini."\ndone']);
  check('T9. Un autre modèle a répondu : tout est renvoyé', other.end?.status === 'terminee' && kinds(other) === 'create continue create continue', { fin: other.end?.message, envois: kinds(other) });

  // T10
  const lines = (x) => x.log.split('\n').filter((l) => /— (tour|turn) \d+ —/.test(l));
  console.log(lines(off).slice(1, 2).concat(lines(on).slice(0, 2)).join('\n'));
  const size = /\d+([.,]\d+)? (Ko|KB)/; const delay = /(réponse après|answered after) \d+/;
  check('T10. Journal : quantité envoyée, tout ou nouveau, délai de réponse', lines(off).length === 6 && lines(on).length === 6 && [...lines(off), ...lines(on)].every((l) => size.test(l) && delay.test(l))
    && lines(off).every((l) => /toute la discussion|whole discussion/.test(l)) && lines(on).slice(1).every((l) => /nouveaux messages seulement|new messages only/.test(l)) && /renvoyée|sent again/.test(lines(lost)[2]), { sans: lines(off), avec: lines(on), renvoi: lines(lost) });

  // T12
  const kept = await T('return Object.keys((await chrome.storage.session.get("serverThreads")).serverThreads ?? {}).length;');
  await T('await t.tasks.clearHistory(); await t.tasks.forgetThreads(); return true;');
  const after = await T('return Object.keys((await chrome.storage.session.get("serverThreads")).serverThreads ?? {}).length;');
  check('T12. Historique effacé : les liens vers les copies de Claude le sont aussi', kept > 0 && after === 0, { kept, after });

  // T11
  await option(false);
  const set = await b.attach((await tab(b, `chrome-extension://${ctx.id}/app/settings.html`)).targetId);
  const row = await waitFor(async () => set.evaluate(`(() => { const x = document.getElementById('new-messages'); return x && { on: x.checked, text: x.closest('label').textContent }; })()`));
  await set.evaluate("document.getElementById('new-messages').click()");
  const saved = await waitFor(async () => T('return (await t.settings.getSettings()).anthropic.threads === true;'));
  check('T11. Réglage présent, éteint, durée de conservation dite, enregistré au clic', row?.on === false && /une heure|one hour/i.test(row.text) && saved === true, { row, saved });
} catch (e) {
  check('Déroulement de la suite', false, e.stack);
} finally {
  claudeThreads.fail = [];
  await teardown(ctx);
}
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length}`);
process.exitCode = ok === results.length ? 0 : 1;
