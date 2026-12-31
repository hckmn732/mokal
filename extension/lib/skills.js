// Skills (Dec 30 2026): short texts the person adds, edits and deletes in Settings › Skills, that tell
// the brain how to do something well. Kept on this computer.
//
// Which one goes: its sites filter it, then the words of the request choose it, here, without asking
// anyone. When no word matches, the brain gets the names only and asks for one (help "name"). Each
// goes once per discussion, joined to a message, so what was already sent never changes (cache).
//
// Safety: a skill is advice. It gives no right: the gate, the guardrails and the addresses that wait
// for a confirmation do not know about skills. No site knowledge lives in the code: only in these texts.
import { LIMITS, cleanSkill, siteOf } from './skill-files.js';
import { maskForDisk } from './redact.js';
import { TOPICS, BEFORE } from './prompt-parts.js';
import { t } from './i18n.js';

const KEY = 'skills';
// { id, name, when, sites: [], text, on, parent: id of its group or null, at: version }

const plain = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export const slugOf = (name) => plain(name).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
const groupOf = (s, all) => (s.parent ? all.find((g) => g.id === s.parent) ?? null : null);
export const childrenOf = (s, all) => all.filter((c) => c.parent === s.id);
const isLive = (s, all) => s.on && (groupOf(s, all)?.on ?? true);
const onSite = (s, all, host) => {
  const sites = s.sites.length ? s.sites : groupOf(s, all)?.sites ?? [];
  return !sites.length || (!!host && sites.some((x) => host === x || host.endsWith(`.${x}`)));
};
export const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };
export const labelOf = (s, all) => { const g = groupOf(s, all); return g ? `${g.name} › ${s.name}` : s.name; };

// --- The choice -----------------------------------------------------------------------

// Words that say nothing of the subject, French and English.
const EMPTY_WORDS = new Set(('les des une aux est sont pour avec dans sur sous par plus que qui quoi quand comme mon mes ton tes son ses notre votre leur cette ces moi toi elle nous vous ils elles ' // i18n-exempt: words ignored
  + 'fais fait faire faut veux veut peux peut demande demander utilise utiliser creer cree prepare preparer ajoute ajouter page site skill chaque tout tous toute toutes tres bien '
  + 'the and for with when whenever this that these those from into your you his her its our their any all use used using user users person asks ask wants want need needs make makes create creates add please how what which have has are not').split(' '));
const wordsOf = (s) => [...new Set(plain(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !EMPTY_WORDS.has(w)).map((w) => w.replace(/(?<=..)[sx]$/, '')))];
// The same word, or two forms of it (présenter, présentation).
function sameWord(a, b) {
  if (a === b) return true;
  let n = 0;
  while (n < a.length && a[n] === b[n]) n++;
  const long = Math.max(a.length, b.length);
  return n >= 6 && long - n <= 5 && n / long >= 0.55;
}
const hits = (list, words) => list.filter((w) => words.some((x) => sameWord(w, x))).length;
// 0: no reason to choose it. A long description matches many requests by chance: it takes two words.
const LONG_WHEN = 12;
function scoreOf(skill, words) {
  const when = wordsOf(skill.when);
  const inName = hits(wordsOf(skill.name), words);
  const inWhen = hits(when, words);
  return inName || inWhen >= (when.length > LONG_WHEN ? 2 : 1) ? inName * 3 + inWhen : 0;
}

const NAMED = /(?:^|[\s(])\/([\p{L}\p{N}][\p{L}\p{N}-]*(?:\/[\p{L}\p{N}][\p{L}\p{N}-]*)?)(?=$|[\s,.;:!?)])/gu;
// "affiche" or "canva/affiche": every skill of that name.
const calledBy = (call, all) => all.filter((s) => { const g = groupOf(s, all); const own = slugOf(s.name); return call === own || (g && call === `${slugOf(g.name)}/${own}`); });
const best = (list, all, host) => list.find((s) => isLive(s, all) && onSite(s, all, host)) ?? list.find((s) => isLive(s, all)) ?? list[0];

// What can be written after "/": [{ call, when }]. Two skills of the same name are told apart by their group.
export function matchCalls(all, typed) {
  const live = all.filter((s) => isLive(s, all) && (s.text || childrenOf(s, all).length));
  const calls = live.map((s) => {
    const own = slugOf(s.name);
    const g = groupOf(s, all);
    return { call: g && live.some((x) => x !== s && slugOf(x.name) === own) ? `${slugOf(g.name)}/${own}` : own, own, when: s.when };
  });
  const q = plain(typed);
  return calls.filter((c) => c.call.startsWith(q) || c.own.startsWith(q) || (q.length > 1 && c.own.includes(q))).map(({ call, when }) => ({ call, when }));
}

const USED_MAX = 2; // skills chosen by the words, groups apart
const OFFER_MAX = 12;
// → { use: [{ skill, why }], offer: [skills], off: [names called but switched off] }
//   why: 'named' (/name), 'words' (of the request), 'site' (a group's basics), 'group' (its sub-skill
//   goes), 'kept' (the discussion already works with it: "too plain" names nothing)
//   active: what the discussion has used, the latest last (discussionSkills)
export function chooseSkills({ skills, host, request, active = [] }) {
  const all = skills;
  const use = new Map();
  const off = [];
  const take = (skill, why) => {
    const g = groupOf(skill, all);
    if (g?.text && !use.has(g.id)) use.set(g.id, { skill: g, why: 'group' });
    if (skill.text && !use.has(skill.id)) use.set(skill.id, { skill, why });
  };
  for (const [, call] of String(request ?? '').matchAll(NAMED)) {
    const s = best(calledBy(call.split('/').map(slugOf).join('/'), all), all, host);
    if (!s) continue;
    if (isLive(s, all)) take(s, 'named'); else off.push(s.name);
  }
  const words = wordsOf(request);
  const here = all.filter((s) => isLive(s, all) && onSite(s, all, host));
  // Tied to this site, without saying when: for every request there.
  for (const s of here) if (!s.parent && !s.when && s.sites.length) take(s, 'site');
  // A sub-skill called by its name is the choice within its group: the others do not join it.
  const settledGroups = new Set([...use.values()].filter((x) => x.why === 'named' && x.skill.parent).map((x) => x.skill.parent));
  const ranked = here.filter((s) => s.text && !use.has(s.id) && !settledGroups.has(s.parent)).map((skill) => ({ skill, score: scoreOf(skill, words) })).filter((x) => x.score).sort((a, b) => b.score - a.score);
  let chosen = 0;
  const rivals = new Set(); // sub-skills of one group, equally close to the request: the brain chooses
  for (const { skill, score } of ranked) {
    if (chosen >= USED_MAX || score < ranked[0].score * 0.6) break;
    const g = groupOf(skill, all);
    if (g) {
      const same = ranked.filter((x) => x.skill.parent === g.id);
      if (score < same[0].score) continue;
      if (same[1]?.score === score) {
        const tied = same.filter((x) => x.score === score).map((x) => x.skill.id);
        if (active.some((id) => tied.includes(id))) continue; // the one in use goes on, below
        rivals.add(skill);
        if (g.text && !use.has(g.id)) use.set(g.id, { skill: g, why: 'group' });
        continue;
      }
    }
    if (!childrenOf(skill, all).length) chosen++;
    take(skill, 'words');
  }
  const settled = chosen || off.length || [...use.values()].some((x) => x.why === 'named' && !childrenOf(x.skill, all).length);
  const short = String(request ?? '').trim().split(/\s+/).length < 3;
  // What the discussion works with goes on, the latest first: one sub-skill per group, and none in a
  // group where the request has just chosen another one.
  for (const id of [...active].reverse()) {
    const s = here.find((x) => x.id === id);
    if (!s?.text || use.has(id) || (s.parent && [...use.values()].some((x) => x.skill.parent === s.parent))) continue;
    if (!childrenOf(s, all).length && chosen++ >= USED_MAX) continue;
    take(s, 'kept');
  }
  const offer = rivals.size ? [...rivals] : settled || short ? [] : here.filter((s) => s.text && !use.has(s.id)).slice(0, OFFER_MAX);
  return { use: [...use.values()], offer, off };
}

// The skill the brain asks for: help "name". Names it can be given: see offerName.
export function askedSkill(name, skills, host) {
  const call = String(name).split(/[›/]/).map(slugOf).join('/');
  const s = best(calledBy(call, skills), skills, host) ?? best(calledBy(call.replace(/^skill-/, ''), skills), skills, host);
  return s && isLive(s, skills) && s.text ? s : null;
}
// A skill named like a topic of help (draw, video…) is called "skill draw".
const offerName = (s) => ([...TOPICS, BEFORE].includes(s.name.toLowerCase()) ? `skill ${s.name}` : s.name);

// --- What goes into a message ----------------------------------------------------------

// What the discussion already holds. When an old request is summarized, its message goes, and the
// skills it carried with it: they are sent again if needed.
function heldBy(convo) {
  const held = new Map(); // id -> { at, name }
  const offered = new Set();
  for (const m of convo) {
    for (const id of m.skillsGone ?? []) held.delete(id);
    for (const s of m.skills ?? []) held.set(s.id, s);
    for (const id of m.skillsOffered ?? []) offered.add(id);
  }
  return { held, offered };
}
// What the discussion has used, the latest last. Also known once a request is summarized (task/thread.js).
export function discussionSkills(convo) {
  const ids = new Set();
  for (const id of convo.flatMap((m) => m.skillsUsed ?? [])) { ids.delete(id); ids.add(id); }
  return [...ids];
}
// Same protection as the page's text: nothing in a skill can open or close a block of the message.
const safe = (s) => s.replace(/</g, '‹').replace(/>/g, '›');
const OFFER_WHEN_MAX = 160;

// Joins to a message the skills chosen that the discussion does not hold yet, the names offered, and
// what no longer applies. asked: a skill the brain asked for, sent whatever it already has.
// → the skills used by this request: [{ name, group, why }]
export function giveSkills(message, convo, { skills, use, offer = [], asked = [] }) {
  const { held, offered } = heldBy([...convo, message]);
  // A sub-skill asked for comes with its group's basics.
  const along = asked.map((s) => groupOf(s, skills)).filter((g, i, l) => g?.text && l.indexOf(g) === i && !use.some((x) => x.skill === g)).map((skill) => ({ skill, why: 'group' }));
  use = [...use, ...along];
  const out = [];
  const gone = [...held.values()].filter((h) => { const s = skills.find((x) => x.id === h.id); return !s || !isLive(s, skills); });
  for (const s of gone) out.push(t('prompt.skillGone', { name: safe(s.name) }));
  const news = [...new Set([...use.map((x) => x.skill).filter((s) => held.get(s.id)?.at !== s.at), ...asked])];
  if (news.length) out.push(t('prompt.skillIntro'));
  for (const s of news) out.push(`${t(held.has(s.id) && held.get(s.id).at !== s.at ? 'prompt.skillAgain' : 'prompt.skillHead', { name: safe(labelOf(s, skills)) })}\n${safe(s.text)}`);
  const more = offer.filter((s) => !offered.has(s.id) && !held.has(s.id) && !news.includes(s));
  if (more.length) out.push(`${t('prompt.skillOffer')}\n${more.map((s) => `- help "${safe(offerName(s))}"${s.when ? `: ${safe(s.when.length > OFFER_WHEN_MAX ? `${s.when.slice(0, OFFER_WHEN_MAX)}…` : s.when)}` : ''}`).join('\n')}`);
  if (out.length) {
    const text = `\n\n${out.join('\n\n')}`;
    message.parts[0].text += text;
    message.skillChars = (message.skillChars ?? 0) + text.length; // for the log (input-mix.js)
    if (gone.length) message.skillsGone = [...(message.skillsGone ?? []), ...gone.map((s) => s.id)];
    if (news.length) message.skills = [...(message.skills ?? []), ...news.map((s) => ({ id: s.id, at: s.at, name: s.name }))];
    if (more.length) message.skillsOffered = [...(message.skillsOffered ?? []), ...more.map((s) => s.id)];
  }
  const used = [...use, ...asked.map((skill) => ({ skill, why: 'asked' }))];
  if (used.length) message.skillsUsed = [...(message.skillsUsed ?? []), ...used.map((x) => x.skill.id)];
  return used.map(({ skill, why }) => ({ name: skill.name, group: groupOf(skill, skills)?.name ?? null, why }));
}

// --- Kept on this computer --------------------------------------------------------------

export async function getSkills() {
  const v = (await chrome.storage.local.get(KEY).catch(() => ({})))[KEY];
  return Array.isArray(v) ? v.filter((s) => s && typeof s.name === 'string' && typeof s.text === 'string') : [];
}
const save = (list) => chrome.storage.local.set({ [KEY]: list });

// A key or a card number has no place in a text sent to a service. A long identifier (the address of
// a document) is not one.
const holdsSecret = (s) => { const x = s.replace(/[\w-]{32,}/g, (m) => (/^sk-/.test(m) ? m : '')); return maskForDisk(x) !== x; };

// What prevents keeping it, or null. skill.id: the one being edited; replace: same name accepted.
export function checkSkill(skill, all, { replace = false, folder = false } = {}) {
  const s = cleanSkill(skill);
  const no = (code, params) => ({ code, message: t(`settings.${code}`, params) });
  const parent = skill.parent ? all.find((g) => g.id === skill.parent) : null;
  if (!slugOf(s.name)) return no('skill_no_name');
  if (s.name.length > LIMITS.name) return no('skill_long_name', { max: LIMITS.name });
  if (parent?.parent || (parent && skill.id && childrenOf(skill, all).length)) return no('skill_too_deep');
  if (!folder && !s.text) return no('skill_no_text');
  if (s.text.length > LIMITS.text) return no('skill_too_long', { more: s.text.length - LIMITS.text, max: LIMITS.text });
  if (s.when.length > LIMITS.when) return no('skill_long_when', { max: LIMITS.when });
  const bad = s.sites.find((x) => siteOf(x) !== x);
  if (bad) return no('skill_bad_site', { site: bad });
  if (s.sites.length > LIMITS.sites) return no('skill_many_sites', { max: LIMITS.sites });
  if (!folder && !parent && !s.when && !s.sites.length) return no('skill_no_when');
  if ([s.name, s.when, s.text].some(holdsSecret)) return no('skill_secret');
  const twin = all.find((x) => x.id !== skill.id && x.parent === (skill.parent ?? null) && slugOf(x.name) === slugOf(s.name));
  if (twin && !replace) return no('skill_name_taken', { name: twin.name });
  if (!twin && !all.some((x) => x.id === skill.id) && all.length >= LIMITS.total) return no('skill_too_many', { max: LIMITS.total });
  return null;
}

// Short: 32 characters or more would pass for a token and be masked in the kept discussions.
const newId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 12);

// Keeps a new skill or an edited one (id). → { ok, id } or { ok: false, code, message }
export async function saveSkill(skill) {
  const all = await getSkills();
  const old = all.find((s) => s.id === skill.id);
  const err = checkSkill(skill, all, { folder: !!old && childrenOf(old, all).length > 0 });
  if (err) return { ok: false, ...err };
  const next = { id: old?.id ?? newId(), ...cleanSkill(skill), on: old?.on ?? true, parent: skill.parent ?? null, at: Date.now() };
  await save(old ? all.map((s) => (s === old ? next : s)) : [...all, next]);
  return { ok: true, id: next.id };
}
export async function setSkillOn(id, on) {
  await save((await getSkills()).map((s) => (s.id === id ? { ...s, on } : s)));
}
// A group goes with its sub-skills.
export async function deleteSkill(id) {
  await save((await getSkills()).filter((s) => s.id !== id && s.parent !== id));
}

// What a file would change, before anything is kept: one line per skill, groups first, with what
// prevents keeping it (error) and whether it replaces one of the same name.
export function planImport(list, all) {
  const out = [];
  let next = all;
  const plan = (skill, parentId, folder) => {
    const twin = next.find((x) => x.parent === parentId && slugOf(x.name) === slugOf(skill.name));
    const id = twin?.id ?? newId();
    const item = { ...cleanSkill(skill), id, parent: parentId, group: folder, replaces: !!twin, error: checkSkill({ ...skill, parent: parentId }, next, { replace: true, folder }) };
    out.push(item);
    // A group whose basics are refused stays a folder for its sub-skills.
    if (item.error && !folder) return id;
    const kept = { id, name: item.name, when: item.when, sites: item.sites, text: item.error ? '' : item.text, on: twin?.on ?? true, parent: parentId, at: Date.now() };
    next = twin ? next.map((s) => (s === twin ? kept : s)) : [...next, kept];
    return id;
  };
  for (const g of list) {
    const id = plan(g, null, g.children.length > 0);
    for (const c of g.children) plan(c, id, false);
  }
  out.next = next;
  return out;
}
export const keepImport = (plan) => save(plan.next);
