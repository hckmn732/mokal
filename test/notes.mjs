// Lot 6: memory notes. Frozen scenario list (written before running):
//  1. The brain writes remember "…": the panel shows the proposal with its text; nothing
//     is stored yet.
//  2. "Keep it": the note is stored.
//  3. Next task: the system prompt sent to the brain contains the note.
//  4. A second proposal, "No thanks": nothing more is stored.
//  5. A note that looks like a secret ("my password is …") is refused at once, no card.
//  6. A note already kept is not proposed again.
//  7. Settings › Memory lists the note; editing it changes it; × erases it.
//  8. "Erase all notes" empties the memory.
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { openDiscussion, openSettings } from './discussion.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const dir = buildTestExtension({ name: 'notes' });
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 900)}`}`); };
const J = JSON.stringify;
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(100); } }

const ctx = await setup({ name: 'notes', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    const rec = t.settings.recipient(await t.settings.getSettings());
    await t.settings.giveConsent(rec.origin, rec.whatId);
    await t.useDrive(); return true;`);
  const pageT = await tab(b, server.url('/pages/nav-a.html?notes=1'));
  await sleep(1000);
  const T1 = await T("return t.tabByUrl('nav-a.html?notes=1');");
  const { A: P } = await openDiscussion(b, ctx.id, T1.windowId, pageT.targetId);
  await b.send('Target.activateTarget', { targetId: pageT.targetId });
  await sleep(400);
  const notes = () => T("return (await chrome.storage.local.get('notes')).notes ?? [];");
  const task = () => T('return t.tasks.getState().task;');
  let k = 0;
  const run = async (replies, request = 'aide-moi') => {
    scripted.replies = [...replies];
    scripted.requests = [];
    const id = `notes-${++k}`;
    await T(`return t.tasks.startTask({ id: ${J(id)}, request: ${J(request)}, windowId: ${T1.windowId}, tabId: ${T1.id} });`);
    return waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, 20000);
  };
  const lineOf = (x, start) => (x?.steps ?? []).find((s) => s.kind === 'line' && s.line.startsWith(start))?.result;

  // 1. Proposal.
  let x = await run(['remember "J\'habite à Lyon"\nsay "Noté, si tu veux."\ndone\n'], 'trouve un restaurant, j\'habite à Lyon');
  const card = await waitFor(() => P("return !$('memo').hidden && $('memo-text').textContent;"), 5000);
  check('1. Proposition : la carte montre la note ; rien n\'est encore gardé', /J'habite à Lyon/.test(card ?? '') && (await notes()).length === 0 && lineOf(x, 'remember')?.ok, { card, notes: await notes() });
  // 2. Keep it.
  await P("$('memo-yes').click(); return true;");
  const kept = await waitFor(async () => { const n = await notes(); return n.length === 1 && n; }, 4000);
  check('2. « Retenir » : la note est gardée', kept?.[0]?.text === 'J\'habite à Lyon' && await P("return $('memo').hidden;"), kept);
  // 3. Next task: in the system prompt.
  x = await run(['done\n'], 'et pour demain ?');
  const system = JSON.stringify(scripted.requests[0]?.body?.system ?? '');
  check('3. Tâche suivante : la note est dans les consignes envoyées au cerveau', system.includes('J\'habite à Lyon') || system.includes('J\\u0027habite à Lyon'), system.slice(-300));
  // 4. No thanks.
  x = await run(['remember "Je chausse du 42"\ndone\n']);
  await waitFor(() => P("return !$('memo').hidden;"), 5000);
  await P("$('memo-no').click(); return true;");
  await sleep(500);
  check('4. « Non merci » : rien de plus n\'est gardé', (await notes()).length === 1 && await P("return $('memo').hidden;"), await notes());
  // 5. Secret.
  x = await run(['remember "Mon mot de passe est chat123"\ndone\n']);
  await sleep(300);
  const sec = lineOf(x, 'remember');
  check('5. Une note qui ressemble à un secret est refusée tout de suite, sans carte', sec?.ok === false && sec.code === 'note_secret' && await P("return $('memo').hidden;") && (await notes()).length === 1, sec);
  // 6. Already kept.
  x = await run(['remember "J\'habite à Lyon"\ndone\n']);
  await sleep(300);
  check('6. Une note déjà gardée n\'est pas reproposée', lineOf(x, 'remember')?.ok && await P("return $('memo').hidden;"), lineOf(x, 'remember'));

  // 7 and 8: Settings › Memory.
  const { S } = await openSettings(b, ctx.id);
  const listed = await waitFor(() => S("const i = document.querySelector('#notes-list input'); return i && i.value;"), 4000);
  await S("const i = document.querySelector('#notes-list input'); i.value = 'J\\'habite à Lyon 3e'; i.dispatchEvent(new Event('change')); return true;");
  const edited = await waitFor(async () => { const n = await notes(); return n[0]?.text === 'J\'habite à Lyon 3e' && n; }, 4000);
  await T("await chrome.storage.local.set({ notes: [...((await chrome.storage.local.get('notes')).notes ?? []), { id: 'n2', text: 'Je préfère le train', at: 1 }] }); return true;");
  await waitFor(() => S("return document.querySelectorAll('#notes-list li').length === 2;"), 4000);
  await S("document.querySelectorAll('#notes-list li button')[0].click(); return true;");
  const afterDel = await waitFor(async () => { const n = await notes(); return n.length === 1 && n; }, 4000);
  check('7. Réglages › Mémoire : la note est listée, modifiée, puis effacée par ×', listed === 'J\'habite à Lyon' && !!edited && afterDel?.[0]?.text === 'Je préfère le train', { listed, edited, afterDel });
  await S("window.confirm = () => true; $('notes-clear').click(); return true;");
  const cleared = await waitFor(async () => (await notes()).length === 0, 4000);
  check('8. « Effacer toutes les notes » vide la mémoire', !!cleared && await S("return !$('notes-empty').hidden;"), await notes());
} finally {
  await teardown(ctx);
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
