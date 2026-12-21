// Performance probe. Each globalThis.probe function measures an improvement
// lead and returns figures; the harness is test/perf.mjs.

const bootAt = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const msg = (e) => String(e?.message ?? e);
const r1 = (x) => Math.round(x * 10) / 10;

async function tabByUrl(part) {
  const t = (await chrome.tabs.query({})).find((t) => t.url?.includes(part));
  if (!t) throw new Error(`aucun onglet ne contient ${part}`);
  return t;
}

async function rep(n, fn) {
  const ms = [];
  let last;
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    last = await fn();
    ms.push(performance.now() - t0);
  }
  ms.sort((a, b) => a - b);
  const out = { medMs: r1(ms[ms.length >> 1]), minMs: r1(ms[0]), maxMs: r1(ms[ms.length - 1]) };
  if (typeof last?.data === 'string') out.octets = Math.round((last.data.length * 3) / 4);
  return out;
}

const timeout = (p, ms, label) => Promise.race([p, sleep(ms).then(() => label)]);

async function attach(tabId) {
  const target = { tabId };
  const t0 = performance.now();
  await chrome.debugger.attach(target, '1.3');
  const attachMs = r1(performance.now() - t0);
  const send = (method, params = {}) => chrome.debugger.sendCommand(target, method, params);
  const detach = () => chrome.debugger.detach(target).catch(() => {});
  const evaluate = async (expression) =>
    (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
  return { target, send, detach, evaluate, attachMs };
}

function b64ToBlob(b64, type) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

async function centerRgb(blob) {
  const bmp = await createImageBitmap(blob);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext('2d');
  g.drawImage(bmp, 0, 0);
  const d = g.getImageData(bmp.width >> 1, bmp.height >> 1, 1, 1).data;
  return [d[0], d[1], d[2]];
}

// --- 1. Captures ------------------------------------------------------------

async function screencast({ target, send, evaluate }) {
  let first = null;
  let changeT0 = null;
  let resolveChange = null;
  let frames = 0;
  const t0 = performance.now();
  const onEvent = async (src, method, params) => {
    if (src.tabId !== target.tabId || method !== 'Page.screencastFrame') return;
    const now = performance.now();
    send('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {});
    frames++;
    if (first === null) first = now - t0;
    if (changeT0 !== null && resolveChange) {
      const [r, g] = await centerRgb(b64ToBlob(params.data, 'image/jpeg'));
      if (r > 200 && g < 60 && resolveChange) { resolveChange(now - changeT0); resolveChange = null; }
    }
  };
  chrome.debugger.onEvent.addListener(onEvent);
  try {
    await send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: 1280, maxHeight: 1280 });
    await sleep(1500);
    const changed = new Promise((r) => { resolveChange = r; });
    changeT0 = performance.now();
    await evaluate("document.body.style.background = 'rgb(255,0,0)'; document.querySelector('#root').style.visibility = 'hidden'; 1");
    const lat = await timeout(changed, 3000, 'aucune image en 3 s');
    return {
      premiereImageMs: first === null ? null : r1(first),
      images: frames,
      changementVisibleApresMs: typeof lat === 'number' ? r1(lat) : lat,
    };
  } finally {
    await send('Page.stopScreencast').catch(() => {});
    chrome.debugger.onEvent.removeListener(onEvent);
  }
}

async function capture() {
  const fg = await tabByUrl('big.html?n=300&id=fg');
  const bg = await tabByUrl('big.html?n=300&id=bg');
  const out = {};

  out.captureVisibleTab_jpeg70 = await rep(4, async () => {
    const url = await chrome.tabs.captureVisibleTab(fg.windowId, { format: 'jpeg', quality: 70 });
    await sleep(600); // limit of 2 calls per second
    return { data: url.slice(url.indexOf(',') + 1) };
  });
  out.captureVisibleTab_jpeg70.note = 'chaque mesure inclut 600 ms de pause (limite de 2 par seconde)';

  const d = await attach(fg.id);
  out.attacherDebogueurMs = d.attachMs;
  try {
    const shot = (p) => () => d.send('Page.captureScreenshot', p);
    const t0 = performance.now();
    await d.send('Page.captureScreenshot', { format: 'png' });
    out.png_froid = r1(performance.now() - t0);
    out.png = await rep(5, shot({ format: 'png' }));
    out.jpeg70 = await rep(5, shot({ format: 'jpeg', quality: 70 }));
    out.jpeg70_rapide = await rep(5, shot({ format: 'jpeg', quality: 70, optimizeForSpeed: true }));
    const m = await d.send('Page.getLayoutMetrics');
    const { clientWidth: w, clientHeight: h } = m.cssVisualViewport;
    out.jpeg70_rapide_demiTaille = await rep(5, shot({
      format: 'jpeg', quality: 70, optimizeForSpeed: true, clip: { x: 0, y: 0, width: w, height: h, scale: 0.5 },
    }));
    out.jpeg70_rapide_sansSurface = await rep(5, shot({ format: 'jpeg', quality: 70, optimizeForSpeed: true, fromSurface: false }))
      .catch((e) => ({ refuse: msg(e) }));
    out.flux_screencast = await screencast(d);
  } finally {
    await d.detach();
  }

  const db = await attach(bg.id);
  try {
    out.arrierePlan_jpeg70_rapide = await rep(3, () =>
      timeout(db.send('Page.captureScreenshot', { format: 'jpeg', quality: 70, optimizeForSpeed: true }), 5000, 'timeout'));
  } finally {
    await db.detach();
  }
  return out;
}

// --- 2. Drive ---------------------------------------------------------------

async function drive() {
  const fg = await tabByUrl('trusted.html?id=fg');
  const d = await attach(fg.id);
  const out = { attacherDebogueurMs: d.attachMs };
  try {
    await d.evaluate('window.__reset()');
    const [go, field] = JSON.parse(await d.evaluate(`JSON.stringify(['#go', '#field'].map((s) => {
      const b = document.querySelector(s).getBoundingClientRect();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    }))`));
    const mouse = (type, p) => d.send('Input.dispatchMouseEvent', {
      type, x: p.x, y: p.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1,
    });
    out.uneCommande_mouseMoved = await rep(10, () => mouse('mouseMoved', go));
    out.clic_enSerie_3commandes = await rep(5, async () => {
      for (const t of ['mouseMoved', 'mousePressed', 'mouseReleased']) await mouse(t, go);
    });
    out.clic_enSerie_sansSurvol = await rep(5, async () => {
      for (const t of ['mousePressed', 'mouseReleased']) await mouse(t, go);
    });
    out.clic_enRafale = await rep(5, () => Promise.all(['mouseMoved', 'mousePressed', 'mouseReleased'].map((t) => mouse(t, go))));

    for (const t of ['mousePressed', 'mouseReleased']) await mouse(t, field);
    const key = (type, ch) => d.send('Input.dispatchKeyEvent', type === 'keyDown' ? { type, key: ch, text: ch } : { type, key: ch });
    const word = 'abcdefghij';
    out.saisie10_touchesEnSerie = await rep(3, async () => {
      for (const ch of word) { await key('keyDown', ch); await key('keyUp', ch); }
    });
    out.saisie10_touchesEnRafale = await rep(3, () => Promise.all([...word].flatMap((ch) => [key('keyDown', ch), key('keyUp', ch)])));
    out.saisie10_insertText = await rep(3, () => d.send('Input.insertText', { text: word }));

    const s = await d.evaluate('window.__state()');
    out.verification = {
      clicsSurGo: s.events.filter((e) => e.type === 'click' && e.target === 'go').length,
      clicsAttendus: 15,
      tousDeConfiance: s.events.every((e) => e.trusted),
      ordreDeSaisieRespecte: s.value === word.repeat(9),
    };
  } finally {
    await d.detach();
  }
  return out;
}

async function driveBackground() {
  const out = {};
  const attempts = [
    ['simple', async () => {}],
    ['emulationDuFocus', (d) => d.send('Emulation.setFocusEmulationEnabled', { enabled: true })],
    ['cycleDeVieActif', (d) => d.send('Page.setWebLifecycleState', { state: 'active' })],
    ['fenetreAPartNonFocalisee', async (_d, t) => {
      await chrome.windows.create({ tabId: t.id, focused: false, state: 'normal' });
      await sleep(800);
    }],
  ];
  for (const [name, prep] of attempts) {
    const t = await tabByUrl(`trusted.html?id=bg-${name}`);
    const d = await attach(t.id);
    try {
      const res = { };
      try { await prep(d, t); } catch (e) { res.preparation = msg(e); }
      res.visibiliteAvant = await d.evaluate('document.visibilityState');
      const go = JSON.parse(await d.evaluate(`JSON.stringify((() => { const b = document.querySelector('#go').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })())`));
      const t0 = performance.now();
      res.resultat = await timeout((async () => {
        for (const type of ['mousePressed', 'mouseReleased']) {
          await d.send('Input.dispatchMouseEvent', { type, x: go.x, y: go.y, button: 'left', clickCount: 1 });
        }
        return 'délivré';
      })(), 3000, 'rien en 3 s');
      res.ms = r1(performance.now() - t0);
      const s = await d.evaluate('window.__state()');
      res.evenementsRecus = s.events.length;
      out[name] = res;
    } finally {
      await d.detach();
    }
  }
  return out;
}

// Focus emulation on a hidden tab: trust, input, capture, effects.
async function focusEmulationDeep() {
  const fg = await tabByUrl('trusted.html?id=fg');
  const t = await tabByUrl('trusted.html?id=bg-deep');
  const visOf = async (tabId) => (await chrome.scripting.executeScript({
    target: { tabId }, func: () => document.visibilityState,
  }))[0].result;
  const out = { avant: { onglet: await visOf(t.id), ongletAuPremierPlan: await visOf(fg.id) } };
  const d = await attach(t.id);
  try {
    await d.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    out.pendant = { onglet: await d.evaluate('document.visibilityState'), ongletAuPremierPlan: await visOf(fg.id) };
    await d.evaluate('window.__reset()');
    const [go, field] = JSON.parse(await d.evaluate(`JSON.stringify(['#go', '#field'].map((s) => {
      const b = document.querySelector(s).getBoundingClientRect();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    }))`));
    const t0 = performance.now();
    const click = (p) => Promise.all(['mousePressed', 'mouseReleased'].map((type) =>
      d.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 })));
    out.actions = await timeout((async () => {
      await click(go);
      await click(field);
      await d.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'x', text: 'x' });
      await d.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'x' });
      await d.send('Input.insertText', { text: 'yz' });
      return 'délivrées';
    })(), 3000, 'rien en 3 s');
    out.actionsMs = r1(performance.now() - t0);
    const s = await d.evaluate('window.__state()');
    out.etat = {
      evenements: s.events.length,
      tousDeConfiance: s.events.length > 0 && s.events.every((e) => e.trusted),
      valeur: s.value,
      activationUtilisateur: s.activation?.active ?? null,
    };
    out.capture = await rep(3, () => timeout(
      d.send('Page.captureScreenshot', { format: 'jpeg', quality: 70, optimizeForSpeed: true }), 5000, 'timeout'));
  } finally {
    await d.detach();
  }
  await sleep(300);
  out.apresDetachement = { onglet: await visOf(t.id), ongletAuPremierPlan: await visOf(fg.id) };
  return out;
}

// Capture of a hidden tab without emulation, PNG then JPEG, on fresh tabs.
async function hiddenCapture() {
  const out = {};
  for (const [name, params] of [['png', { format: 'png' }], ['jpeg70_rapide', { format: 'jpeg', quality: 70, optimizeForSpeed: true }]]) {
    const t = await tabByUrl(`trusted.html?id=cap-${name}`);
    const d = await attach(t.id);
    try {
      const t0 = performance.now();
      const res = await timeout(d.send('Page.captureScreenshot', params), 5000, 'rien en 5 s');
      out[name] = { premiereMs: r1(performance.now() - t0), resultat: typeof res === 'string' ? res : 'image reçue' };
      out[`${name}_suivantes`] = await rep(3, () => timeout(d.send('Page.captureScreenshot', params), 5000, 'timeout'));
    } finally {
      await d.detach();
    }
  }
  return out;
}

// --- Investigation: input in a hidden tab, without focus emulation ----------

async function newHiddenTab(url) {
  const t = await chrome.tabs.create({ url, active: false });
  for (let i = 0; i < 50; i++) {
    const cur = await chrome.tabs.get(t.id);
    if (cur.status === 'complete') break;
    await sleep(100);
  }
  return chrome.tabs.get(t.id);
}

const TRUSTED = 'http://127.0.0.1:8790/pages/trusted.html';

async function hiddenInputMatrix() {
  const out = {};
  const cases = {
    pressionRelachement: (d, p) => ['mousePressed', 'mouseReleased'].map((type) => () =>
      d.send('Input.dispatchMouseEvent', { type, x: p.go.x, y: p.go.y, button: 'left', clickCount: 1 })),
    survolPuisClic: (d, p) => ['mouseMoved', 'mousePressed', 'mouseReleased'].map((type) => () =>
      d.send('Input.dispatchMouseEvent', { type, x: p.go.x, y: p.go.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 })),
    touche: (d) => [
      () => d.evaluate("document.querySelector('#field').focus(); 1"),
      () => d.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'k', text: 'k' }),
      () => d.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'k' }),
    ],
    insertText: (d) => [
      () => d.evaluate("document.querySelector('#field').focus(); 1"),
      () => d.send('Input.insertText', { text: 'it' }),
    ],
  };
  for (const [name, build] of Object.entries(cases)) {
    const t = await newHiddenTab(`${TRUSTED}?id=m-${name}`);
    const d = await attach(t.id);
    const res = {};
    try {
      res.visibilite = await d.evaluate('document.visibilityState');
      const go = JSON.parse(await d.evaluate(`JSON.stringify((() => { const b = document.querySelector('#go').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })())`));
      const steps = build(d, { go });
      const t0 = performance.now();
      res.commandes = await timeout((async () => {
        for (const s of steps) await s();
        return 'toutes ont répondu';
      })(), 3000, 'en attente après 3 s');
      res.ms = r1(performance.now() - t0);
      const s1 = await d.evaluate('window.__state()');
      res.recusAussitot = s1.events.length;
      // The tab becomes visible: do events arrive late?
      await chrome.tabs.update(t.id, { active: true });
      await sleep(1500);
      const s2 = await d.evaluate('window.__state()');
      res.recusApresAffichage = s2.events.length;
      res.typesEnRetard = s2.events.slice(s1.events.length).map((e) => e.type);
      res.valeurFinale = s2.value;
    } catch (e) {
      res.erreur = msg(e);
    } finally {
      await d.detach();
      await chrome.tabs.remove(t.id).catch(() => {});
    }
    out[name] = res;
  }
  // Same thing with focus emulation, hover included.
  {
    const t = await newHiddenTab(`${TRUSTED}?id=m-emulation`);
    const d = await attach(t.id);
    try {
      await d.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      const go = JSON.parse(await d.evaluate(`JSON.stringify((() => { const b = document.querySelector('#go').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })())`));
      const t0 = performance.now();
      const r = await timeout((async () => {
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
          await d.send('Input.dispatchMouseEvent', { type, x: go.x, y: go.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
        }
        return 'toutes ont répondu';
      })(), 3000, 'en attente après 3 s');
      const s = await d.evaluate('window.__state()');
      out.emulation_survolPuisClic = { commandes: r, ms: r1(performance.now() - t0), recus: s.events.length, deConfiance: s.events.every((e) => e.trusted) };
    } finally {
      await d.detach();
      await chrome.tabs.remove(t.id).catch(() => {});
    }
  }
  return out;
}

// --- Investigation: reliability of capturing a hidden tab -------------------

async function hiddenCaptureReliability() {
  const pages = {
    petite: `${TRUSTED}?id=c`,
    grande: 'http://127.0.0.1:8790/pages/big.html?n=300&id=c',
  };
  const delays = [2, 20, 60];
  const variants = ['sans', 'emulation'];
  const plan = [];
  for (const [page, url] of Object.entries(pages)) {
    for (const delay of delays) {
      for (const variant of variants) {
        for (let k = 0; k < 2; k++) plan.push({ page, delay, variant, url: `${url}-${delay}-${variant}-${k}` });
      }
    }
  }
  const t0 = Date.now();
  for (const p of plan) p.tab = await newHiddenTab(p.url);
  const results = [];
  for (const p of [...plan].sort((a, b) => a.delay - b.delay)) {
    const wait = p.delay * 1000 - (Date.now() - t0);
    if (wait > 0) await sleep(wait);
    const d = await attach(p.tab.id);
    try {
      if (p.variant === 'emulation') await d.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      const shots = [];
      for (let i = 0; i < 2; i++) {
        const s0 = performance.now();
        const r = await timeout(d.send('Page.captureScreenshot', { format: 'jpeg', quality: 70, optimizeForSpeed: true }), 6000, null);
        shots.push(r === null ? 'bloquée 6 s' : Math.round(performance.now() - s0));
      }
      results.push({ page: p.page, cacheDepuisS: p.delay, variante: p.variant, captures: shots });
    } catch (e) {
      results.push({ page: p.page, cacheDepuisS: p.delay, variante: p.variant, erreur: msg(e) });
    } finally {
      await d.detach();
    }
  }
  for (const p of plan) await chrome.tabs.remove(p.tab.id).catch(() => {});
  return results;
}

// --- 4. Large pages ---------------------------------------------------------

// Prototype of the element table (phase 2): injected into the page.
function extract(viewportOnly) {
  const t0 = performance.now();
  const sel = 'a[href],button,input,select,textarea,summary,[role],[tabindex],[contenteditable="true"],[contenteditable=""]';
  const vw = innerWidth;
  const vh = innerHeight;
  const nodes = document.querySelectorAll(sel);
  const items = [];
  for (const el of nodes) {
    const b = el.getBoundingClientRect();
    if (b.width === 0 || b.height === 0) continue;
    if (viewportOnly && (b.bottom < -vh * 0.5 || b.top > vh * 1.5 || b.right < 0 || b.left > vw)) continue;
    if (!el.checkVisibility()) continue;
    const secret = el.type === 'password' || /^cc-/.test(el.autocomplete || '');
    const name = secret ? '' : (el.getAttribute('aria-label') || el.innerText || el.placeholder || el.title || '').trim().slice(0, 80);
    items.push({
      n: items.length + 1, tag: el.tagName.toLowerCase(), role: el.getAttribute('role') || undefined, name,
      r: [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)],
    });
  }
  const ms = performance.now() - t0;
  return {
    ms: Math.round(ms * 10) / 10,
    noeuds: document.getElementsByTagName('*').length,
    candidats: nodes.length,
    elements: items.length,
    octets: JSON.stringify(items).length,
  };
}

async function bigpage(n) {
  const t = await tabByUrl(`big.html?n=${n}&id=big`);
  const run = (viewportOnly) => chrome.scripting.executeScript({ target: { tabId: t.id }, func: extract, args: [viewportOnly] })
    .then(([r]) => r.result);
  const out = {};
  const t0 = performance.now();
  out.tableComplete_premiere = await run(false);
  out.tableComplete_premiere.allerRetourMs = r1(performance.now() - t0);
  out.tableComplete_suivante = await run(false);
  const t1 = performance.now();
  out.ecranSeulement = await run(true);
  out.ecranSeulement.allerRetourMs = r1(performance.now() - t1);

  const d = await attach(t.id);
  try {
    let t2 = performance.now();
    const snap = await d.send('DOMSnapshot.captureSnapshot', { computedStyles: [], includeDOMRects: true });
    out.cdp_DOMSnapshot = { ms: r1(performance.now() - t2), octets: JSON.stringify(snap).length };
    t2 = performance.now();
    const ax = await d.send('Accessibility.getFullAXTree');
    out.cdp_arbreAccessibilite = { ms: r1(performance.now() - t2), noeuds: ax.nodes.length, octets: JSON.stringify(ax).length };
  } catch (e) {
    out.cdp = { erreur: msg(e) };
  } finally {
    await d.detach();
  }
  return out;
}

// --- 5. Hidden tab ----------------------------------------------------------

async function pageTimings(tabId) {
  const main = (func, args = []) => chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func, args })
    .then(([r]) => r.result);
  // The agent waits for a DOM change after a click (observer, no timer).
  const waitAfterClick = (id) => chrome.scripting.executeScript({
    target: { tabId },
    func: (buttonId) => new Promise((res) => {
      const out = document.getElementById('out');
      const t0 = performance.now();
      const mo = new MutationObserver(() => { mo.disconnect(); res(Math.round(performance.now() - t0)); });
      mo.observe(out, { childList: true });
      document.getElementById(buttonId).click();
    }),
    args: [id],
  }).then(([r]) => r.result);
  return {
    visibilite: await main(() => document.visibilityState),
    minuterie100msReelle: await main((ms) => window.__timer(ms), [100]),
    chaine5Minuteries0ms: await main((n) => window.__timerChain(n), [5]),
    imagesAnimeesEn1s: await main((ms) => window.__raf(ms), [1000]),
    attenteApresClic_reseau: await waitAfterClick('go'),
    attenteApresClic_minuterie300ms: await waitAfterClick('slow'),
  };
}

async function hidden() {
  const fg = await tabByUrl('anim.html?id=fg');
  const bg = await tabByUrl('anim.html?id=bg');
  const out = {
    premierPlan: await pageTimings(fg.id),
    arrierePlan: await pageTimings(bg.id),
  };
  const d = await attach(bg.id);
  try {
    await d.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    await d.send('Page.setWebLifecycleState', { state: 'active' }).catch(() => {});
    out.arrierePlan_debogueurAttache = await pageTimings(bg.id);
  } finally {
    await d.detach();
  }
  return out;
}

// --- 3. Service worker wake-up ----------------------------------------------

chrome.runtime.onMessage.addListener((m, _sender, reply) => {
  if (m?.cmd === 'ping') {
    reply({ instanceDemarreeIlYaMs: Date.now() - bootAt });
    return;
  }
  if (m?.cmd === 'seed') {
    chrome.storage.session.set({ task: { steps: 'x'.repeat(m.kb * 1024) } }).then(() => reply('ok'));
    return true;
  }
  if (m?.cmd === 'restore') {
    const t0 = performance.now();
    chrome.storage.session.get('task').then((v) => reply({
      lectureMs: r1(performance.now() - t0),
      ko: Math.round(JSON.stringify(v).length / 1024),
      instanceDemarreeIlYaMs: Date.now() - bootAt,
    }));
    return true;
  }
});

globalThis.probe = {
  capture, drive, driveBackground, focusEmulationDeep, hiddenCapture, bigpage, hidden,
  hiddenInputMatrix, hiddenCaptureReliability,
};
