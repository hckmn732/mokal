// Bench: opens the real UI (Discussion in the side panel, Settings page
// in a tab) and provides shared readers. Only one UI is tested: the one
// the person sees.

import { sleep } from './cdp.mjs';
import { tab } from './harness.mjs';

// Functions available in every evaluation of the Discussion.
//   $(id)       element by id
//   lastTurn()  last turn of the conversation (a task)
//   stepsLi()   steps of the last task: detail (finished task) or card (in progress)
//   stepsOk()   number of successful steps of the last task
//   stepTexts() text of each step (command + message for a finished task)
//   outcome()   displayed outcome of the last finished task ('' otherwise)
export const PRELUDE = `const $ = (id) => document.getElementById(id);
const lastTurn = () => [...document.querySelectorAll('#conversation article.turn')].at(-1) ?? null;
const stepsLi = () => { const t = lastTurn(); if (!t) return []; const d = t.querySelector('details.activity');
  return d ? [...d.querySelectorAll('ol > li')].filter((li) => !/\\b(note|turn|mode)\\b/.test(li.className))
    : [...t.querySelectorAll('.task-steps > li')].filter((li) => !/\\b(more)\\b/.test(li.className) && !/^Mokal (décide|lit)/.test(li.textContent)); };
const stepsOk = () => stepsLi().filter((li) => li.classList.contains('ok')).length;
const stepTexts = () => stepsLi().map((li) => li.textContent);
const outcome = () => { const r = lastTurn()?.querySelector('.result'); if (!r) return ''; return r.querySelector('.result-text')?.textContent ?? r.querySelector('.result-title')?.textContent ?? ''; };
`;

const origin = (extId) => `chrome-extension://${extId}`;

// Opens the window's side panel with a real gesture (like clicking the
// icon), then brings the page to the front. Returns { app, appT, A, opened }.
export async function openDiscussion(b, extId, windowId, frontTargetId, { focus = false, ready = true } = {}) {
  const helper = await tab(b, `${origin(extId)}/app/settings.html?aide`);
  await sleep(500);
  const hs = await b.attach(helper.targetId);
  const opened = await hs.evaluate(`chrome.sidePanel.open({ windowId: ${windowId} }).then(() => 'ok', (e) => e.message)`, { userGesture: true });
  await b.send('Target.closeTarget', { targetId: helper.targetId });
  if (frontTargetId) await b.send('Target.activateTarget', { targetId: frontTargetId });
  const appT = await b.waitTarget((x) => x.url === `${origin(extId)}/app/app.html`, 10000);
  const app = await b.attach(appT.targetId);
  // The panel behaves like a foreground window (focus, keyboard).
  if (focus) await app.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  const A = (expr, opts) => app.evaluate(`(async () => { ${PRELUDE} ${expr} })()`, opts);
  if (ready) await waitReady(A);
  return { app, appT, A, opened };
}

export async function waitReady(A, ms = 12000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const ok = await A("return !!document.body.dataset.status && document.body.dataset.status !== 'deconnecte' && !!$('target-current')?.textContent.trim();").catch(() => false);
    if (ok) return true;
    await sleep(80);
  }
  return false;
}

// Settings page in a tab. Returns { st, s, S } (S evaluates with $ in the page).
export async function openSettings(b, extId, { background = false } = {}) {
  const st = await tab(b, `${origin(extId)}/app/settings.html`, background);
  const s = await b.attach(st.targetId);
  const S = (expr, opts) => s.evaluate(`(async () => { const $ = (id) => document.getElementById(id); ${expr} })()`, opts);
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    if (await S("return $('provider').options.length > 0 && $('save-status') !== null;").catch(() => false)) break;
    await sleep(80);
  }
  return { st, s, S };
}

// Brain summary as the Settings page shows it (provider, model, address).
export const BRAIN_TEXT = "const o = $('provider').selectedOptions[0]; const p = $('provider').value; return p === 'demo' ? o.textContent : [o.textContent, (p === 'openai' ? $('o-model') : $('a-model')).value, (p === 'openai' ? $('o-url') : $('a-url')).value].join(' · ');";
