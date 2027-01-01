# dsh-notify

English | [简体中文](./README.zh-CN.md)

Notifications for DeepSeek Harness. Open **Notifications** in the sidebar to configure:

1. **Channels** — native system notifications with bundled Linux, macOS, and Windows adapters, HTTP webhooks, a local command, and a local Hermes WeChat channel.
2. **Events** — which session events trigger a notification. **All three events are enabled by default.**

## Install

Install from GitHub:

```sh
dsh plugin --profile web add github:shaowenchen/dsh-notify
```

Local `link:` / `file:` installs are deprecated. For local iteration, commit and push to `github.com/shaowenchen/dsh-notify`, then update the profile from GitHub so the installed copy comes from the repository:

```sh
git push
dsh plugin --profile web update dsh-notify
```

Restart `dsh web` afterwards. The package declares `dsh.bundle.patch`, so `dsh plugin` also adds `dsh-notify` to the profile's `dsh.profile.bundles`.

Requirements: DSH `>=0.3.0-rc.1 <0.5.0`, Node.js `>=22`. The system notification channel uses adapters bundled inside the plugin: Linux calls the desktop notification service over D-Bus, while macOS and Windows launch the bundled terminal-notifier and SnoreToast binaries. It does not require `notify-send`, `osascript`, PowerShell, or any other notifier installed on the machine; on Linux the host needs access to the desktop session D-Bus. The webhook channel needs outbound HTTP(S) access from the host running DSH. The command channel needs a local shell (`/bin/sh` on Unix-like systems, `cmd.exe` on Windows). The Hermes channel needs a local Hermes CLI and a gateway already connected to the target platform (for example WeChat).

### Upgrade / uninstall

Push local changes to GitHub first, then update from the GitHub source:

```sh
dsh plugin --profile web update dsh-notify
```

Uninstall:

```sh
dsh plugin --profile web remove dsh-notify
```

## Usage

1. Install the plugin, restart `dsh web`, and open **Notifications** in the sidebar.
2. In **Channels**, enable at least one channel and fill in the fields it needs. Changes save automatically after a short pause; switches save immediately.
3. Use **Test** (hover: Send test) to verify the channel, then choose triggers in **Events**.
4. Every enabled event is delivered to every enabled channel from then on.

Examples:

- **Desktop notification** — enable **System notification**, then click **Test** (hover: Send test). The plugin uses its bundled Linux D-Bus, macOS Notification Center, or Windows Toast adapter, with no extra notifier tool required. A successful test may still produce no visible popup if the operating system suppresses notifications.
- **Custom HTTP receiver** — add a **Webhook**, choose **Generic JSON**, **Markdown**, **Text**, or **Custom template**, set the URL and headers (and PUT/PATCH if needed), enable it, and test.
- **Existing local script** — add **Local command**, enter the command line and timeout, and read the JSON notification from stdin or the `DSH_NOTIFY_*` variables.
- **Local Hermes WeChat** — add **Local Hermes WeChat**, set the Hermes target (default `weixin`), enable it, and test. The local Hermes gateway must already be connected to that target.

## Overview

The Host plugin listens to the durable `session/event` feed:

- `assistant/message` caches the latest assistant text for the live turn.
- `turn/end` with reason `completed` (or `max-tokens`) sends a **turn completed** notification; reason `error` sends a **turn failed** notification.
- `approval/asked` sends an **approval needed** notification.

Subagent sessions (`session.header.origin === 'subagent'`, or a positive `delegationDepth`) are ignored so child agents do not spam you. Notifications are delivered to every enabled channel; delivery failures are logged and shown in the panel's **Recent notifications** list. Failed deliveries are not retried and never block or change the turn.

## Notifications panel

The sidebar entry **Notifications** (通知) opens a two-tab panel:

### Channels

- **System notification** (系统通知) — shows a native desktop notification on the machine running the DSH host. It works even when no browser page is open. The plugin carries its own platform adapters: Linux sends through the desktop D-Bus notification service, macOS uses the bundled terminal-notifier Notification Center helper, and Windows uses the bundled SnoreToast helper. No `notify-send`, `osascript`, PowerShell, or other notifier installed on the machine is required. The panel reports whether the current platform backend is available. The operating system may still suppress notifications (Do Not Disturb, notification permission, or notification center settings). The enable switch controls whether this channel receives events.
- **Webhook** — sends an HTTP request (POST by default, or PUT/PATCH) to a configured `http://` or `https://` URL, with optional custom request headers (one `Name: value` per line) and a payload format (auto, generic JSON, Markdown, text, or a custom body template). Multiple webhook channels can be added, named, enabled/disabled, removed, and tested. After an auto-format send succeeds, the plugin remembers that shape for the URL for the rest of the host process so later sends skip the failed shapes.
- **Local command** (本地命令) — runs a configured shell command with the notification JSON on stdin and `DSH_NOTIFY_*` environment variables. It is a domain-free escape hatch for existing local push scripts. The command line is static configuration; notification content is never interpolated into it.
- **Local Hermes WeChat** (本地 Hermes 微信) — sends through the local `hermes send` command to a configured Hermes target (default `weixin`). The notification title and body are combined into one message. It reuses the local Hermes gateway's existing platform connection and does not call a model. The channel can override the Hermes binary; empty auto-detects the bundled launcher, `~/.local/bin/hermes`, or `hermes` on `PATH`. A configurable **First-line tag** (首行标识, default `[dsh-notify]`) is sent alone on the first line and the notification content starts on the second line; set it to an empty string to omit the tag line.
- **Test** (hover: Send test) — sends a synthetic test notification to that channel using its current (possibly unsaved) form values.
- **Recent notifications** — the host's latest delivery attempts (time, event, channel, success/failure and error text), kept in memory for this host process. The panel refreshes this read-only summary every 15 seconds while it is open without replacing unsaved form edits.

Add channels with **Add** (hover: Add channel; 添加). It opens a one-word type picker (Webhook, Hermes, Command) with full descriptions on hover instead of showing every add action at once; the new channel is saved immediately.

Channel enable switches, event switches, and adding or removing a channel save immediately. Field edits save automatically after a short pause; there is no separate save button. Invalid edits are reported and are not saved until corrected. Saves go through the profile's config editor; channel and event fields are `.volatile()`, so saving updates the running plugin in place.

### Events

- **Every completed turn** — default on. Sends the session title and a summary of the assistant's visible reply text.
- **Turn failed** — default on. Sends the turn error message.
- **Approval needed** — default on. Sends the tool name and approval reason.

The notification body is capped at 300 characters by default (`bodyMaxChars` in the row config, 40–2000).

## Webhook payload formats

Choose a payload format per webhook channel. **Auto** (the default) tries generic JSON, Markdown, then text, stopping at the first successful response. A network error stops the chain. The explicit formats are:

**Generic JSON (`json`)**

```json
{
  "source": "dsh-notify",
  "version": 1,
  "event": "turnComplete",
  "title": "Session title (or workspace name)",
  "body": "Assistant reply summary…",
  "message": "Assistant reply summary…",
  "time": 1798100000000,
  "timeISO": "2026-12-23T16:53:20.000Z",
  "sessionId": "…",
  "sessionTitle": "…",
  "workspace": "./project",
  "turn": 4,
  "reason": "completed",
  "durationMs": 12000
}
```

`event` is one of `turnComplete`, `turnError`, `approvalNeeded`, or `test`. Error notifications add the failure text in `body`; approval notifications add `toolName` and `approvalReason`. Fields that do not apply are omitted. `message` repeats `body` for receivers that expect that key.

**Markdown (`markdown`)**

```json
{
  "msgtype": "markdown",
  "markdown": {
    "title": "Session title",
    "text": "Assistant reply summary…"
  }
}
```

`title` is the notification title and `text` is the notification body.

**Text (`text`)**

```json
{ "msgtype": "text", "text": { "content": "Session title\nAssistant reply summary…" } }
```

For `text` and `markdown`, the channel also inspects the JSON response body (for example `errcode` or `result`) and reports a non-success code even when the HTTP status is 200. Generic `json` receivers are judged by HTTP status alone.

**Custom template (`template`)**

The **Body template** is sent as the request body after placeholder substitution. Placeholders inside JSON strings are escaped automatically; add a `_raw` suffix for unescaped text. Numeric placeholders render as numbers or `null`.

```text
{"text":"{{text}}","event":"{{event}}","session":"{{sessionTitle}}"}
```

Available placeholders: `title`, `body`, `message`, `text`, `event`, `kind`, `sessionId`, `sessionTitle`, `workspace`, `reason`, `toolName`, `approvalReason`, `timeISO` (plus `_raw` variants), `turn`, `time`, `durationMs`, and `payload` (the complete generic JSON payload). For example, a receiver that expects a simple text field can use `{"text":"{{text}}"}`; a receiver that wants the full structured payload can use `{{payload}}`. The request method can be changed to PUT or PATCH.

## Command channel

The command runs through `/bin/sh -c` (or `cmd.exe` on Windows). The full notification payload is written to stdin as JSON (the generic payload above plus a `text` field). These environment variables are also set:

- `DSH_NOTIFY_EVENT`, `DSH_NOTIFY_TITLE`, `DSH_NOTIFY_BODY`, `DSH_NOTIFY_TEXT`
- `DSH_NOTIFY_SESSION_ID`, `DSH_NOTIFY_SESSION_TITLE`, `DSH_NOTIFY_WORKSPACE`, `DSH_NOTIFY_TIME`

Exit code 0 is success. A non-zero exit reports the code with a truncated stderr/stdout detail. The timeout defaults to 15000 ms and is configurable from 1000 to 120000 ms. The command is user-configured and runs with the host user's permissions; treating notification fields as data (stdin/env) avoids command injection from message content.

## Privacy and scope

- A notification contains the session title, the assistant's visible **text** reply summary, the workspace path, and event metadata. Error notifications add the error text; approval notifications add the tool name and reason. Reasoning blocks and tool results are not included.
- Webhook headers are stored in the profile's plugin configuration. Use a dedicated token and restrict the endpoint appropriately.
- The Host route `/api/dsh.notify` is registered on DSH's authenticated connection channel. It serves the panel and test requests.
- Nothing is appended to session logs; turn caches and recent-delivery history live in host memory only.

## Configuration

Row configuration (see `cordis.patch.yml` for the defaults):

```yaml
- id: dsh-notify
  name: dsh-notify
  config:
    channels:
      - id: system
        type: system
        name: ''
        enabled: true
        url: ''
        headers: {}
        format: auto
        durationMs: 0
      - id: webhook-1
        type: webhook
        name: ''
        enabled: false
        url: ''
        headers: {}
        format: auto
        durationMs: 0
        method: POST
        bodyTemplate: ''
      - id: hermes-1
        type: hermes
        name: ''
        enabled: false
        url: ''
        headers: {}
        format: auto
        durationMs: 0
        target: weixin
        command: ''
        prefix: '[dsh-notify]'
      - id: command-1
        type: command
        name: ''
        enabled: false
        url: ''
        headers: {}
        format: auto
        durationMs: 0
        commandLine: ''
        timeoutMs: 15000
    events:
      turnComplete: true
      turnError: true
      approvalNeeded: true
    bodyMaxChars: 300
```

A profile override replaces the complete `config` value, so restate every field you need. The panel writes this same row through the config editor.

## Development and testing

```sh
npm install
npm test
```

Tests cover the pure notification helpers, the event-to-notification engine (including subagent filtering and cold-cache text recovery), and the channel transports with injected fakes. The browser half is a lazy `window.__ModuleLoader__` factory (`lib/client.js`); it uses only the host theme tokens and does not import Harness client packages.

## License

MIT. See [LICENSE](./LICENSE).
