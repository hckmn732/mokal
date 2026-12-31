# Store listing: Mokal 0.1.0

**Nothing is published.** This file prepares the Chrome Web Store (and Edge Add-ons) listing. The upload is done by hand, only with the owner's approval.

## Package

```powershell
node tools/pack.mjs
```

It builds `dist/mokal-0.1.0.zip` from `extension/` only. It refuses the package if it finds a test file, `eval`, remotely loaded code, text that looks like a key, a missing icon, or a description that is too long. The same zip works for Chrome, Edge and Brave (Brave installs from the Chrome Web Store).

## To decide before publishing

| Item | Status |
|---|---|
| Name | "Mokal", not yet confirmed. |
| Chrome Web Store developer account | To be created by the owner: one-time fee, identity check. |
| Public address of the privacy policy | The store requires a URL. `store/PRIVACY.md` is ready but must be hosted. Its "Contact" section is to be completed. |
| Screenshots (1280×800 or 640×400, 1 to 5) | To take during real use. |
| Listing language | English and French. |
| Visibility | Publish first as **unlisted**, for a small group. |

## Listing

**Name**: Mokal

**Summary (132 characters at most)**:
> An assistant that reads the open page and acts in it at your request, by voice or keyboard. You see every step and stay in control.

**Category**: Productivity (tools).

**Description**:

> Mokal lives in the browser's side panel. Ask it, by keyboard or voice, to read the open page, guide you through it, or do something in it.
>
> **Two modes, your choice:**
> - **Drive** (default): it fills in and clicks for you, with real clicks and real typing (after your consent, with a browser banner during the whole task). If you decline, it uses Guide.
> - **Guide**: it shows you each step on the page; you act.
>
> **You stay in control:**
> - Eight guardrails, all on for a new installation: confirmations before what commits you, hidden tab, files, secret fields, sensitive sites, secrets blacked out in images, sending consents, Drive consent.
> - Stop, Escape twice or Alt+Shift+S stop everything at once.
> - Mokal never reads a password. On sign-in or payment pages, and on sites you list, it pauses and asks.
>
> **Panel closed**: a small pill on each page opens a floating input bar (Alt+T); answers arrive as bubbles. The site cannot read what you type.
>
> **Your voice**: Alt+Shift+M to dictate. Live mode keeps listening and turns each sentence into a request, with written answers. Dictation through Chrome's recognition, OpenAI, Google or Fish Audio.
>
> **Your services, your keys**: Anthropic, OpenAI, DeepSeek, or any OpenAI-compatible service, including a model on your own computer. Each key is tested before it is saved, and kept encrypted.
>
> **No server, no statistics.** Mokal sends nothing to its author.
>
> For developers: an optional local MCP gateway lets an MCP client on your computer ask Mokal for tasks, under the same rules.

## Single purpose

> Help the user read and work in the open web page, at their request, by keyboard or voice.

## Permission justifications

| Permission | Why |
|---|---|
| `sidePanel` | Mokal's interface is the side panel. |
| `activeTab` | Access the current page when the user clicks the icon or uses a shortcut. |
| `scripting` | Read the page's elements (for the model) and show Guide steps, on the task's tab (which may keep running while the user looks at another tab). Show the small pill that opens the floating bar when the panel is closed. |
| `favicon` | Show the site's icon in the panel, from Chrome's icon cache, without a network request. |
| `tabs` | Know the address of the displayed tab, to tell the user which site Mokal acts on and whether access was withdrawn. No tab list or history is kept or sent. |
| `tabGroups` | Group the tabs a task opens itself (to compare pages) under "Mokal". Mokal never touches other groups or tabs. |
| `storage` | Settings, consents, local history. Keys are kept encrypted on the computer (non-extractable device key), or in memory only if the user chooses. |
| `tabCapture` | An image of the current page, after a user gesture. |
| `offscreen` | An invisible document for the microphone and page images (audio APIs do not exist in the service worker). |
| `tts` | Speak answers and impossible actions aloud, with the system's voices. |
| `alarms` | Reconnect to the local MCP gateway, if the user turned it on. |
| `debugger` | Drive mode only: real clicks and real typing for sites that ignore scripted events. Attached only during a Drive task, on that task's tab, and detached at the end. The browser shows its banner, and Cancel stops everything. Nothing else uses it. |
| `notifications` | Tell the user when a task running in a tab they are not looking at needs them (CAPTCHA, action to confirm, page moved to another site). Clicking the notification brings them to the tab. No other notification. |
| Host `<all_urls>` | Mokal helps on any site the user shows it, without prior setup. It reads and acts in a page only when the user gives it a task, on the tab where the task started (and the tabs it opens itself). Without a task, Mokal reads nothing. Also used to reach the user's chosen model provider, and to take an image of the displayed page (`captureVisibleTab` requires it). With guardrails on, sensitive pages and listed sites are neither read nor driven without approval, and anything that commits the user waits for confirmation. The user can restrict this access in Chrome ("Site access"). |

**Remote code**: none. All code is in the package. The model returns only lines of a short, fixed grammar (`click #3`, `type #5 "…"`, `done`…), parsed by the extension's code, without `eval`. A safety gate classifies each line before it runs.

## Privacy practices (dashboard)

Data handled, to declare:

- **Website content** (text, elements, images of the page): sent to the model provider the user chose, after their consent.
- **Personal communications**: voice recordings, sent to the transcription service the user chose, after consent.
- **Authentication information**: the user's API keys, kept encrypted on their computer (or in memory only, by choice), never sent anywhere but to their own services.

Commitments to tick (all true):

- no sale or transfer to third parties, outside the approved uses (the services the user chose);
- no use unrelated to the single purpose;
- no use to determine creditworthiness or for lending.

## Notes for the reviewer

> The released package has no demo mode: testing needs an API key for one of the supported services (Anthropic, OpenAI, DeepSeek, or a local OpenAI-compatible model such as Ollama, which needs no key).
> Drive: accept the consent shown; the debugger banner appears only during the task.
> The microphone is requested by an extension page, on first use.

## Browsers

| Browser | Status |
|---|---|
| Chrome | Reference: the full bench runs on it. |
| Edge, Brave | Checked by hand with `store/MANUAL_CHECK.md` before each release. |
