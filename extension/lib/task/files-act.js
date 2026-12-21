// Lot 10: the brain's file commands. files "query" lists matching files of the folder
// chosen in Settings › My data; upload #N "path" puts one of them into the file field #N.
// The "files" guardrail, on, asks your consent for each file (name, size, site), even
// when "confirmations" is off. Every file sent is written in the task's log.
import * as act from '../act.js';
import { neutralize } from '../prompt.js';
import { guard } from '../guards.js';
import { searchFiles, readFile, sizeText } from '../files.js';
import { state } from './core.js';
import { askConfirm } from './confirm.js';
import { locate } from './locate.js';
import { sensitiveOk, seenFirst } from './pause.js';
import { t } from '../i18n.js';

const hostOf = (origin) => { try { return new URL(origin).host; } catch { return String(origin ?? ''); } };

export async function doFiles(r, cmd) {
  const res = await searchFiles(cmd.query);
  if (!res.ok) return res;
  if (!res.files.length) return { ok: true, sansEffet: true, message: t('task.filesNone', { query: cmd.query, root: res.root }) };
  const list = res.files.map((f) => `${neutralize(f.path)} · ${sizeText(f.size)} · ${new Date(f.modified).toISOString().slice(0, 10)}`).join('\n');
  return { ok: true, list, message: `${t('task.filesFound', { n: res.files.length, root: res.root })}${res.truncated ? ` ${t('task.filesTruncated')}` : ''}` };
}

async function base64(file) {
  const u = new Uint8Array(await file.arrayBuffer());
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function doUpload(r, cmd) {
  if (state.task.mode === 'guide') {
    return { ok: false, code: 'guide_no_action', message: t('task.guideNoAction', { shown: `upload #${cmd.n}`, ref: ` #${cmd.n}` }) };
  }
  const loc = await locate(r, cmd);
  if (!loc) return null;
  if (loc.error) return loc.error;
  const f = loc.seen.facts;
  if (f?.type !== 'file') return { ok: false, code: 'not_file_input', message: t('task.uploadNotFile', { n: cmd.n }) };
  if (!(await sensitiveOk(r, r.target.origin, loc.seen.pageSecrets))) return null;
  const got = await readFile(cmd.path);
  if (!got.ok) return got;
  const what = { name: got.file.name, size: sizeText(got.file.size), site: hostOf(r.target.origin) };
  let via = null;
  if (guard('fichiers')) {
    if (!(await seenFirst(r, 'fichier'))) return null;
    const c = await askConfirm(r, { quoi: t('task.uploadWhat', what), classe: 'fichier', raison: t('task.uploadWhy'), nom: f?.name ?? '', hold: false, force: true });
    if (!c.ok) return c;
    via = c.via;
  }
  const res = await act.attach(r.target, loc.where.n, { name: got.file.name, type: got.file.type, lastModified: got.file.lastModified, b64: await base64(got.file) }, { frameId: loc.where.frameId });
  if (!res?.ok) return { ok: false, code: res?.code ?? 'upload_failed', message: t('task.uploadFailed', { ...what, why: res?.message ?? res?.code ?? '?' }) };
  return { ok: true, classe: 'fichier', ...(via ? { confirme: true, confirmePar: via } : {}), message: t('task.uploaded', { ...what, path: got.path, n: cmd.n }) };
}
