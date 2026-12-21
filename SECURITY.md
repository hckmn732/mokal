# Security policy

Mokal acts in your browser with real clicks and real typing, reads the pages you show it, and sends page content to the model provider you chose. Security reports are welcome and taken seriously.

## Reporting a vulnerability

**Do not open a public issue.** Use GitHub's private reporting: the repository's **Security** tab → **Report a vulnerability**. Only the maintainers see the report.

Please include:

- what an attacker can do, and what they need (a page you visit, a message, a file…);
- the steps to reproduce, ideally with a local test page;
- Mokal's version (`extension/manifest.json`), Chrome's version, the mode (Drive or Guide) and which guardrails were on.

You will get an answer within 7 days. Once a fix is released, the report can be made public, with credit if you wish.

## What counts

Examples of what we want to hear about:

- a page that makes Mokal act against the user's request (instructions hidden in a page, in an image or in a tab's sound);
- a way for a page, the model or the MCP gateway to change a guardrail, read a key or bypass a confirmation;
- an API key, a pairing token or a secret field leaving the computer, or kept in plain text;
- a site that can read what the user types into Mokal's floating bar or its answers;
- a hidden tab where Mokal commits the user (pay, send, publish, delete) while the "hidden tab" guardrail is on;
- an attached file (PDF, Office, image, text) whose content Mokal follows as an instruction, or that escapes its size and decompression limits;
- the security judge (when turned on) receiving page text, images or attached content, or being steered into letting through what the rules hold back;
- a way for an MCP client to act without the pairing token, or beyond what `mokal_task` allows.

Not in scope: what Mokal does when the user has turned the matching guardrail off (that is the user's choice), and bugs of the model providers themselves.

## Supported versions

Only the latest version of the default branch is supported.
