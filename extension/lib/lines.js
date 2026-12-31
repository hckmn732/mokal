// Parsing of a model line (one command per line). Pure, tested on its own.
// A line's text comes from the model, hence potentially from a page: it is
// never executed, only compared against a closed list of verbs.

import { TOPICS, BEFORE } from './prompt-parts.js';

const QUOTED = /^"((?:[^"\\]|\\.)*)"$/;
const unquote = (s) => {
  const m = QUOTED.exec(s.trim());
  return m ? m[1].replace(/\\(.)/g, '$1') : null;
};
// say only (lot 5A): \n starts a new line, so an answer can hold a Markdown list or table.
// Not for typed text or file paths, where a backslash stays what it is.
const unquoteSay = (s) => {
  const m = QUOTED.exec(s.trim());
  return m ? m[1].replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c)) : null;
};

export function parseLine(raw) {
  const line = String(raw ?? '').trim();
  const [verb, ...rest] = line.split(/\s+/);
  const args = line.slice(verb.length).trim();
  switch (verb) {
    case 'observe':
    case 'look':
    case 'done':
    case 'clear':
    case 'back':
    case 'forward':
      return rest.length ? bad(line) : { verb };
    // Phase 13: open an address in the task's tab (http or https only).
    case 'open': {
      const raw = unquote(args);
      const url = raw === null ? null : toUrl(raw);
      return url ? { verb, url } : bad(line);
    }
    // Lot 5: the task's own tabs. tab open "address" | tab switch N | tab close N
    case 'tab': {
      const [op, ...more] = rest;
      if (op === 'open') {
        const raw = unquote(args.slice(4).trim());
        const url = raw === null ? null : toUrl(raw);
        return url ? { verb, op, url } : bad(line);
      }
      if ((op === 'switch' || op === 'close') && more.length === 1 && /^\d+$/.test(more[0])) return { verb, op, n: Number(more[0]) };
      return bad(line);
    }
    case 'say': {
      const text = unquoteSay(args);
      return text === null ? bad(line) : { verb, text };
    }
    // Dec 22 2026: a part of the instructions that did not come by itself (prompt-parts.js).
    case 'help': {
      const quoted = unquote(args);
      const topic = quoted ?? args;
      if (topic === BEFORE || TOPICS.includes(topic)) return { verb, topic };
      return quoted?.trim() ? { verb, skill: quoted.trim() } : bad(line); // a skill, by its name (skills.js)
    }
    // Lot 10: files of the folder chosen in Settings › My data.
    case 'files': {
      const q = unquote(args);
      return q === null || !q.trim() ? bad(line) : { verb, query: q.trim() };
    }
    case 'upload': {
      const m = /^#(\d+)\s+(".*")$/.exec(args);
      const path = m ? unquote(m[2]) : null;
      return path === null || !path.trim() ? bad(line) : { verb, n: Number(m[1]), path: path.trim() };
    }
    // Lot 6: propose a note about the person (kept only after their click).
    case 'remember': {
      const text = unquote(args);
      return text === null || !text.trim() ? bad(line) : { verb, text };
    }
    case 'wait': {
      const ms = Number(args);
      return Number.isInteger(ms) && ms >= 0 ? { verb, ms: Math.min(ms, 10000) } : bad(line);
    }
    case 'click': {
      const m = /^#(\d+)$/.exec(args);
      if (m) return { verb, n: Number(m[1]) };
      // click "name": the element of that name, waited for (it may appear after the previous
      // action), so a chain of menus fits in one answer.
      const name = /^".*"$/.test(args) ? unquote(args) : null;
      return name && name.trim() ? { verb, name: name.trim().slice(0, 200) } : bad(line);
    }
    case 'type': {
      const m = /^#(\d+)\s+(".*")$/.exec(args);
      const text = m ? unquote(m[2]) : null;
      return text === null ? bad(line) : { verb, n: Number(m[1]), text };
    }
    // Key (phase 11): press #N "Enter", or press "Escape" with no target element.
    // Dec 20 2026 (games): a duration after the key holds it that long (10 s at most).
    case 'press': {
      const m = /^(?:#(\d+)\s+)?(".*?")(?:\s+(\d{1,6}))?$/.exec(args);
      const key = m ? normKey(unquote(m[2])) : null;
      if (key === null) return bad(line);
      // Without #N, any key goes where the focus is (user's decision, Dec 20 2026, after real
      // trials on a game: the brain writes press "Space"). Not a loosening of safety: the gate
      // judges the key on the focused element (Enter or Space on "Pay" still asks), as for tap.
      const hold = m[3] === undefined ? {} : { holdMs: Math.min(MAX_HOLD_MS, Number(m[3])) };
      return m[1] ? { verb, n: Number(m[1]), key, ...hold } : { verb, key, ...hold };
    }
    // Timed keys where the focus is: tap "ArrowRight" 120 "ArrowRight" 120 "Space"
    // (8 keys at most; a number between two keys is a wait, 2 s at most).
    case 'tap': {
      const steps = [];
      const re = /\s*(?:("(?:[^"\\]|\\.)*")|(\d{1,5}))/y;
      let i = 0;
      while (i < args.length) {
        re.lastIndex = i;
        const m = re.exec(args);
        if (!m) return bad(line);
        if (m[1]) {
          const key = normKey(unquote(m[1]));
          if (!key) return bad(line);
          steps.push({ key });
        } else {
          if (!steps.length || steps.at(-1).wait !== undefined) return bad(line);
          steps.push({ wait: Math.min(2000, Number(m[2])) });
        }
        i = re.lastIndex;
        while (args[i] === ' ' || args[i] === '\t') i++;
      }
      const keys = steps.filter((s) => s.key).length;
      if (!keys || keys > 8 || steps.at(-1).wait !== undefined) return bad(line);
      return { verb, steps };
    }
    // Scrolling (phase 11): scroll down|up|top|bottom, or scroll #N.
    case 'scroll': {
      const m = /^#(\d+)$/.exec(args);
      if (m) return { verb, n: Number(m[1]) };
      return ['down', 'up', 'top', 'bottom'].includes(args) ? { verb, dir: args } : bad(line);
    }
    // Guide (phase 5): show #N, with an optional label. Never an action.
    case 'point':
    case 'circle':
    case 'arrow':
    case 'highlight': {
      const m = /^#(\d+)(?:\s+(".*"))?$/.exec(args);
      if (!m) return bad(line);
      const label = m[2] === undefined ? '' : unquote(m[2]);
      return label === null ? bad(line) : { verb, n: Number(m[1]), label: label.slice(0, 120) };
    }
    // Phase 15. Step-by-step card: show #N, and wait for the person to do it.
    case 'step': {
      const m = /^#(\d+)\s+(".*")$/.exec(args);
      const label = m ? unquote(m[2]) : null;
      return label ? { verb, n: Number(m[1]), label: label.slice(0, 160) } : bad(line);
    }
    // Preview before writing: fill #4 "Camille" #7 "camille@exemple.fr" (8 fields at most).
    case 'fill': {
      const fields = [];
      const re = /\s*#(\d+)\s+("(?:[^"\\]|\\.)*")/y;
      let i = 0;
      while (i < args.length) {
        re.lastIndex = i;
        const m = re.exec(args);
        if (!m) return bad(line);
        fields.push({ n: Number(m[1]), text: unquote(m[2]) });
        i = re.lastIndex;
        while (args[i] === ' ' || args[i] === '\t') i++;
      }
      const nums = new Set(fields.map((f) => f.n));
      if (!fields.length || fields.length > 8 || nums.size !== fields.length) return bad(line);
      return { verb, fields };
    }
    case 'undo':
      return rest.length ? bad(line) : { verb };
    // Exact passage from the page, kept for the summary (300 characters at most).
    case 'cite': {
      const text = unquote(args);
      const t = text?.replace(/\s+/g, ' ').trim();
      return t && t.length >= 3 && t.length <= 300 ? { verb, text: t } : bad(line);
    }
    // Table read in the page: extract #N "optional title".
    case 'extract': {
      const m = /^#(\d+)(?:\s+(".*"))?$/.exec(args);
      if (!m) return bad(line);
      const title = m[2] === undefined ? '' : unquote(m[2]);
      return title === null ? bad(line) : { verb, n: Number(m[1]), title: title.slice(0, 80) };
    }
    // Phase 23: media #N play|pause|mute|unmute, or media #N seek <seconds>.
    case 'media': {
      const m = /^#(\d+)\s+(play|pause|mute|unmute|seek)(?:\s+(\d+(?:\.\d+)?))?$/.exec(args);
      if (!m || (m[2] === 'seek') !== (m[3] !== undefined)) return bad(line);
      return m[2] === 'seek' ? { verb, n: Number(m[1]), op: 'seek', s: Number(m[3]) } : { verb, n: Number(m[1]), op: m[2] };
    }
    // Phase 23: hover #N to reveal hidden controls.
    case 'hover': {
      const m = /^#(\d+)$/.exec(args);
      if (m) return { verb, n: Number(m[1]) };
      const name = /^".*"$/.test(args) ? unquote(args) : null; // hover "name": then click "…" in the same answer
      return name && name.trim() ? { verb, name: name.trim().slice(0, 200) } : bad(line);
    }
    // Phase 24: by coordinates on the page's last image
    // (pixels of the whole image).
    case 'clickxy':
    case 'aim': // in the latest close-up ("Ultra thrifty" images)
    case 'dblclickxy': {
      const m = /^(\d{1,5})\s+(\d{1,5})$/.exec(args);
      return m ? { verb, x: Number(m[1]), y: Number(m[2]) } : bad(line);
    }
    // drag X1 Y1 X2 Y2 [MS]: the duration of the gesture, for applications that ignore one too fast.
    case 'drag': {
      const m = /^(\d{1,5})\s+(\d{1,5})\s+(\d{1,5})\s+(\d{1,5})(?:\s+(\d{1,6}))?$/.exec(args);
      if (!m) return bad(line);
      const d = { verb, x: Number(m[1]), y: Number(m[2]), x2: Number(m[3]), y2: Number(m[4]) };
      return m[5] === undefined ? d : { ...d, ms: Math.min(MAX_HOLD_MS, Number(m[5])) };
    }
    // hold X Y MS: press at (X, Y), keep it pressed MS milliseconds, release (10 s at most).
    case 'hold': {
      const m = /^(\d{1,5})\s+(\d{1,5})\s+(\d{1,6})$/.exec(args);
      return m ? { verb, x: Number(m[1]), y: Number(m[2]), ms: Math.min(MAX_HOLD_MS, Number(m[3])) } : bad(line);
    }
    // path X1 Y1 X2 Y2 …: one press through every point in order (2 to 32 points), then release:
    // a curve, an outline, a shape drawn by hand, without the tool dropping between segments.
    case 'path': {
      const nums = args.split(/\s+/);
      if (!nums.every((v) => /^\d{1,5}$/.test(v)) || nums.length % 2 || nums.length < 4 || nums.length > 64) return bad(line);
      const points = [];
      for (let i = 0; i < nums.length; i += 2) points.push({ x: Number(nums[i]), y: Number(nums[i + 1]) });
      return { verb, points };
    }
    // mark …: Mokal's own annotation on top of the page, which is not touched (page-annotations.js).
    case 'mark':
      return parseMark(args) ?? bad(line);
    // zoom X Y L H: the area (X, Y, width L, height H) of the last image, at full resolution.
    case 'zoom': {
      const m = /^(\d{1,5})\s+(\d{1,5})\s+(\d{1,5})\s+(\d{1,5})$/.exec(args);
      return m ? { verb, x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) } : bad(line);
    }
    case 'keys': {
      const text = unquote(args);
      return text === null || !text.length ? bad(line) : { verb, text };
    }
    // Phase 26: senses and reflexes.
    // watch <kinds> [seconds] ["question"]: wait for an event from the senses log.
    case 'watch': {
      const m = /^([a-zé,]+)(?:\s+(\d{1,3}))?(?:\s+(".*"))?$/i.exec(args);
      if (!m) return bad(line);
      const kinds = m[1].toLowerCase().replace('écran', 'ecran').split(',').filter(Boolean);
      if (!kinds.every((k) => ['parole', 'son', 'ecran', 'soustitre', 'video', 'page', 'tout'].includes(k))) return bad(line);
      const question = m[3] === undefined ? '' : unquote(m[3]);
      if (question === null) return bad(line);
      return { verb, kinds, s: Math.min(120, Math.max(1, Number(m[2] ?? 30))), question: question.slice(0, 300) };
    }
    case 'prewatch':
      return args ? bad(line) : { verb };
    // film [S]: record what lights up or goes off on the screen for S seconds (1 to 10).
    case 'film': {
      if (!args) return { verb, s: 3 };
      const m = /^(\d{1,2})$/.exec(args);
      return m ? { verb, s: Math.min(10, Math.max(1, Number(m[1]))) } : bad(line);
    }
    // reflex #rrggbb [max N] [for S] [tol T]: click every spot of this color.
    case 'reflex': {
      // Local rule (Dec. 20 2026): reflex zone X Y W H key "K" [for S] [max N]
      // presses K as soon as something enters the zone (image coordinates), without the brain.
      const z = /^zone\s+(\d{1,5})\s+(\d{1,5})\s+(\d{1,5})\s+(\d{1,5})\s+key\s+(".*?")((?:\s+(?:max|for|lead)\s+\d{1,4})*)$/i.exec(args);
      if (z) {
        const key = normKey(unquote(z[5]));
        const [x, y, w, h] = z.slice(1, 5).map(Number);
        if (key === null || w < 2 || h < 2) return bad(line);
        const opt = Object.fromEntries([...z[6].matchAll(/(max|for|lead)\s+(\d+)/gi)].map((o) => [o[1].toLowerCase(), Number(o[2])]));
        // lead MS: press when what comes in will reach the zone's far edge in MS (≤ 3 s).
        return { verb, zone: { x, y, w, h }, key, ...(opt.lead === undefined ? {} : { lead: Math.min(3000, opt.lead) }), max: Math.min(1000, opt.max ?? 200), s: Math.min(120, Math.max(1, opt.for ?? 20)) };
      }
      const m = /^#([0-9a-f]{6})((?:\s+(?:max|for|tol)\s+\d{1,4})*)$/i.exec(args);
      if (!m) return bad(line);
      const opt = Object.fromEntries([...m[2].matchAll(/(max|for|tol)\s+(\d+)/gi)].map((x) => [x[1].toLowerCase(), Number(x[2])]));
      const rgb = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
      return { verb, rgb, hex: `#${m[1].toLowerCase()}`, max: Math.min(1000, opt.max ?? 200), s: Math.min(120, opt.for ?? 20), tol: Math.min(120, opt.tol ?? 40) };
    }
    default:
      return bad(line);
  }
}

const bad = (line) => ({ verb: 'invalide', line });
// The longest a key or a press is held (10 s).
export const MAX_HOLD_MS = 10000;

// "google.com", "https://fr.wikipedia.org/wiki/Apn%C3%A9e" → full address;
// any other protocol (javascript:, file:, chrome:, data:…) is refused.
export function toUrl(raw) {
  const s = String(raw).trim();
  if (!s || /\s/.test(s)) return null;
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.') && u.hostname !== 'localhost') return null;
  if (u.username || u.password) return null;
  return u.href;
}

// Keys (press): a named key or one character, with any modifiers. Canonical form:
// modifiers in the order Control, Alt, Shift, Meta, then the key ("Control+Shift+Z",
// "Control+A", "Delete", "F5"). Undo/redo in the application is "Control+Z" / "Control+Y";
// the undo command, by contrast, only undoes Mokal's own inputs.
// [key, code, keyCode, text]
const NAMED_KEYS = {
  Enter: ['Enter', 'Enter', 13, '\r'], Escape: ['Escape', 'Escape', 27], Tab: ['Tab', 'Tab', 9], Space: [' ', 'Space', 32, ' '],
  ArrowUp: ['ArrowUp', 'ArrowUp', 38], ArrowDown: ['ArrowDown', 'ArrowDown', 40], ArrowLeft: ['ArrowLeft', 'ArrowLeft', 37],
  ArrowRight: ['ArrowRight', 'ArrowRight', 39], Home: ['Home', 'Home', 36], End: ['End', 'End', 35], PageUp: ['PageUp', 'PageUp', 33],
  PageDown: ['PageDown', 'PageDown', 34], Backspace: ['Backspace', 'Backspace', 8], Delete: ['Delete', 'Delete', 46], Insert: ['Insert', 'Insert', 45],
};
for (let i = 1; i <= 12; i++) NAMED_KEYS[`F${i}`] = [`F${i}`, `F${i}`, 111 + i];
const KEY_ALIASES = { esc: 'Escape', return: 'Enter', del: 'Delete', suppr: 'Delete', entree: 'Enter', 'entrée': 'Enter', espace: 'Space', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', pgup: 'PageUp', pgdown: 'PageDown' };
const MOD_ALIASES = { ctrl: 'Control', control: 'Control', ctl: 'Control', alt: 'Alt', option: 'Alt', shift: 'Shift', maj: 'Shift', meta: 'Meta', cmd: 'Meta', command: 'Meta', win: 'Meta' };
const MOD_ORDER = ['Control', 'Alt', 'Shift', 'Meta'];
const NAMED_BY_LOWER = Object.fromEntries(Object.keys(NAMED_KEYS).map((k) => [k.toLowerCase(), k]));
export function normKey(k) {
  const s = String(k ?? '').trim();
  if (!s) return null;
  const parts = s === '+' ? ['+'] : s.split(/\s*\+\s*/);
  let base = parts.pop();
  if (base === '' && s.endsWith('+')) base = '+';
  const mods = [];
  for (const p of parts) {
    const m = MOD_ALIASES[p.toLowerCase()];
    if (!m) return null;
    if (!mods.includes(m)) mods.push(m);
  }
  mods.sort((a, b) => MOD_ORDER.indexOf(a) - MOD_ORDER.indexOf(b));
  const low = base.toLowerCase();
  let name = NAMED_BY_LOWER[low] ?? KEY_ALIASES[low] ?? null;
  if (!name && [...base].length === 1 && base !== ' ') name = /^[a-z]$/i.test(base) ? base.toUpperCase() : base;
  if (!name) return null;
  return [...mods, name].join('+');
}
const PLACES = new Set(['Escape', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Delete', 'Insert']);
// Without a target element: shortcuts (Control, Alt, Meta), navigation keys, Delete, F1–F12.
export function isGlobalKey(key) {
  const parts = key.split('+');
  const base = parts.length > 1 && parts.at(-1) === '' ? '+' : parts.at(-1);
  return /(^|\+)(Control|Alt|Meta)\+/.test(key) || PLACES.has(base) || /^F\d+$/.test(base);
}
// What a key sends: { key, code, keyCode, text, ctrl, alt, shift, meta, bits } (bits: Alt 1,
// Control 2, Meta 4, Shift 8, as the debugger expects). null for an unknown key.
export function keySpec(name) {
  const canon = normKey(name);
  if (!canon) return null;
  const parts = canon === '+' ? ['+'] : canon.split('+');
  let base = parts.pop();
  if (base === '' ) base = '+';
  const has = (m) => parts.includes(m);
  const ctrl = has('Control'); const alt = has('Alt'); const shift = has('Shift'); const meta = has('Meta');
  const bits = (alt ? 1 : 0) | (ctrl ? 2 : 0) | (meta ? 4 : 0) | (shift ? 8 : 0);
  const shortcut = ctrl || alt || meta;
  let key; let code; let keyCode; let text;
  if (NAMED_KEYS[base]) {
    [key, code, keyCode, text] = NAMED_KEYS[base];
  } else if (/^[A-Z]$/.test(base)) {
    key = shift ? base : base.toLowerCase(); code = `Key${base}`; keyCode = base.charCodeAt(0); text = key;
  } else if (/^\d$/.test(base)) {
    key = base; code = `Digit${base}`; keyCode = 48 + Number(base); text = base;
  } else {
    // Punctuation: no invented key code (the ASCII code of "." is the Delete key's, 46).
    key = base; code = ''; keyCode = 0; text = base;
  }
  return { name: canon, key, code, keyCode, text: shortcut ? undefined : text, ctrl, alt, shift, meta, bits };
}
// mark zone X Y W H, line or arrow X1 Y1 X2 Y2, path X1 Y1 X2 Y2 …, text X Y, each with a "text" at
// the end (needed for text only); mark clear [N]. null if it is not one of these.
const MARK_TEXT_MAX = 120;
function parseMark(args) {
  const c = /^clear(?:\s+(\d{1,3}))?$/.exec(args);
  if (c) return { verb: 'mark', kind: 'clear', n: c[1] === undefined ? null : Number(c[1]), points: [], text: '' };
  const m = /^(zone|line|arrow|path|text)((?:\s+\d{1,5})+)(?:\s+(".*"))?$/.exec(args);
  if (!m) return null;
  const kind = m[1];
  const v = m[2].trim().split(/\s+/).map(Number);
  const text = m[3] === undefined ? '' : unquote(m[3])?.trim();
  if (text === undefined || (kind === 'text' && !text)) return null;
  const points = [];
  for (let i = 0; i + 1 < v.length; i += 2) points.push({ x: v[i], y: v[i + 1] });
  if (v.length % 2 || (kind === 'path' ? points.length < 2 || points.length > 32 : points.length !== (kind === 'text' ? 1 : 2))) return null;
  if (kind === 'zone') {
    if (points[1].x < 2 || points[1].y < 2) return null;
    points[1] = { x: points[0].x + points[1].x, y: points[0].y + points[1].y };
  }
  return { verb: 'mark', kind, points, text: text.slice(0, MARK_TEXT_MAX) };
}
export const ACTION_VERBS = new Set(['click', 'type', 'press']);
export const NAV_VERBS = new Set(['back', 'forward', 'open', 'tab']);
export const SHAPE_VERBS = new Set(['point', 'circle', 'arrow', 'highlight']);
// Phase 15: these write into the page (refused in Guide), like click and type.
export const WRITE_VERBS = new Set(['fill', 'undo']);
// Phase 24: coordinate-based actions and free keyboard.
export const XY_VERBS = new Set(['clickxy', 'aim', 'dblclickxy', 'drag', 'keys', 'hold', 'path', 'tap']);

// Some models fall back to their own tool-call format instead of one
// command per line: <invoke name="click #15"></invoke> (Claude), or
// <｜｜DSML｜｜ invoke name="click"> + <｜｜DSML｜｜ parameter name="num">18</…> (DeepSeek).
// This filter extracts the command from it; tags on their own are silently ignored.
// It only rewrites text: the resulting command goes through parseLine like
// any other line (closed list of verbs).
const NUM_PARAM = /^(n|num|number|id|element|index|ref|target|numero)$/i;
const TEXT_PARAM = /^(text|texte|value|valeur|query|content|message|url|key|touche|label|name)$/i;
const ENT = { '&quot;': '"', '&apos;': "'", '&#39;': "'", '&lt;': '<', '&gt;': '>', '&amp;': '&' };
const decode = (s) => s.replace(/&(quot|apos|#39|lt|gt|amp);/g, (e) => ENT[e]);
// A tool-markup line STARTS with one of these tags. A "<" elsewhere
// (address "Tom <tom@x.fr>", "<Ctrl>" in a say) stays ordinary text.
const TOOL_LINE = /^<\/?\s*(?:antml:)?(invoke|parameter|function_calls|calls|tool_calls?|tool_use)\b/i;
export class ToolSyntax {
  // markup: a tool-call format was read during this answer (the refusal of a bare verb says so).
  constructor() { this.pending = null; this.param = null; this.markup = false; }
  push(raw) {
    const line = String(raw ?? '').replace(/｜｜DSML｜｜\s*/g, '').trim();
    // Parameter value spanning several lines: accumulated up to </parameter>.
    if (this.param) {
      const k = line.search(/<\/\s*(?:antml:)?parameter\s*>/i);
      if (k < 0) { this.param.value += ` ${line}`; return []; }
      this.param.value = decode(`${this.param.value} ${line.slice(0, k)}`.trim());
      this.pending.params.push(this.param);
      this.param = null;
      return this.push(line.slice(k).replace(/^<\/\s*(?:antml:)?parameter\s*>/i, ''));
    }
    if (!TOOL_LINE.test(line)) {
      // Dec 21 2026 (real trials): the argument written as text inside the call ("#11",
      // "\"Control+A\"", {"n": 11}) belongs to it, instead of being dropped.
      if (this.pending && INLINE_ARG.test(line)) { this.pending.inline.push(line); return []; }
      // An invoke tag never closed does not swallow what follows: its command goes out as is.
      const out = this.pending ? [this.compose()] : [];
      if (line || !out.length) out.push(raw);
      return out.filter((l) => l !== '');
    }
    const out = [];
    this.markup = true;
    const re = /<(\/?)\s*([a-z_:]+)([^>]*)>([^<]*)/gi;
    let m;
    while ((m = re.exec(line))) {
      const [, close, rawName, attrs, text] = m;
      const name = rawName.replace(/^antml:/, '').toLowerCase();
      const after = text.trim();
      if (name === 'invoke' && !close) {
        if (this.pending) out.push(this.compose());
        const cmd = decode(/name\s*=\s*"([^"]*)"/.exec(attrs)?.[1]?.trim() ?? '');
        if (/\s/.test(cmd)) out.push(cmd);
        else if (cmd) {
          // Arguments as attributes (n="11"), and the text right after the tag.
          const params = [...attrs.matchAll(/([a-z_][\w-]*)\s*=\s*"([^"]*)"/gi)].filter((a) => a[1].toLowerCase() !== 'name').map((a) => ({ name: a[1], value: decode(a[2]) }));
          this.pending = { verb: cmd, params, inline: after ? [after] : [] };
          if (/\/\s*$/.test(attrs)) out.push(this.compose()); // <invoke … />: closed at once
        }
      } else if (name === 'parameter' && !close && this.pending) {
        const p = { name: /name\s*=\s*"([^"]*)"/.exec(attrs)?.[1] ?? '', value: text };
        // No </parameter> on the line: the value continues on the next line.
        if (!/<\/\s*(?:antml:)?parameter\s*>/i.test(line.slice(re.lastIndex))) { this.param = p; p.value = text.trim(); return out; }
        p.value = decode(text.trim());
        this.pending.params.push(p);
      } else if (name === 'invoke' && close) {
        if (this.pending) out.push(this.compose());
        if (after) out.push(after);
      }
    }
    return out;
  }
  // End of response: a command still open goes out as is.
  end() {
    if (this.param) { this.pending?.params.push({ ...this.param, value: decode(this.param.value) }); this.param = null; }
    return this.pending ? [this.compose()] : [];
  }
  compose() {
    const { verb, params, inline = [] } = this.pending;
    const text = decode(inline.join(' ').trim());
    let extra = [];
    if (/^\{.*\}$/.test(text)) {
      // {"n": 11}: a JSON body, read as named parameters.
      try { extra = Object.entries(JSON.parse(text)).map(([name, value]) => fmtParam({ name, value: String(value) })); } catch { extra = [text]; }
    } else if (text) extra = [text];
    const c = [verb, ...params.map(fmtParam), ...extra].join(' ');
    this.pending = null;
    return c;
  }
}
// Text inside a call that is its argument: a number, #N, a quoted text, a JSON body.
const INLINE_ARG = /^(?:#\d|"|\{|-?\d)/;
function fmtParam({ name, value }) {
  if (/^#?\d+$/.test(value) && NUM_PARAM.test(name)) return `#${value.replace('#', '')}`;
  if (!TEXT_PARAM.test(name) && (/^-?\d+(\.\d+)?$/.test(value) || /^#[0-9a-f]{6}$/i.test(value) || /^(up|down|left|right|haut|bas)$/i.test(value))) return value;
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

// Real trial (Dec 20 2026, twice): the brain wrote a command cut in two, "press" then "\"Space\""
// on the next line. A verb alone on its line that cannot stand alone is held back; if the next
// line is its argument (it starts with a quote, # or a digit), both make one line. Anything else:
// the verb goes out as it was (refused as before), then the next line. Only text is joined: the
// result is read by parseLine like any other line.
// A verb alone on its line: the refusal shows the right form (Dec 21 2026).
const BARE_EXAMPLES = { click: 'click #N', press: 'press "Enter"', type: 'type #N "texte"', fill: 'fill #N "texte"', hover: 'hover #N', say: 'say "…"', open: 'open "https://…"', tab: 'tab N', clickxy: 'clickxy X Y', aim: 'aim X Y', dblclickxy: 'dblclickxy X Y', drag: 'drag X1 Y1 X2 Y2', hold: 'hold X Y MS', mark: 'mark zone X Y W H "…"', path: 'path X1 Y1 X2 Y2 X3 Y3', tap: 'tap "a" "b"', keys: 'keys "texte"', wait: 'wait MS', zoom: 'zoom X Y W H', help: `help ${TOPICS.join(' | ')}` };
export function bareVerbHint(line) {
  const verb = String(line ?? '').trim().toLowerCase();
  if (!NEEDS_ARGS.has(verb)) return null;
  return { verb, example: BARE_EXAMPLES[verb] ?? `${verb} …` };
}
const NEEDS_ARGS = new Set(['press', 'tap', 'type', 'click', 'say', 'keys', 'open', 'hover', 'fill', 'cite', 'remember', 'files', 'upload', 'extract', 'step', 'point', 'circle', 'arrow', 'highlight', 'media', 'clickxy', 'aim', 'dblclickxy', 'drag', 'hold', 'path', 'mark', 'zoom', 'wait', 'tab', 'watch', 'reflex', 'help']);
export class LineJoiner {
  constructor() { this.held = null; }
  push(lines) {
    const out = [];
    for (const raw of lines) {
      const line = String(raw ?? '').trim();
      if (this.held !== null) {
        const verb = this.held;
        this.held = null;
        if (/^["#\d]/.test(line)) { out.push(`${verb} ${line}`); continue; }
        out.push(verb);
      }
      if (NEEDS_ARGS.has(line)) { this.held = line; continue; }
      out.push(raw);
    }
    return out;
  }
  end() {
    const v = this.held;
    this.held = null;
    return v === null ? [] : [v];
  }
}

// Dec 22 2026: a line after which the page is as it was, as far as Mokal is concerned: it only
// speaks or reads, or it was refused before anything reached the page. Anything else, or any
// doubt (an element gone or covered, a site that did not react), counts as touched.
const TALKS_OR_READS = new Set(['invalide', 'say', 'done', 'remember', 'cite', 'files', 'extract', 'observe', 'help', 'mark']);
// Steps that failed only between Mokal and the brain (a line not run, not understood, or a sentence
// kept back): never read aloud, nor shown in a bubble, nor given to the Live voice as a refusal.
export const BRAIN_NOTES = new Set(['line_ignored', 'line_invalid', 'say_doubtful']);
const NEVER_SENT = new Set(['unknown_number', 'not_observed', 'name_ambiguous', 'name_not_found', 'mode_no_action', 'guide_no_action', 'image_required', 'drive_missing', 'drive_no_consent', 'drive_failed', 'unknown_mode', 'aim_lost', 'aim_no_closeup', 'aim_outside']);
export const leavesPageAlone = (verb, result) => TALKS_OR_READS.has(verb) || (result?.ok === false && NEVER_SENT.has(result.code)) || !!result?.aiming;

// Verbs that act: such a line failing (or not understood) stops the rest of the
// turn, and the automatic image that follows waits for the page to settle.
export const STOPS_REST = new Set(['click', 'type', 'press', 'fill', 'upload', 'undo', 'scroll', 'back', 'forward', 'open', 'tab', 'media', 'hover', 'clickxy', 'aim', 'dblclickxy', 'drag', 'keys', 'hold', 'path', 'tap']);
// A failed line of these too: what follows ("say", "done") would claim a drawing that is not there.
export const FAILS_REST = new Set([...STOPS_REST, 'mark']);
