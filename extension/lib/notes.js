// Lot 6 (Q19): short notes about you, kept on this computer and sent to the brain at the
// start of each task (lib/prompt.js). The brain may propose one (remember "…"); it is kept
// only after your click in the panel. Never a secret: a note that looks like a password,
// a card, a key or a code is refused. Settings › My data shows, edits and erases them.
import { maskForDisk } from './redact.js';
import { t } from './i18n.js';

const KEY = 'notes';
export const NOTE_MAX = 200; // characters per note
const NOTES_MAX = 50; // the oldest go beyond this
const SECRET_WORDS = /(mot de passe|password|passwd|\bmdp\b|\bpin\b|\bcvv\b|\bcvc\b|cryptogramme|\biban\b|code secret|one-time|\botp\b|identifiant)/i;

export const cleanNote = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX);
export function looksSecret(text) {
  const s = String(text ?? '');
  return SECRET_WORDS.test(s) || maskForDisk(s) !== s;
}

export async function getNotes() {
  const v = (await chrome.storage.local.get(KEY).catch(() => ({})))[KEY];
  return Array.isArray(v) ? v.filter((n) => n && typeof n.text === 'string') : [];
}
const save = (notes) => chrome.storage.local.set({ [KEY]: notes.slice(-NOTES_MAX) });

export async function addNote(text) {
  const clean = cleanNote(text);
  if (!clean) return { ok: false, code: 'note_empty', message: t('worker.noteEmpty') };
  if (looksSecret(clean)) return { ok: false, code: 'note_secret', message: t('worker.noteSecret') };
  const notes = await getNotes();
  if (notes.some((n) => n.text.toLowerCase() === clean.toLowerCase())) return { ok: true, known: true };
  await save([...notes, { id: crypto.randomUUID(), text: clean, at: Date.now() }]);
  return { ok: true };
}
export async function editNote(id, text) {
  const clean = cleanNote(text);
  if (!clean) return deleteNote(id);
  if (looksSecret(clean)) return { ok: false, code: 'note_secret', message: t('worker.noteSecret') };
  const notes = await getNotes();
  await save(notes.map((n) => (n.id === id ? { ...n, text: clean, at: Date.now() } : n)));
  return { ok: true };
}
export async function deleteNote(id) {
  await save((await getNotes()).filter((n) => n.id !== id));
  return { ok: true };
}
export async function clearNotes() {
  await chrome.storage.local.remove(KEY);
  return { ok: true };
}
