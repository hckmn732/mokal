// Attachments in the pages (lot 5B): the paperclip, Ctrl+V and drag-and-drop, in the panel
// and in the floating bar. The file is read here (lib/extract.js for Office and
// OpenDocument, a canvas for images), then sent to the worker, which checks it again and
// stores it encrypted (lib/attach.js). 6 files and 20 MB per file at most.
// An "attachment" (for the brain) is not a "file dropped into a page" (lib/files.js).
import { t, getLang, SPEECH_LOCALE } from '../lib/i18n.js';
import { tk } from '../lib/util.js';
import { kindOf, extOf, extractOffice, extractPlain, isPdf, AttachError, ACCEPT } from '../lib/extract.js';

const IMAGE_MAX_BYTES = 3_700_000; // 5 MB once in base64: the most a brain accepts per image
const fail = (code, params = {}) => ({ ok: false, code, params });

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// An image reduced to the brain's ceiling (not to the screenshots' width): a photo of a
// document stays readable.
async function fitImage(file, maxEdge) {
  const bmp = await createImageBitmap(file);
  const { width, height } = bmp;
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const keep = scale === 1 && file.size <= IMAGE_MAX_BYTES && /^image\/(png|jpeg|webp)$/.test(file.type);
  if (keep) {
    bmp.close();
    return { bytes: new Uint8Array(await file.arrayBuffer()), type: file.type, width, height, resized: false };
  }
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const encode = async (type) => {
    if (type === 'image/jpeg') { ctx.fillStyle = 'white'; ctx.fillRect(0, 0, w, h); }
    ctx.drawImage(bmp, 0, 0, w, h);
    return canvas.convertToBlob({ type, quality: 0.88 });
  };
  let blob = await encode(file.type === 'image/png' ? 'image/png' : 'image/jpeg');
  if (blob.size > IMAGE_MAX_BYTES) blob = await encode('image/jpeg');
  bmp.close();
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type: blob.type, width: w, height: h, resized: true };
}

const nameOf = (file) => file.name || (file.type === 'image/png' ? 'image.png' : file.type === 'image/jpeg' ? 'image.jpg' : 'image');

// What can be said without reading the file: its type, its size, what this brain reads.
export function quickCheck(file, policy) {
  const name = nameOf(file);
  const kind = kindOf(name, file.type);
  if (!kind) return fail('attach_type', { ext: extOf(name) || name });
  if (kind === 'old') return fail('attach_old', { name });
  if (file.size > policy.maxBytes) return fail('attach_too_large', { name, max: 20 });
  if (kind === 'image' && !policy.images) return fail('attach_no_vision', { name });
  if (kind === 'pdf' && !policy.pdf) return fail('attach_pdf_unsupported', { name });
  return { ok: true, name, kind };
}

// One file -> { ok, item } for the worker, or { ok: false, code, params }.
export async function readAttachment(file, policy) {
  const q = quickCheck(file, policy);
  if (!q.ok) return q;
  const { name, kind } = q;
  try {
    if (kind === 'image') {
      const img = await fitImage(file, policy.maxEdge);
      return { ok: true, item: { name, kind, size: img.bytes.length, mediaType: img.type, data: toBase64(img.bytes), width: img.width, height: img.height, notes: img.resized ? ['resized'] : [] } };
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (kind === 'pdf') {
      if (!isPdf(bytes)) return fail('attach_corrupt', { name });
      return { ok: true, item: { name, kind, size: bytes.length, mediaType: 'application/pdf', data: toBase64(bytes) } };
    }
    const r = kind === 'text' ? extractPlain(bytes) : await extractOffice(name, bytes);
    return { ok: true, item: { name, kind, size: bytes.length, text: r.text, notes: r.notes } };
  } catch (e) {
    return e instanceof AttachError ? fail(e.code, { name, ...e.params }) : fail('attach_corrupt', { name });
  }
}

export const noteText = (notes = []) => notes.map((n) => {
  if (n === 'hidden') return t('attach.noteHidden');
  if (n === 'cut') return t('attach.noteCut');
  if (n === 'resized') return t('attach.noteResized');
  const rows = n.match(/^rows:(\d+)$/);
  return rows ? t('attach.noteRows', { n: rows[1] }) : '';
}).filter(Boolean).join(' · ');

const ICON = { image: 'IMG', pdf: 'PDF', text: 'TXT', office: 'DOC' };

// The chips of the discussion's attachments and the add path. send(message) reaches the
// worker; extra() gives the tab (panel) or nothing (the bar's port knows its tab).
export function attachUi({ send, extra = () => ({}), list, msg, onChange }) {
  let items = [];
  let busy = false;
  let conv;
  const loc = () => SPEECH_LOCALE[getLang()] ?? 'fr-FR';
  const say = (text, warn = false) => {
    msg.textContent = text ?? '';
    msg.hidden = !text;
    msg.classList.toggle('warn', !!(text && warn));
  };
  function chip(a) {
    const li = document.createElement('li');
    li.className = `attach-chip ${a.kind}`;
    li.dataset.id = a.id;
    const icon = document.createElement('span');
    icon.className = 'attach-kind';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = ICON[a.kind] ?? 'DOC';
    const label = document.createElement('span');
    label.className = 'attach-name';
    label.textContent = a.name;
    const notes = noteText(a.notes);
    label.title = notes ? `${a.name} — ${notes}` : a.name;
    const size = document.createElement('span');
    size.className = 'attach-size';
    size.textContent = t('attach.tokens', { n: tk(a.tokens, loc()) });
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'attach-remove';
    rm.setAttribute('aria-label', t('attach.remove', { name: a.name }));
    rm.title = t('attach.remove', { name: a.name });
    rm.textContent = '×';
    li.append(icon, label, size, rm);
    return li;
  }
  function render() {
    list.replaceChildren(...items.map(chip));
    list.hidden = !items.length;
    onChange?.(items);
  }
  async function refresh() {
    const r = await send({ cmd: 'attach.list', ...extra() }).catch(() => null);
    items = r?.ok ? r.attachments : [];
    conv = r?.conv ?? null;
    render();
  }
  async function addFiles(files) {
    const all = [...(files ?? [])];
    if (!all.length || busy) return;
    busy = true;
    msg.dataset.busy = '1'; // set before the first wait: the tests (and screen readers) can tell
    const errors = [];
    const infos = [];
    try {
      const pol = await send({ cmd: 'attach.policy', ...extra() }).catch(() => null);
      if (!pol?.ok) { say(pol?.message ?? t('attach.attach_corrupt', { name: '' }), true); return; }
      let count = pol.count;
      let full = false;
      for (const file of all) {
        // A file refused for its type or size says so, even when the discussion is full.
        const q = quickCheck(file, pol.policy);
        if (!q.ok) { errors.push(t(`attach.${q.code}`, { name: nameOf(file), ...q.params })); continue; }
        if (count >= pol.policy.maxFiles) {
          if (!full) errors.push(t('attach.attach_too_many', { max: pol.policy.maxFiles }));
          full = true;
          continue;
        }
        say(t('attach.reading', { name: file.name || 'image' }));
        const r = await readAttachment(file, pol.policy);
        if (!r.ok) { errors.push(t(`attach.${r.code}`, { name: file.name || 'image', ...r.params })); continue; }
        const res = await send({ cmd: 'attach.add', item: r.item, ...extra() }).catch((e) => ({ ok: false, message: e.message }));
        if (!res?.ok) { errors.push(res?.message ?? ''); continue; }
        count++;
        const notes = noteText(res.attachment.notes);
        if (notes) infos.push(`${res.attachment.name} : ${notes}`);
      }
    } finally {
      await refresh();
      say([...errors, ...infos].filter(Boolean).join(' '), errors.length > 0);
      busy = false;
      delete msg.dataset.busy;
    }
  }
  list.addEventListener('click', async (e) => {
    const btn = e.target.closest('.attach-remove');
    if (!btn) return;
    const id = btn.closest('.attach-chip')?.dataset.id;
    msg.dataset.busy = '1';
    // attachId, not id: id is the reply's own number on the port.
    const r = await send({ cmd: 'attach.remove', attachId: id, ...extra() }).catch(() => null);
    await refresh();
    if (r && !r.ok) say(r.message, true);
    else say('');
    delete msg.dataset.busy;
  });
  return {
    refresh,
    addFiles,
    say,
    get conv() { return conv; },
    get count() { return items.length; },
  };
}

// The three ways in: the paperclip, Ctrl+V of a file or image, a drop on the page.
export function bindAttachInputs(ui, { button, input, pasteTarget, dropRoot, dropZone }) {
  input.accept = ACCEPT;
  button.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    const files = [...input.files];
    input.value = '';
    ui.addFiles(files);
  });
  pasteTarget.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files ?? [])];
    if (!files.length) return;
    e.preventDefault();
    ui.addFiles(files);
  });
  const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  let depth = 0;
  dropRoot.addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; dropZone.classList.add('dropping'); } });
  dropRoot.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) dropZone.classList.remove('dropping'); });
  dropRoot.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  dropRoot.addEventListener('drop', (e) => {
    if (!hasFiles(e) && !e.dataTransfer?.files?.length) return;
    e.preventDefault();
    depth = 0;
    dropZone.classList.remove('dropping');
    ui.addFiles([...e.dataTransfer.files]);
  });
}
