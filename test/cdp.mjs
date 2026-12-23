// Minimal DevTools client, no dependencies: Chrome is launched with
// --remote-debugging-pipe and we talk through its descriptors 3 (write)
// and 4 (read), JSON messages separated by a null byte.
// Always a dedicated profile (--user-data-dir): never the user's profile.

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export const CHROME = process.env.MOKAL_CHROME
  ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

// Dec 22 2026: the tests run in the background, always. Chrome's windowless mode is the same browser
// (extensions, side panel, captures) with nothing on the screen; a window placed off screen still
// took the keyboard from the person. MOKAL_SHOW=1: real windows, to watch a suite.
// Without a screen Chrome picks 800 × 600: we give it the screen and the window the suites had.
// shown: the tools run by hand that need a real window (live, qa-sites-reels).
const SHOWN = process.env.MOKAL_SHOW === '1';
const background = (extraArgs, shown) => (shown ? [] : [
  '--headless=new',
  '--screen-info={1920x1080 devicePixelRatio=1.25}',
  ...(extraArgs.some((a) => a.startsWith('--window-size=')) ? [] : ['--window-size=1050,796']),
]);

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Longest wait for one DevTools call (a page evaluation included).
export const SEND_TIMEOUT_MS = 120000;

// Edge sometimes relaunches its most recent version at startup (pending
// update): the first process exits and the pipe dies with it. For Edge,
// we therefore go through a port chosen by the browser (DevToolsActivePort file
// of the dedicated profile), over WebSocket (native in Node 22). MOKAL_CDP=pipe|port forces it.
const usePort = (binary, cdp) => (cdp ?? process.env.MOKAL_CDP ?? (/msedge/i.test(binary) ? 'port' : 'pipe')) === 'port';

// Shared Chrome for the bench (workstream T): run-all.mjs launches a single Chrome in
// "port" mode and writes its coordinates to a file (.profile/banc/banc.json) whose
// path it passes to the suites via MOKAL_ATTACH. A suite attaches to it instead of
// launching its own Chrome; on close, it does not close the browser but
// undoes what it created (see Browser.close).
export const ATTACH = process.env.MOKAL_ATTACH || null;

export const readBanc = (file = ATTACH) => JSON.parse(readFileSync(file, 'utf8'));

async function connect(port, path) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('connexion DevTools refusée')); });
  return ws;
}

export async function attach(file = ATTACH) {
  if (!file) throw new Error('attach : aucun fichier de banc (MOKAL_ATTACH)');
  const info = readBanc(file);
  const browser = new Browser(null, await connect(info.port, info.path));
  browser.shared = info;
  // What existed before the suite stays; everything that appears afterwards will be closed.
  const { targetInfos } = await browser.send('Target.getTargets');
  browser.before = new Set(targetInfos.map((t) => t.targetId));
  return browser;
}

export async function launch({ profile, extraArgs = [], binary = CHROME, cdp, shown = SHOWN }) {
  if (ATTACH) return attach(); // suite launched by the shared bench: the profile is not used
  if (!profile) throw new Error('profil dédié obligatoire');
  mkdirSync(profile, { recursive: true });
  const port = usePort(binary, cdp);
  const args = [
    `--user-data-dir=${profile}`,
    port ? '--remote-debugging-port=0' : '--remote-debugging-pipe',
    '--enable-unsafe-extension-debugging', // required for Extensions.loadUnpacked
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-sync',
    // Fake microphone: the tests never open a real microphone.
    '--use-fake-device-for-media-stream',
    // On Windows, a window covered by others counts as "hidden":
    // Mokal then paused (rightly so) depending on which windows happened to be open.
    '--disable-features=CalculateNativeWinOcclusion',
    ...background(extraArgs, shown),
    ...extraArgs,
    'about:blank',
  ];
  if (port) {
    rmSync(join(profile, 'DevToolsActivePort'), { force: true });
    const proc = spawn(binary, args, { stdio: 'ignore' });
    let file = null;
    const end = Date.now() + 20000;
    while (!file && Date.now() < end) {
      try { file = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n'); } catch { await sleep(100); }
    }
    if (!file) { proc.kill(); throw new Error('le navigateur n\'a pas ouvert de port de débogage'); }
    const endpoint = { port: Number(file[0].trim()), path: file[1].trim() };
    const browser = new Browser(proc, await connect(endpoint.port, endpoint.path));
    browser.endpoint = endpoint;
    browser.args = args;
    await browser.send('Browser.getVersion');
    return browser;
  }
  const proc = spawn(binary, args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const browser = new Browser(proc);
  await browser.send('Browser.getVersion'); // wait for the pipe to respond
  return browser;
}

export class Browser {
  #id = 0;
  #pending = new Map();
  #listeners = new Set();

  constructor(proc, ws = null) {
    this.proc = proc;
    if (ws) {
      this.ws = ws;
      this.out = { write: (s) => ws.send(s.slice(0, -1)) };
      ws.onmessage = (ev) => this.#dispatch(JSON.parse(ev.data));
      // The launched process may already have exited behind the relaunched version:
      // the end is when the connection closes.
      this.exited = new Promise((r) => { ws.onclose = r; });
      this.exited.then(() => {
        for (const p of this.#pending.values()) p.reject(new Error(`${p.method}: le navigateur s'est arrêté`));
        this.#pending.clear();
      });
      return;
    }
    this.out = proc.stdio[3];
    const input = proc.stdio[4];
    input.setEncoding('utf8');
    let buf = '';
    input.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\0')) >= 0) {
        const raw = buf.slice(0, i);
        buf = buf.slice(i + 1);
        this.#dispatch(JSON.parse(raw));
      }
    });
    this.exited = new Promise((r) => proc.on('exit', r));
    proc.on('exit', () => {
      for (const p of this.#pending.values()) p.reject(new Error(`${p.method}: Chrome s'est arrêté`));
      this.#pending.clear();
    });
  }

  #dispatch(msg) {
    if (msg.id !== undefined) {
      const p = this.#pending.get(msg.id);
      if (!p) return;
      this.#pending.delete(msg.id);
      if (msg.error) p.reject(Object.assign(new Error(`${p.method}: ${msg.error.message}`), { cdp: msg.error }));
      else p.resolve(msg.result);
      return;
    }
    // A session that goes away (target closed or restarted) gets no answer any more: its
    // pending calls fail at once instead of waiting for the timeout.
    if (msg.method === 'Target.detachedFromTarget') {
      for (const [id, p] of this.#pending) {
        if (p.sessionId && p.sessionId === msg.params?.sessionId) {
          this.#pending.delete(id);
          p.reject(new Error(`${p.method}: la cible s'est détachée (fermée ou redémarrée)`));
        }
      }
    }
    for (const l of this.#listeners) l(msg);
  }

  // Shared Chrome: what the suite loaded or opened, to undo it at the end.
  shared = null;
  before = null;
  #loaded = new Set();
  #sessions = new Set();

  send(method, params = {}, sessionId) {
    const id = ++this.#id;
    const msg = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    // Dec 20 2026: a call Chrome never answers (session of a target that went away, Chrome
    // stuck) used to wait forever, and the suite died at the bench's 10-minute limit with an
    // empty log. It now fails after SEND_TIMEOUT_MS, naming the call.
    const p = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.#pending.delete(id)) return;
        reject(new Error(`${method}: pas de réponse de Chrome après ${SEND_TIMEOUT_MS / 1000} s`));
      }, SEND_TIMEOUT_MS);
      const done = (fn) => (v) => { clearTimeout(timer); fn(v); };
      this.#pending.set(id, { resolve: done(resolve), reject: done(reject), method, sessionId });
      this.out.write(JSON.stringify(msg) + '\0');
    });
    if (!this.shared) return p;
    return p.then((r) => {
      if (method === 'Extensions.loadUnpacked' && r?.id) this.#loaded.add(r.id);
      if (method === 'Extensions.uninstall') this.#loaded.delete(params.id);
      if (method === 'Target.attachToTarget' && r?.sessionId) this.#sessions.add(r.sessionId);
      if (method === 'Target.detachFromTarget') this.#sessions.delete(params.sessionId);
      return r;
    });
  }

  // Undoes what the suite created in the shared Chrome; returns what was
  // cleaned up (for the bench log). Each step is attempted even if another fails.
  async #cleanup() {
    const done = { sessions: 0, extensions: [], cibles: [], erreurs: [] };
    const tryIt = async (what, fn) => { try { await fn(); } catch (e) { done.erreurs.push(`${what}: ${e.message}`); } };
    for (const sessionId of [...this.#sessions]) {
      await tryIt('détacher', () => this.send('Target.detachFromTarget', { sessionId }).catch(() => {}));
      done.sessions++;
    }
    for (const id of [...this.#loaded]) {
      await tryIt(`désinstaller ${id}`, () => this.send('Extensions.uninstall', { id }));
      done.extensions.push(id);
    }
    await tryIt('cibles', async () => {
      const { targetInfos } = await this.send('Target.getTargets');
      for (const t of targetInfos) {
        if (this.before.has(t.targetId) || t.type === 'browser' || t.type === 'service_worker') continue;
        await this.send('Target.closeTarget', { targetId: t.targetId }).then(
          () => done.cibles.push(`${t.type} ${t.url.slice(0, 80)}`), () => {});
      }
    });
    await tryIt('permissions', () => this.send('Browser.resetPermissions'));
    return done;
  }

  on(fn) {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  async attach(targetId) {
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    return new Session(this, sessionId, targetId);
  }

  async waitTarget(pred, ms = 15000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const { targetInfos } = await this.send('Target.getTargets');
      const t = targetInfos.find(pred);
      if (t) return t;
      await sleep(100);
    }
    throw new Error(`cible introuvable après ${ms} ms`);
  }

  async extensionWorker(extId, ms) {
    return this.waitTarget(
      (t) => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${extId}/`), ms);
  }

  async close() {
    if (this.shared) {
      // Shared Chrome: we don't close it, we only undo what the suite created.
      this.cleaned = await this.#cleanup().catch((e) => ({ erreurs: [e.message] }));
      if (this.cleaned.erreurs?.length) console.warn('nettoyage incomplet :', this.cleaned.erreurs.join(' ; '));
      this.ws.close();
      await Promise.race([this.exited, sleep(2000)]);
      return;
    }
    try { await Promise.race([this.send('Browser.close'), sleep(3000)]); } catch { /* already closed */ }
    await Promise.race([this.exited, sleep(5000)]);
    if (this.proc.exitCode === null) this.proc.kill();
    if (this.ws) await sleep(1500); // the relaunched version finishes closing
  }
}

export class Session {
  constructor(browser, sessionId, targetId) {
    Object.assign(this, { browser, sessionId, targetId });
  }

  send(method, params = {}) {
    return this.browser.send(method, params, this.sessionId);
  }

  async evaluate(expression, { userGesture = false } = {}) {
    const r = await this.send('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true, userGesture,
    });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error(d.exception?.description ?? d.text);
    }
    return r.result.value;
  }

  detach() {
    return this.browser.send('Target.detachFromTarget', { sessionId: this.sessionId });
  }
}
