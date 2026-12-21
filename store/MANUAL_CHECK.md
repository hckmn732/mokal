# Manual check: Chrome, Edge, Brave

Five minutes per browser. Use a **separate browser profile**, not your usual one. You need one API key, or a local model (Ollama, LM Studio) that needs none.

## 1. Install Mokal (local copy)

**Chrome**
1. Type `chrome://extensions` in the address bar, then Enter.
2. Top right: turn on **Developer mode**.
3. Top left: click **Load unpacked**.
4. Pick the `extension` folder inside Mokal's folder.

**Edge**
1. Type `edge://extensions`, then Enter.
2. In the left column, turn on **Developer mode**.
3. Click **Load unpacked** (at the top).
4. Pick the same folder.

**Brave**
1. Type `brave://extensions`, then Enter.
2. Follow Chrome's steps 2 to 4.

## 2. First launch

1. Open a simple page, for example `https://example.com`.
2. Click the **puzzle piece** right of the address bar, then **Mokal**.
3. The panel opens on the right. In Brave, it may open in Brave's sidebar. If it does not open, write it down: that is the point to check.
4. Paste your key (or add your local model). Expected: the key is tested and accepted.

## 3. A task

1. Type `read the page` in the input, then press Enter.
2. Expected: the steps scroll by, then the answer.

## 4. Stop

1. Send the same request again.
2. While it runs, press **Escape** twice.
3. Expected: the task stops and the panel says why.

## 5. Panel closed

1. Close the panel.
2. Expected: a small round pill at the bottom right of the page.
3. Press **Alt+T**. Expected: the floating bar opens next to the pill.

## 6. Shortcuts

1. Press **Alt+Shift+M**. Expected: dictation starts, or the panel says why it cannot.
2. If nothing happens, open `chrome://extensions/shortcuts` (or `edge://extensions/shortcuts`, `brave://extensions/shortcuts`). If the shortcut is empty, another program may already use it.

## 7. Report

For each browser: what worked, and what did not, with the exact message shown.
