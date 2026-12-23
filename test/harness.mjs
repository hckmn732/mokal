// Tools shared by the measurement harnesses: recreated dedicated profile, local server,
// loading of a measurement extension, waiting for its service worker.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ATTACH, attach, launch, readBanc, sleep } from './cdp.mjs';
import { startServer } from './server.mjs';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RESULTS = join(ROOT, 'test', 'results');

export async function setup({ name, probe, extraArgs = [], shown }) {
  if (ATTACH) return setupShared({ probe, extraArgs });
  const profile = join(ROOT, '.profile', name);
  rmSync(profile, { recursive: true, force: true });
  const server = await startServer(); // port: MOKAL_PORT, otherwise 8790 (see server.mjs)
  const b = await launch({ profile, extraArgs, shown });
  const version = (await b.send('Browser.getVersion')).product;
  const { id } = await b.send('Extensions.loadUnpacked', { path: probe });
  if (id !== extIdForPath(probe)) console.warn(`identifiant calculé ${extIdForPath(probe)} ≠ identifiant réel ${id}`);
  const swInfo = await b.extensionWorker(id);
  return { server, b, id, swInfo, version };
}

// Shared Chrome (MOKAL_ATTACH, see cdp.mjs): no profile and no launch.
// The suite's options must already be those of the shared Chrome: otherwise,
// a clear error rather than a test run without the option it assumes.
async function setupShared({ probe, extraArgs }) {
  const info = readBanc();
  const missing = extraArgs.filter((a) => !info.args.includes(a));
  if (missing.length) throw new Error(`option(s) absente(s) du Chrome partagé : ${missing.join(' ')}`);
  const server = await startServer();
  const b = await attach();
  try {
    const version = (await b.send('Browser.getVersion')).product;
    // A crashed suite may have left the bench extension behind: we start from empty storage.
    await b.send('Extensions.uninstall', { id: extIdForPath(probe) }).catch(() => {});
    // One window per suite; its tabs open there (closed by teardown).
    await b.send('Target.createTarget', { url: 'about:blank', newWindow: true });
    const { id } = await b.send('Extensions.loadUnpacked', { path: probe });
    if (id !== extIdForPath(probe)) console.warn(`identifiant calculé ${extIdForPath(probe)} ≠ identifiant réel ${id}`);
    const swInfo = await b.extensionWorker(id);
    return { server, b, id, swInfo, version };
  } catch (e) {
    await b.close();
    await server.close();
    throw e;
  }
}

export async function teardown({ server, b }) {
  await b.close();
  await server.close();
}

// The worker exists before it has finished evaluating its module: we wait for the probe.
export async function attachProbe({ b, swInfo }) {
  const sw = await b.attach(swInfo.targetId);
  for (let i = 0; i < 50; i++) {
    if (await sw.evaluate('typeof globalThis.probe') === 'object') return sw;
    await sleep(100);
  }
  throw new Error("la sonde ne s'est pas initialisée");
}

export const tab = (b, url, background = false) => b.send('Target.createTarget', { url, background });

export function save(name, data) {
  mkdirSync(RESULTS, { recursive: true });
  const file = join(RESULTS, `${name}.json`);
  writeFileSync(file, JSON.stringify(data, null, 2));
  console.log(JSON.stringify(data, null, 2));
  console.log(`\n-> ${file}`);
}

// ID of an unpacked extension: it is derived from its folder's path
// (SHA-256 of the path, in UTF-16 on Windows with an uppercase drive letter;
// first 32 hex digits mapped to a–p). No more need to launch Chrome
// once to read it. setup() checks they are equal on every launch.
export function extIdForPath(dir) {
  let abs = resolve(dir);
  if (process.platform === 'win32') abs = abs.replace(/^[a-z]:/, (d) => d.toUpperCase());
  const bytes = Buffer.from(abs, process.platform === 'win32' ? 'utf16le' : 'utf8');
  const hex = createHash('sha256').update(bytes).digest('hex').slice(0, 32);
  return [...hex].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
}
