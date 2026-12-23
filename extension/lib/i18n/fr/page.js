// page texts: fr.
// Read in the page through globalThis.__mokalText (lib/page-text.js): strings only.
export default {
  // page-actions.js: element descriptions and shared pieces
  'page.describeLabeled': '{tag} « {label} »',
  'page.quoted': '« {text} »',
  'page.somethingElse': 'autre chose',
  'page.thePage': 'la page',

  // page-actions.js: checks before an action
  'page.elementGone': 'L\'élément #{n} n\'est plus dans la page. Je relis l\'écran.',
  'page.secretField': '#{n} est un champ secret (mot de passe, carte ou code). Je n\'y écris jamais : à toi de le remplir.',
  'page.elementDisabled': '{what} (#{n}) est désactivé.',
  'page.elementInvisible': '{what} (#{n}) n\'est pas visible.',
  'page.elementCovered': '{what} (#{n}) est recouvert par {by} : un clic tomberait dessus.',
  'page.frameCovered': 'Le cadre qui contient l\'élément est recouvert par {by} : un clic tomberait dessus.',

  // page-actions.js: page reaction after an action, default action of a key
  'page.reactionNavigation': 'navigation',
  'page.reactionSubmitted': 'formulaire envoyé',
  'page.reactionChanged': 'page modifiée',
  'page.reactionChecked': 'case changée',
  'page.reactionExpanded': 'dépliée',
  'page.reactionFocus': 'focus',

  // page-actions.js: videos and sounds
  'page.mediaWords': '{state} · {pos} / {duration} · {sound}',
  'page.mediaPlaying': 'en lecture',
  'page.mediaEnded': 'finie',
  'page.mediaPaused': 'en pause',
  'page.mediaLive': 'en direct',
  'page.mediaMuted': 'son coupé',
  'page.mediaSound': 'son',
  'page.notAMedia': '{what} (#{n}) n\'est ni une vidéo ni un son : media ne s\'applique qu\'à eux.',
  'page.mediaNoAnswer': 'pas de réponse en 4 s',
  'page.unknownReason': 'raison inconnue',
  'page.mediaUnmutePaused': ' Chrome l\'a mise en pause en remettant le son, faute de clic de ta part.',

  // page-actions.js: hover
  'page.hoverInvisible': '{what} (#{n}) n\'est pas visible : rien à survoler.',
  'page.hoverGone': 'J\'ai survolé l\'élément, mais il a disparu de la page.',
  'page.hoverAppearedOne': 'J\'ai survolé #{n} : {count} commande est apparue.',
  'page.hoverAppearedMany': 'J\'ai survolé #{n} : {count} commandes sont apparues.',
  'page.hoverNone': 'J\'ai survolé #{n} : aucune commande n\'est apparue.',

  // page-actions.js: clicks, typing, keys
  'page.optionNotFound': 'Aucune option « {text} » dans {what} (#{n}). Options : {list}{more}.',
  'page.optionRefused': 'La page a refusé le choix « {option} » dans {what} (#{n}).',
  'page.notTextField': '{what} (#{n}) n\'est pas un champ de texte : clique dessus plutôt.',
  'page.typingRefused': 'La page a refusé ou modifié le texte tapé dans {what} (#{n}).',
  'page.textNotInserted': 'Le texte n\'a pas été inséré dans {what} (#{n}).',
  'page.notInputField': '{what} (#{n}) n\'est pas un champ de saisie.',

  // page-actions.js: scrolling
  'page.scrollNothing': 'Rien n\'a défilé : {zone} est déjà {end}, ou ne défile pas.',
  'page.atBottom': 'en bas',
  'page.atTop': 'en haut',

  // page-actions.js: Drive verification
  'page.cannotVerify': 'Je ne peux pas vérifier l\'action sur #{n}.',
  'page.clickNotInPage': 'Le clic sur {what} (#{n}) n\'est pas arrivé dans la page.',
  'page.clickMissed': 'Le clic est arrivé à côté de {what} (#{n}).',
  'page.clickUntrusted': 'Le clic sur #{n} n\'était pas de confiance.',
  'page.keyNotInElement': 'La touche n\'est pas arrivée dans {what} (#{n}).',
  'page.textNotReceived': 'Le texte n\'est pas arrivé dans {what} (#{n}).',
  'page.unknownAction': 'Action inconnue : {kind}.',

  // page-actions.js: undo, tables
  'page.fieldGone': 'Le champ n\'est plus dans la page : rien à annuler.',
  'page.fieldChanged': '{what} a été modifié depuis ma saisie : je ne l\'écrase pas, rien n\'est annulé.',
  'page.undoRefused': 'La page a refusé de remettre l\'ancienne valeur dans {what}.',
  'page.itemGone': '#{n} n\'est plus dans la page.',
  'page.notATable': '{what} (#{n}) n\'est ni un tableau ni une liste d\'éléments qui se répètent : je ne l\'extrais pas.',
  'page.tooFewRows': '{what} (#{n}) ne contient pas assez de lignes lisibles pour un tableau.',
  'page.column': 'Colonne {n}',

  // page-overlay.js: shapes and status pill
  'page.shapeInvisible': 'L\'élément n\'est pas visible : je ne peux pas le montrer.',
  'page.stop': 'Stop',

  // page-annotations.js: Mokal's annotations on top of the page
  'page.annotations': 'Annotations Mokal · {n}',
  'page.annotationsHide': 'Masquer',
  'page.annotationsShow': 'Afficher',
  'page.annotationsErase': 'Tout effacer',
  'page.annotationsMoved': 'La page a bougé dessous.',
  'page.annotationsReplace': 'Replacer',
  // page-overlay.js: confirmation pill
  'page.confirmPre': 'Mokal veut ',
  'page.confirmNothingWritten': 'Rien n\'est encore écrit dans la page.',
  'page.confirmYes': 'Confirmer',
  'page.confirmNo': 'Refuser',
  'page.confirmHoldHint': 'Maintiens le bouton 1 seconde pour confirmer.',
  'page.confirmHidden': 'Cette pastille est masquée par la page : réponds dans le panneau Mokal.',
  'page.previewTitle': 'Aperçu avant d\'écrire',
  'page.confirmHold': 'Maintenir pour confirmer',
  'page.writeAll': 'Tout écrire ({count})',
  'page.countPaused': 'Compte suspendu · {secs} s',
  'page.countdown': 'Sans réponse, je refuse dans {secs} s',

  // page-overlay.js: effects
  'page.secretChip': 'Champ personnel : je n\'y écris pas sans toi',
  'page.typing': 'Mokal écrit',
  'page.linkWarnTitle': 'Lien trompeur',
  'page.linkWarnText': 'Le texte annonce {annonce}, mais il mène à {vers}.',
  'page.hiddenChip': 'Texte caché',
  'page.hiddenTitle': 'Instruction cachée repérée',
  'page.hiddenText': 'Je ne suis que tes demandes, jamais celles écrites dans une page. Je l\'ignore.',
  'page.subtitleWho': 'Mokal dit',

  // page-overlay.js: Guide card
  'page.stepGone': 'L\'élément de cette étape n\'est plus dans la page.',
  'page.guideTitle': 'Mokal te guide',
  'page.stepLost': 'Je ne retrouve plus l\'élément de cette étape dans la page.',
  'page.stepDoneNext': 'Fait, suivant',
  'page.stepHidden': 'Cette fiche est masquée par la page : réponds dans la Discussion Mokal.',
  'page.stepDone': '✓ Fait',
  'page.stepOf': 'Étape {k} sur {total}',
  'page.confirmBefore': 'Confirmer avant d\'agir',
  'page.stepAuto': 'Je passe à la suite dès que c\'est fait.',

  // page-overlay.js: preview, undo bubble, quotes, table, radar
  'page.previewChip': 'aperçu',
  'page.undoWroteText': 'J\'ai écrit « {text} » dans {label}',
  'page.undoWrote': 'J\'ai écrit dans {label}',
  'page.thisField': 'ce champ',
  'page.undo': 'Annuler',
  'page.close': 'Fermer',
  'page.keptTitle': 'Retenu pour le résumé',
  'page.keptCountOne': '{count} passage · [{k}]',
  'page.keptCountMany': '{count} passages · [{k}]',
  'page.tableRowsOne': '{total} ligne trouvée',
  'page.tableRowsMany': '{total} lignes trouvées',
  'page.tableSubtitle': 'Tableau lu dans la page · cellules copiées telles quelles',
  'page.tableMore': '{count} de plus · Copier ou télécharger dans la Discussion Mokal',
  'page.tableCopy': 'Copier ou télécharger dans la Discussion Mokal',
  'page.barPill': 'Mokal (Alt+T) : ouvrir la barre ; glisser pour la déplacer',
  'page.barClose': "Fermer Mokal (revient avec Alt+T ou le panneau)",
  // Built as page.<base>Video / page.<base>Audio (lib/page-actions.js, kindKey).
  'page.readRefusedVideo': 'Chrome refuse de lancer la vidéo #{n} avec le son tant que tu n\'as pas cliqué dans la page (règle de lecture automatique). Je peux la lancer son coupé (media #{n} mute, puis media #{n} play), ou tu cliques une fois dans la page.',
  'page.readRefusedAudio': 'Chrome refuse de lancer le son #{n} avec le son tant que tu n\'as pas cliqué dans la page (règle de lecture automatique). Je peux le lancer son coupé (media #{n} mute, puis media #{n} play), ou tu cliques une fois dans la page.',
  'page.playFailedVideo': 'La vidéo #{n} n\'a pas pu démarrer : {reason}.',
  'page.playFailedAudio': 'Le son #{n} n\'a pas pu démarrer : {reason}.',
  'page.seekFailedVideo': 'On ne peut pas changer la position de la vidéo #{n} (direct, ou pas encore chargée).',
  'page.seekFailedAudio': 'On ne peut pas changer la position de le son #{n} (direct, ou pas encore chargé).',
  'page.mediaNoEffectVideo': 'J\'ai demandé « {op} » à la vidéo #{n}, mais elle n\'a pas suivi (le lecteur l\'a peut-être annulé) : {state}.',
  'page.mediaNoEffectAudio': 'J\'ai demandé « {op} » à le son #{n}, mais il n\'a pas suivi (le lecteur l\'a peut-être annulé) : {state}.',
  'page.mediaStateVideo': 'La vidéo #{n} : {state}.{extra}',
  'page.mediaStateAudio': 'Le son #{n} : {state}.{extra}',
};
