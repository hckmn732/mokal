# Roadmap

Where Mokal is going. Dates are not promised; the order is.

## Done

- **Guardrails as switches.** Eight switches in Settings › Safety. A new installation starts with all of them on; each can be turned off.
- **Two modes.** Drive (real clicks, the default) and Guide (Mokal shows, you click).
- **One discussion per tab.** Follow-ups keep their context; old requests are summarized; history can be reopened.
- **Tasks keep running in their own tab** while you look elsewhere, with a notification when they need you.
- **Panel closed.** A pill on every page, a floating input bar (Alt+T), and bubbles for answers, steps and alerts.
- **Spending alert.** A task pauses past a token threshold you set.
- **Retry, then pause** when the provider is overloaded or out of credit.
- **English and French.**
- **Tabs of its own.** A task may open its own tabs, grouped as "Mokal", to compare pages.
- **Mokal notes.** Short notes you approve, visible and erasable in Settings.
- **Secrets masked on disk.** Export of a discussion as Markdown, of an answer as a document, of a task's log as a file.
- **Routines.** Save a finished task and run it again with one click.
- **Skills.** Short texts you add, edit and delete, used when the site and your request match.
- **Files.** Mokal lists and attaches files from one folder you chose.
- **Attachments.** Images, text, PDF and Office files, read on this computer and kept encrypted.
- **Settings in one short list.** One key per service, tested before it is saved; models read from each service.
- **Live voice** with OpenAI Realtime, Gemini Live Duplex or Fish Audio.
- **Security judge** (experimental, off by default).

## Next

1. **Security judge out of experimental.** Run its 70-scenario bench (`node test/judge-eval.mjs`) with real models until it meets its thresholds.
2. **Speed and cost.** Fewer turns per task, fewer images, replies in the language of the request.
3. **Files after a restart.** Measure how often Chrome asks again for the chosen folder, and make that one click as easy as possible.

## Later

- A Chrome Web Store listing, once the above is stable.
- Draft a skill from a finished task, for you to correct and keep.
- More languages (see "Adding a language" in the README).

## Not planned

- Telemetry of any kind. Nothing leaves the computer except to the services you chose.
- Several tasks at once.
- Per-site code. Knowledge of one site goes in skills, which you add and delete.

Ideas are welcome: open an issue with the "idea" form.
