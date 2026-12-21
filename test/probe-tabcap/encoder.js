// Dedicated worker: encodes a VideoFrame as JPEG, outside the offscreen document.
self.onmessage = async ({ data: { id, frame } }) => {
  const t0 = performance.now();
  const c = new OffscreenCanvas(frame.displayWidth, frame.displayHeight);
  c.getContext('2d').drawImage(frame, 0, 0);
  frame.close();
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
  self.postMessage({ id, size: blob.size, encodageMs: performance.now() - t0 });
};
