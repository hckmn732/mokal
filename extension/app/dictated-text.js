// The dictated text, written in the request box while you speak (Dec 22 2026). Shared by the
// panel and the floating bar. The worker (lib/voice.js) gives the text heard so far; this module
// only shows it. The request itself leaves from the worker at the end of the take, as before.
//  - A box that already holds your own text is never touched: render() returns the dictated text
//    instead, to be shown elsewhere.
//  - Correcting the text while you speak: the microphone closes, the text is yours, nothing leaves
//    until you send it. While the end of the take is being transcribed, the box is read-only.
//  - Enter (or the send button) while you speak ends the take, which leaves once.
export function dictatedText(box, { send, changed }) {
  let shown = null; // our text in the box; null when the box is yours
  const write = (text) => {
    box.value = text;
    changed();
    box.scrollTop = box.scrollHeight; // the last words stay in view
    box.scrollLeft = box.scrollWidth;
  };
  box.addEventListener('input', () => {
    if (shown === null) return;
    shown = null;
    send({ cmd: 'mic.stop', cancel: true });
  });
  return {
    active: () => shown !== null,
    render(v, here) {
      const text = here ? v?.partial ?? '' : '';
      if (shown !== null && box.value !== shown) shown = null; // emptied elsewhere (new discussion)
      if (!text) {
        if (shown !== null) { shown = null; write(''); }
      } else if (shown !== null || !box.value) {
        if (shown !== text) { shown = text; write(text); }
      }
      box.readOnly = shown !== null && !v.takeId;
      return text && shown === null ? text : null;
    },
    // True when the text in the box is the dictated one: its sending is the take's.
    submit(v) {
      if (shown === null) return false;
      if (v?.takeId) send({ cmd: 'mic.stop' });
      return true;
    },
  };
}
