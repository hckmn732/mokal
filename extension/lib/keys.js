// Provider keys (decision 3, revised on 16 December 2026: "paste the key only
// once").
//
// - In use, the key lives in chrome.storage.session (in memory). It survives the
//   worker's death.
// - By default, it is also "remembered" on this computer, encrypted (AES-GCM
//   256) with a non-extractable device key, created by WebCrypto and stored in
//   the extension's IndexedDB: the browser never lets it be read back in clear.
//   The API key is therefore never written in clear, is not synced, and comes
//   back by itself when Chrome starts. What this does not protect against: malware
//   acting inside your open session (same level as Chrome's saved passwords).
//   "Forget the key" erases everything; so does uninstalling.
// - Without "remember", it lives only in memory and disappears when Chrome closes.
// - Both stores are readable only by the extension (TRUSTED_CONTEXTS, set in
//   sw.js): never by a content script.
// - A key leaves the worker only in the header of the request to the provider.
//   It is never sent back to the panel, never written in clear to disk, never put
//   in a URL, never in a message.

import { t } from './i18n.js';

const SESSION_KEY = 'secrets';
const KEPT_KEY = 'kept';

const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function checkKey(key) {
  const k = String(key ?? '').trim();
  if (!k) return { ok: false, code: 'key_empty', message: t('worker.keyEmpty') };
  if (k.length > 500 || /\s/.test(k)) return { ok: false, code: 'key_invalid', message: t('worker.keyInvalid') };
  return { ok: true, key: k };
}

const getSecrets = async () => (await chrome.storage.session.get(SESSION_KEY))[SESSION_KEY] ?? {};
const getKept = async () => (await chrome.storage.local.get(KEPT_KEY))[KEPT_KEY] ?? {};

// --- device key (non-extractable, in IndexedDB) ---------------------------
const idb = (mode, fn) => new Promise((resolve, reject) => {
  const open = indexedDB.open('mokal-keys', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('k');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction('k', mode);
    const req = fn(tx.objectStore('k'));
    tx.oncomplete = () => { open.result.close(); resolve(req?.result); };
    tx.onerror = () => { open.result.close(); reject(tx.error); };
  };
});
let deviceKey = null;

// Review I4: the key ring is read then written in several steps; two operations at once
// (startup restore and a save, two quick saves) could undo each other. One at a time.
let queue = Promise.resolve();
function serial(fn) {
  const p = queue.then(fn, fn);
  queue = p.catch(() => {});
  return p;
}

// Review I2: after "erase everything", the device key and the known keys held in memory
// belong to a database that no longer exists. A key saved right after must use a new one.
export function reset() {
  deviceKey = null;
  known = [];
  restoring = null;
}

async function getDeviceKey(create) {
  if (deviceKey) return deviceKey;
  let k = await idb('readonly', (s) => s.get('device'));
  if (!k && create) {
    k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await idb('readwrite', (s) => s.put(k, 'device'));
  }
  deviceKey = k ?? null;
  return deviceKey;
}

// Encrypts with a given key (pure; tested on its own).
export async function sealWith(key, plaintext) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext));
  return { v: 1, alg: 'AES-GCM-appareil', iv: b64(iv), ct: b64(ct) };
}
export async function unsealWith(key, box) {
  try {
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct)));
  } catch {
    return null;
  }
}

// Puts remembered keys back in memory (Chrome startup). A key that can no longer
// be decrypted (device key lost) is erased: the state stays truthful.
let restoring = null;
export function restoreKept() {
  restoring ??= serial(async () => {
    const kept = await getKept();
    const providers = Object.keys(kept);
    if (!providers.length) return;
    const secrets = await getSecrets();
    const missing = providers.filter((p) => !secrets[p]);
    if (!missing.length) return;
    const dk = await getDeviceKey(false);
    let lost = false;
    for (const p of missing) {
      const k = dk ? await unsealWith(dk, kept[p]) : null;
      if (k !== null) secrets[p] = k; else { delete kept[p]; lost = true; }
    }
    await chrome.storage.session.set({ [SESSION_KEY]: secrets });
    if (lost) await chrome.storage.local.set({ [KEPT_KEY]: kept });
    await refreshKnown();
  }).finally(() => { restoring = null; });
  return restoring;
}

// For the worker only (header of the request to the provider).
export async function getKey(provider) {
  const k = (await getSecrets())[provider];
  if (k) return k;
  if ((await getKept())[provider]) { await restoreKept(); return (await getSecrets())[provider] ?? null; }
  return null;
}

// All keys in memory: for the secrets filter (redact.js).
let known = [];
export const knownSecrets = () => known;
async function refreshKnown() {
  known = Object.values(await getSecrets()).filter(Boolean);
}
refreshKnown().catch(() => {});
if (typeof indexedDB !== 'undefined') restoreKept().catch(() => {});

// Displayable state of a key: never its value.
//   absente · memoire (until Chrome closes) · retenue (encrypted on this computer)
export async function keyState(provider) {
  const [secrets, kept] = await Promise.all([getSecrets(), getKept()]);
  if (kept[provider]) return 'retenue';
  return secrets[provider] ? 'memoire' : 'absente';
}

// The slots that have a key (lot 2: one per service), never their value.
export async function keySlots() {
  const [secrets, kept] = await Promise.all([getSecrets(), getKept()]);
  return [...new Set([...Object.keys(kept), ...Object.keys(secrets).filter((k) => secrets[k])])].sort();
}

export const saveKey = (provider, rawKey, opts) => serial(() => saveKeyNow(provider, rawKey, opts));
async function saveKeyNow(provider, rawKey, { keep = true } = {}) {
  const c = checkKey(rawKey);
  if (!c.ok) return c;
  const secrets = await getSecrets();
  const kept = await getKept();
  delete kept[provider];
  if (keep) {
    try {
      kept[provider] = await sealWith(await getDeviceKey(true), c.key);
    } catch {
      return { ok: false, code: 'hold_failed', message: t('worker.keyHoldFailed') };
    }
  } // otherwise: nothing on disk
  secrets[provider] = c.key;
  await chrome.storage.session.set({ [SESSION_KEY]: secrets });
  await chrome.storage.local.set({ [KEPT_KEY]: kept });
  await refreshKnown();
  return { ok: true, etat: await keyState(provider) };
}

export const forgetKey = (provider) => serial(() => forgetKeyNow(provider));
async function forgetKeyNow(provider) {
  const secrets = await getSecrets();
  const kept = await getKept();
  delete secrets[provider];
  delete kept[provider];
  await chrome.storage.session.set({ [SESSION_KEY]: secrets });
  await chrome.storage.local.set({ [KEPT_KEY]: kept });
  await refreshKnown();
  return { ok: true, etat: 'absente' };
}
