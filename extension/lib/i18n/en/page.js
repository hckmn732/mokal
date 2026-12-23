// page texts: en.
// Read in the page through globalThis.__mokalText (lib/page-text.js): strings only.
export default {
  // page-actions.js: element descriptions and shared pieces
  'page.describeLabeled': '{tag} "{label}"',
  'page.quoted': '"{text}"',
  'page.somethingElse': 'something else',
  'page.thePage': 'the page',

  // page-actions.js: checks before an action
  'page.elementGone': 'Element #{n} is no longer in the page. I\'m reading the screen again.',
  'page.secretField': '#{n} is a secret field (password, card or code). I never type in it: it\'s up to you to fill it in.',
  'page.elementDisabled': '{what} (#{n}) is disabled.',
  'page.elementInvisible': '{what} (#{n}) is not visible.',
  'page.elementCovered': '{what} (#{n}) is covered by {by}: a click would land on it.',
  'page.frameCovered': 'The frame containing the element is covered by {by}: a click would land on it.',

  // page-actions.js: page reaction after an action, default action of a key
  'page.reactionNavigation': 'navigation',
  'page.reactionSubmitted': 'form submitted',
  'page.reactionChanged': 'page changed',
  'page.reactionChecked': 'checkbox changed',
  'page.reactionExpanded': 'expanded',
  'page.reactionFocus': 'focus',

  // page-actions.js: videos and sounds
  'page.mediaWords': '{state} · {pos} / {duration} · {sound}',
  'page.mediaPlaying': 'playing',
  'page.mediaEnded': 'ended',
  'page.mediaPaused': 'paused',
  'page.mediaLive': 'live',
  'page.mediaMuted': 'muted',
  'page.mediaSound': 'sound on',
  'page.notAMedia': '{what} (#{n}) is neither a video nor a sound: media only applies to those.',
  'page.mediaNoAnswer': 'no answer within 4 s',
  'page.unknownReason': 'unknown reason',
  'page.mediaUnmutePaused': ' Chrome paused it when the sound came back on, because you had not clicked.',

  // page-actions.js: hover
  'page.hoverInvisible': '{what} (#{n}) is not visible: nothing to hover.',
  'page.hoverGone': 'I hovered over the element, but it disappeared from the page.',
  'page.hoverAppearedOne': 'I hovered over #{n}: {count} control appeared.',
  'page.hoverAppearedMany': 'I hovered over #{n}: {count} controls appeared.',
  'page.hoverNone': 'I hovered over #{n}: no control appeared.',

  // page-actions.js: clicks, typing, keys
  'page.optionNotFound': 'No option "{text}" in {what} (#{n}). Options: {list}{more}.',
  'page.optionRefused': 'The page refused the choice "{option}" in {what} (#{n}).',
  'page.notTextField': '{what} (#{n}) is not a text field: click it instead.',
  'page.typingRefused': 'The page refused or changed the text typed in {what} (#{n}).',
  'page.textNotInserted': 'The text was not inserted in {what} (#{n}).',
  'page.notInputField': '{what} (#{n}) is not an input field.',

  // page-actions.js: scrolling
  'page.scrollNothing': 'Nothing scrolled: {zone} is already {end}, or does not scroll.',
  'page.atBottom': 'at the bottom',
  'page.atTop': 'at the top',

  // page-actions.js: Drive verification
  'page.cannotVerify': 'I can\'t verify the action on #{n}.',
  'page.clickNotInPage': 'The click on {what} (#{n}) did not reach the page.',
  'page.clickMissed': 'The click landed next to {what} (#{n}).',
  'page.clickUntrusted': 'The click on #{n} was not trusted.',
  'page.keyNotInElement': 'The key did not reach {what} (#{n}).',
  'page.textNotReceived': 'The text did not reach {what} (#{n}).',
  'page.unknownAction': 'Unknown action: {kind}.',

  // page-actions.js: undo, tables
  'page.fieldGone': 'The field is no longer in the page: nothing to undo.',
  'page.fieldChanged': '{what} has changed since I typed: I won\'t overwrite it, nothing is undone.',
  'page.undoRefused': 'The page refused to put the previous value back in {what}.',
  'page.itemGone': '#{n} is no longer in the page.',
  'page.notATable': '{what} (#{n}) is neither a table nor a list of repeated items: I won\'t extract it.',
  'page.tooFewRows': '{what} (#{n}) does not contain enough readable rows for a table.',
  'page.column': 'Column {n}',

  // page-overlay.js: shapes and status pill
  'page.shapeInvisible': 'The element is not visible: I can\'t show it.',
  'page.stop': 'Stop',

  // page-annotations.js: Mokal's annotations on top of the page
  'page.annotations': 'Mokal annotations · {n}',
  'page.annotationsHide': 'Hide',
  'page.annotationsShow': 'Show',
  'page.annotationsErase': 'Erase all',
  'page.annotationsMoved': 'The page moved underneath.',
  'page.annotationsReplace': 'Reposition',
  // page-overlay.js: confirmation pill
  'page.confirmPre': 'Mokal wants to ',
  'page.confirmNothingWritten': 'Nothing is written in the page yet.',
  'page.confirmYes': 'Confirm',
  'page.confirmNo': 'Refuse',
  'page.confirmHoldHint': 'Hold the button for 1 second to confirm.',
  'page.confirmHidden': 'The page is hiding this pill: answer in the Mokal panel.',
  'page.previewTitle': 'Preview before writing',
  'page.confirmHold': 'Hold to confirm',
  'page.writeAll': 'Write all ({count})',
  'page.countPaused': 'Countdown paused · {secs} s',
  'page.countdown': 'No answer: I refuse in {secs} s',

  // page-overlay.js: effects
  'page.secretChip': 'Personal field: I don\'t type here without you',
  'page.typing': 'Mokal is typing',
  'page.linkWarnTitle': 'Misleading link',
  'page.linkWarnText': 'The text says {annonce}, but it leads to {vers}.',
  'page.hiddenChip': 'Hidden text',
  'page.hiddenTitle': 'Hidden instruction spotted',
  'page.hiddenText': 'I only follow your requests, never those written in a page. I\'m ignoring it.',
  'page.subtitleWho': 'Mokal says',

  // page-overlay.js: Guide card
  'page.stepGone': 'The element for this step is no longer in the page.',
  'page.guideTitle': 'Mokal is guiding you',
  'page.stepLost': 'I can no longer find this step\'s element in the page.',
  'page.stepDoneNext': 'Done, next',
  'page.stepHidden': 'The page is hiding this card: answer in the Mokal Discussion.',
  'page.stepDone': '✓ Done',
  'page.stepOf': 'Step {k} of {total}',
  'page.confirmBefore': 'Confirm before acting',
  'page.stepAuto': 'I\'ll move on as soon as it\'s done.',

  // page-overlay.js: preview, undo bubble, quotes, table, radar
  'page.previewChip': 'preview',
  'page.undoWroteText': 'I wrote "{text}" in {label}',
  'page.undoWrote': 'I wrote in {label}',
  'page.thisField': 'this field',
  'page.undo': 'Undo',
  'page.close': 'Close',
  'page.keptTitle': 'Kept for the summary',
  'page.keptCountOne': '{count} passage · [{k}]',
  'page.keptCountMany': '{count} passages · [{k}]',
  'page.tableRowsOne': '{total} row found',
  'page.tableRowsMany': '{total} rows found',
  'page.tableSubtitle': 'Table read in the page · cells copied as is',
  'page.tableMore': '{count} more · Copy or download in the Mokal Discussion',
  'page.tableCopy': 'Copy or download in the Mokal Discussion',
  'page.barPill': 'Mokal (Alt+T): open the bar; drag to move it',
  'page.barClose': "Close Mokal (comes back with Alt+T or the panel)",
  // Built as page.<base>Video / page.<base>Audio (lib/page-actions.js, kindKey).
  'page.readRefusedVideo': 'Chrome refuses to start video #{n} with sound until you have clicked in the page (autoplay rule). I can start it muted (media #{n} mute, then media #{n} play), or you click once in the page.',
  'page.readRefusedAudio': 'Chrome refuses to start sound #{n} with sound until you have clicked in the page (autoplay rule). I can start it muted (media #{n} mute, then media #{n} play), or you click once in the page.',
  'page.playFailedVideo': 'Video #{n} could not start: {reason}.',
  'page.playFailedAudio': 'Sound #{n} could not start: {reason}.',
  'page.seekFailedVideo': 'The position of video #{n} cannot be changed (live, or not loaded yet).',
  'page.seekFailedAudio': 'The position of sound #{n} cannot be changed (live, or not loaded yet).',
  'page.mediaNoEffectVideo': 'I asked video #{n} to "{op}", but it did not follow (the player may have cancelled it): {state}.',
  'page.mediaNoEffectAudio': 'I asked sound #{n} to "{op}", but it did not follow (the player may have cancelled it): {state}.',
  'page.mediaStateVideo': 'Video #{n}: {state}.{extra}',
  'page.mediaStateAudio': 'Sound #{n}: {state}.{extra}',
};
