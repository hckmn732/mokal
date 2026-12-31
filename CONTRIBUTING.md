# Contributing to Mokal

Thank you for helping. Mokal is a Chrome extension (Manifest V3) in plain JavaScript, with **no dependencies**: you need only Node 22 and Chrome.

## Get started

1. Fork and clone the repository.
2. In Chrome: `chrome://extensions` → **Developer mode** → **Load unpacked** → the `extension/` folder.
3. After a change, click the reload arrow on Mokal's card in `chrome://extensions`, then reopen the side panel.

## Before you open a pull request

```powershell
npm test
```

Static checks and unit tests. A few seconds, any OS. The CI runs the same command on Linux, macOS and Windows, then builds the package.

```powershell
npm run banc
```

The end-to-end bench: a real Chrome, local test pages, a fake model, a fake microphone. About 15 minutes, Windows. Run at least the suites your change touches (`node test/<suite>.mjs`) and list them in the pull request.

## Rules of the house

- **No dependencies.** No npm packages, no bundler, no CDN. If you believe one is needed, open an issue first.
- **No per-site code.** Mokal must work by general means. Site names may appear in tests only. Knowledge of one site belongs in a skill, a text the person adds and can delete (`lib/skills.js`).
- **Every user-facing text lives in `extension/lib/i18n/`**, in English and French (`en/` and `fr/`, same keys). `npm test` rejects text written anywhere else. Keys start with the name of their file (`panel.`, `task.`…).
- **Code, comments and protocol names in English.**
- **Guardrails stay switches.** A new protection is a switch in `extension/lib/features.js` and Settings › Safety › Guardrails, never a hidden behavior. The brain, a page or the MCP gateway must never be able to change one.
- **The state shown must be true.** If Mokal cannot do something, it says which action and why, on screen and aloud.
- **Tests never use real keys or real accounts.** Sentinel keys only (`test/server.mjs`), dedicated Chrome profile, local pages.
- **New bench suite: write its scenario list first**, at the top of the file, before running it. Do not add checks while chasing a failure: fix the code, or correct a wrong expectation and say so in a comment.
- **No dead code.** Remove what nothing uses, with its tests. `npm test` flags unused exports.

## Pull requests

- One topic per pull request, small enough to review.
- Describe what changes for the user, and how you checked it (commands, suites, screenshots for interface changes).
- Interface changes: a screenshot in English, and the French text reviewed if you can.

## Reporting bugs and ideas

Use the issue forms (bug, idea). For a bug, the task log helps a lot: under the task in the panel, open **Log** and copy or download it. Keys and tokens are masked, but the log can contain text from the page: read it before you paste it.

Security problems: do not open a public issue, see [SECURITY.md](SECURITY.md).

## License

By contributing, you agree that your contribution is licensed under the [Apache License 2.0](LICENSE).
