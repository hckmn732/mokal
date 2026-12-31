// Settings › Skills (lib/skills.js): the list, writing or editing one, importing and exporting.
// Nothing from a file is kept before the person has its whole text in front of them and adds it.
import { t, getLang, SPEECH_LOCALE, onLangChange } from '../lib/i18n.js';
import { getSkills, saveSkill, setSkillOn, deleteSkill, childrenOf, planImport, keepImport } from '../lib/skills.js';
import { LIMITS, ACCEPT, parseSkill, readSkillFile, skillFile, groupZip, fileName, siteOf, sitesOf } from '../lib/skill-files.js';
import { go, back, beforeBack } from './layout/settings-screens.js';

const $ = (id) => document.getElementById(id);
const mk = (tag, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const CHARS_PER_TOKEN = 2.7; // as measured on real logs (lib/input-mix.js)
const num = (n) => n.toLocaleString(SPEECH_LOCALE[getLang()] ?? 'fr-FR');
let skills = [];
let editing = null; // { id, from: 'new' | 'edit' | 'file', start: the fields as opened }
let plan = null; // an archive being checked

// --- The list -------------------------------------------------------------------------

function row(s, sub) {
  const r = mk('div', `row${sub ? ' sub' : ''}${s.on ? '' : ' off'}`);
  const open = mk('button', 'open');
  open.type = 'button';
  // A sub-skill names its sites only when they are not its group's.
  const sites = s.sites.join(', ');
  const where = sub && sites === skills.find((g) => g.id === s.parent)?.sites.join(', ') ? '' : sites || (sub ? '' : t('settings.skillEverywhere'));
  open.append(mk('span', 't', s.name), mk('span', 's', [where, s.when || (sub ? '' : t('settings.skillEachTime'))].filter(Boolean).join(' · ')));
  open.addEventListener('click', () => edit(s));
  const sw = mk('input', 'sw');
  sw.type = 'checkbox';
  sw.checked = s.on;
  sw.setAttribute('aria-label', t('settings.skillSwitch', { name: s.name }));
  sw.addEventListener('change', () => setSkillOn(s.id, sw.checked));
  r.append(open, sw);
  return r;
}
async function render() {
  skills = await getSkills();
  $('v-skills').textContent = String(skills.filter((s) => s.text).length);
  $('skills-empty').hidden = skills.length > 0;
  $('skills-list').replaceChildren(...skills.filter((s) => !s.parent).map((s) => {
    const card = mk('div', 'group');
    const kids = childrenOf(s, skills);
    card.append(row(s, false), ...kids.map((k) => row(k, true)));
    if (kids.length) {
      const add = mk('button', 'row tap sub', `+ ${t('settings.skillAddSub')}`);
      add.type = 'button';
      add.addEventListener('click', () => create(s.id));
      card.append(add);
    }
    return card;
  }));
}

// --- One skill -------------------------------------------------------------------------

const FIELDS = ['name', 'when', 'sites', 'text', 'parent'];
const read = () => ({ name: $('skill-name').value, when: $('skill-when').value, sites: sitesOf($('skill-sites').value), text: $('skill-text').value, parent: $('skill-parent').value || null });
const same = () => JSON.stringify(FIELDS.map((k) => $(`skill-${k}`).value)) === editing?.start;

function fill(s) {
  $('skill-name').value = s.name;
  $('skill-when').value = s.when;
  $('skill-sites').value = s.sites.join(', ');
  $('skill-text').value = s.text;
}
function changed() {
  const n = $('skill-text').value.trim().length;
  $('skill-count').textContent = t('settings.skillCount', { n: num(n), max: num(LIMITS.text), tokens: num(Math.round(n / CHARS_PER_TOKEN)) });
  $('skill-count').classList.toggle('danger', n > LIMITS.text);
  $('skill-error').hidden = true;
  document.querySelector('label[for="skill-sites"]').textContent = t($('skill-parent').value ? 'settings.skillSitesSub' : 'settings.skillSites');
}
function show(s, from) {
  const known = from === 'edit';
  const kids = s.id ? childrenOf(s, skills) : [];
  fill(s);
  const none = mk('option', '', t('settings.skillNoGroup'));
  none.value = '';
  const groups = skills.filter((g) => !g.parent && g.id !== s.id);
  $('skill-parent').replaceChildren(none, ...groups.map((g) => { const o = mk('option', '', g.name); o.value = g.id; return o; }));
  $('skill-parent').value = s.parent ?? '';
  $('skill-parent-row').hidden = kids.length > 0 || !groups.length;
  $('skill-title').textContent = t(from === 'file' ? 'settings.skillCheck' : known ? 'settings.skillEdit' : 'settings.skillAdd');
  $('skill-save').textContent = t(from === 'file' ? (s.id ? 'settings.skillReplace' : 'settings.skillAddThis') : known ? 'settings.skillSave' : 'settings.skillAddThis');
  $('skill-lead').hidden = from !== 'file';
  $('skill-lead').textContent = from === 'file' ? [t('settings.skillCheckOne'), s.id ? t('settings.skillWillReplace') : ''].join(' ').trim() : '';
  $('skill-more').hidden = !known;
  $('skill-sub').hidden = !!s.parent;
  changed();
  editing = { id: s.id ?? null, from };
  editing.start = JSON.stringify(FIELDS.map((k) => $(`skill-${k}`).value));
  go('skill');
}
const edit = (s) => show(s, 'edit');
async function create(parent = null) {
  $('skills-msg').hidden = true;
  // The site of the page on screen; a sub-skill has its group's.
  const [tab] = parent ? [] : await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  const site = /^https?:/.test(tab?.url ?? '') ? siteOf(new URL(tab.url).origin) : null;
  show({ name: '', when: '', sites: site ? [site] : [], text: '', parent }, 'new');
}

beforeBack.set('skill', () => {
  if (editing && !same() && !confirm(t('settings.skillLeave'))) return false;
  editing = null;
  return true;
});
for (const k of FIELDS) $(`skill-${k}`).addEventListener('input', changed);
// A whole skill pasted in the text: the other fields fill themselves.
$('skill-text').addEventListener('paste', (e) => {
  const raw = e.clipboardData?.getData('text/plain') ?? '';
  const el = $('skill-text');
  if (!/^\s*(`{3,}[a-z]*\s+)?---\s*\n[\s\S]*?^(name|description):/im.test(raw) || el.value.slice(0, el.selectionStart).trim() || el.value.slice(el.selectionEnd).trim()) return;
  e.preventDefault();
  const s = parseSkill(raw);
  fill({ ...s, sites: s.sites.length ? s.sites : sitesOf($('skill-sites').value) });
  changed();
});
$('skill-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('skill-save').disabled = true;
  const r = await saveSkill({ id: editing?.id, ...read() }).catch((err) => ({ ok: false, message: err.message }));
  $('skill-save').disabled = false;
  $('skill-error').hidden = r.ok;
  $('skill-error').textContent = r.ok ? '' : r.message;
  if (!r.ok) return;
  editing = null;
  back();
});
$('skill-new').addEventListener('click', () => create());
$('skill-sub').addEventListener('click', () => {
  const { id } = editing;
  if (beforeBack.get('skill')() === false) return;
  back();
  create(id);
});
$('skill-delete').addEventListener('click', async () => {
  const s = skills.find((x) => x.id === editing?.id);
  if (!s) return;
  const n = childrenOf(s, skills).length;
  if (!confirm(t(n ? 'settings.skillDeleteGroup' : 'settings.skillDeleteConfirm', { name: s.name, n }))) return;
  await deleteSkill(s.id);
  editing = null;
  back();
});
$('skill-export').addEventListener('click', () => {
  const s = skills.find((x) => x.id === editing?.id);
  if (!s) return;
  const kids = childrenOf(s, skills);
  const a = mk('a');
  a.href = URL.createObjectURL(kids.length ? new Blob([groupZip(s, kids)], { type: 'application/zip' }) : new Blob([skillFile(s)], { type: 'text/markdown' }));
  a.download = `${fileName(s.name)}.${kids.length ? 'zip' : 'md'}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
});

// --- A file ------------------------------------------------------------------------------

function say(message) {
  $('skills-msg').hidden = !message;
  $('skills-msg').textContent = message;
}
async function openFile(file) {
  say('');
  if (!file) return;
  const r = file.size > LIMITS.file ? await readSkillFile(file.name, { length: file.size }) : await readSkillFile(file.name, new Uint8Array(await file.arrayBuffer())).catch((e) => ({ ok: false, message: e.message }));
  if (!r.ok) return say(r.message);
  skills = await getSkills();
  plan = planImport(r.list, skills);
  // One skill and nothing left out: straight in the fields, where it can be corrected before adding.
  if (plan.length === 1 && !r.ignored.length) {
    const [one] = plan;
    plan = null;
    return show({ ...one, id: one.replaces ? one.id : undefined }, 'file');
  }
  const kept = plan.filter((x) => !x.error).length;
  $('skill-ignored').hidden = !r.ignored.length;
  $('skill-ignored').textContent = r.ignored.length ? t('settings.skillIgnored', { names: r.ignored.join(', ') }) : '';
  $('skill-check-list').replaceChildren(...plan.map((x) => {
    const card = mk('article', 'skill-text');
    const group = plan.find((g) => g.id === x.parent);
    card.append(mk('h3', '', group ? `${group.name} › ${x.name}` : x.name));
    const about = [x.sites.join(', '), x.when].filter(Boolean).join(' · ');
    if (about) card.append(mk('p', 'hint', about));
    if (x.error) card.append(mk('p', 'hint danger', t('settings.skillNotKept', { why: x.error.message })));
    else if (x.replaces) card.append(mk('p', 'hint', t('settings.skillWillReplace')));
    if (x.text) card.append(mk('pre', '', x.text));
    return card;
  }));
  $('skill-check-add').textContent = t('settings.skillAddMany', { n: kept });
  $('skill-check-add').disabled = !kept;
  go('skill-check');
}
$('skill-check-add').addEventListener('click', async () => {
  if (!plan) return;
  const n = plan.filter((x) => !x.error).length;
  await keepImport(plan);
  plan = null;
  say(t('settings.skillsKept', { n }));
  back();
});
beforeBack.set('skill-check', () => { plan = null; return true; });
$('skill-file').accept = ACCEPT;
$('skill-import').addEventListener('click', () => $('skill-file').click());
$('skill-file').addEventListener('change', () => { openFile($('skill-file').files[0]); $('skill-file').value = ''; });
const zone = $('scr-skills');
zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('dropping'); });
zone.addEventListener('dragleave', () => zone.classList.remove('dropping'));
zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('dropping'); openFile(e.dataTransfer?.files?.[0]); });

chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.skills) render(); });
onLangChange(render);
render();
