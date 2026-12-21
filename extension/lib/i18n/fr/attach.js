// attach texts: fr (lot 5B, attachments).
export default {
  // app/attach-ui.js, lib/attach.js: refusals
  'attach.attach_type': 'Ce type de fichier n\'est pas pris en charge ({ext}). Mokal lit les images, le texte (.txt, .md, .csv, .json), les PDF et les fichiers Word, Excel, PowerPoint et OpenDocument.',
  'attach.attach_old': '« {name} » est dans un ancien format (.doc, .xls, .ppt) : enregistre-le en .docx, .xlsx ou .pptx, puis joins-le de nouveau.',
  'attach.attach_protected': '« {name} » est protégé par un mot de passe ou dans un ancien format : enregistre-le de nouveau sans protection, puis joins-le.',
  'attach.attach_zip_unreadable': '« {name} » est chiffré ou dans un format que Mokal ne lit pas : enregistre-le de nouveau, puis joins-le.',
  'attach.attach_zip_bomb': '« {name} » se décompresse en beaucoup trop de données : Mokal ne le lit pas, par sécurité.',
  'attach.attach_xml_unsafe': '« {name} » contient une construction XML refusée par sécurité (entités) : Mokal ne le lit pas.',
  'attach.attach_corrupt': '« {name} » est illisible ou abîmé.',
  'attach.attach_empty': 'Aucun texte trouvé dans « {name} ».',
  'attach.attach_too_many': '{max} pièces jointes au plus par discussion : retire-en une pour en ajouter une autre.',
  'attach.attach_too_large': '« {name} » dépasse {max} Mo : Mokal ne le joint pas.',
  'attach.attach_no_vision': 'Le modèle choisi ne lit pas les images : « {name} » n\'est pas jointe. Change de modèle dans Réglages › Cerveau.',
  'attach.attach_pdf_unsupported': 'Ce service ne lit pas les PDF (seul Claude les lit) : « {name} » n\'est pas joint. Change de service dans Réglages › Cerveau, ou joins son texte.',
  'attach.attach_gone': 'Cette pièce jointe n\'existe plus.',
  'attach.attach_running': 'Une tâche tourne dans cette discussion : attends sa fin pour changer les pièces jointes.',
  'attach.unnamed': 'fichier',
  // app/attach-ui.js: chips and notes
  'attach.add': 'Joindre un fichier (ou colle-le, ou dépose-le ici)',
  'attach.reading': 'Lecture de « {name} »…',
  'attach.tokens': '≈ {n} tokens',
  'attach.remove': 'Retirer {name}',
  'attach.listLabel': 'Pièces jointes de la discussion',
  'attach.noteHidden': 'contenu masqué exclu (feuilles, lignes ou colonnes masquées, texte caché, commentaires, suppressions, notes)',
  'attach.noteCut': 'texte coupé (trop long)',
  'attach.noteResized': 'image réduite pour le cerveau',
  'attach.noteRows': 'seules les {n} premières lignes de chaque feuille sont lues',
};
