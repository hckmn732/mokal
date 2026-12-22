// A made-up page, light or dark: rows of "words" of three sizes, coloured badges, bars, rules.
// Nothing of it is shown or sent. Composing it a few times first is what makes Chrome run the
// composer (legible.js) at full speed: measured Dec 22 2026, the first real image of a busy page
// goes from 270 to 190 ms.
export function samplePage(w, h, dark) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, o = 0; i < w * h; i++, o += 4) {
    const s = dark ? 12 + Math.floor(((i % w) * 30) / w) : 255;
    data[o] = s;
    data[o + 1] = s;
    data[o + 2] = dark ? s + 10 : s;
    data[o + 3] = 255;
  }
  const box = (x0, y0, x1, y1, r, g, b) => {
    for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) {
      for (let x = Math.max(0, x0), o = (y * w + x) * 4; x < Math.min(w, x1); x++, o += 4) { data[o] = r; data[o + 1] = g; data[o + 2] = b; }
    }
  };
  const ink = dark ? 225 : 35;
  const line = (x0, y0, x1, y1) => box(x0, y0, x1, y1, ink, ink, ink);
  let seed = 7;
  const pick = (n) => { seed = (seed * 16807) % 2147483647; return seed % n; };
  const word = (x, y, u, letters) => { // strokes placed as in letters, u times a small text
    const thick = u > 1 ? 2 : 1;
    for (let k = 0; k < letters; k++, x += 5 * u) {
      if (pick(3)) line(x, y, x + thick, y + 7 * u);
      if (pick(2)) line(x, y, x + 4 * u, y + thick);
      if (pick(2)) line(x, y + 3 * u, x + 4 * u, y + 3 * u + thick);
      if (pick(2)) line(x + 4 * u - thick, y, x + 4 * u, y + 7 * u);
    }
    return x + 9;
  };
  word(24, 14, 3, 14);
  for (let y = 52, i = 0; y < h - 24; y += 34, i++) {
    const rule = dark ? 45 : 215;
    box(20, y - 6, w - 20, y - 5, rule, rule, rule);
    box(24, y, 46, y + 22, ((i * 67) % 200) + 40, ((i * 31) % 200) + 30, 150);
    word(31, y + 7, 1, 2);
    for (let x = 60; x < w * 0.55;) x = word(x, y, 1, 2 + pick(7));
    for (let x = 60; x < w * 0.4;) x = word(x, y + 13, 1, 2 + pick(9));
    const bar = Math.floor(w * 0.6);
    box(bar, y + 6, bar + pick(120), y + 12, 240, 95, 160);
    word(Math.floor(w * 0.8), y + 3, 2, 4);
  }
  return { w, h, data };
}
