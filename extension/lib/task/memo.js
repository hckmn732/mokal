// Lot 6: the brain proposes a note (remember "…"); the panel asks you; it is kept only on
// your click (lib/notes.js). A proposal outlives the task until you answer it.
import { state, dispatch } from './core.js';
import { addNote, getNotes, looksSecret, cleanNote } from '../notes.js';
import { t } from '../i18n.js';

export async function doRemember(r, cmd) {
  const text = cleanNote(cmd.text);
  if (looksSecret(text)) return { ok: false, code: 'note_secret', message: t('task.noteSecret') };
  if ((await getNotes()).some((n) => n.text.toLowerCase() === text.toLowerCase())) return { ok: true, sansEffet: true, message: t('task.noteKnown') };
  dispatch({ type: 'memo.propose', memo: { id: crypto.randomUUID(), text, at: Date.now() } });
  return { ok: true, message: t('task.noteProposed', { text }) };
}

export async function answerMemo(id, keep) {
  const memo = state.memo;
  if (!memo || memo.id !== id) return { ok: false, code: 'memo_gone', message: t('task.memoGone') };
  dispatch({ type: 'memo.clear', id });
  if (!keep) return { ok: true, message: t('task.noteDeclined') };
  const res = await addNote(memo.text);
  return res.ok ? { ok: true, message: t('task.noteKept') } : res;
}
