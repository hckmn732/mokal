// The first message of a task, built in one place (Dec 21 2026): the task builds it at submit,
// and the answer prepared in advance (lib/anticipate-run.js) builds the very same one while you
// type, so a prepared turn 1 can be kept only when both are identical.

import { loadThread } from './thread.js';
import { formatCompact } from '../observation.js';
import { systemPrompt, firstMessage, neutralize, notesBlock } from '../prompt.js';
import { getNotes } from '../notes.js';
import { t } from '../i18n.js';

// The page reading joined to the first message, from a read result and its observation.
export function firstObservation(result, lo, continuous) {
  if (!result?.ok || result.inchange || !lo) return null;
  return continuous && lo.obs
    ? { message: `${result.message} ${t('task.captureFirstRead')}`, payload: formatCompact(lo.obs) }
    : { message: result.message, payload: lo.payload };
}

export async function buildOpening({ conv, request, mode, target, observation, routine = null }) {
  // Ongoing conversation: the earlier requests (up to "Nouvelle discussion") are sent again as
  // is, at the start: the brain keeps what it saw and did, and this prefix is read from cache.
  const prior = await loadThread(conv);
  const intro = prior.messages.length
    ? `${t('task.threadContinue')}${prior.lastOutcome ? `\n${t('task.previousOutcome', { outcome: neutralize(prior.lastOutcome) })}` : ''}\n`
    : '';
  const convo = [...prior.messages, { role: 'user', parts: [{ text: intro + firstMessage({ request, mode, target, observation, routine }) }] }];
  const system = systemPrompt() + notesBlock(await getNotes()); // fixed for the whole task (cache); lot 6: your notes
  return { convo, system, priorRequests: prior.requests ?? [] };
}

// A short fingerprint of what the brain will read of the page (FNV-1a).
export function readKeyOf(observation) {
  const s = observation ? `${observation.message}\n${observation.payload}` : '';
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `${s.length}:${h.toString(16)}`;
}
