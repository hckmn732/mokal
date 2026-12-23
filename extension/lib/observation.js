// Assembling and formatting an observation (pure, tested on its own).
//
// compose(): each frame returns its table in its own coordinate space; we map it
// into the page's coordinate space using the token the iframe gave its parent,
// and number everything from 1 to N. A frame that is present but not read (no access)
// is listed in nonLus, so the agent can say that part of the page is hidden from it.
//
// format(): the text meant for the model. Everything that comes from the page is
// untrusted data: delimited, and stripped of < and > so it cannot close the block.

import { t } from './i18n.js';

const shift = (r, dx, dy) => [r[0] + dx, r[1] + dy, r[2], r[3]];

const OUTSIDE_PX = 40; // less than a line or two: a margin, not content
const goesOn = (v) => (v?.scrollHeight ?? 0) - (v?.h ?? 0) > OUTSIDE_PX; // pixels above and below the screen

// frames: [{ frameId, result }] as returned by chrome.scripting (allFrames).
export function compose(frames) {
  // Mokal's own frames (the floating bar and its bubbles) are not part of the page.
  const own = globalThis.chrome?.runtime?.id ? `chrome-extension://${globalThis.chrome.runtime.id}` : null;
  const results = frames.filter((f) => f.result && !f.result.inchange && !(own && f.result.origin === own));
  const top = results.find((f) => f.frameId === 0) ?? results.find((f) => f.result.top);
  if (!top) return null;
  const byToken = new Map(results.map((f) => [f.result.token, f]));
  const placed = new Set();
  const items = [];
  const map = []; // global n - 1 -> { frameId, local n }
  const texts = [];
  const nonLus = [];
  const { w: vw, h: vh } = top.result.viewport;
  // A large area without readable elements, here or in a frame that is itself large.
  let surface;
  let innerScroll = false; // content goes on inside a block, or inside a large frame
  const LARGE = 0.1; // of the screen, as in page-actions.js

  const visit = (f, dx, dy, clip) => {
    placed.add(f);
    const seen = !clip || clip[2] * clip[3] >= LARGE * vw * vh;
    if (seen && f.result.surface && surface !== 'canvas') surface = f.result.surface;
    if (seen && (f.result.innerScroll || (f !== top && goesOn(f.result.viewport)))) innerScroll = true;
    for (const it of f.result.items) {
      const r = shift(it.r, dx, dy);
      // Outside the visible part of the iframe or the screen band: ignored.
      if (clip && (r[1] + r[3] < clip[1] || r[1] > clip[1] + clip[3] || r[0] + r[2] < clip[0] || r[0] > clip[0] + clip[2])) continue;
      if (r[1] + r[3] < -vh * 0.5 || r[1] > vh * 1.5) continue;
      map.push({ frameId: f.frameId, n: it.n });
      const item = { ...it, n: items.length + 1, r };
      if (f !== top) item.cadre = f.result.origin;
      items.push(item);
    }
    if (f.result.text) texts.push(f === top ? f.result.text : t('worker.obsFrameText', { origin: f.result.origin, text: f.result.text }));
    for (const child of f.result.frames ?? []) {
      const r = shift(child.r, dx, dy);
      const c = child.token ? byToken.get(child.token) : null;
      if (c && !placed.has(c)) visit(c, r[0], r[1], r);
      else nonLus.push({ origin: child.origin, r });
    }
  };
  visit(top, 0, 0, null);
  // Frames read but impossible to locate: kept, without a reliable position.
  for (const f of results) {
    if (placed.has(f)) continue;
    for (const it of f.result.items) {
      map.push({ frameId: f.frameId, n: it.n });
      items.push({ ...it, n: items.length + 1, r: null, cadre: f.result.origin });
    }
  }

  return {
    origin: top.result.origin,
    path: top.result.path,
    title: top.result.title,
    viewport: top.result.viewport,
    items,
    text: texts.join('\n'),
    textTruncated: results.some((f) => f.result.textTruncated) || undefined,
    cadresLus: results.length - 1,
    nonLus,
    surface,
    annotations: top.result.annotations,
    innerScroll: innerScroll || undefined,
    map,
  };
}

const safe = (s) => String(s ?? '').replace(/</g, '‹').replace(/>/g, '›');

const STATE_WORDS = {
  inactif: 'worker.stateDisabled', requis: 'worker.stateRequired', lectureSeule: 'worker.stateReadOnly', selectionne: 'worker.stateSelected', courant: 'worker.stateCurrent',
  recouvert: 'worker.stateCovered',
};

// Phase 23: "playing · 0:12 / 1:05 · muted".
export const clock = (sec) => { const t = Math.max(0, Math.floor(sec ?? 0)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
export const mediaWords = (it) => `${t(it.lecture ? 'worker.mediaPlaying' : it.fini ? 'worker.mediaEnded' : 'worker.mediaPaused')} · ${clock(it.pos)} / ${it.duree == null ? t('worker.mediaLive') : clock(it.duree)} · ${t(it.muet ? 'worker.mediaMuted' : 'worker.mediaSound')}`;

function itemLine(it) {
  const parts = [`#${it.n}`, it.role];
  if (it.name) parts.push(t('worker.quoted', { name: safe(it.name) }));
  if (it.secret) parts.push(t('worker.obsSecretField'));
  if (it.valeur !== undefined) parts.push(t('worker.obsValue', { value: safe(it.valeur) }));
  if (it.coche !== undefined) parts.push(t(it.coche ? 'worker.obsChecked' : 'worker.obsUnchecked'));
  if (it.deplie !== undefined) parts.push(t(it.deplie ? 'worker.obsExpanded' : 'worker.obsCollapsed'));
  if (it.enfonce !== undefined) parts.push(t(it.enfonce ? 'worker.obsPressed' : 'worker.obsNotPressed'));
  if (it.tri) parts.push(t('worker.obsSort', { order: { ascending: t('worker.obsAscending'), descending: t('worker.obsDescending') }[it.tri] ?? it.tri }));
  for (const [k, w] of Object.entries(STATE_WORDS)) if (it[k]) parts.push(t(w));
  if (it.lecture !== undefined) parts.push(mediaWords(it));
  if (it.auSurvol) parts.push(t('worker.obsHoverControls', { controls: it.auSurvol, n: it.n }));
  if (it.lien) parts.push(`→ ${safe(it.lien)}`);
  if (it.cadre) parts.push(t('worker.obsInFrame', { origin: safe(it.cadre) }));
  if (it.r) parts.push(`@${it.r.join(',')}`);
  return parts.join(' ');
}

// What Mokal drew on top of the page: told apart from the page's own drawings, which the brain sees
// on the image while these are not on it. Their texts are data too (they may quote the page).
const annotationLines = (obs) => (obs.annotations?.length
  ? [t('worker.obsAnnotations', { list: obs.annotations.map((a) => `${a.n} ${a.kind}${a.text ? ` ${t('worker.quoted', { name: safe(a.text) })}` : ''} @${a.r.join(',')}${a.stale ? ` ${t('worker.obsAnnotationMoved')}` : ''}`).join(' ; ') })]
  : []);

// heights: false leaves out the heights of the screen and of the page: to compare two readings made
// before and after Chrome's debugging bar, which takes 56 px from the page (task/opening.js).
export function format(obs, { heights = true } = {}) {
  const lines = [
    `<page_non_fiable origine="${safe(obs.origin)}">`,
    t('worker.obsDataNotInstructions'),
    t('worker.obsTitle', { title: safe(obs.title) }),
    t('worker.obsScreen', { w: obs.viewport.w, h: heights ? obs.viewport.h : '', y: obs.viewport.scrollY, height: heights ? obs.viewport.scrollHeight : '' }),
    t('worker.obsElements'),
    ...obs.items.map(itemLine),
  ];
  if (obs.nonLus.length) {
    lines.push(t('worker.obsUnreadFrames', { frames: obs.nonLus.map((f) => safe(f.origin ?? t('worker.unknownOrigin'))).join(', ') }));
  }
  lines.push(...annotationLines(obs));
  lines.push(t('worker.obsVisibleText'), safe(obs.text) + (obs.textTruncated ? ' […]' : ''), '</page_non_fiable>');
  return lines.join('\n');
}

// Capture mode: the image shows the page; the brain only receives the
// elements visible on screen, without the page text or the links. The #N numbers
// stay those of the full read (same clicks). The last line says whether the page goes on outside
// the screen: if not, a question is answered from the image, with no turn spent asking for the text.
export function formatCompact(obs, { heights = true } = {}) {
  const vh = obs.viewport.h;
  const shown = obs.items.filter((it) => !it.r || (it.r[1] + it.r[3] > 0 && it.r[1] < vh));
  const line = (it) => itemLine({ ...it, lien: undefined, r: undefined, name: it.name && it.name.length > 70 ? `${it.name.slice(0, 69)}…` : it.name });
  return [
    `<page_non_fiable origine="${safe(obs.origin)}">`,
    t('worker.obsDataShort'),
    t('worker.obsTitleScreen', { title: safe(obs.title), w: obs.viewport.w, h: heights ? vh : '', y: obs.viewport.scrollY, height: heights ? obs.viewport.scrollHeight : '' }),
    t('worker.obsVisibleElements', { shown: shown.length, total: obs.items.length }),
    ...shown.map(line),
    ...annotationLines(obs),
    t(goesOn(obs.viewport) || obs.innerScroll ? 'worker.obsTextGoesOn' : 'worker.obsTextAllShown'),
    '</page_non_fiable>',
  ].join('\n');
}

// Summary for the panel and the history: no page text.
export function summarize(obs, bytes, ms) {
  const k = obs.nonLus.length;
  const where = [...new Set(obs.nonLus.map((f) => f.origin ?? t('worker.unknownOrigin')))].join(', ');
  const hidden = k === 0 ? '' : k === 1 ? t('worker.obsOneFrameHidden', { where }) : t('worker.obsFramesHidden', { k, where });
  const ko = (bytes / 1024).toLocaleString(t('worker.numberLocale'), { maximumFractionDigits: 1 });
  return t('worker.obsReadSummary', { n: obs.items.length, kb: ko, ms: Math.round(ms), hidden });
}
