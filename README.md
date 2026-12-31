<h1 align="center">
  <img src="extension/icons/icon-128.png" alt="" width="96"><br>
  Mokal
</h1>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-blue" alt="License: Apache 2.0"></a>
  <img src="https://img.shields.io/badge/Chrome-116%2B-4285F4?logo=googlechrome&logoColor=white" alt="Chrome 116 or later">
  <img src="https://img.shields.io/badge/Manifest-V3-555" alt="Manifest V3">
  <img src="https://img.shields.io/badge/dependencies-none-brightgreen" alt="No dependencies">
</p>

<p align="center"><b>An agent that lives in your Chrome tab. It sees the page, listens, and acts.</b></p>

<p align="center">
  <img src="docs/images/mokal-in-action.gif" alt="Mokal at work on a shop page: asked to compare two plans and order the cheaper one, it reads the page, clicks, and waits for the person to hold Confirm before placing the order; then, with the side panel closed, it answers a question from the floating bar right on the page." width="100%">
</p>

Mokal is a Chrome extension. You ask in words, typed or spoken; Mokal reads the page, then clicks, types and navigates for you, or shows you each step so you do it yourself. You choose its brain and bring your own key: Claude, ChatGPT, DeepSeek, any OpenAI-compatible service, or a model on your own computer.

- **No server, no telemetry.** Mokal talks only to the services you chose, with your keys.
- **No dependencies.** Plain JavaScript, Manifest V3, no bundler.
- **No per-site code.** Mokal works on any page by general means. What you want it to know about one site goes in a [skill](#features), a short text you can read, edit and delete.
- **English and French.**

## Try it in two minutes

You need Chrome 116 or later.

1. Get the code (clone or download this repository).
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the `extension/` folder.
3. Click the Mokal icon. The side panel opens, and this tab joins Mokal's tab group.
4. Paste the API key of your brain's service. Mokal recognizes the service from the key when it can, tests the key, and keeps it encrypted on this computer.
5. Type a request, or click the microphone and speak.

Mokal is not on the Chrome Web Store: load it unpacked as above.

## How it works

<p align="center">
  <img src="docs/images/how-mokal-works.gif" alt="How Mokal works: the page in a Mokal tab is read on your device, a task loop sends each turn to the brain you chose, every command line passes the safety gate, then runs as real input (Drive) or as a step you do (Guide). Esc twice stops everything." width="100%">
</p>

<details>
<summary><b>The same loop as a diagram</b></summary>

```mermaid
flowchart LR
    P[Page in a Mokal tab] --> O[Observation<br/>text, numbered elements,<br/>image from the tab stream]
    O --> B[Brain<br/>the model you chose]
    B -->|one command per line,<br/>run as soon as it is written| G{Gate<br/>guardrails, confirmation,<br/>optional judge}
    G -->|Drive| D[Real clicks and keys]
    G -->|Guide| C[Step shown on the page]
    D --> P
    C --> P
    U[You: Stop, Escape twice] -.-> G
```

</details>

Each turn, Mokal reads the page: its visible text and a numbered list of the elements you can act on, plus an image when the model sees images. The brain answers with short commands, one per line. Each line is checked against a closed list of verbs, passes the gate, and runs while the brain is still writing the next one. Then Mokal looks again, until the task is done or you stop it.

## Ready before you finish

<p align="center">
  <img src="docs/images/ready-before-you-finish.gif" alt="While you type, dictate or speak in Live, Mokal already reads the page on your device. Optional: think ahead during a pause in your typing. Instant voice commands need no model. Nothing is done on the page before you send." width="100%">
</p>

Mokal does the groundwork while you are still typing or speaking. Reading the page ahead is on by default and stays on your computer. Thinking ahead during a pause in your typing sends data early, so it is off by default: turn it on in **Settings**. Whatever is prepared, nothing happens on the page before you send.

## Safety

<p align="center">
  <img src="docs/images/how-mokal-keeps-you-safe.gif" alt="How Mokal keeps you safe: the brain only proposes; Mokal's own engine re-reads the element in the page and decides on your device to allow, confirm or refuse, with an optional AI judge that can only make things stricter. Committing actions wait for your yes; no answer means refused." width="100%">
</p>

Mokal acts for you, so its protections are **switches you can see**, in **Settings › Safety › Guardrails**. Only your hand can change them: never the brain, a page or the MCP gateway. A new installation starts with all nine on.

> **With the guardrails off, Mokal clicks, types, sends and buys without asking.** When all of them are off, the panel shows a red banner and the icon a red "OFF" badge.

<details>
<summary><b>The nine guardrails</b></summary>

| Guardrail | When it is on |
|---|---|
| Confirmations | Mokal asks before anything that commits you: submitting a form, paying, publishing, deleting. No answer means no. |
| New addresses | Mokal asks before opening an address that neither your request nor the page gives: a trapped page can push the brain to choose one. Works with confirmations on. |
| Hidden tab | On a tab you are not looking at, Mokal waits for you before anything that commits you. |
| Secret fields | Mokal refuses to type into a password, card or code field. |
| Sensitive sites | On a sensitive page (bank, health, secret field) and on sites you listed, Mokal pauses and asks first. |
| Secrets blacked out | Secret fields are blacked out in the images sent to the brain. |
| Sending consents | Mokal asks before the first send to a service you have no key for. |
| Drive consent | Mokal asks before using Drive for the first time. |
| Files | Mokal asks before attaching each file to a page, even with confirmations off. |

Starting values: `extension/lib/features.js`.

</details>

**Always on, whatever the switches:** Stop and Escape twice, encrypted keys, a pause on CAPTCHAs (Mokal never solves them), a shield against instructions hidden in pages, and files only from the one folder you chose.

**Security judge (experimental, off by default).** Before some actions the rules let through, a second model checks that the action serves your request. It can ask you to confirm, or, if you allow it, refuse an action a page dictated. Prefer a service other than your brain: it makes different mistakes.

## Features

- **Two modes.** **Drive** (the default) makes real clicks and key presses through Chrome's debugger. **Guide** shows each step on the page in a card and you do it yourself. See [Modes](#modes).
- **Works in its own tab group.** By default Mokal reads and acts only in the tabs of its "Mokal" tab group. See [Where Mokal works](#where-mokal-works).
- **Sees the page.** Page text and numbered elements, images from a live stream of the tab, and a short "film" of what changed on screen.
- **Annotates on top of the page.** Ask for a zone, a line, an arrow, a freehand stroke or a text: Mokal draws them on its own layer, in dashed blue with its logo, so they never mix with a site's own drawings. **Erase all** removes Mokal's and nothing else. They follow the scroll, and fade with a **Reposition** button when a chart moves underneath.
- **Dictation.** Hold the microphone and speak: your words appear in the request box, and the request leaves when you let go. Four services to choose from: Chrome's own recognition (free, no key), OpenAI, Google and Fish Audio.
- **Live: hands-free listening.** The microphone stays open and your words are written as you speak. After a short silence the sentence becomes a request, and Mokal keeps listening. It never talks back: answers are written. A sentence said during a task waits its turn, on screen, and you can cancel it.
- **Instant voice commands.** "Scroll down", "back", "pause the video", "stop"… run at once, without the model.
- **Spoken replies.** Mokal can read its answers aloud with your computer's voices, except while Live is open.
- **Guardrails you can see.** Nine switches, all on in a new installation, plus an optional security judge. See [Safety](#safety).
- **Skills.** Short texts that tell Mokal how to do something well: a poster in your design tool, your way of writing. Write one, paste one, or import a file (`.md`, or `.zip` for a group with its sub-skills; the format of Claude's skills, text only). Mokal picks the right one from the site and your request, or you call it with `/name`; it then stays in use for the rest of the discussion. A skill is advice: it never removes a confirmation.
- **Remembers, if you want.** Short notes about you (kept only when you click **Keep it**), a history, and routines: save a finished task and run it again with one click.
- **Attachments and files.** Give Mokal images, text, Office files or PDF (with Claude), and let it attach a file from one folder you chose to a page.
- **Prepares while you type.** The page is read as soon as you focus the request box, on this computer only. A second option, off by default, also starts preparing the answer while you type: it sends your draft early.
- **Fast gestures for games.** Held keys, and a local "zone" rule that presses a key when something enters an area of the screen, without asking the brain each time.
- **MCP gateway.** An MCP client on your computer can ask Mokal for tasks, under the same rules. See [MCP gateway](#mcp-gateway).

## Using Mokal

- **The panel.** Type or dictate a request. You see each step live and can stop at any time.
- **Panel closed.** A small pill sits on the pages Mokal may use. Click it, or press **Alt+T**, to open a floating input bar. Answers and alerts appear as bubbles. Closing the panel also stops Live and anything being read aloud.
- **One discussion per tab.** Follow-up requests keep their context. A tab opened from another one starts its own discussion, and the brain can ask for a summary of the first. Long discussions are summarized rather than cut.
- **Chats, not a pile of requests.** "Recent" and the history show one line per discussion, with its requests inside. All its logs can be copied at once, and a click on the token count shows where the tokens went.
- **A task keeps running in its own tab** while you look elsewhere. When it needs you (a CAPTCHA, an action to confirm), you get a notification. One task at a time.

| Shortcut | Does |
|---|---|
| **Alt+T** | Floating input bar on this tab |
| **Alt+Shift+M** | Dictate |
| **Alt+Shift+S** | Stop the task |
| **Escape twice** | Stop the task |

Shortcuts can be changed in `chrome://extensions/shortcuts`.

## Modes

| Mode | What happens | What you see |
|---|---|---|
| **Drive** (default) | Real clicks and key presses through `chrome.debugger`. Mokal asks your consent before the first use. | Chrome's "debugging this browser" banner. Its **Cancel** button stops the task at once. |
| **Guide** | Mokal never acts. It shows each step on the page and waits for you. | A step card next to the element. |

If you decline Drive, tasks run in Guide until you allow Drive in Settings.

## Where Mokal works

By default, Mokal reads, writes and acts only in the tabs of its **"Mokal" tab group**. Elsewhere it injects nothing, takes no image and runs no task.

A tab joins when you name it: Mokal's icon, **Alt+T**, **Alt+Shift+M**, or **Add to the Mokal group** in the panel. A tab a task opens joins too. A tab that is already in a group of your own, or pinned, is never moved: it goes on an allowed list instead. Switching tabs never adds one.

A setting lets Mokal work on every page instead.

> **Be aware:** Chrome still gives the extension the address of all your tabs. Staying in its group is a restraint Mokal keeps, not a wall Chrome enforces.

## Brains and services

One key per service, tested before it is saved. A key serves everywhere that service helps: the OpenAI key serves the ChatGPT brain and the dictation. Live uses the dictation's service.

| Service | Used for |
|---|---|
| Claude (Anthropic) | Brain (default), judge |
| ChatGPT (OpenAI) | Brain, dictation and Live, judge |
| DeepSeek | Brain, judge |
| Google Gemini | Dictation and Live, judge |
| Fish Audio | Dictation and Live. The key needs the `tokens:mint` and `stt:write` rights |
| Chrome's own recognition | Dictation and Live. No key needed; the sound goes to Google |
| Any OpenAI-compatible service | Brain, judge. Presets for Mistral, OpenRouter, Groq, xAI, Together AI and Fireworks; or **Other**: your name, address, format (OpenAI or Anthropic) and model |
| A model on this computer | Brain, through Ollama or LM Studio. No key needed |

<details>
<summary><b>What leaves your computer</b></summary>

- Only to the services you set up, from your browser, with your keys. Mokal has no server and sends no telemetry.
- **Saving a key for a service counts as your consent to send to it.** A service on this computer needs no consent. A service with no key that still sends elsewhere (Chrome's own dictation) asks first.
- The brain receives your request, the page reading (text and numbered elements, never the content of secret fields) and, if it sees images, an image of the tab (secret fields blacked out while that guardrail is on).
- The security judge, if you turn it on, receives less: your request, the action, the element's role and name, and the sites. Never the page text, images or attachments.
- Keys are encrypted on this computer (AES-GCM with a key the browser never lets be read back) and never synced. Before history or discussions are written to disk, keys, tokens, card numbers and anything typed into a secret field are replaced with "[masked]".

</details>

## MCP gateway

An MCP client on your computer can ask Mokal for tasks. The gateway is one Node file with no dependencies. MCP is off until you turn it on in Settings › For developers.

```json
{ "command": "node", "args": ["<Mokal folder>/gateway/mokal-mcp.mjs"] }
```

<details>
<summary><b>Pairing and tools</b></summary>

On first launch the gateway creates a pairing token in `~/.mokal/mcp-token`. Paste it once in Settings › For developers › MCP connection. Mokal and the gateway prove to each other that they know it, without sending it. The gateway listens only on `127.0.0.1` and refuses connections that do not come from a Chrome extension.

| Tool | What it does |
|---|---|
| `mokal_status` | The mode, the current task, the displayed page. |
| `mokal_observe` | Reads the displayed page: numbered elements and visible text, never secret fields. |
| `mokal_task` | Starts a task. Guide by default; Drive only if you allowed it in the panel. |
| `mokal_stop` | Stops the current task. |

Every action still goes through the gate, and anything that commits you waits for your confirmation in the panel (refused if the panel is closed).

</details>

## Browsers

| Browser | Status |
|---|---|
| Chrome 116+ | Developed and tested here. |
| Edge, Brave | Built on Chromium, but not tested. |
| Opera | Not tested. It may refuse tab groups to extensions; Mokal then keeps an allowed list of tabs instead. |
| Incognito | Not allowed. |

## FAQ

**Do I need Node?** Not to use Mokal. Node 22 is needed only to run the tests, and Node runs the MCP gateway.

**Does Mokal see all my tabs?** It reads and acts only in its tab group unless you choose "everywhere". Chrome still tells the extension the address of every tab; see [Where Mokal works](#where-mokal-works).

**Will it buy or send something without asking?** Not with the guardrails on: anything that commits you asks first, and no answer means no.

**Can I use a model on my own machine?** Yes: Ollama or LM Studio, or any OpenAI-compatible server on this computer. Nothing then leaves the machine for the brain.

**Does it solve CAPTCHAs?** No. It pauses and asks you.

## Development

```powershell
npm test        # static checks (syntax, imports, manifest, guardrails, no hard-coded text…) and unit tests
npm run banc    # the end-to-end bench
npm run pack    # builds dist/mokal-<version>.zip after checks; uploads nothing
```

`npm test` takes a few seconds on any OS; the CI runs it on Linux, macOS and Windows, then builds the package.

The bench (`node test/run-all.mjs`, or `node test/<suite>.mjs` for one suite) drives a real Chrome in a dedicated profile, with local test pages, a fake model server (`test/server.mjs`) and a fake microphone. It never uses a real key or account. It runs in the background, without any window; set `MOKAL_SHOW=1` to watch it. It is developed on Windows; `MOKAL_CHROME` points it at another Chrome binary.

<details>
<summary><b>Project layout</b></summary>

| Path | Role |
|---|---|
| `extension/` | The extension. |
| `extension/lib/tasks.js`, `extension/lib/task/` | Tasks: the turn loop, vision, actions, navigation, pauses, the judge. |
| `extension/lib/gate.js`, `extension/lib/open-policy.js` | The gate (what commits you) and the rule for opening addresses. |
| `extension/lib/features.js`, `extension/lib/guards.js` | Guardrails: starting values and current values. |
| `extension/lib/scope.js`, `extension/lib/scope-rule.js` | Where Mokal works (tab group). |
| `extension/lib/models/` | Brain adapters and model lists. |
| `extension/lib/i18n/` | Every user-facing text, in `en/` and `fr/`. |
| `extension/app/` | The panel and Settings. |
| `extension/bar/` | The pill, the floating bar and the bubbles. |
| `extension/offscreen/` | Tab capture, image preparation, microphone and transcription. |
| `gateway/mokal-mcp.mjs` | The MCP gateway. |
| `tools/` | Static checks and the package build. |
| `store/` | Store listing, privacy policy, manual check. |
| `test/unit/`, `test/*.mjs` | Unit tests and the end-to-end bench. |

**Adding a language:** copy `extension/lib/i18n/en/`, translate it, then register it in `extension/lib/i18n.js` and `extension/_locales/`.

</details>

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) for the rules of the house (no dependencies, no per-site code, every text in both languages). See also [ROADMAP.md](ROADMAP.md). Report bugs and ideas with the issue forms; security problems go to [SECURITY.md](SECURITY.md), not to a public issue.

## License

Apache 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). Copyright The Mokal Authors.
