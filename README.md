# Kumru

Kumru is an email client that runs on your own computer: one Node.js process, a browser interface or a desktop app, any IMAP/SMTP account, and optional AI that only ever suggests.

[Türkçe](README.tr.md)

Status: v0.3, early. Read [Known limits](#known-limits) before trusting it with an account you care about.

<p>
  <img src="docs/assets/konusma-1440-light.png" alt="Kumru on a desktop: folders, tools, the split inbox and an open conversation with a summary" width="62%">
  <img src="docs/assets/gelen-kutusu-390-light.png" alt="Kumru on a phone: the inbox in a single column" width="17%">
  <img src="docs/assets/konusma-390-light.png" alt="A conversation on a phone: the summary card on top, messages below, the action bar at the bottom" width="17%">
</p>

## What it does

- Several accounts in one unified inbox, with conversations grouped into threads.
- Split inbox: Important, Other, News, Updates, Receipts. Sorting is rule-based without AI; a model can refine it if you turn that on.
- Screener: first-time senders wait for your accept or block (off by default, asked during setup).
- Snooze, send later, undo send, and an Undo for every archive, delete, move or spam action.
- Search with filters such as `from:`, `has:attachment`, `is:unread`, `after:2026-12-01`.
- Unsubscribe from mailing lists (RFC 8058 one-click, mailto or link), always after a confirmation.
- Remote images are off by default; when you show them they load through a local proxy, and tracking pixels are counted.
- Multi-select and bulk actions: checkbox, Shift for a range, the `x` key, long press on a phone; archive, delete, read/unread, move, snooze, change tab, all with a single Undo.
- Verification codes are detected locally; "Copy code" in the list and in the conversation.
- Spoofing warning: when SPF/DKIM/DMARC fails or the display name contradicts the address, a strip above the conversation states the reason and offers "Block this sender".
- A Subscriptions screen (unsubscribe, archive all, always file under News) and an Attachments screen (filter by type, search, jump to the conversation).
- Manual rules: sender, recipient, subject or body condition; file under a tab, archive, mark read, star. A preview shows how many messages are affected.
- Templates, a signature per account, saved searches ("Views"), mute a conversation, block a sender.
- "Remind me if no reply": chosen when sending; when the time is up the conversation returns to the top of the inbox.
- Calendar invitation (.ics) summary, download a message as .eml, print (plain text).
- Notifications for new Important mail (with permission; only sender and subject are shown), unread count in the tab title and on the app icon.
- Drag-and-drop attachments and pasting images from the clipboard while writing.
- Large attachments are skipped on first sync and fetched from the mail server when you tap them.
- Account status (connected, syncing, password not accepted, offline) and what to do about it are shown in the interface; the password can be updated without removing the account.
- Command palette (Ctrl/Cmd+K) and Gmail-style shortcuts; everything also works with mouse or touch.
- Three panes on a desktop, one column on a phone, light and dark themes, installable as a PWA.
- Three appearance styles under Settings > Appearance: Plain (the default: white background, one blue accent, round shapes), Vivid (fuchsia and mint, heavier titles) and Sharp (cool gray and cobalt, small corners, tighter rows). The choice is stored in the browser, not on the server.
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

## Desktop app

The `desktop/` folder holds Kumru packaged with Electron: double-click it, it opens in its own window, the server runs inside the app on `127.0.0.1` only, and there is no address or password to type. Data still lives in `~/.kumru`. Development, building and the security model: [desktop/README.md](desktop/README.md).

- Installers (Windows `.exe`, macOS `.dmg`, Linux `.AppImage`) are built when a version tag is pushed and attached to [GitHub Releases](https://github.com/ardaemirokutan/kumru/releases). If there is no release there yet, build one yourself with `cd desktop && npm install && npm run dist`.
- The packages are unsigned. Windows SmartScreen shows a warning ("More info" > "Run anyway"); macOS Gatekeeper blocks the app (System Settings > Privacy & Security > "Open Anyway").
- There is no auto-update; download and install a new version by hand.

## Adding an account

Kumru connects with IMAP and SMTP. There are two sign-in methods.

### Sign-in methods

**App password (the default).** Works with every provider in the table below. You create a separate password for Kumru at your provider; your normal password is never entered. The setup screen shows the steps for the provider you pick and fills in the server settings.

| Provider | Where to get the app password |
|---|---|
| Gmail | Turn on 2-Step Verification, then create an app password at `myaccount.google.com/apppasswords`. Workspace and Advanced Protection accounts may not offer this. |
| iCloud | Sign in at `account.apple.com` and create one under "App-Specific Passwords". The user name is your `@icloud.com` address. |
| Fastmail | Settings > Privacy & Security > App passwords: create one with IMAP/SMTP access. Your main password will not work. |
| Yahoo | Preset included; the setup screen lists the steps. |
| Other | Enter the IMAP and SMTP host, port and security yourself. |

**OAuth (Microsoft and Google).** Outlook.com, Hotmail and Microsoft 365 accept only OAuth, so for them this is the only way in. Gmail can use either method. Kumru ships no client ID of its own: you register your own app with Microsoft or Google and paste its ID under Settings > Sign-in IDs. The reason: a shared Gmail client would need Google's verification for the restricted `https://mail.google.com/` scope, which includes a paid third-party security assessment, so no shared ID is embedded.

- Microsoft (device code sign-in): in Microsoft Entra, create an app registration with the account type "Accounts in any organizational directory and personal Microsoft accounts". No redirect URI is needed. Under Authentication, set "Allow public client flows" to Yes. Kumru then shows a short code; you enter it on Microsoft's page in any browser.
- Google (browser sign-in with PKCE): in Google Cloud, enable the Gmail API, add the `https://mail.google.com/` scope to the consent screen, publish the app (while it stays in Testing, sign-in expires every 7 days) and create an OAuth client of type "Desktop app". Paste the client ID and client secret into Kumru. Google sign-in works only while Kumru is opened on the same computer (`127.0.0.1`).
- Tokens are stored encrypted like passwords and refreshed automatically. If a refresh is rejected (you revoked access, or the token expired), the account shows "sign in again" and your local mail stays in place.
- **Not yet tested with a real Google or Microsoft account.** The flows are tested only against mock responses.

If the connection fails, Kumru tells you which side failed (incoming or outgoing), why, and what to try. If the app password changes later, enter the new one under Settings > Accounts > "Update password"; it is tested against the server before it is saved, and your mail and settings stay in place.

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
- **Today**: Important mail received today and conversations from the last 14 days that still need a reply (at most 20 conversations), only when you open the Today screen. Each item links to its conversation.
- **Rewrite text** (shorten, more formal, friendlier, fix spelling, translate): the text you wrote or the part you selected. You preview the result; nothing changes until you press Apply.
- **Translate message**: that message, only when you ask.
- **Automatic classification** of new mail is off by default. When on, new messages are sent to the model, which can change only the tab and the "needs reply" mark.

Before mail goes to a cloud model, verification codes and card, IBAN, phone and ID-like numbers are masked (on by default, not applied for Ollama). Mail text is passed as data in a delimited block, calls are made without tools, and model output is shown as plain text. The model never sends, deletes or moves mail; every such action is a separate click by you.

## Privacy and security model

- Mail lives in a SQLite database on your computer. Account passwords are encrypted on disk (AES-256-GCM) with the key in a separate file.
- No telemetry. Kumru connects only to the mail servers and the AI server you configure.
- The server listens on `127.0.0.1`. Sign-in uses a single-use key that is valid for five minutes and travels in the URL fragment, then an HttpOnly, SameSite=Strict cookie. Signing out, or setting a new password, ends every session on every device. Requests are checked for Origin and Host. Listening on another address requires a password first (`npm start -- --set-password`).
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
| `m` | Mute / unmute the conversation |
| `x` | Select / deselect a conversation (with a selection, `e` and `#` apply to the selected) |
| `z` | Undo |
| `g` then `i` / `s` / `d` / `t` / `a` / `b` | Go to Inbox / Starred / Drafts / Sent / All mail / Today |
| `?` | Shortcut list |

## Known limits

- Not yet tested against real Gmail or iCloud accounts. Gmail-specific behaviour (the same message appearing in several folders, archiving, the Sent copy) and the IMAP/SMTP code are tested only against a mock server and GreenMail, a test mail server.
- Not yet tested against the real Anthropic, OpenAI-compatible or Ollama APIs, only against a mock provider.
- The desktop app has been tested on Linux only. The Windows and macOS packages are built by the release workflow (CI) and have not been tried on a real machine yet. The command-line version has not been tested on Windows either.
- Rule actions (archive, mark read, star) apply only to mail that arrives while Kumru is running; they are not applied automatically to mail that arrived while it was closed.
- Notifications need the browser's permission. On iPhone and iPad they work only after Kumru is installed with "Add to Home Screen"; this has not been tried on a real phone.
- Printing prints the plain text of a message; the HTML view is not printed.
- Calendar invitations show a summary only; Kumru does not send a reply to the invitation.
- The interface is tested automatically in Chromium only; Safari, Firefox and real phones have not been checked.
- OAuth sign-in (Microsoft and Google) has not been tried with a real account, and it needs your own app registration (see [Sign-in methods](#sign-in-methods)).
- Google sign-in works only when Kumru is opened on the same computer; a Kumru opened over the network or a domain name has to use an app password for Gmail.
- The HTML cleaner is regex-based. The actual protection is the sandboxed iframe plus the Content-Security-Policy; the cleaner is an extra layer.
- The height of an HTML message is estimated, because a sandboxed frame cannot be measured. A "make taller" control is next to each message.
- Single user. There are no separate user accounts.
- Plain-text composing only.

## Roadmap

Out of scope for v0.3 and planned later: JMAP, PGP and S/MIME, calendar and contact sync, a multi-user server, App Store / Play Store mobile apps, a plugin system.

## Development

There is no build step, for the server or the interface. Source layout: `src/` server, `web/` interface, `desktop/` desktop app, `test/` tests, `docs/SPEC.md` product definition, `docs/API.md` the HTTP contract between the two.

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
