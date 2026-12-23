// Placement of Guide shapes. Pure, tested on its own.
// Classic script (injected into the page before page-overlay.js): it defines
// globalThis.__mokalShapes. The tests load it in a vm context.
//
// A shape lands on the element's rectangle, never on made-up
// coordinates: the model designates #N, the page gives the rectangle.
//   highlight  frame around the element (margin PAD)
//   circle     ellipse containing the whole rectangle (corners included)
//   point      dot at the center of the element
//   arrow      arrow coming from the clearest side, tip at GAP from the edge
// The optional label stays on screen.
(function (root) {
  if (root.__mokalShapes) return;

  const PAD = 4;
  const GAP = 6;
  const ARROW = 90;
  const LABEL_H = 22; // Lagon label (Lagon-Page-Guide mockup): small chip
  const MARGIN = 4;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const labelWidth = (text) => Math.min(260, 18 + 6.6 * String(text).length);

  // Label near an anchor point, on the requested side, without leaving the screen.
  function placeLabel(text, ax, ay, side, vp) {
    const w = labelWidth(text);
    let x = ax - w / 2;
    let y = side === 'above' ? ay - LABEL_H - 8 : ay + 8;
    if (side === 'left') { x = ax - w - 8; y = ay - LABEL_H / 2; }
    if (side === 'right') { x = ax + 8; y = ay - LABEL_H / 2; }
    return {
      x: clamp(x, MARGIN, Math.max(MARGIN, vp.w - w - MARGIN)),
      y: clamp(y, MARGIN, Math.max(MARGIN, vp.h - LABEL_H - MARGIN)),
      w,
      h: LABEL_H,
      text: String(text),
    };
  }

  // r: [x, y, w, h] in the frame's coordinate system; vp: { w, h } of that frame.
  function layout(kind, r, vp, label) {
    const [x, y, w, h] = r;
    const cx = x + w / 2;
    const cy = y + h / 2;
    const room = { above: y, below: vp.h - (y + h), left: x, right: vp.w - (x + w) };
    const vertical = room.below >= room.above ? 'below' : 'above';
    const out = { kind };
    switch (kind) {
      case 'highlight':
        out.box = { x: x - PAD, y: y - PAD, w: w + 2 * PAD, h: h + 2 * PAD };
        if (label) out.label = placeLabel(label, cx, vertical === 'below' ? y + h + PAD : y - PAD, vertical, vp);
        break;
      case 'circle':
        // The ellipse of the same shape passing through the corners has radii w/√2 and h/√2.
        out.ellipse = { cx, cy, rx: (w / 2) * Math.SQRT2 + PAD, ry: (h / 2) * Math.SQRT2 + PAD };
        if (label) out.label = placeLabel(label, cx, vertical === 'below' ? cy + out.ellipse.ry : cy - out.ellipse.ry, vertical, vp);
        break;
      case 'point':
        out.dot = { x: cx, y: cy, r: 9 };
        if (label) out.label = placeLabel(label, cx, vertical === 'below' ? y + h : y, vertical, vp);
        break;
      case 'arrow': {
        // The clearest side; the arrow starts there and stops at GAP from the edge.
        const side = Object.entries(room).sort((a, b) => b[1] - a[1])[0][0];
        const len = clamp(room[side] - GAP - MARGIN, 24, ARROW);
        let tip;
        let tail;
        if (side === 'left') { tip = { x: x - GAP, y: cy }; tail = { x: tip.x - len, y: cy }; }
        if (side === 'right') { tip = { x: x + w + GAP, y: cy }; tail = { x: tip.x + len, y: cy }; }
        if (side === 'above') { tip = { x: cx, y: y - GAP }; tail = { x: cx, y: tip.y - len }; }
        if (side === 'below') { tip = { x: cx, y: y + h + GAP }; tail = { x: cx, y: tip.y + len }; }
        out.arrow = { x1: tail.x, y1: tail.y, x2: tip.x, y2: tip.y, side };
        if (label) out.label = placeLabel(label, tail.x, tail.y, side, vp);
        break;
      }
      default:
        return null;
    }
    return out;
  }

  // --- Annotations (page-annotations.js) -------------------------------------
  // A point drawn when its content was at `from`, now that it is at `now`. scales: what is drawn
  // inside grows with it (an image, a chart); a block of text that grows does not stretch.
  function follow(p, from, now, scales) {
    const kx = scales && from.w ? now.w / from.w : 1;
    const ky = scales && from.h ? now.h / from.h : 1;
    return { x: now.x + (p.x - from.x) * kx, y: now.y + (p.y - from.y) * ky };
  }

  // Two pictures of a drawing area (RGBA, same size): the share of what was drawn in the first one
  // that is no longer there in the second, from 0 to 1. A chart that moves loses nearly all of it;
  // a stroke added with the site's own pen, almost nothing. null: nothing was drawn.
  const DIFF = 60; // sum of the four channels
  const INK_MIN = 12; // pixels
  function inkLost(before, after) {
    const far = (a, i, b, j) => Math.abs(a[i] - b[j]) + Math.abs(a[i + 1] - b[j + 1]) + Math.abs(a[i + 2] - b[j + 2]) + Math.abs(a[i + 3] - b[j + 3]) > DIFF;
    // The background: the most frequent colour.
    const seen = new Map();
    let bg = 0;
    let most = 0;
    for (let i = 0; i < before.length; i += 4) {
      const key = ((before[i] >> 4) << 12) | ((before[i + 1] >> 4) << 8) | ((before[i + 2] >> 4) << 4) | (before[i + 3] >> 4);
      const c = (seen.get(key) ?? 0) + 1;
      seen.set(key, c);
      if (c > most) { most = c; bg = i; }
    }
    let ink = 0;
    let lost = 0;
    for (let i = 0; i < before.length; i += 4) {
      if (!far(before, i, before, bg)) continue;
      ink++;
      if (far(before, i, after, i)) lost++;
    }
    return ink < INK_MIN ? null : lost / ink;
  }

  root.__mokalShapes = { layout, follow, inkLost, PAD, GAP, LABEL_H };
})(globalThis);
