# Kumru

Kumru is an email client that runs on your own computer: one Node.js process, a browser interface, any IMAP/SMTP account, and optional AI that only ever suggests.

[Türkçe](README.tr.md)

Status: v0.1, early. Read [Known limits](#known-limits) before trusting it with an account you care about.

<p>
  <img src="docs/assets/konusma-1440-light.png" alt="Kumru on a desktop: folders, the split inbox and an open conversation with a summary" width="68%">
  <img src="docs/assets/gelen-kutusu-390-light.png" alt="Kumru on a phone: the inbox in a single column" width="21%">
</p>

## What it does

- Several accounts in one unified inbox, with conversations grouped into threads.
- Split inbox: Important, Other, News, Updates, Receipts. Sorting is rule-based without AI; a model can refine it if you turn that on.
- Screener: first-time senders wait for your accept or block (off by default, asked during setup).
- Snooze, send later, undo send, and an Undo for every archive, delete, move or spam action.
- Search with filters such as `from:`, `has:attachment`, `is:unread`, `after:2026-12-01`.
- Unsubscribe from mailing lists (RFC 8058 one-click, mailto or link), always after a confirmation.
- Remote images are off by default; when you show them they load through a local proxy, and tracking pixels are counted.
- Command palette (Ctrl/Cmd+K) and Gmail-style shortcuts; everything also works with mouse or touch.
- Three panes on a desktop, one column on a phone, light and dark themes, installable as a PWA.
- Interface in English and Turkish.

## Quick start

You need Node.js 22.13 or newer. Kumru is not published on npm yet, so install it from the repository:

```sh
git clone https://github.com/ardaemirokutan/kumru.git kumru
cd kumru
npm install
npm start
```

`npm start` listens on `127.0.0.1:7878`, prints a one-time sign-in link and opens it in your browser. Mail and settings are stored in `~/.kumru` (change it with `npm start -- --data <folder>`; `npm start -- --help` lists all options).

To look around without connecting an account:

```sh
npm run demo
```

The demo uses an invented mailbox of about 60 messages and a mock AI. It makes no network requests and writes nothing to disk.

## Adding an account

Kumru signs in with IMAP and SMTP using an **app password**, not your normal password. The setup screen shows these steps for the provider you pick and fills in the server settings.

| Provider | Where to get the app password |
|---|---|
| Gmail | Turn on 2-Step Verification, then create an app password at `myaccount.google.com/apppasswords`. Workspace and Advanced Protection accounts may not offer this. |
| iCloud | Sign in at `account.apple.com` and create one under "App-Specific Passwords". The user name is your `@icloud.com` address. |
| Fastmail | Settings > Privacy & Security > App passwords: create one with IMAP/SMTP access. Your main password will not work. |
| Yahoo | Preset included; the setup screen lists the steps. |
| Other | Enter the IMAP and SMTP host, port and security yourself. |

**Outlook.com and Microsoft 365 are not supported yet.** They only accept OAuth sign-in, and Kumru v0.1 has no OAuth.

If the connection fails, Kumru tells you which side failed (incoming or outgoing), why, and what to try.

## AI (optional)

AI is off until you pick a provider in Settings. While it is off no AI button is shown and nothing is sent to any model. Each feature has its own switch.

| Provider | What you enter |
|---|---|
| Anthropic | API key (model optional) |
| OpenAI-compatible server | Server URL, model, API key |
| Ollama | Model (runs on your computer; mail does not leave it) |

What is sent to the model, and when:

- **Summarize**: the conversation you are looking at, only when you press Summarize.
- **Draft a reply**: that conversation and your instruction. The draft lands in the editor; you send it or you don't.
- **Ask your inbox**: Kumru searches locally first and gives the model at most 8 matching messages.
- **Rules in plain language**: the model turns your sentence into a rule. You see how many messages it affects and approve before anything is saved.
- **Automatic classification** of new mail is off by default. When on, new messages are sent to the model, which can change only the tab and the "needs reply" mark.

Before mail goes to a cloud model, verification codes and card, IBAN, phone and ID-like numbers are masked (on by default, not applied for Ollama). Mail text is passed as data in a delimited block, calls are made without tools, and model output is shown as plain text. The model never sends, deletes or moves mail; every such action is a separate click by you.

## Privacy and security model

- Mail lives in a SQLite database on your computer. Account passwords are encrypted on disk (AES-256-GCM) with the key in a separate file.
- No telemetry. Kumru connects only to the mail servers and the AI server you configure.
- The server listens on `127.0.0.1`. Sign-in uses a single-use key that is valid for five minutes and travels in the URL fragment, then an HttpOnly, SameSite=Strict cookie. Requests are checked for Origin and Host. Listening on another address requires a password first (`npm start -- --set-password`).
- Email HTML is rewritten by the server and shown only inside a sandboxed iframe without scripts and without same-origin access, under its own Content-Security-Policy.
- Remote images are blocked until you ask. They are then fetched by a local proxy that refuses private network addresses, so senders do not see your browser. No read receipts are sent.
- Attachments are always downloaded, never opened inline.

## Keyboard shortcuts

| Key | Action |
|---|---|
| `Ctrl/Cmd+K` | Command palette |
| `j` / `k` | Next / previous conversation |
| `u` or `Esc` | Back to the list |
| `/` | Search |
| `c` | New mail |
| `r` / `a` / `f` | Reply / reply all / forward |
| `Ctrl/Cmd+Enter` | Send |
| `e` | Archive |
| `#` | Delete (move to trash) |
| `b` | Snooze |
| `s` | Star |
| `Shift+U` | Mark unread |
| `!` | Report spam |
| `z` | Undo |
| `g` then `i` / `s` / `d` / `t` / `a` | Go to Inbox / Starred / Drafts / Sent / All mail |
| `?` | Shortcut list |

## Known limits

- Not yet tested against real Gmail or iCloud accounts. The IMAP/SMTP code is tested only against GreenMail, a test mail server.
- Not yet tested against the real Anthropic, OpenAI-compatible or Ollama APIs, only against a mock provider.
- Not tested on Windows. Development and tests ran on Linux.
- The interface is tested automatically in Chromium only; Safari, Firefox and real phones have not been checked.
- No OAuth, so no Outlook.com or Microsoft 365.
- No multi-select in the list; actions apply to one conversation at a time.
- The HTML cleaner is regex-based. The actual protection is the sandboxed iframe plus the Content-Security-Policy; the cleaner is an extra layer.
- The height of an HTML message is estimated, because a sandboxed frame cannot be measured. A "make taller" control is next to each message.
- Single user. There are no separate user accounts.
- Plain-text composing only.

## Roadmap

Out of scope for v0.1 and planned later: OAuth (Gmail and Microsoft), JMAP, PGP and S/MIME, calendar and contacts, a multi-user server, native mobile apps, a plugin system.

## Development

There is no build step, for the server or the interface. Source layout: `src/` server, `web/` interface, `test/` tests, `docs/SPEC.md` product definition, `docs/API.md` the HTTP contract between the two.

```sh
npm test            # unit tests (node:test)
npm run test:web    # interface smoke test against the demo server
npm run test:imap   # IMAP/SMTP integration test, needs Docker (GreenMail)
npm run shots       # regenerate the screenshots in docs/assets
```

`test:web` and `shots` use a Playwright installation already on your machine (`npm i -g playwright && npx playwright install chromium`); Playwright is not a dependency of this project. Runtime dependencies are `imapflow`, `nodemailer` and `mailparser`.

## Acknowledgements

Ideas in Kumru come from other mail clients:

- [Inbox Zero](https://github.com/elie222/inbox-zero): rules written in plain language, AI that drafts but does not send, tracking what still needs a reply.
- [Godwit](https://github.com/godwit-email/godwit): masking sensitive data locally before it reaches a cloud model, one-click unsubscribe.
- HEY: the Screener for first-time senders.
- Superhuman: keyboard-first use, the command palette and the split inbox.
- Mailbox and Google Inbox: snooze and swipe gestures.
- Mimestream: mail that goes straight from the provider to your machine with no intermediary server.

## License

[MIT](LICENSE)
