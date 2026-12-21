// Reads the chrome.tabCapture stream. Two readings compared:
//  - ImageCapture.grabFrame (waits for a fresh frame);
//  - MediaStreamTrackProcessor: each frame is read as soon as it arrives and the
//    last one is kept, so a capture waits for nothing.

let stream = null;
let capture = null;
let latest = null; // { frame: VideoFrame, at: Date.now() }
let reading = false;
let frames = 0;
const r1 = (x) => Math.round(x * 10) / 10;

chrome.runtime.onMessage.addListener((m, _sender, reply) => {
  if (m?.target !== 'offscreen') return;
  const handlers = { start, grab, grabLatest, grabWorker, waitRed, stop };
  const h = handlers[m.cmd];
  if (!h) return;
  h(m).then(reply, (e) => reply({ erreur: `${e.name}: ${e.message}` }));
  return true;
});

async function start({ streamId }) {
  const t0 = performance.now();
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId, maxWidth: 1280, maxHeight: 800, maxFrameRate: 30 } },
  });
  const track = stream.getVideoTracks()[0];
  capture = new ImageCapture(track);
  const out = { processeurDisponible: typeof MediaStreamTrackProcessor === 'function' };
  if (out.processeurDisponible) {
    const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
    reading = true;
    (async () => {
      while (reading) {
        const { value, done } = await reader.read();
        if (done) break;
        frames++;
        latest?.frame.close();
        latest = { frame: value, at: Date.now() };
      }
    })();
    while (!latest && performance.now() - t0 < 3000) await new Promise((r) => setTimeout(r, 5));
    out.premiereImageMs = r1(performance.now() - t0);
    out.largeur = latest?.frame.displayWidth;
    out.hauteur = latest?.frame.displayHeight;
  }
  return out;
}

async function encode(source, w, h) {
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d').drawImage(source, 0, 0);
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
}

async function measure(fn) {
  const ms = [];
  let octets = 0;
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    octets = (await fn()).size;
    ms.push(performance.now() - t0);
  }
  ms.sort((a, b) => a - b);
  return { medMs: r1(ms[2]), minMs: r1(ms[0]), maxMs: r1(ms[4]), octets };
}

async function grab() {
  return measure(async () => {
    const bmp = await capture.grabFrame();
    return encode(bmp, bmp.width, bmp.height);
  });
}

async function grabLatest() {
  if (!latest) return { erreur: 'aucune image reçue' };
  return measure(() => encode(latest.frame, latest.frame.displayWidth, latest.frame.displayHeight));
}

let worker = null;
let nextId = 0;
const waiters = new Map();
function encodeInWorker(frame) {
  if (!worker) {
    worker = new Worker('encoder.js');
    worker.onmessage = ({ data }) => { waiters.get(data.id)?.(data); waiters.delete(data.id); };
  }
  const id = ++nextId;
  return new Promise((resolve) => {
    waiters.set(id, resolve);
    worker.postMessage({ id, frame }, [frame]);
  });
}

async function grabWorker() {
  if (!latest) return { erreur: 'aucune image reçue' };
  const ms = [];
  let last;
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    last = await encodeInWorker(latest.frame.clone());
    ms.push(performance.now() - t0);
  }
  ms.sort((a, b) => a - b);
  return { medMs: r1(ms[2]), minMs: r1(ms[0]), maxMs: r1(ms[4]), octets: last.size, encodageDansLeWorkerMs: r1(last.encodageMs) };
}

async function waitRed({ since }) {
  const end = Date.now() + 3000;
  const c = new OffscreenCanvas(1, 1);
  const g = c.getContext('2d', { willReadFrequently: true });
  let checked = null;
  while (Date.now() < end) {
    if (latest && latest !== checked && latest.at >= since) {
      checked = latest;
      const f = latest.frame;
      g.drawImage(f, f.displayWidth >> 1, f.displayHeight >> 1, 1, 1, 0, 0, 1, 1);
      const [r, gr, b] = g.getImageData(0, 0, 1, 1).data;
      if (r > 200 && gr < 60 && b < 60) return latest.at;
    }
    await new Promise((r) => setTimeout(r, 2));
  }
  return 'aucune image rouge en 3 s';
}

async function stop() {
  reading = false;
  latest?.frame.close();
  latest = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  capture = null;
  worker?.terminate();
  worker = null;
  return { imagesRecues: frames };
}
