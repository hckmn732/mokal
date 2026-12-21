// Probe: capture of the open page via chrome.tabCapture (without the debugger).
// The video stream is read in an offscreen document; we measure startup,
// the cost of a JPEG frame and the delay between a page change and
// the frame that shows it. Comparison: captureVisibleTab.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const msg = (e) => String(e?.message ?? e);
const r1 = (x) => Math.round(x * 10) / 10;
const toOffscreen = (cmd, extra = {}) => chrome.runtime.sendMessage({ target: 'offscreen', cmd, ...extra });

async function tabByUrl(part) {
  const t = (await chrome.tabs.query({})).find((t) => t.url?.includes(part));
  if (!t) throw new Error(`aucun onglet ne contient ${part}`);
  return t;
}

async function ensureOffscreen() {
  if ((await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length) return;
  await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['USER_MEDIA'], justification: 'lecture du flux de capture (mesure)' });
}

async function captureVisible(windowId) {
  const ms = [];
  for (let i = 0; i < 4; i++) {
    const t0 = performance.now();
    await chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 70 });
    ms.push(performance.now() - t0);
    await sleep(600);
  }
  ms.sort((a, b) => a - b);
  return { medMs: r1(ms[ms.length >> 1]), minMs: r1(ms[0]), maxMs: r1(ms[ms.length - 1]) };
}

async function tabcap() {
  const t = await tabByUrl('anim.html?id=fg');
  const out = { ongletActif: t.active };
  out.captureVisibleTab_jpeg70 = await captureVisible(t.windowId).catch((e) => ({ erreur: msg(e) }));

  let streamId;
  const t0 = performance.now();
  try {
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: t.id });
  } catch (e) {
    out.getMediaStreamId = { erreur: msg(e) };
    return out;
  }
  out.getMediaStreamIdMs = r1(performance.now() - t0);
  await ensureOffscreen();
  try {
    out.demarrage = await toOffscreen('start', { streamId });
    if (out.demarrage.erreur) return out;
    out.imageJpeg_grabFrame = await toOffscreen('grab');
    out.imageJpeg_derniereImage = await toOffscreen('grabLatest');
    out.imageJpeg_derniereImage_worker = await toOffscreen('grabWorker');
    const changedAt = Date.now();
    const waiting = toOffscreen('waitRed', { since: changedAt });
    await chrome.scripting.executeScript({
      target: { tabId: t.id }, world: 'MAIN',
      func: () => {
        document.documentElement.style.background = 'rgb(255,0,0)';
        document.body.style.background = 'rgb(255,0,0)';
        document.body.style.visibility = 'hidden';
      },
    });
    const seen = await waiting;
    out.changementVisibleApresMs = typeof seen === 'number' ? seen - changedAt : seen;
    out.visibiliteDeLaPagePendantLaCapture = (await chrome.scripting.executeScript({
      target: { tabId: t.id }, func: () => document.visibilityState,
    }))[0].result;
  } finally {
    out.arret = await toOffscreen('stop').catch((e) => msg(e));
  }
  return out;
}

globalThis.probe = { tabcap };
