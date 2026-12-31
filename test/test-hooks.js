// Added only to the test build of the extension (test/e2e.mjs):
// exposes the building blocks to the harness. Does not exist in the real extension.
import * as act from './lib/act.js';
import * as capture from './lib/capture.js';
import { pinTarget } from './lib/target.js';
import * as drive from './lib/drive.js';
import { driveSession, endDrive } from './lib/drive.js';
import * as tasks from './lib/tasks.js';
import { onCommand } from './sw.js';
import * as observation from './lib/observe.js';
import * as settings from './lib/settings.js';
import * as keys from './lib/keys.js';
import * as services from './lib/services.js';
import * as connect from './lib/connect.js';
import * as http from './lib/models/http.js';
import * as fake from './lib/models/fake.js';
import * as overlayMod from './lib/overlay.js';
import * as voice from './lib/voice.js';
import * as tts from './lib/tts.js';
import * as live from './lib/live.js';
import * as mcp from './lib/mcp.js';
import * as files from './lib/files.js';
import * as judging from './lib/task/judging.js';
import { buildJournal } from './lib/journal.js';
import * as providers from './lib/models/providers.js';
import * as instant from './lib/instant.js';
import * as vision from './lib/task/vision.js';
import * as viewMap from './lib/view-map.js';
import * as anticipate from './lib/anticipate-run.js';
import * as scope from './lib/scope.js';
import * as skills from './lib/skills.js';
import * as access from './lib/access.js';
import * as i18n from './lib/i18n.js';
import { onIconClick } from './sw.js';

// Group mode (G0, test/scope.mjs): every call that touches a page is recorded with the tab's
// scope at that moment. hide: the call that only hides a pill that was there.
const realExec = chrome.scripting.executeScript.bind(chrome.scripting);
const realCss = chrome.scripting.insertCSS.bind(chrome.scripting);
const realShot = chrome.tabs.captureVisibleTab.bind(chrome.tabs);
const realAttach = chrome.debugger.attach.bind(chrome.debugger);
const realStreamId = chrome.tabCapture.getMediaStreamId.bind(chrome.tabCapture);
const realGroup = chrome.tabs.group.bind(chrome.tabs);
let touches = [];
let groupFails = null;
async function touch(api, tabId, hide = false) {
  if (tabId == null) return;
  touches.push({ api, tabId, hide, inScope: await scope.inScope(tabId).catch(() => false), at: Date.now() });
}
chrome.scripting.executeScript = async (o) => { await touch('executeScript', o?.target?.tabId, /show:\s*false/.test(String(o?.func ?? ''))); return realExec(o); };
chrome.scripting.insertCSS = async (o) => { await touch('insertCSS', o?.target?.tabId); return realCss(o); };
chrome.tabs.captureVisibleTab = async (windowId, o) => {
  const [shown] = await chrome.tabs.query(windowId == null ? { active: true, lastFocusedWindow: true } : { active: true, windowId }).catch(() => []);
  await touch('captureVisibleTab', shown?.id);
  return realShot(windowId, o);
};
chrome.debugger.attach = async (target, v) => { await touch('debugger.attach', target?.tabId); return realAttach(target, v); };
chrome.tabCapture.getMediaStreamId = async (o) => { await touch('tabCapture', o?.targetTabId); return realStreamId(o); };
// G7, G23: tabs.group refused with a given message (as by Opera), or for real again (null).
chrome.tabs.group = (o) => (groupFails ? Promise.reject(new Error(groupFails)) : realGroup(o));

// The test build keeps the "Démo" brain by default: existing
// scenarios talk to no one. The real extension, on the other hand, starts on
// Anthropic; tests that want a model set it
// explicitly (phase 3, phase 4, live test). settings.js reads this flag
// on the first settings load (no top-level await: Chrome handles it
// poorly in a service worker).
globalThis.__mokalTestBuild = true;

// Tests do not speak aloud: speech synthesis at zero volume (its events stay real).
globalThis.__mokalTtsVolume = 0;

// Lot 1 (Dec 20 2026): Drive is the only acting mode. The bench gives its consent once
// at startup; suites that test the consent itself withdraw it first.
queueMicrotask(() => settings.giveDriveConsent().catch(() => {}));

// The test build only talks to local servers: any other address
// (a real provider, for example) is refused before going out.
const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (input, init) => {
  const u = new URL(typeof input === 'string' ? input : input.url, location.href);
  if (u.protocol !== 'chrome-extension:' && !/^127\.0\.0\.[123]$/.test(u.hostname)) {
    return Promise.reject(new TypeError(`hôte interdit en test : ${u.host}`));
  }
  return realFetch(input, init);
};

async function tabByUrl(part) {
  // A tab just opened may not have its address yet when several Chromes run at once.
  for (let i = 0; ; i++) {
    const t = (await chrome.tabs.query({})).find((x) => x.url?.includes(part));
    if (t) return t;
    if (i >= 30) throw new Error(`aucun onglet ne contient ${part}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

globalThis.mokalTest = {
  files,
  judging,
  journal: (task) => buildJournal(task),
  act,
  capture,
  tasks,
  skills,
  observation,
  settings,
  keys,
  services,
  connect,
  // Lot 2: the key of a use goes to its service's slot (brain, stt).
  saveUseKey: async (use, key) => {
    const s = await settings.getSettings();
    const slot = { brain: services.brainSlot, stt: services.sttSlot }[use](s);
    return keys.saveKey(slot, key);
  },
  useKeyState: async (use) => {
    const s = await settings.getSettings();
    return keys.keyState({ brain: services.brainSlot, stt: services.sttSlot }[use](s));
  },
  http,
  fake,
  overlayMod,
  // #N number of the element named (or whose name contains the text) in the last read.
  nOf: (text) => {
    const items = observation.getLastObservation()?.obs.items ?? [];
    const it = items.find((x) => x.name === text) ?? items.find((x) => x.name?.includes(text));
    return it ? it.n : null;
  },
  // Phase 2 and 3 tests: their pages have secret fields, so they count as a
  // "sensitive page" since phase 4. Here consent is granted automatically (by
  // polling the state, not by subscribing: a subscriber would count as a panel).
  // The pause itself is tested by test/confirmations.mjs.
  autoAllowSensitive: (on = true) => {
    clearInterval(globalThis.__mokalAutoAllow);
    if (on) {
      globalThis.__mokalAutoAllow = setInterval(() => {
        if (tasks.getState().task?.pause?.code === 'sensitive_site') tasks.allowSensitive();
      }, 50);
    }
    return true;
  },
  // Overlay (phase 5), in the isolated world of each accessible frame.
  overlay: async (tabId) => (await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: () => globalThis.__mokalOverlay && { geometry: globalThis.__mokalOverlay.geometry(), pills: globalThis.__mokalOverlay.pills(), top: window === top },
  })).map((r) => ({ frameId: r.frameId, ...r.result })),
  // Color of a point of an image (by default the last one taken by look), in page CSS pixels.
  // tabCapture images have the stream's fixed format, with the page centered inside (bars).
  pixelOf: async (x, y, vw, vh, dataUrl = null) => {
    const url = dataUrl ?? tasks.getLastImage()?.dataUrl;
    if (!url) return null;
    const [head, b64] = url.split(',');
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: head.slice(5, head.indexOf(';')) }));
    const k = Math.min(bmp.width / vw, bmp.height / vh);
    const ox = (bmp.width - vw * k) / 2;
    const oy = (bmp.height - vh * k) / 2;
    const c = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
    c.drawImage(bmp, 0, 0);
    const d = c.getImageData(Math.round(ox + x * k), Math.round(oy + y * k), 1, 1).data;
    return { r: d[0], g: d[1], b: d[2], w: bmp.width, h: bmp.height };
  },
  drive,
  // Is our extension attached to this tab? (Only a session of ours
  // accepts a command: a true oracle, unlike getTargets.)
  debuggerOurs: async (tabId) => {
    try {
      await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', { expression: '1' });
      return true;
    } catch {
      return false;
    }
  },
  // Simulates Chrome closing for the keys: session memory is cleared.
  forgetSession: () => chrome.storage.session.remove('secrets'),
  // Everything the extension wrote to its storage ("absent sentinel" oracle).
  storageDump: async () => JSON.stringify([await chrome.storage.local.get(null), await chrome.storage.session.get(null)]),
  // The keyboard shortcut cannot be pressed via DevTools: we call its handler.
  command: (name, tab) => onCommand(name, tab),
  voice,
  tts,
  live,
  mcp,
  providers,
  instant,
  vision,
  viewMap,
  anticipate,
  access,
  i18n,
  scope: {
    inScope: (id) => scope.inScope(id),
    release: (id) => scope.release(id),
    boot: () => scope.boot(),
    // G21: what a browser restart clears (Mokal's session memory of its groups).
    forgetSession: () => chrome.storage.session.remove('scope'),
    state: async () => {
      const x = (await chrome.storage.session.get('scope')).scope ?? {};
      return { groups: x.groups ?? [], allowed: x.allowed ?? [], supported: x.supported ?? null };
    },
  },
  iconClick: (tab) => onIconClick(tab),
  // Reads in the page's isolated world without being counted (test oracle).
  raw: async (tabId, func, args = []) => (await realExec({ target: { tabId, frameIds: [0] }, func, args }).catch(() => []))[0]?.result ?? null,
  counts: () => touches,
  countReset: () => { touches = []; return true; },
  failGroup: (message) => { groupFails = message; return true; },
  liveLog: [],
  watchLive() { this.liveLog = []; live.subscribe((l) => this.liveLog.push({ t: Date.now(), status: l.status, listening: l.listening, partial: l.partial, message: l.message, waiting: l.waiting?.map((x) => x.text) ?? [] })); return true; },
  // Voice tracking for tests: each state pushed to the panel, timestamped.
  voiceLog: [],
  watchVoice() { this.voiceLog = []; voice.subscribe((v) => this.voiceLog.push({ t: Date.now(), status: v.status, speaking: v.speaking, level: v.level, message: v.message, heard: v.heard, partial: v.partial })); return true; },
  openPanel: (windowId) => chrome.sidePanel.open({ windowId }),
  endDrive,
  tabByUrl,
  pin: async (part) => pinTarget(await tabByUrl(part)),
  pinTab: async (id) => pinTarget(await chrome.tabs.get(id)),
  // Reads a value in the page (test oracle, main world).
  page: async (tabId, expression) => (await chrome.scripting.executeScript({
    target: { tabId }, world: 'MAIN', func: (e) => (0, eval)(e), args: [expression],
  }))[0].result,
  // Defense in depth: Drive called directly on a hidden page.
  driveOnHidden: async (tabId) => {
    try {
      await driveSession(tabId);
      await endDrive(tabId);
      return { ok: true };
    } catch (e) {
      return e.toJSON?.() ?? { ok: false, message: e.message };
    }
  },
  // Lot 0: one place to change for every suite. Drive with its consent given.
  useDrive: async () => {
    await settings.giveDriveConsent();
    return tasks.setMode('drive');
  },
  // The scripted brain of the local fake server (test/server.mjs), at that address.
  useFakeBrain: (url, model = 'mokal-script', extra = {}) => settings.setSettings({ provider: 'anthropic', anthropic: { baseUrl: url, model }, ...extra }),
};
