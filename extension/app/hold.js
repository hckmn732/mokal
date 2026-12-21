// "Hold to confirm" (phase 15): an action that commits (send, buy, delete,
// download) is confirmed by holding the button for HOLD_MS, with the mouse or
// the keyboard (Space or Enter held down). A simple click is not enough.
export const HOLD_MS = 1000;

// active(): holding is required right now; onDone: held to the end;
// onShort: released before the end (we explain the gesture).
export function holdButton(button, { active, onDone, onShort, ms = HOLD_MS }) {
  let t0 = 0;
  let timer = 0;
  const reset = () => { clearInterval(timer); t0 = 0; button.style.setProperty('--p', '0'); button.classList.remove('holding'); };
  const stop = () => { if (!t0) return; reset(); onShort?.(); };
  const start = () => {
    if (t0 || !active()) return;
    t0 = performance.now();
    button.classList.add('holding');
    timer = setInterval(() => {
      if (!active()) { reset(); return; }
      const p = Math.min(1, (performance.now() - t0) / ms);
      button.style.setProperty('--p', String(p));
      if (p >= 1) { reset(); onDone(); }
    }, 30);
  };
  // The button captures the pointer while pressed: if the layout moves, only the
  // release counts.
  button.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    try { button.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    start();
  });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(t, stop);
  const isKey = (e) => e.key === ' ' || e.key === 'Enter';
  button.addEventListener('keydown', (e) => {
    if (!active() || !isKey(e)) return;
    e.preventDefault();
    if (!e.repeat) start();
  });
  button.addEventListener('keyup', (e) => {
    if (!active() || !isKey(e)) return;
    e.preventDefault();
    stop();
  });
}
