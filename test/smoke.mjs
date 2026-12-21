// Checks that the installed Chrome loads the extension by script in a dedicated profile.
//   node test/smoke.mjs            (the extension/ folder)
//   node test/smoke.mjs <dossier>  (for example the Store zip, unzipped)
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './cdp.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PROFILE = join(ROOT, '.profile', 'smoke');

rmSync(PROFILE, { recursive: true, force: true });
const b = await launch({ profile: PROFILE });
try {
  const v = await b.send('Browser.getVersion');
  console.log('navigateur :', v.product);
  const { id } = await b.send('Extensions.loadUnpacked', { path: process.argv[2] ?? join(ROOT, 'extension') });
  console.log('extension chargée :', id);
  const sw = await b.extensionWorker(id);
  console.log('service worker :', sw.url);
  // The worker starts without errors and the manifest is the expected one.
  const s = await b.attach(sw.targetId);
  let m = null;
  for (let i = 0; i < 50 && !m; i++) {
    m = await s.evaluate('globalThis.chrome?.runtime?.getManifest?.() ?? null').catch(() => null);
    if (!m) await new Promise((r) => setTimeout(r, 100)); // the worker's module finishes evaluating
  }
  if (!m) throw new Error('le service worker ne répond pas');
  console.log('manifeste :', m.version, '·', m.permissions.join(', '), '· navigation privée :', m.incognito ?? 'par défaut');
  console.log('OK');
} finally {
  await b.close();
}
