# Mokal: privacy policy

*Version of December 20, 2026, for Mokal 0.1.0.*

Mokal is a browser extension that reads the open page and acts in it, at your request. This page says exactly what Mokal reads, what it sends, to whom, and what it keeps.

## In short

- **Mokal has no server.** It sends nothing to its author: no statistics, no usage data, no error reports.
- **What you send goes only to the services you chose**, with your own keys: your model provider, your transcription service, your voice service.
- **A file Mokal attaches to a page goes to that page's site**, not to the model provider. The model sees only the names, sizes and dates of the files it looks for.
- **Model lists.** When you add a key or open the model picker, Mokal asks that service for its list of models. Only your key is sent, and only to that service.
- **A key goes only to the service it belongs to.** A key saved for a custom address is tied to that address.

## Guardrails

The guardrails are switches in **Settings › Safety › Guardrails**. Only your hand can change them: never the brain, a page or the MCP gateway. A new installation starts with all eight on.

| Guardrail | On | Off |
|---|---|---|
| Confirmations | Anything that commits you (send, pay, publish, delete, open an address nothing pointed to) waits for your approval, with a countdown. No answer means no. | Mokal does it **without asking**. |
| Hidden tab | On a tab you are not looking at, anything that commits you waits for your return. | Mokal carries on as on the displayed tab. |
| Files | Each file attached to a page waits for your approval (name, size, site), even with confirmations off. | The file goes without asking, still only from the folder you chose. |
| Secret fields | Mokal refuses to type into a password, card or code field. | It may type there. |
| Sensitive sites | On a sensitive page (bank, health, secret field), Mokal pauses and waits for your approval. | It reads them like any page. Sites you listed always count. |
| Secrets blacked out | Secret fields are blacked out in the images sent to the brain. | Images show the page as it is. |
| Sending consents | Before the first send to a service, Mokal shows what goes and to whom, and waits for your approval. | Data goes to your chosen service from the first request. |
| Drive consent | Your approval before the first use of Drive (real clicks, real keys). | Drive works without prior approval. |

Always on: Stop and Escape twice, encrypted keys, a pause on CAPTCHAs (Mokal never solves them), a shield against instructions hidden in pages, files only from the folder you chose.

## What Mokal reads

**During a task**, the page of the tab where it started, even if you look at another tab meanwhile, and the tabs the task opens itself (grouped as "Mokal"):

- the list of elements on screen (buttons, links, fields, with their name and position);
- the visible text;
- an image of the page, if the model sees images.

**Without a task**, Mokal reads nothing from the page and sends nothing.

**Files**: only in the folder you chose in Settings › My data › Files, and only when the brain looks for a file during a task. Keys (`.pem`, `.key`, `id_*`), the `.ssh`, `.gnupg` and `AppData` folders, browser profiles and password vaults (`.kdbx`) are never listed or sent, even in that folder.

Mokal never reads:

- **the value of a password, card or code field** in the text it sends (an image shows what the page displays, unless "secrets blacked out" is on);
- your other tabs or your browsing history;
- the browser's internal pages.

The microphone opens only when you ask: the microphone button, the shortcut, or Live. If you turn on "Listen to the tab's sound" (off by default), Mokal also listens to the task's tab while the task runs.

## What Mokal sends, and to whom

| When | What goes | To whom |
|---|---|---|
| You start a task | Your request; the page's elements and visible text; an image of the page if the model sees images; the result of each action; your Mokal notes; for a routine, the actions that worked last time; the names, sizes and dates of the files the brain looks for; your attachments | The model provider you chose: Anthropic, OpenAI, DeepSeek, or an OpenAI-compatible or Anthropic-format service you added (Mistral, OpenRouter, a model on your computer…) |
| The security judge is on (off by default) | Your requests, the action, the element's role and name, the sites; never the page's text, images or attachments | The service you chose for the judge |
| Mokal attaches a file to a page | That file only | The page's site, as if you had picked it yourself |
| You dictate | The recording of your request | The transcription service you chose, or your browser's recognition (at Google for Chrome) if you chose it |
| "Listen to the tab's sound" is on | The task tab's sound, transcribed | The transcription service you chose |
| You start Live | Your voice, continuously, while the session is open (it stops after the silence delay, 1 minute by default); the requests passed to Mokal and their results; what Mokal reads from the page when the voice asks (title, site, a few lines, never field values) | The voice service you chose in Settings › Voice: OpenAI (Realtime), Google (Gemini Live Duplex) or Fish Audio |
| Live with Gemini and "vision" on | A JPEG image of the displayed tab, at most one per second, secret fields blacked out; nothing on a hidden tab, a sensitive page or a listed site (enforced even with guardrails off); if "search" is on, Gemini may also search Google | Google |
| You turned on MCP | The results your MCP client asks for (status, page reading, task outcomes) | The MCP gateway running on **your computer** (127.0.0.1), which hands them to the MCP client you configured |

Each service processes this data under its own policy. Mokal sends it to no one else.

## What Mokal keeps, and where

Everything stays in your browser, in the extension's private storage. A web page cannot read it. Before writing to disk, Mokal replaces anything that looks like a key, a token or a card number, and anything it typed into a secret field, with "[masked]".

| Data | Where | How long |
|---|---|---|
| API keys | On this computer, encrypted (AES-GCM 256) with a device key the browser never lets anyone read back; never in plain text, never synced. Without "Remember the key", in memory only. Like the browser's saved passwords, a remembered key does not resist malware acting in your session. | Until you remove the key, or uninstall Mokal |
| Settings, guardrails, consents given, listed sites | On disk | Until you change them, or uninstall Mokal |
| History of the last 200 tasks: request, mode, outcome, model lines, timings (secrets masked) | On disk | Until you erase the history, or uninstall Mokal |
| Discussions with the model, one per tab: requests, page text read, answers, without images | In browser memory; the latest also on disk (secrets masked), to continue them from the history | In memory: until New discussion, or the tab or browser closes. On disk: 30 days after their last request, or until you erase the history |
| Attachments | On disk, encrypted | 30 days, or until New discussion or ✕ |
| Mokal notes you accepted | On disk | Until you erase them (Settings › My data) |
| Routines: name, request, actions that worked (secrets masked) | On disk | Until you delete them (Settings › My data) |
| Access to the chosen files folder (not its content) | On disk | Until you forget the folder |
| Pill position, per site (the site only, not the address) | On disk | 300 sites at most; the oldest are dropped |
| MCP pairing token (if you gave it) | On disk | Until you forget it |
| The current page reading, the recording of your voice | In memory, for the task or the recording | Erased afterwards |

Mokal keeps **no image and no voice recording** once the task is over. It never copies your files: it keeps only access to the folder.

## What Mokal does on pages

- **Modes.** Drive (default: real clicks and keys through the browser's debugger, which shows a banner; Cancel on that banner stops everything) and Guide (Mokal shows, you click; it never acts). If you decline Drive, tasks run in Guide.
- **Hidden tab.** A task keeps running in its tab while you look at another. A notification tells you when it needs you.
- **Panel closed.** A pill and an input bar (Alt+T) appear on pages. Sites can see that the pill is there, but not what you type or Mokal's answers. You can turn off "Pill on every page" in Settings › General.
- **To stop everything:** Stop, Escape twice, or Alt+Shift+S.

Mokal does not run in incognito windows.

## Your choices

- Guardrails: one by one, in Settings › Safety › Guardrails.
- Erase everything: Settings › General › Erase everything… removes keys, consents, notes, routines, the chosen folder, history and settings.
- Remove a key, erase the history, notes or routines, forget the files folder or the MCP token: in Settings.
- Uninstalling Mokal erases everything it keeps.

## Contact

[To be completed: the publisher's contact address.]
