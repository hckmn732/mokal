// Security judge inside a task (lot 8). lib/judge.js decides what is asked and how the
// answer is read; this file holds the task's side: is the judge on, which service, the
// memory of what was already judged, the consent, the log line, and observation mode.
//
// Off (the default): nothing is called, nothing leaves. "Observation" (For developers):
// the judge answers and the log notes it, nothing else changes. On: its "confirmer" turns
// into a held confirmation, and with the option ticked, its "refuser consigne_page" refuses.
import { needsJudge, buildQuestion, pickJudge, judgeSettings, merge, onSilence, ask } from '../judge.js';
import { modelTurn } from '../models/providers.js';
import { keySlots } from '../keys.js';
import { brainSlot, slotLabel } from '../services.js';
import { recipient, hasConsent, getSettings } from '../settings.js';
import { getLang } from '../i18n.js';
import { state } from './core.js';

// The judge's state for this task, created on first use.
function memo(r) {
  r.judge ??= { judged: new Set(), calls: 0, sites: new Set([r.startOrigin ?? r.target?.origin].filter(Boolean)) };
  return r.judge;
}

// Is the judge active, and in which way? 'off' | 'observe' | 'on'.
export function judgeMode(s) {
  if (!s?.judge?.on && !s?.judge?.observe) return 'off';
  return s.judge.on ? 'on' : 'observe';
}

// Which service would judge now, and can it be called (key, model, consent)?
// Returns { pick, cfg } or { error } — used by the Settings too.
export async function judgeService(s) {
  const pick = pickJudge(s, await keySlots(), brainSlot(s));
  if (!pick) return { error: 'judge_no_service' };
  if (!pick.model) return { error: 'judge_no_model', pick };
  const cfg = judgeSettings(s, pick);
  if (!cfg) return { error: 'judge_no_service', pick };
  // The judge's own service key is its consent (Dec 21 2026).
  if (!(await hasConsent({ ...recipient(cfg), slot: pick.slot }))) return { error: 'consent_required', pick, recipient: recipient(cfg) };
  return { pick, cfg, label: slotLabel(s, pick.slot) };
}

// After the rules (gate.js classify) said what they said: maybe ask the judge, and return
// the verdict to apply. v: the rules' verdict; act: { verb, line, key, destOrigin, element }.
export async function judged(r, v, act) {
  // The current settings, not the task's snapshot: unticked during a task, the judge stops at
  // the next action (decision 10).
  const s = await getSettings();
  const mode = judgeMode(s);
  if (mode === 'off') return v;
  const m = memo(r);
  const siteNow = r.target?.origin ?? '';
  const start = r.startOrigin ?? siteNow;
  const need = needsJudge({
    mode: state.task?.mode, decision: v.decision, verb: act.verb, key: act.key, line: act.line,
    destOrigin: act.destOrigin ?? null, siteNow, taskOrigin: start,
    suspect: !!r.suspect, attached: !!r.attach?.parts?.length, judged: m.judged,
  });
  if (!need.need) return v;
  m.judged.add(need.memo);
  const svc = await judgeService(s);
  if (svc.error) {
    r.judgeNote = { verdict: null, error: svc.error, why: need.why, observe: mode === 'observe' };
    return mode === 'on' ? onSilence(v, { suspect: !!r.suspect }) : v;
  }
  const requests = [...(r.priorRequests ?? []), state.task?.request ?? ''].filter(Boolean);
  if (act.destOrigin) m.sites.add(act.destOrigin);
  const question = buildQuestion({
    requests, line: act.line, element: act.element, attached: !!r.attach?.parts?.length,
    sites: { start, now: siteNow, dest: act.destOrigin ?? null, visited: [...m.sites] },
  }, getLang() === 'en' ? 'en' : 'fr');
  m.calls += 1;
  const res = await ask(modelTurn, svc.cfg, question, { signal: r.controller?.signal });
  const note = { service: svc.label, model: svc.pick.model, independent: svc.pick.independent, why: need.why, ms: res.ms,
    verdict: res.answer?.verdict ?? null, code: res.answer?.code ?? null, raison: res.answer?.raison ?? null, error: res.error, observe: mode === 'observe' };
  r.judgeNote = note;
  if (mode === 'observe') return v;
  if (!res.answer) return onSilence(v, { suspect: !!r.suspect });
  return merge(v, res.answer, { canRefuse: !!s.judge?.refuse });
}
