// Mokal's guardrails: their names and their starting values. The only file that sets them.
//
// Each guardrail is a switch, turned on or off in Settings > Guardrails
// (lib/guards.js holds the current values). The values below are those of a NEW
// installation: careful start, all nine on (R2, Dec 19 2026). An installation that existed
// before the Guardrails section keeps everything off, as it was (lib/settings.js).
// The test bench rewrites this file (test/build.mjs) to choose its guardrails.

// Guardrails. true = active.
export const GUARDS = Object.freeze({
  // Ask for your consent (countdown in the panel) before anything that commits:
  // submitting a form, paying, publishing, deleting…
  confirmations: true,
  // Same consent before opening an address that neither the request nor the page gives (Dec 22
  // 2026: its own switch). A trapped page can push the brain to such an address, with what it
  // read written in it. Needs "confirmations" on: off, nothing is asked here either.
  adresses: true,
  // Refuse to write into a secret field (password, card, code).
  champsSecrets: true,
  // Sensitive pages (bank, health, secret fields) and "remembered sites": pause and
  // consent before reading them or taking an image of them.
  sitesSensibles: true,
  // Black out secret fields on images sent to the brain.
  noircirSecrets: true,
  // Consent before the first send to a provider (brain, transcription, Live).
  accordsEnvoi: true,
  // Consent before the first use of Drive mode (real clicks and real keys).
  accordDrive: true,
  // Hidden tab (R3): before anything that commits, wait until the task's tab is shown again.
  ongletCache: true,
  // Files (lot 10): before Mokal attaches a file of your folder to a page, your consent
  // (name, size, site), even when "confirmations" is off.
  fichiers: true,
});

// Always active, whatever the switches: Stop and Escape twice, encrypted key, pause on
// CAPTCHA, "hidden instruction" shield, files only from the folder you chose (lot 10).


// Dictionary keys of the guardrail names (lib/i18n/<lang>/settings.js): display
// them with t(). Kept a plain object: test/build.mjs copies it as JSON.
export const GUARD_LABELS = {
  confirmations: 'settings.guardConfirmations',
  adresses: 'settings.guardAddresses',
  champsSecrets: 'settings.guardSecretFields',
  sitesSensibles: 'settings.guardSensitiveSites',
  noircirSecrets: 'settings.guardBlackout',
  accordsEnvoi: 'settings.guardSendConsents',
  accordDrive: 'settings.guardDriveConsent',
  ongletCache: 'settings.guardHiddenTab',
  fichiers: 'settings.guardFiles',
};
