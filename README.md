# dsh-notify

Notifications for DeepSeek Harness. Open **Notifications** in the sidebar to configure:

1. **Channels** — desktop system notifications on the DSH host, JSON webhook POSTs, and a local Hermes WeChat channel.
2. **Events** — which session events trigger a notification. **All three events are enabled by default.**

## Install

Install from GitHub:

```sh
dsh plugin --profile web add github:shaowenchen/dsh-notify
```

Or install a local checkout:

```sh
dsh plugin --profile web add file:/path/to/dsh-notify
```

Restart `dsh web` afterwards. The package declares `dsh.bundle.patch`, so `dsh plugin` also adds `dsh-notify` to the profile's `dsh.profile.bundles`.

Requirements: DSH `^0.3.0-rc.4`, Node.js `>=22`. The system notification channel needs `notify-send` (Linux) or `osascript` (macOS) on the host running DSH. The webhook channel needs outbound HTTP(S) access from that host. The Hermes channel needs a local Hermes CLI and a gateway already connected to the target platform (for example WeChat).

### Upgrade / uninstall

```sh
dsh plugin --profile web update dsh-notify
dsh plugin --profile web remove dsh-notify
```

## Overview

The Host plugin listens to the durable `session/event` feed:

- `assistant/message` caches the latest assistant text for the live turn.
- `turn/end` with reason `completed` (or `max-tokens`) sends a **turn completed** notification; reason `error` sends a **turn failed** notification.
- `approval/asked` sends an **approval needed** notification.

Subagent sessions (`session.header.origin === 'subagent'`, or a positive `delegationDepth`) are ignored so child agents do not spam you. Notifications are delivered to every enabled channel; delivery failures are logged and shown in the panel's **Recent notifications** list. Failed deliveries are not retried and never block or change the turn.

## Notifications panel

The sidebar entry **Notifications** (通知) opens a two-tab panel:

### Channels

- **System notification** (系统通知) — shows a desktop notification on the machine running the DSH host. It works even when no browser page is open. The panel reports whether `notify-send`/`osascript` was found; that is a lookup, not a delivery check, so use **Send test** to verify delivery. The panel also warns that the operating system may suppress notifications (Do Not Disturb, notification permission, or notification center settings); a test result can therefore be sent successfully without a visible popup. **Display duration (ms)** sets the `notify-send -t` timeout on Linux; `0` uses the desktop default. Many desktops honor the value only as a hint (GNOME may ignore it), and macOS controls duration through system settings instead. The enable switch controls whether this channel receives events.
- **Webhook** — POSTs a JSON payload to a configured `http://` or `https://` URL, with optional custom request headers (one `Name: value` per line) and a payload format (auto, generic JSON, Markdown, or text). Multiple webhook channels can be added, named, enabled/disabled, removed, and tested.
- **Local Hermes WeChat** (本地 Hermes 微信) — sends through the local `hermes send` command to a configured Hermes target (default `weixin`). The notification title and body are combined into one message. It reuses the local Hermes gateway's existing platform connection and does not call a model. The channel can override the Hermes binary; empty auto-detects the bundled launcher, `~/.local/bin/hermes`, or `hermes` on `PATH`. A configurable **First-line tag** (首行标识, default `[dsh-notify]`) is sent alone on the first line and the notification content starts on the second line; set it to an empty string to omit the tag line. Adds another Hermes channel with **Add Hermes WeChat**.
- **Send test** — sends a synthetic test notification to that channel using its current (possibly unsaved) form values.
- **Recent notifications** — the host's latest delivery attempts (time, event, channel, success/failure and error text), kept in memory for this host process. The panel refreshes this read-only summary every 15 seconds while it is open without replacing unsaved form edits.

Save with **Save settings**. Saves go through the profile's config editor; channel and event fields are `.volatile()`, so saving updates the running plugin in place.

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
  "workspace": "/home/user/project",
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
    events:
      turnComplete: true
      turnError: true
      approvalNeeded: true
    bodyMaxChars: 300
```

A profile override replaces the complete `config` value, so restate every field you need. The panel writes this same row through the config editor.

## Development

```sh
npm install
npm test
```

Tests cover the pure notification helpers, the event-to-notification engine (including subagent filtering and cold-cache text recovery), and the channel transports with injected fakes. The browser half is a lazy `window.__ModuleLoader__` factory (`lib/client.js`); it uses only the host theme tokens and does not import Harness client packages.
