// Input that grows with its text, shared by the panel and the floating bar (Dec 20 2026).
// The choice is measured at the whole width (the "multi" layout), so it never flips back and
// forth at every key: text that fits on one line there stays on the buttons' line ("single":
// one line, no wrap, no scrollbar); more than one line, or a line break, takes the whole width
// with the buttons under it ("multi"). The scrollbar only shows beyond the maximum height.
export function fitInput(ta, box, max) {
  box.classList.remove('single');
  box.classList.add('multi');
  ta.style.height = 'auto';
  const cs = getComputedStyle(ta);
  const oneLine = parseFloat(cs.lineHeight) + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  const multi = ta.value !== '' && (ta.value.includes('\n') || ta.scrollHeight > oneLine + 2);
  box.classList.toggle('multi', multi);
  box.classList.toggle('single', ta.value !== '' && !multi);
  ta.style.height = multi ? `${Math.min(ta.scrollHeight, max)}px` : '';
  ta.style.overflowY = multi && ta.scrollHeight > max ? 'auto' : 'hidden';
}
