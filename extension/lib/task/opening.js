// The first message of a task, built in one place (Dec 21 2026): the task builds it at submit,
// and the answer prepared in advance (lib/anticipate-run.js) builds the very same one while you
// type, so a prepared turn 1 can be kept only when both are identical.

import { loadThread } from './thread.js';
import { format, formatCompact } from '../observation.js';
import { systemPrompt, firstMessage, neutralize, notesBlock } from '../prompt.js';
import { partsFor, giveParts } from '../prompt-parts.js';
import { getNotes } from '../notes.js';
import { getSkills, chooseSkills, giveSkills, discussionSkills, hostOf } from '../skills.js';
import { t } from '../i18n.js';

// The page reading joined to the first message, from a read result and its observation.
export function firstObservation(result, lo, continuous) {
  if (!result?.ok || result.inchange || !lo) return null;
  const as = continuous ? formatCompact : format;
  const same = lo.obs ? { same: as(lo.obs, { heights: false }), screenH: lo.obs.viewport.h, obs: lo.obs } : {};
  return continuous && lo.obs
    ? { message: `${result.message} ${t('task.captureFirstRead')}`, payload: formatCompact(lo.obs), ...same }
    : { message: result.message, payload: lo.payload, ...same };
}

export async function buildOpening({ conv, request, mode, target, observation, before = null, routine = null, ultra = false, openMic = false }) {
  // Ongoing conversation: the earlier requests (up to "Nouvelle discussion") are sent again as
  // is, at the start: the brain keeps what it saw and did, and this prefix is read from cache.
  const prior = await loadThread(conv);
  const intro = prior.messages.length
    ? `${t('task.threadContinue')}${prior.lastOutcome ? `\n${t('task.previousOutcome', { outcome: neutralize(prior.lastOutcome) })}` : ''}\n`
    : '';
  // This tab was opened from another one that has its own chat: the brain is told so, and asks for
  // the summary only when the request refers to it.
  const link = before ? `\n${t('prompt.beforeOffer', { count: before.items.length })}` : '';
  const opening = { role: 'user', parts: [{ text: intro + firstMessage({ request, mode, target, observation, routine, openMic }) + link }] };
  const convo = [...prior.messages, giveParts(opening, prior.messages, partsFor({ mode, obs: observation?.obs }))];
  const skills = await getSkills();
  const choice = chooseSkills({ skills, host: hostOf(target?.origin), request, active: discussionSkills(prior.messages) });
  const used = giveSkills(opening, prior.messages, { skills, ...choice });
  const system = systemPrompt(undefined, { ultra }) + notesBlock(await getNotes()); // fixed for the whole task (cache); lot 6: your notes
  return { convo, system, priorRequests: prior.requests ?? [], skills: { used, off: choice.off } };
}

// What tells whether the page is still the one an answer was prepared for: a short fingerprint
// (FNV-1a) of what the brain reads of it, and the height of its screen, compared apart
// (lib/anticipate.js). Dec 22 2026, two reasons why an answer already paid was thrown away: the
// reading's message holds its duration (8 ms, then 9), and Chrome's debugging bar, shown at every
// Drive task, makes the page 56 px shorter.
export function readKeyOf(observation) {
  const s = observation ? String(observation.same ?? observation.payload) : '';
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return { readKey: `${s.length}:${h.toString(16)}`, screenH: observation?.screenH ?? 0 };
}
