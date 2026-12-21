// attach texts: en (lot 5B, attachments).
export default {
  // app/attach-ui.js, lib/attach.js: refusals
  'attach.attach_type': 'This kind of file is not supported ({ext}). Mokal reads images, text (.txt, .md, .csv, .json), PDFs and Word, Excel, PowerPoint and OpenDocument files.',
  'attach.attach_old': '"{name}" is in an old format (.doc, .xls, .ppt): save it as .docx, .xlsx or .pptx, then attach it again.',
  'attach.attach_protected': '"{name}" is password-protected or in an old format: save it again without protection, then attach it.',
  'attach.attach_zip_unreadable': '"{name}" is encrypted or in a format Mokal does not read: save it again, then attach it.',
  'attach.attach_zip_bomb': '"{name}" unpacks into far too much data: Mokal does not read it, for safety.',
  'attach.attach_xml_unsafe': '"{name}" contains an XML construct refused for safety (entities): Mokal does not read it.',
  'attach.attach_corrupt': '"{name}" is unreadable or damaged.',
  'attach.attach_empty': 'No text found in "{name}".',
  'attach.attach_too_many': 'At most {max} attachments per discussion: remove one to add another.',
  'attach.attach_too_large': '"{name}" is over {max} MB: Mokal does not attach it.',
  'attach.attach_no_vision': 'The chosen model does not read images: "{name}" is not attached. Change the model in Settings › Brain.',
  'attach.attach_pdf_unsupported': 'This service does not read PDFs (only Claude does): "{name}" is not attached. Change the service in Settings › Brain, or attach its text.',
  'attach.attach_gone': 'This attachment no longer exists.',
  'attach.attach_running': 'A task is running in this discussion: wait for it to end to change the attachments.',
  'attach.unnamed': 'file',
  // app/attach-ui.js: chips and notes
  'attach.add': 'Attach a file (or paste it, or drop it here)',
  'attach.reading': 'Reading "{name}"…',
  'attach.tokens': '≈ {n} tokens',
  'attach.remove': 'Remove {name}',
  'attach.listLabel': 'Attachments of the discussion',
  'attach.noteHidden': 'hidden content left out (hidden sheets, rows or columns, hidden text, comments, deletions, notes)',
  'attach.noteCut': 'text cut (too long)',
  'attach.noteResized': 'image reduced for the brain',
  'attach.noteRows': 'only the first {n} rows of each sheet are read',
};
