// Fake model from phase 1: scripted lines, delivered one by one like a
// real streaming model. No network, no key.
// The word "lent" in the request selects a longer script (for stop tests).

import { sleep } from '../util.js';
import { t } from '../i18n.js';

// Getters: the spoken lines are in the interface language when the script is read.
const step = (n) => `say "${t('voice.fakeStep', { n })}"`;
export const SCRIPTS = {
  get demo() { return ['observe', `say "${t('voice.fakeLooking')}"`, 'click #1', `type #2 "${t('voice.fakeTyped')}"`, `say "${t('voice.fakeWouldDo')}"`, 'done']; },
  get lent() {
    return [
      'observe', step(1), 'wait 400', step(2), 'wait 400', step(3), 'wait 400',
      step(4), 'wait 400', step(5), 'wait 400', step(6), 'done',
    ];
  },
};

SCRIPTS.lire = ['observe', 'observe', 'look', 'done'];

// Script imposed by the test build (test-hooks.js), to play a specific
// model, including a model hijacked by a page. null: scripts above.
let testScript = null;
export const setTestScript = (lines) => { testScript = lines ? [...lines] : null; };

export function scriptFor(request) {
  if (testScript) return testScript;
  if (/\blent\b/i.test(request)) return SCRIPTS.lent;
  if (/\blis\b/i.test(request)) return SCRIPTS.lire;
  return SCRIPTS.demo;
}

export async function* fakeModel(request, { signal, delayMs = 150 } = {}) {
  for (const line of scriptFor(request)) {
    await sleep(delayMs, signal);
    if (signal?.aborted) return;
    yield line;
  }
}
