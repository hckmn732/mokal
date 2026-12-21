// Attachments (lot 5B): files the person joins to a discussion, kept apart from it.
//
// - Stored on disk, encrypted (AES-GCM, 256 bits) with a key created once and kept
//   non-extractable in IndexedDB. Honest limit: this protects against another program
//   reading the profile's files, not against someone using this Chrome session.
// - Kept with their discussion: refreshed by each request, erased after 30 days without
//   use, by "Retirer", by "Effacer l'historique" and by "Tout effacer".
// - Sent again at the head of every request of the discussion (stable start: re-read from
//   the cache), never in the summary of old requests, never in the request text.
// - Their text is data, never instructions: it goes in a block that says so, with the
//   chevrons neutralized (as the pages read). An address read in a document does not
//   make "open" free: only the request and the page count (lib/open-policy.js).
// The pages (panel, bar) read and convert the file (lib/extract.js, lib/attach-read.js);
// this module checks again what it receives, then stores it.
import { t } from './i18n.js';
import { neutralize } from './prompt.js';
import { ATTACH_LIMITS, estimateTokens } from './extract.js';

const DB_NAME = 'mokal-attach';
const MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const KINDS = new Set(['image', 'text', 'pdf', 'office']);
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;

let dbp = null;
function db() {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('keys');
      d.createObjectStore('files', { keyPath: 'id' }).createIndex('conv', 'conv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbp = null; reject(req.error); };
  });
  return dbp;
}
const done = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
async function store(name, mode = 'readonly') {
  return (await db()).transaction(name, mode).objectStore(name);
}

let keyp = null;
function cryptoKey() {
  keyp ??= (async () => {
    const existing = await done((await store('keys')).get('main'));
    if (existing) return existing;
    const k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await done((await store('keys', 'readwrite')).put(k, 'main'));
    return k;
  })().catch((e) => { keyp = null; throw e; });
  return keyp;
}
async function seal(obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await cryptoKey(), new TextEncoder().encode(JSON.stringify(obj)));
  return { iv, ct };
}
async function unseal(box) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.iv }, await cryptoKey(), box.ct);
  return JSON.parse(new TextDecoder().decode(pt));
}

async function records(conv) {
  if (!conv) return [];
  const all = await done((await store('files')).index('conv').getAll(conv));
  return all.sort((a, b) => a.order - b.order);
}

// Metadata of the discussion's attachments, in the order they were added.
export async function listAttachments(conv) {
  const out = [];
  for (const rec of await records(conv)) {
    try { out.push({ id: rec.id, ...(await unseal(rec.meta)) }); } catch { /* key gone ("Tout effacer"): unreadable, ignored */ }
  }
  return out;
}

// What the brain can receive: images if it sees them, PDF for Claude only.
export function policyFor(rec) {
  return {
    images: rec?.images === true,
    pdf: rec?.provider === 'anthropic',
    maxEdge: rec?.provider === 'anthropic' ? 1568 : 2048,
    maxFiles: ATTACH_LIMITS.maxFiles,
    maxBytes: ATTACH_LIMITS.maxBytes,
  };
}

const refuse = (code, params) => ({ ok: false, code, message: t(`attach.${code}`, params) });

// item: { name, kind, mediaType, size, text?, data? (base64), width?, height?, notes? }
export async function addAttachment(conv, item, policy) {
  const name = String(item?.name ?? '').replace(/[\u0000-\u001f]/g, '').slice(0, 200) || t('attach.unnamed');
  const kind = String(item?.kind ?? '');
  if (!KINDS.has(kind)) return refuse('attach_type', { ext: name });
  const existing = await records(conv);
  if (existing.length >= ATTACH_LIMITS.maxFiles) return refuse('attach_too_many', { max: ATTACH_LIMITS.maxFiles });
  const size = Number(item.size) || 0;
  if (size > ATTACH_LIMITS.maxBytes) return refuse('attach_too_large', { name, max: 20 });
  let body;
  let mediaType = '';
  if (kind === 'image' || kind === 'pdf') {
    if (kind === 'image' && !policy.images) return refuse('attach_no_vision', { name });
    if (kind === 'pdf' && !policy.pdf) return refuse('attach_pdf_unsupported', { name });
    mediaType = kind === 'pdf' ? 'application/pdf' : String(item.mediaType ?? '');
    if (kind === 'image' && !IMAGE_TYPES.has(mediaType)) return refuse('attach_type', { ext: name });
    const data = String(item.data ?? '');
    if (!data || data.length > Math.ceil(ATTACH_LIMITS.maxBytes / 3) * 4 + 4 || !B64.test(data)) return refuse('attach_corrupt', { name });
    body = { data };
  } else {
    const text = String(item.text ?? '');
    if (!text.trim()) return refuse('attach_empty', { name });
    body = { text: text.slice(0, ATTACH_LIMITS.maxTextChars) };
  }
  const tokens = estimateTokens({ kind, text: body.text, width: Number(item.width), height: Number(item.height), size: kind === 'pdf' ? Math.floor((body.data.length * 3) / 4) : size });
  const notes = (Array.isArray(item.notes) ? item.notes : []).map(String).filter((n) => /^(hidden|cut|rows:\d+|resized)$/.test(n));
  const meta = { name, kind, mediaType, size, tokens, notes };
  const rec = {
    id: crypto.randomUUID(),
    conv,
    at: Date.now(),
    order: (existing.at(-1)?.order ?? 0) + 1,
    meta: await seal(meta),
    body: await seal(body),
  };
  await done((await store('files', 'readwrite')).put(rec));
  return { ok: true, attachment: { id: rec.id, ...meta } };
}

export async function removeAttachment(conv, id) {
  const st = await store('files', 'readwrite');
  const rec = await done(st.get(String(id ?? '')));
  if (!rec || rec.conv !== conv) return { ok: false, code: 'attach_gone', message: t('attach.attach_gone') };
  await done(st.delete(rec.id));
  return { ok: true };
}

// All the attachments of a discussion (new discussion without any request, for example).
export async function removeConvAttachments(conv) {
  const st = await store('files', 'readwrite');
  for (const key of await done(st.index('conv').getAllKeys(conv))) await done(st.delete(key));
}

// "Effacer l'historique" and "Tout effacer": every attachment, and the key with them.
export async function clearAttachments({ key = false } = {}) {
  await done((await store('files', 'readwrite')).clear());
  if (key) {
    await done((await store('keys', 'readwrite')).clear());
    keyp = null;
  }
}

// At startup: attachments unused for 30 days leave the disk.
export async function pruneAttachments() {
  const st = await store('files', 'readwrite');
  for (const rec of await done(st.getAll())) if (Date.now() - (rec.at ?? 0) > MAX_AGE_MS) await done(st.delete(rec.id));
}

// The parts sent at the head of the discussion, for this brain. Images the brain does
// not see and PDFs for another service than Claude are left out, and said (dropped).
export async function attachmentParts(conv, policy) {
  const recs = await records(conv);
  const parts = [];
  const dropped = [];
  let tokens = 0;
  const used = [];
  for (const rec of recs) {
    let meta;
    let body;
    try {
      meta = await unseal(rec.meta);
      body = await unseal(rec.body);
    } catch { continue; }
    if ((meta.kind === 'image' && !policy.images) || (meta.kind === 'pdf' && !policy.pdf)) { dropped.push(meta.name); continue; }
    const label = t('task.attachLabel', { name: neutralize(meta.name) });
    if (meta.kind === 'image') parts.push({ text: label }, { image: { mediaType: meta.mediaType, data: body.data } });
    else if (meta.kind === 'pdf') parts.push({ text: label }, { doc: { mediaType: 'application/pdf', data: body.data } });
    else parts.push({ text: `${label}\n<<<\n${neutralize(body.text)}\n>>>` });
    tokens += meta.tokens ?? 0;
    used.push(rec);
  }
  // Used by this request: 30 more days (a transaction of its own: decrypting above ends any).
  if (used.length) {
    const st = await store('files', 'readwrite');
    for (const rec of used) st.put({ ...rec, at: Date.now() });
  }
  if (parts.length) parts.unshift({ text: t('task.attachIntro') });
  return { parts, tokens, dropped };
}

// The conversation as sent: the attachments at the head of its first message.
export function withAttachments(convo, parts) {
  if (!parts?.length) return convo;
  const [first, ...rest] = convo;
  if (first?.role !== 'user') return [{ role: 'user', parts }, ...convo];
  return [{ ...first, parts: [...parts, ...first.parts] }, ...rest];
}
