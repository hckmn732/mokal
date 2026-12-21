// Builds the Mokal icons (16, 32, 48, 128 px) as PNG with the test bench's own Chrome
// (test/cdp.mjs): no dependency. The icon is the logo, tools/mokal.svg: the white mark on a
// round badge in the accent gradient of app/tokens.css (--grad), as the app shows it.
// One render per size (not a reduction of the 128), transparent background. The PNG files
// are committed; run again only when the logo changes:
//   node tools/icons.mjs
// In 16 and 32 px, the sparks (a 3.5-unit stroke, under half a pixel) are left out: they
// would only blur the cursor.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sleep } from '../test/cdp.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'extension', 'icons');
const SVG = readFileSync(join(ROOT, 'tools', 'mokal.svg'), 'utf8');
const SPARKS = /<path d="M89 69[^>]*\/>/;
const SIZES = [16, 32, 48, 128];
if (!SPARKS.test(SVG)) throw new Error('tools/mokal.svg: the sparks path was not found');
mkdirSync(OUT, { recursive: true });
const browser = await launch({ profile: join(ROOT, '.profile', 'icons') });
try {
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  const page = await browser.attach(targetId);
  await page.send('Page.enable');
  await page.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  for (const size of SIZES) {
    const svg = size <= 32 ? SVG.replace(SPARKS, '') : SVG;
    await page.send('Emulation.setDeviceMetricsOverride', { width: size, height: size, deviceScaleFactor: 1, mobile: false });
    const src = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
    const html = `<!doctype html><html><body style="margin:0;background:transparent"><img src="${src}" width="${size}" height="${size}" style="display:block"></body></html>`;
    await page.send('Page.navigate', { url: `data:text/html;base64,${Buffer.from(html).toString('base64')}` });
    await sleep(400);
    const { data } = await page.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: size, height: size, scale: 1 } });
    writeFileSync(join(OUT, `icon-${size}.png`), Buffer.from(data, 'base64'));
    console.log(`icons/icon-${size}.png`);
  }
} finally {
  await browser.close();
}
