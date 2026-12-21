// Lot 10 (Q34, R4): files Mokal may attach to a page, from ONE folder you chose in
// Settings › My data (Chrome's file access API, nothing to install). Chrome refuses whole
// system folders (your user folder, Documents, Desktop, Downloads): a dedicated folder,
// such as Documents\Mokal, is the expected choice. Read only. Keys, .ssh, password vaults
// and browser profiles are never listed nor sent, even inside the folder. The "files"
// guardrail, on, asks your consent for each file (lib/task/files-act.js).
import { t } from './i18n.js';

const DB = 'mokal-files';
const STORE = 'handles';
const KEY = 'root';
export const MAX_BYTES = 25 * 1024 * 1024;
export const RESULTS_MAX = 50;
const VISIT_MAX = 5000; // entries looked at, at most, per search
const DEPTH_MAX = 8;
const EXCLUDED_DIRS = /^(\.ssh|\.gnupg|\.git|appdata|node_modules|user data|profiles|\.mozilla|keychains)$/i;
const EXCLUDED_FILES = /(\.pem|\.key|\.kdbx|\.kdb|\.p12|\.pfx|\.ppk|\.keychain|\.keychain-db)$|^id_[a-z0-9]+(\.pub)?$|^\.env(\..*)?$|^known_hosts$|^authorized_keys$/i;

function db() {
  return new Promise((resolve, reject) => {
    const q = indexedDB.open(DB, 1);
    q.onupgradeneeded = () => q.result.createObjectStore(STORE);
    q.onsuccess = () => resolve(q.result);
    q.onerror = () => reject(q.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  try {
    return await new Promise((resolve, reject) => {
      const x = d.transaction(STORE, mode);
      const q = fn(x.objectStore(STORE));
      x.oncomplete = () => resolve(q?.result);
      x.onerror = () => reject(x.error);
    });
  } finally { d.close(); }
}
export const saveRoot = (handle) => tx('readwrite', (s) => s.put(handle, KEY));
export const getRoot = () => tx('readonly', (s) => s.get(KEY)).catch(() => null);
export const clearRoot = () => tx('readwrite', (s) => s.delete(KEY));

export async function rootState() {
  const h = await getRoot();
  if (!h) return { name: null, permission: null };
  let permission = 'granted';
  try { permission = await h.queryPermission({ mode: 'read' }); } catch { /* old Chrome: assume granted */ }
  return { name: h.name, permission };
}

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export function excluded(parts) {
  return parts.slice(0, -1).some((p) => EXCLUDED_DIRS.test(p)) || EXCLUDED_FILES.test(parts.at(-1) ?? '');
}
export function splitPath(path) {
  const parts = String(path ?? '').split(/[\\/]+/).filter(Boolean);
  return parts.length && !parts.some((p) => p === '..' || p === '.') ? parts : null;
}

async function usable() {
  const root = await getRoot();
  if (!root) return { ok: false, code: 'files_no_folder', message: t('task.filesNoFolder') };
  let perm = 'granted';
  try { perm = await root.queryPermission({ mode: 'read' }); } catch { /* assume granted */ }
  if (perm !== 'granted') return { ok: false, code: 'files_need_access', message: t('task.filesNeedAccess', { name: root.name }) };
  return { ok: true, root };
}

// Looks for files whose name contains every word of the query (accents and case ignored).
export async function searchFiles(query) {
  const u = await usable();
  if (!u.ok) return u;
  const words = norm(query).split(/\s+/).filter(Boolean);
  const files = [];
  let visits = 0;
  let truncated = false;
  const queue = [{ h: u.root, path: [], depth: 0 }];
  try {
    while (queue.length && files.length < RESULTS_MAX) {
      const { h, path, depth } = queue.shift();
      for await (const [name, child] of h.entries()) {
        if (++visits > VISIT_MAX) { truncated = true; break; }
        const parts = [...path, name];
        if (child.kind === 'directory') {
          if (!EXCLUDED_DIRS.test(name) && depth < DEPTH_MAX) queue.push({ h: child, path: parts, depth: depth + 1 });
        } else if (!excluded(parts) && words.every((w) => norm(name).includes(w))) {
          const f = await child.getFile();
          files.push({ path: parts.join('/'), size: f.size, modified: f.lastModified });
          if (files.length >= RESULTS_MAX) { truncated = true; break; }
        }
      }
      if (visits > VISIT_MAX) break;
    }
  } catch (e) {
    return { ok: false, code: 'files_need_access', message: t('task.filesNeedAccess', { name: u.root.name }), detail: String(e?.name ?? e) };
  }
  return { ok: true, root: u.root.name, files, truncated };
}

// The file at a path relative to the folder, checked (no "..", no excluded name, size).
export async function readFile(path) {
  const parts = splitPath(path);
  if (!parts) return { ok: false, code: 'files_bad_path', message: t('task.filesBadPath', { path: String(path).slice(0, 200) }) };
  if (excluded(parts)) return { ok: false, code: 'files_excluded', message: t('task.filesExcluded', { path: parts.join('/') }) };
  const u = await usable();
  if (!u.ok) return u;
  try {
    let dir = u.root;
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
    const file = await (await dir.getFileHandle(parts.at(-1))).getFile();
    if (file.size > MAX_BYTES) return { ok: false, code: 'files_too_big', message: t('task.filesTooBig', { path: parts.join('/'), size: sizeText(file.size) }) };
    return { ok: true, file, path: parts.join('/') };
  } catch {
    return { ok: false, code: 'files_missing', message: t('task.filesMissing', { path: parts.join('/'), root: u.root.name }) };
  }
}

export function sizeText(n) {
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${Math.round(n / 102.4) / 10} Ko`;
  return `${Math.round(n / (1024 * 102.4)) / 10} Mo`;
}
