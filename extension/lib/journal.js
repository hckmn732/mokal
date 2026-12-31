// "Copy the log": a task's account as text, passed through the secrets
// filter. Pure, tested on its own. The current task has its full messages; an
// older task kept only its lines and durations in the history.

import { STATUS_LABELS, modeLabel, CLOCKS, CLOCK_LABELS, usageLine, tokens } from './state.js';
import { estimateCost, PRICES_DATE } from './prices.js';
import { redactJournal } from './redact.js';
import { sumUsage } from './chats.js';
import { t } from './i18n.js';

const ms = (x) => (x == null ? '—' : `${Math.round(x)} ms`);
// The delay before the brain's first line: in seconds past one second ("4,9 s").
const kb = (n) => (n / 1000).toFixed(n < 100000 ? 1 : 0).replace('.', t('task.decimalSep'));
export const delayLabel = (x) => (x == null ? '—' : x < 1000 ? ms(x) : `${(x / 1000).toFixed(1).replace('.', t('task.decimalSep'))} s`);

export function clocksLine(clocks) {
  if (!clocks) return '';
  return CLOCKS.map((c) => `${CLOCK_LABELS[c]} ${c === 'verifier' && !clocks[c] ? '—' : ms(clocks[c])}`).join(' · ');
}

// Where the input went, heaviest first: "anciennes demandes 180 000 (96 %) · consignes 4 400 (2 %)".
// What the turns do not explain (questions asked while listening) is named apart.
const MIX_LABELS = { old: 'worker.mixOld', rules: 'worker.mixRules', skills: 'worker.mixSkills', page: 'worker.mixPage', work: 'worker.mixWork', images: 'worker.mixImages', files: 'worker.mixFiles', other: 'worker.mixOther' };
export function mixLine(u) {
  const total = (u?.entree ?? 0) + (u?.cacheLu ?? 0) + (u?.cacheEcrit ?? 0);
  if (!u?.mix || !total) return '';
  const other = total - Object.values(u.mix).reduce((a, b) => a + b, 0);
  return Object.entries({ ...u.mix, other: other > total / 100 ? other : 0 })
    .filter(([, n]) => n >= 1).sort((a, b) => b[1] - a[1])
    .map(([k, n]) => {
      const pct = Math.round((n / total) * 100);
      return t('worker.mixPart', { what: t(MIX_LABELS[k]), n: tokens(n), pct: pct < 1 ? '< 1' : pct });
    }).join(' · ');
}

const SKILL_WHY = { named: 'worker.skillNamed', words: 'worker.skillWords', site: 'worker.skillSite', group: 'worker.skillGroup', asked: 'worker.skillAsked', kept: 'worker.skillKept', off: 'worker.skillOff' };
export const skillLabel = (s) => (s.group ? `${s.group} › ${s.name}` : s.name);

// A whole chat: its totals, then the log of each request (Dec 22 2026).
export function buildChatJournal(tasks, secrets = []) {
  const out = [t('worker.chatJournalTitle', { count: tasks.length })];
  const u = sumUsage(tasks);
  if (u.tours) out.push(t('worker.journalModel', { usage: usageLine(u) }));
  const mix = mixLine(u.known);
  if (mix) out.push(t(u.known.requests < tasks.length ? 'worker.journalMixSome' : 'worker.journalMix', { mix, known: u.known.requests, count: tasks.length }));
  const costs = tasks.map((x) => estimateCost(x.usage, x.brain?.model)).filter((c) => c != null);
  if (costs.length) out.push(t('worker.journalCost', { usd: costs.reduce((a, b) => a + b, 0).toFixed(3), date: PRICES_DATE }));
  tasks.forEach((x, i) => out.push('', `──── ${i + 1}/${tasks.length} ────`, buildJournal(x, secrets)));
  return out.join('\n');
}

export function buildJournal(task, secrets = []) {
  const out = [];
  out.push(t('worker.journalTitle', { id: task.id }));
  out.push(t('worker.journalRequest', { request: task.request }));
  out.push(t('worker.journalMode', { mode: modeLabel(task.mode), status: STATUS_LABELS[task.status] ?? task.status }));
  if (task.brain) out.push(t('worker.journalBrain', { brain: `${task.brain.label}${task.brain.model ? ` · ${task.brain.model}` : ''}${task.brain.origin ? ` · ${task.brain.origin}` : ''}` }));
  if (task.startedAt) out.push(t('worker.journalStart', { at: new Date(task.startedAt).toISOString() }));
  const dur = task.durationMs ?? (task.endedAt ? task.endedAt - task.startedAt : null);
  out.push(t('worker.journalDuration', { duration: ms(dur) }));
  if (task.clocks) out.push(t('worker.journalClocks', { clocks: clocksLine(task.clocks) }));
  if (task.usage?.tours) out.push(t('worker.journalModel', { usage: usageLine(task.usage) }));
  const mix = mixLine(task.usage);
  if (mix) out.push(t('worker.journalMix', { mix }));
  const usd = estimateCost(task.usage, task.brain?.model);
  if (usd != null) out.push(t('worker.journalCost', { usd: usd.toFixed(3), date: PRICES_DATE }));
  // Phase 25: every image sent to the brain (actual size, kind, preparation time).
  if (task.images?.length) {
    const KIND = { full: t('worker.imgFull'), zone: t('worker.imgZone'), same: t('worker.imgSame'), zoom: t('worker.imgZoom'), film: t('worker.imgFilm') };
    const sent = task.images.filter((i) => i.kind !== 'same');
    const taille = task.images.find((i) => i.taille)?.taille;
    const nSent = task.imagesSent ?? sent.length;
    const tok = task.imagesTokens ?? sent.reduce((a, i) => a + i.tokens, 0);
    const hidden = (task.imagesAll ?? task.images.length) - task.images.length;
    out.push(t('worker.journalImages', { n: nSent, tokens: tok, size: taille ? t('worker.journalImgSize', { size: t({ ultra: 'worker.journalSizeUltra', econome: 'worker.journalSizeEconome' }[taille] ?? 'worker.journalSizeStandard') }) : '', older: hidden > 0 ? t('worker.journalImgOlder', { n: hidden }) : '' }));
    for (const i of task.images) out.push(`  ${i.kind === 'same' ? '—' : `${i.w}×${i.h}`} ${KIND[i.kind] ?? i.kind}${i.kind === 'zone' ? t('worker.journalImgPage', { page: i.page }) : ''}${i.prepMs != null ? t('worker.journalImgPrepared', { ms: i.prepMs }) : ''}${i.ms != null ? t('worker.journalImgTaken', { ms: i.ms }) : ''}${i.via && i.via !== 'tabCapture' ? ` · ${i.via}` : ''}${i.repli ? t('worker.journalImgFallback', { fallback: i.repli }) : ''}`);
  }
  if (task.skills?.length) out.push(t('worker.journalSkills', { list: task.skills.map((s) => `${skillLabel(s)} (${t(SKILL_WHY[s.why] ?? 'worker.skillWords')})`).join(' · ') }));
  if (task.anticipated) {
    const bits = [];
    if (task.anticipated.read) bits.push(t('worker.journalAnticipRead'));
    if (task.anticipated.think) bits.push(t(task.anticipated.think === 'used' ? 'worker.journalAnticipUsed' : 'worker.journalAnticipDropped', { tokens: task.anticipated.droppedTokens ?? 0 }));
    if (bits.length) out.push(t('worker.journalAnticip', { what: bits.join(' · ') }));
  }
  if (task.waits && Object.keys(task.waits).length) {
    const ws = Object.entries(task.waits).sort((a, b) => b[1].ms - a[1].ms);
    out.push(t('worker.journalWaits', { waits: ws.map(([k, v]) => `${k} ${v.ms >= 1000 ? `${(v.ms / 1000).toFixed(1)} s` : `${v.ms} ms`} (${v.n}×)`).join(' · ') }));
  }
  out.push(t('worker.journalSteps'));
  for (const st of task.steps ?? []) {
    if (st.kind === 'turn') {
      const info = [];
      if (st.firstMs != null) info.push(t('worker.journalFirstLine', { delay: delayLabel(st.firstMs) }));
      if (st.sortie) info.push(t('worker.journalTurnOut', { n: st.sortie }));
      if (st.net) info.push(t('worker.journalTurnSent', { kb: kb(st.net.bytes), what: t(st.net.onlyNew ? 'worker.journalSentNew' : st.net.again ? 'worker.journalSentAgain' : 'worker.journalSentAll'), delay: delayLabel(st.net.ms) }));
      out.push(`${t('worker.journalTurn', { n: st.n })}${info.length ? ` ${info.join(' · ')}` : ''}`);
      if (st.raw) {
        out.push(t('worker.journalRaw'));
        for (const l of String(st.raw).split('\n')) out.push(`    | ${l}`);
      }
    }
    else if (st.kind === 'mode') out.push(t('worker.journalModeChanged', { mode: modeLabel(st.mode) }));
    else {
      const d = st.ms ?? (st.endedAt ? st.endedAt - st.startedAt : null);
      const okv = st.ok ?? st.result?.ok;
      const mark = okv === true ? 'ok' : okv === false ? 'ko' : '…';
      const msg = st.result?.message ? ` → ${st.result.message}` : '';
      out.push(`  [${mark}] ${st.line}${msg} (${ms(d)})`);
      const j = st.result?.juge;
      if (j) out.push(t('worker.journalJudge', { who: j.service ? `${j.service}${j.model ? ` · ${j.model}` : ''}` : '—', verdict: j.verdict ?? (j.error ?? '—'), code: j.code ?? '—', reason: j.raison ?? '', ms: j.ms ?? 0, mode: j.observe ? t('worker.judgeObserve') : '' }));
    }
  }
  for (const n of task.notes ?? []) out.push(t('worker.journalNote', { message: n.message }));
  if (task.outcome) out.push(t('worker.journalEnd', { message: task.outcome.message, code: task.outcome.code }));
  return redactJournal(out.join('\n'), secrets);
}
