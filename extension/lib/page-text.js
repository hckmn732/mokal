// Code injected into pages (page-actions.js, page-overlay.js, page-escape.js) is a
// classic script: it cannot import lib/i18n.js. Before each injection, the
// worker hands it the "page.*" texts of the current language in
// globalThis.__mokalText; the page reads them with its own small T(key, params).

import { strings } from './i18n.js';
import { scopedExec } from './scope.js';

const setTexts = (texts) => { globalThis.__mokalText = texts; };

// Same as chrome.scripting.executeScript({ target, files }), texts first; refused out of Mokal's scope.
export async function injectFiles(target, files) {
  await scopedExec({ target, func: setTexts, args: [strings('page')] });
  return scopedExec({ target, files });
}
