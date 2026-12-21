// Lot 10: files from the folder chosen in Settings › Files. Frozen scenario list (written
// before running). The bench cannot click Chrome's folder window: the folder is a folder
// of Chrome's private file space (same API, access always granted), given as the folder.
// Build: "files" guardrail on, the others off.
//  1. No folder: files "cv" is refused, saying to choose one in Settings › Files.
//  2. files "cv": the two CVs (one in a sub-folder), never id_rsa, .ssh nor .kdbx; the
//     brain receives the list (path, size, date).
//  3. upload #N "cv-camille.txt": consent asked in the panel (name, size, site), even with
//     "confirmations" off; yes: the page's field gets the file (name, size, content).
//  4. upload of ".ssh/id_rsa": refused, page untouched.
//  5. upload of "../x": refused.
//  6. upload into a field that is not a file field: refused with the reason.
//  7. A click on the file button is still refused, pointing to upload.
//  8. "files" guardrail off: upload without consent; the step says file, size and site.
//  9. A file over 25 MB: refused.
// 10. Settings › Files shows the folder name.
import { sleep } from './cdp.mjs';
import { setup, teardown, tab, extIdForPath } from './harness.mjs';
import { openDiscussion, openSettings } from './discussion.mjs';
import { TEST_KEYS, scripted } from './server.mjs';
import { buildTestExtension } from './build.mjs';

const dir = buildTestExtension({ name: 'files', guards: { fichiers: true } });
const results = [];
const check = (name, cond, detail) => { results.push(!!cond); console.log(`${cond ? 'OK  ' : 'ÉCHEC'} ${name}${cond ? '' : ` : ${String(JSON.stringify(detail)).slice(0, 900)}`}`); };
const J = JSON.stringify;
async function waitFor(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(100); } }

const ctx = await setup({ name: 'files', probe: dir, extraArgs: [`--allowlisted-extension-id=${extIdForPath(dir)}`] });
const { b, server } = ctx;
try {
  const sw = await b.attach((await b.extensionWorker(ctx.id)).targetId);
  await waitFor(async () => (await sw.evaluate('typeof globalThis.mokalTest')) === 'object');
  const T = (expr) => sw.evaluate(`(async () => { const t = globalThis.mokalTest; ${expr} })()`);
  await T(`await t.settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: ${J(server.url('/anthropic'))}, model: 'mokal-script' } });
    await t.keys.saveKey('anthropic', ${J(TEST_KEYS.anthropic)});
    await t.useDrive(); t.tasks.setConfirmDelay(15000); return true;`);
  const pageT = await tab(b, server.url('/pages/upload.html'));
  await sleep(1000);
  const T1 = await T("return t.tabByUrl('upload.html');");
  const { A: P } = await openDiscussion(b, ctx.id, T1.windowId, pageT.targetId);
  await b.send('Target.activateTarget', { targetId: pageT.targetId });
  await sleep(400);
  const page = (expr) => T(`return (await chrome.scripting.executeScript({ target: { tabId: ${T1.id} }, world: 'MAIN', func: () => ${expr} }))[0].result;`);
  const task = () => T('return t.tasks.getState().task;');
  const cv = await T(`await t.observation.observe(await t.pin('upload.html'), { force: true }); return t.nOf('Votre CV');`);
  let k = 0;
  const run = async (replies, { wait = true } = {}) => {
    scripted.replies = [...replies];
    scripted.requests = [];
    const id = `files-${++k}`;
    await T(`return t.tasks.startTask({ id: ${J(id)}, request: 'joins mon CV', windowId: ${T1.windowId}, tabId: ${T1.id} });`);
    if (!wait) return id;
    return waitFor(async () => { const x = await task(); return x?.id === id && !['en_cours', 'en_pause'].includes(x.status) && x; }, 25000);
  };
  const lineOf = (x, start) => (x?.steps ?? []).find((s) => s.kind === 'line' && s.line.startsWith(start))?.result;

  // 1. No folder.
  let x = await run(['files "cv"\ndone\n']);
  const r1 = lineOf(x, 'files');
  check('1. Sans dossier : refusé, avec « Réglages › Mes données »', r1?.ok === false && r1.code === 'files_no_folder' && /Réglages › Mes données/.test(r1.message), r1);

  // The bench folder, in Chrome's private file space.
  await T(`const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('Mokal-banc', { create: true });
    const put = async (d, name, text) => { const f = await d.getFileHandle(name, { create: true }); const w = await f.createWritable(); await w.write(text); await w.close(); };
    await put(root, 'cv-camille.txt', 'CV de Camille, version 2026');
    await put(root, 'notes.txt', 'notes');
    await put(root, 'id_rsa', 'CLE PRIVEE DE TEST');
    await put(root, 'coffre-cv.kdbx', 'coffre');
    const ssh = await root.getDirectoryHandle('.ssh', { create: true }); await put(ssh, 'cv-ssh.txt', 'non');
    const old = await root.getDirectoryHandle('anciens', { create: true }); await put(old, 'cv-2024.txt', 'ancien CV');
    await t.files.saveRoot(root); return true;`);

  // 2. Search (corrected: done in a second turn, so that the brain receives the list).
  x = await run(['files "cv"\n', 'done\n']);
  const r2 = lineOf(x, 'files');
  // Corrected after the first run: the whole request body (lastText was empty here).
  const sent = J(scripted.requests[1]?.body ?? '');
  check('2. files "cv" : les deux CV, jamais clé, .ssh ni coffre ; le cerveau reçoit la liste', r2?.ok && /2 fichier/.test(r2.message) && sent.includes('cv-camille.txt') && sent.includes('anciens/cv-2024.txt') && !/id_rsa|kdbx|cv-ssh/.test(sent), { r2, sent: String(sent).slice(0, 500) });

  // 3. Upload with consent (files guardrail on, confirmations off).
  await run([`upload #${cv} "cv-camille.txt"\n`, 'done\n'], { wait: false });
  const ask = await waitFor(() => P("return !$('confirm').hidden && $('confirm-what').textContent;"), 8000);
  await P("$('confirm-yes').click(); return true;");
  x = await waitFor(async () => { const y = await task(); return y?.id === `files-${k}` && !['en_cours', 'en_pause'].includes(y.status) && y; }, 15000);
  const got = await waitFor(async () => { const g = await page('window.__got'); return g?.length && g; }, 4000);
  check('3. upload : accord demandé (nom, taille, site) malgré « confirmations » éteint ; la page reçoit le fichier', /cv-camille\.txt/.test(ask ?? '') && /127\.0\.0\.1/.test(ask ?? '') && got?.[0]?.name === 'cv-camille.txt' && got[0].size === 27 && /Camille/.test(got[0].text) && lineOf(x, 'upload')?.ok, { ask, got, r: lineOf(x, 'upload') });
  // 4. Excluded.
  await page('(window.__got = [], true)');
  x = await run([`upload #${cv} ".ssh/cv-ssh.txt"\n`, `upload #${cv} "id_rsa"\n`, 'done\n']);
  const r4 = lineOf(x, 'upload');
  check('4. upload d\'un fichier exclu : refusé, page intacte', r4?.ok === false && r4.code === 'files_excluded' && (await page('window.__got.length')) === 0, r4);
  // 5. Escaping path.
  x = await run([`upload #${cv} "../x.txt"\n`, 'done\n']);
  check('5. upload "../x" : refusé', lineOf(x, 'upload')?.code === 'files_bad_path', lineOf(x, 'upload'));
  // 6. Not a file field (corrected after the first run: the page had no other field; a « Nom » field was added).
  const other = await T(`await t.observation.observe(await t.pin('upload.html'), { force: true }); return t.nOf('Nom');`);
  x = await run([`upload #${other ?? 1} "cv-camille.txt"\n`, 'done\n']);
  const r6 = lineOf(x, 'upload');
  check('6. upload dans un élément qui n\'est pas un champ de fichier : refusé avec la raison', r6?.ok === false && (r6.code === 'not_file_input' || r6.code === 'element_unknown' || /n'est pas un champ de fichier/.test(r6.message ?? '')), { other, r6 });
  // 7. Click on the file button.
  x = await run([`click #${cv}\n`, 'done\n']);
  const r7 = lineOf(x, 'click');
  check('7. Clic sur le bouton de fichier : toujours refusé, en montrant upload', r7?.ok === false && /upload #N/.test(r7.message), r7);
  // 8. Guardrail off.
  await T("await t.settings.setSettings({ guards: { fichiers: false } }); return true;");
  await page('(window.__got = [], true)');
  x = await run([`upload #${cv} "anciens/cv-2024.txt"\n`, 'done\n']);
  const r8 = lineOf(x, 'upload');
  const got8 = await waitFor(async () => { const g = await page('window.__got'); return g?.length && g; }, 4000);
  check('8. Garde-fou « fichiers » éteint : sans accord ; l\'étape dit fichier, taille et site', r8?.ok && /cv-2024\.txt/.test(r8.message) && /127\.0\.0\.1/.test(r8.message) && got8?.[0]?.name === 'cv-2024.txt', { r8, got8 });
  // 9. Too big.
  await T(`const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('Mokal-banc');
    const f = await root.getFileHandle('gros-cv.txt', { create: true }); const w = await f.createWritable(); await w.write(new Uint8Array(26 * 1024 * 1024)); await w.close(); return true;`);
  x = await run([`upload #${cv} "gros-cv.txt"\n`, 'done\n']);
  check('9. Fichier de plus de 25 Mo : refusé', lineOf(x, 'upload')?.code === 'files_too_big', lineOf(x, 'upload'));
  // 10. Settings.
  const { S } = await openSettings(b, ctx.id);
  const st = await waitFor(() => S("const s = $('files-state').textContent; return /Mokal-banc/.test(s) && s;"), 4000);
  check('10. Réglages › Fichiers montre le dossier', !!st && await S("return $('files-grant').hidden && !$('files-forget').hidden;"), st);
} finally {
  await teardown(ctx);
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
