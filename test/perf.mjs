// Performance measurements: leads for the five weaknesses noted after phase 0.
//   node test/perf.mjs capture drive wake bigpage hidden
// Dedicated profile recreated for each measurement, local pages only, no key.

import { join } from 'node:path';
import { sleep } from './cdp.mjs';
import { ROOT, setup, teardown, attachProbe, tab, save } from './harness.mjs';

const PROBE = join(ROOT, 'test', 'probe-perf');

async function withProbe(name, fn) {
  const ctx = await setup({ name: `perf-${name}`, probe: PROBE });
  try {
    return { navigateur: ctx.version, ...(await fn(ctx)) };
  } finally {
    await teardown(ctx);
  }
}

async function capture() {
  return withProbe('capture', async (ctx) => {
    await tab(ctx.b, ctx.server.url('/pages/big.html?n=300&id=fg'));
    await tab(ctx.b, ctx.server.url('/pages/big.html?n=300&id=bg'), true);
    await sleep(2000);
    const sw = await attachProbe(ctx);
    return { capture: await sw.evaluate('probe.capture()') };
  });
}

async function drive() {
  return withProbe('drive', async (ctx) => {
    await tab(ctx.b, ctx.server.url('/pages/trusted.html?id=fg'));
    for (const n of ['simple', 'emulationDuFocus', 'cycleDeVieActif', 'fenetreAPartNonFocalisee']) {
      await tab(ctx.b, ctx.server.url(`/pages/trusted.html?id=bg-${n}`), true);
    }
    await sleep(2000);
    const sw = await attachProbe(ctx);
    return {
      premierPlan: await sw.evaluate('probe.drive()'),
      arrierePlan: await sw.evaluate('probe.driveBackground()'),
    };
  });
}

async function drive2() {
  return withProbe('drive2', async (ctx) => {
    await tab(ctx.b, ctx.server.url('/pages/trusted.html?id=fg'));
    for (const n of ['bg-deep', 'cap-png', 'cap-jpeg70_rapide']) {
      await tab(ctx.b, ctx.server.url(`/pages/trusted.html?id=${n}`), true);
    }
    await sleep(2000);
    const sw = await attachProbe(ctx);
    return {
      emulationDuFocus: await sw.evaluate('probe.focusEmulationDeep()'),
      captureOngletCache: await sw.evaluate('probe.hiddenCapture()'),
    };
  });
}

// Wake-up: the harness detaches from the worker (an attached DevTools would keep it alive),
// waits for it to stop, then calls it from an extension page.
async function wake() {
  return withProbe('wake', async (ctx) => {
    const { b, id } = ctx;
    let workerId = ctx.swInfo.targetId;
    const stops = [];
    b.on((m) => {
      if (m.method === 'Target.targetDestroyed' && m.params.targetId === workerId) stops.push(Date.now());
      if (m.method === 'Target.targetCreated' && m.params.targetInfo.type === 'service_worker'
        && m.params.targetInfo.url.startsWith(`chrome-extension://${id}/`)) workerId = m.params.targetInfo.targetId;
    });
    await b.send('Target.setDiscoverTargets', { discover: true });
    const sw = await attachProbe(ctx);
    await sw.detach();
    const { targetId } = await tab(b, `chrome-extension://${id}/ping.html`);
    await sleep(500);
    const page = await b.attach(targetId);
    const call = (cmd, extra = {}) => page.evaluate(`(async () => {
      const t0 = performance.now();
      const r = await chrome.runtime.sendMessage(${JSON.stringify({ cmd, ...extra })});
      return { allerRetourMs: Math.round((performance.now() - t0) * 10) / 10, ...(typeof r === 'object' ? r : { r }) };
    })()`);
    const waitStop = async () => {
      const n = stops.length;
      const end = Date.now() + 60000;
      while (stops.length === n && Date.now() < end) await sleep(500);
      return stops.length > n;
    };

    const out = {};
    out.arretConstate1 = await waitStop();
    out.appelAFroid = await call('ping');
    out.appelsAChaud = [];
    for (let i = 0; i < 5; i++) out.appelsAChaud.push((await call('ping')).allerRetourMs);
    await call('seed', { kb: 200 });
    out.arretConstate2 = await waitStop();
    out.reprise200koAFroid = await call('restore');
    out.reprise200koAChaud = await call('restore');
    return { reveil: out };
  });
}

async function bigpage() {
  return withProbe('bigpage', async (ctx) => {
    const sw = await attachProbe(ctx);
    const out = {};
    for (const n of [200, 2000, 10000]) {
      await tab(ctx.b, ctx.server.url(`/pages/big.html?n=${n}&id=big`));
      await sleep(n >= 10000 ? 5000 : 2000);
      out[`lignes_${n}`] = await sw.evaluate(`probe.bigpage(${n})`);
    }
    return { grandesPages: out };
  });
}

async function hidden() {
  return withProbe('hidden', async (ctx) => {
    await tab(ctx.b, ctx.server.url('/pages/anim.html?id=fg'));
    await tab(ctx.b, ctx.server.url('/pages/anim.html?id=bg'), true);
    await sleep(2000);
    const sw = await attachProbe(ctx);
    return { ongletCache: await sw.evaluate('probe.hidden()') };
  });
}

async function inputs() {
  return withProbe('inputs', async (ctx) => {
    await tab(ctx.b, ctx.server.url('/pages/index.html'));
    const sw = await attachProbe(ctx);
    return { entreesOngletCache: await sw.evaluate('probe.hiddenInputMatrix()') };
  });
}

async function reliability() {
  return withProbe('reliability', async (ctx) => {
    await tab(ctx.b, ctx.server.url('/pages/index.html'));
    const sw = await attachProbe(ctx);
    return { fiabiliteCapture: await sw.evaluate('probe.hiddenCaptureReliability()') };
  });
}

// tabCapture requires the extension to have been invoked on the tab (icon click).
// For the automated trial, --allowlisted-extension-id lifts this requirement;
// the ID of an unpacked extension depends on its path, hence a
// first launch to read it.
async function tabcap() {
  const probe = join(ROOT, 'test', 'probe-tabcap');
  const first = await setup({ name: 'perf-tabcap-id', probe });
  const { id } = first;
  await teardown(first);
  const ctx = await setup({ name: 'perf-tabcap', probe, extraArgs: [`--allowlisted-extension-id=${id}`] });
  try {
    if (ctx.id !== id) throw new Error(`identifiant changé : ${id} puis ${ctx.id}`);
    await tab(ctx.b, ctx.server.url('/pages/anim.html?id=fg'));
    await sleep(1500);
    const sw = await attachProbe(ctx);
    return { navigateur: ctx.version, captureOnglet: await sw.evaluate('probe.tabcap()') };
  } finally {
    await teardown(ctx);
  }
}

const RUNS = { capture, drive, drive2, wake, bigpage, hidden, inputs, reliability, tabcap };
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(RUNS);
for (const name of names) {
  if (!RUNS[name]) throw new Error(`mesure inconnue : ${name}`);
  save(`perf-${name}`, await RUNS[name]());
}
