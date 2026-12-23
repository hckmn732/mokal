// Live trial with your real key, before your eyes.
// - Dedicated, visible Chrome (profile .profile/live), never your profile or your tabs.
// - The REAL extension (extension/ folder), not the test version: no hooks,
//   no network interception.
// - The key: you paste it into the panel yourself. This script never reads the
//   key fields or the storage; it only reads the panel's "Tâche" area.
// Commands (one per line, appended to the commands file):
//   ask <request>   types the request in the panel and sends it
//   goto <address>  loads the address in the site's tab
//   stop            stops the current task (panel button)
//   quit            closes the browser
//   node test/live.mjs <commands-file> <log-file> [start address]
import { readFileSync, writeFileSync, appendFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { launch, sleep } from './cdp.mjs';
import { ROOT } from './harness.mjs';
import { PRELUDE } from './discussion.mjs';

const [cmdFile, logFile, startUrl = 'https://fr.wikipedia.org/wiki/Wikip%C3%A9dia:Accueil_principal'] = process.argv.slice(2);
if (!cmdFile || !logFile) throw new Error('usage : node test/live.mjs <commandes> <journal> [adresse]');
writeFileSync(cmdFile, '');
writeFileSync(logFile, '');
const log = (s) => appendFileSync(logFile, `[${new Date().toLocaleTimeString('fr-FR')}] ${s}\n`);

// The profile is kept from one run to the next: the remembered (encrypted) key stays there,
// we don't paste it again. "node test/live.mjs … --neuf" restarts from an empty profile.
const profile = join(ROOT, '.profile', 'live');
if (process.argv.includes('--neuf')) rmSync(profile, { recursive: true, force: true });
// Same version, same folder: Chrome would keep the core (service worker) from the
// previous run. We clear its script cache; the settings and the remembered
// key (Local Extension Settings, IndexedDB) remain.
rmSync(join(profile, 'Default', 'Service Worker'), { recursive: true, force: true });
const b = await launch({ profile, shown: true, extraArgs: ['--lang=fr-FR', '--window-size=1500,950'] });
const { id } = await b.send('Extensions.loadUnpacked', { path: join(ROOT, 'extension') });
log(`navigateur prêt, extension chargée (${id})`);

const site = await b.send('Target.createTarget', { url: startUrl });
await sleep(1500);
const helper = await b.send('Target.createTarget', { url: `chrome-extension://${id}/app/settings.html?aide` });
await sleep(800);
const hs = await b.attach(helper.targetId);
// The real extension's side panel: the Discussion.
await hs.evaluate('chrome.windows.getCurrent().then((w) => chrome.sidePanel.open({ windowId: w.id }))', { userGesture: true });
await b.send('Target.closeTarget', { targetId: helper.targetId });
await b.send('Target.activateTarget', { targetId: site.targetId });
const PANEL_URL = `chrome-extension://${id}/app/app.html`;
const panelT = await b.waitTarget((x) => x.url === PANEL_URL);
let panel = await b.attach(panelT.targetId);
let panelId = panelT.targetId;
// The panel can be closed then reopened (new document): we always follow
// the panel actually open, the most recent one if there are several.
async function followPanel() {
  const { targetInfos } = await b.send('Target.getTargets');
  const panels = targetInfos.filter((x) => x.url === PANEL_URL);
  if (!panels.length) return false;
  const current = panels.at(-1);
  if (current.targetId !== panelId) {
    panel = await b.attach(current.targetId);
    panelId = current.targetId;
    log(`panneau rattaché (${panels.length} panneau(x) ouvert(s))`);
  }
  return true;
}
const siteS = await b.attach(site.targetId);
log('panneau ouvert (clé retenue : rien à coller ; sinon, colle-la une fois dans les réglages)');

const P = (expr) => panel.evaluate(`(() => { ${PRELUDE} ${expr} })()`);
// Only the Discussion (task, status line): never the Settings page or the key.
const snapshot = () => P(`const turn = lastTurn(); return JSON.stringify({
  etat: $('status')?.textContent ?? '',
  mode: document.querySelector('input[name=mode]:checked')?.value ?? '',
  acces: $('access')?.hidden ? '' : ($('access-text')?.textContent ?? ''),
  cible: $('target-current')?.textContent ?? '',
  tache: !turn ? null : {
    statut: document.body.dataset.status ?? '',
    pause: $('pause-banner')?.hidden ? '' : ($('task-pause')?.textContent ?? ''),
    etapes: stepsLi().map((li) => li.innerText.replace(/\\s+/g, ' ').trim()),
    issue: outcome(),
    usage: turn.querySelector('.task-meta-info')?.textContent ?? '',
    confirmation: $('confirm') && !$('confirm').hidden ? ($('confirm-what')?.textContent ?? '') + ' — ' + ($('confirm-why')?.textContent ?? '') : '',
  },
})`).then((s) => JSON.parse(s));

let ended = false;
b.exited?.then(() => { ended = true; });
let done = 0;
let last = '';
let lastSteps = 0;
for (;;) {
  if (ended) { log('navigateur fermé'); process.exit(0); }
  // Commands.
  const lines = existsSync(cmdFile) ? readFileSync(cmdFile, 'utf8').split('\n').filter(Boolean) : [];
  for (const line of lines.slice(done)) {
    done++;
    const [verb, ...rest] = line.split(' ');
    const arg = rest.join(' ').trim();
    try {
      if (verb === 'ask') {
        await P(`$('request').value = ${JSON.stringify(arg)}; $('ask').requestSubmit(); return true;`);
        log(`DEMANDE : ${arg}`);
      } else if (verb === 'mode') {
        await P(`const r = document.querySelector('input[name=mode][value=${JSON.stringify(arg)}]'); r?.click(); return !!r;`);
        log(`MODE : ${arg}`);
      } else if (verb === 'goto') {
        await b.send('Target.activateTarget', { targetId: site.targetId });
        await siteS.send('Page.navigate', { url: arg });
        log(`PAGE : ${arg}`);
      } else if (verb === 'stop') {
        await P("const s = document.getElementById('stop'); s?.click(); return !!s;");
        log('ARRÊT demandé');
      } else if (verb === 'quit') {
        log('fermeture');
        await b.close();
        process.exit(0);
      }
    } catch (e) {
      log(`commande « ${line} » impossible : ${e.message}`);
    }
  }
  // Panel state, written when it changes.
  try {
    if (!(await followPanel())) { await sleep(700); continue; }
    const s = await snapshot();
    const t = s.tache;
    const head = JSON.stringify([s.etat, s.cerveau, s.cle, s.mode, s.acces, t?.statut, t?.cible, t?.pause, t?.issue, t?.confirmation]);
    if (t && t.etapes.length < lastSteps) lastSteps = 0; // new task: list cleared
    if (t && t.etapes.length > lastSteps) {
      for (const e of t.etapes.slice(lastSteps)) log(`  étape : ${e.slice(0, 400)}`);
      lastSteps = t.etapes.length;
    }
    if (head !== last) {
      last = head;
      log(`ÉTAT : ${s.etat} | cerveau : ${s.cerveau}${s.cle ? ` | clé : ${s.cle}` : ''} | mode coché : ${s.mode}${s.acces ? ` | accès : ${s.acces}` : ''}${t ? ` | tâche : ${t.statut}${t.pause ? ` | pause : ${t.pause}` : ''}${t.confirmation ? ` | CONFIRMATION : ${t.confirmation}` : ''}${t.issue ? ` | issue : ${t.issue}` : ''}${t.issue && t.usage ? ` | modèle : ${t.usage} | horloges : ${t.horloges}` : ''}` : ''}`);
    }
  } catch { /* panel reloading */ }
  await sleep(700);
}
