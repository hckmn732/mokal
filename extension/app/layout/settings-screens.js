// Settings as screens (mockup, Dec 20 2026): a home list, then one screen per subject, with
// a back button, a breadcrumb and Escape; screens slide in. The same in the panel (?embed=1)
// and in a tab: "‹ Discussion" closes the panel's Settings, or opens the Discussion in a tab.
// The address can name a screen (#brain, #voice…); the panel can ask for one (message).
if (new URLSearchParams(location.search).has('embed')) document.body.dataset.embed = '1';

const screens = new Map([...document.querySelectorAll('.screen[data-screen]')].map((s) => [s.dataset.screen, s]));
const stack = ['home'];

function paint(focus, dir = '') {
  const cur = stack.at(-1);
  for (const [name, el] of screens) {
    el.hidden = name !== cur;
    el.classList.remove('enter-right', 'enter-left');
    if (name === cur && dir) { void el.offsetWidth; el.classList.add(dir); }
  }
  document.body.dataset.screen = cur;
  const el = screens.get(cur);
  if (focus && el) (el.querySelector('h2') ?? el).focus?.({ preventScroll: true });
  window.scrollTo({ top: 0 });
}

export function go(name, { focus = true } = {}) {
  const target = name;
  if (!screens.has(target) || stack.at(-1) === target) return;
  if (target === 'home') stack.length = 1; else stack.push(target);
  history.replaceState(null, '', target === 'home' ? location.pathname + location.search : `#${target}`);
  paint(focus, target === 'home' ? 'enter-left' : 'enter-right');
}

// A screen with something unsaved can keep the person on it: a function that returns false.
export const beforeBack = new Map();

export function back() {
  if (stack.length <= 1) return false;
  if (beforeBack.get(stack.at(-1))?.() === false) return true;
  stack.pop();
  const cur = stack.at(-1);
  history.replaceState(null, '', cur === 'home' ? location.pathname + location.search : `#${cur}`);
  paint(true, 'enter-left');
  return true;
}

for (const el of screens.values()) if (el.dataset.screen !== 'home') el.querySelector('h2')?.setAttribute('tabindex', '-1');

document.addEventListener('click', (e) => {
  const to = e.target.closest('[data-go]');
  if (to) { e.preventDefault(); go(to.dataset.go); return; }
  if (e.target.closest('[data-back]')) { e.preventDefault(); back(); return; }
  if (e.target.closest('[data-add-service]')) { e.preventDefault(); document.getElementById('brain-connect-open')?.click(); }
});
// Escape goes back one screen, unless something open inside the screen takes it first
// (a list of models, a form being filled in: they stop the event themselves).
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  if (back()) e.preventDefault();
});

const first = location.hash.slice(1);
paint(false);
if (first) go(first, { focus: false });
window.addEventListener('message', (e) => { if (e.origin === location.origin && e.data?.open) go(String(e.data.open)); });

// "‹ Discussion" (button and breadcrumb): in the panel, close the Settings; in a tab, follow the link.
for (const a of document.querySelectorAll('[data-close]')) {
  a.addEventListener('click', (e) => {
    if (window.parent === window) return;
    e.preventDefault();
    window.parent.postMessage('mokal-settings-close', location.origin);
  });
}
