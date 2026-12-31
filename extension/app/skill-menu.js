// "/" in the request box: the skills to choose from (lib/skills.js). Choosing writes "/name " in the
// box and sends nothing; the person goes on with their request.
import { getSkills, matchCalls } from '../lib/skills.js';

const TYPED = /^\/([\p{L}\p{N}/-]*)$/u;

// input: the box; list: an empty <ul>; changed: called after the box was filled.
export function skillMenu(input, list, { changed }) {
  let options = [];
  let at = 0;
  let seq = 0;

  function close() {
    options = [];
    list.hidden = true;
    list.replaceChildren();
    input.removeAttribute('aria-activedescendant');
  }
  function paint() {
    list.replaceChildren(...options.map((o, i) => {
      const li = document.createElement('li');
      li.id = `skill-option-${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === at));
      const name = document.createElement('b');
      name.textContent = `/${o.call}`;
      const when = document.createElement('span');
      when.textContent = o.when;
      li.append(name, when);
      li.addEventListener('mousedown', (e) => { e.preventDefault(); choose(i); }); // the box keeps the focus
      return li;
    }));
    list.hidden = !options.length;
    if (options.length) { input.setAttribute('aria-activedescendant', `skill-option-${at}`); list.children[at].scrollIntoView({ block: 'nearest' }); }
  }
  function choose(i) {
    input.value = `/${options[i].call} `;
    close();
    input.setSelectionRange(input.value.length, input.value.length);
    changed();
  }
  async function refresh() {
    const typed = input.value.match(TYPED)?.[1];
    const mine = ++seq;
    if (typed === undefined) return close();
    const found = matchCalls(await getSkills(), typed);
    if (mine !== seq) return;
    options = found;
    at = 0;
    if (options.length) paint(); else close();
  }
  input.addEventListener('input', refresh);
  input.addEventListener('blur', close);
  // Before the box's own Enter, which sends.
  input.addEventListener('keydown', (e) => {
    if (list.hidden || e.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) { at = (at + step + options.length) % options.length; paint(); }
    else if (e.key === 'Enter' || e.key === 'Tab') choose(at);
    else if (e.key === 'Escape') { seq++; close(); }
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
}
