/**
 * Plugin configuration schema for dsh-notify. Cordis validates the row's
 * `config` through this Standard Schema and applies the defaults below.
 *
 * The channel and event fields are `.volatile()`: the settings panel saves
 * them through the config editor while the plugin is running, and they update
 * in place without restarting the plugin or dropping its listeners.
 */
import Schema from '@deepseek-ai/schemastery'
import {
  DEFAULT_BODY_MAX_CHARS,
  DEFAULT_CHANNELS,
  DEFAULT_EVENTS,
  DEFAULT_HERMES_PREFIX,
  MAX_BODY_MAX_CHARS,
  MIN_BODY_MAX_CHARS,
} from './core.js'

const Channel = Schema.object({
  id: Schema.string().required().description(
    'Stable channel id. The system notification channel uses "system".',
  ),
  type: Schema.union(['system', 'webhook', 'hermes', 'command']).default('webhook').description(
    'Channel transport: a native system notification, an HTTP webhook, a local Hermes send, or a local command.',
  ),
  name: Schema.string().default('').description(
    'Optional display name shown in the panel.',
  ),
  enabled: Schema.boolean().default(true).description(
    'Whether this channel receives notifications.',
  ),
  url: Schema.string().default('').description(
    'Webhook URL (http:// or https://). Ignored by the system channel.',
  ),
  headers: Schema.dict(Schema.string()).default({}).description(
    'Extra HTTP request headers for a webhook channel.',
  ),
  format: Schema.union(['auto', 'json', 'markdown', 'text', 'template']).default('auto').description(
    'Webhook payload format: auto tries the supported JSON shapes in turn; or choose generic JSON, Markdown (title + text), text (content), or a custom body template.',
  ),
  durationMs: Schema.number().step(1).min(0).max(600000).default(0).description(
    'Optional desktop notification display duration in milliseconds for the system channel where supported (Linux D-Bus); 0 uses the system default.',
  ),
  target: Schema.string().default('weixin').description(
    'Hermes send target for a hermes channel (default weixin); accepts any `hermes send --list` target.',
  ),
  command: Schema.string().default('').description(
    'Hermes CLI binary for a hermes channel. Empty auto-detects the bundled launcher, ~/.local/bin/hermes, or hermes on PATH.',
  ),
  prefix: Schema.string().default(DEFAULT_HERMES_PREFIX).description(
    'First-line tag for a hermes channel (default "[dsh-notify]"). The notification content starts on the next line; set an empty string to omit the tag line.',
  ),
  method: Schema.union(['POST', 'PUT', 'PATCH']).default('POST').description(
    'HTTP method for a webhook channel.',
  ),
  bodyTemplate: Schema.string().default('').description(
    'Request body template used when a webhook channel selects the template format.',
  ),
  commandLine: Schema.string().default('').description(
    'Shell command line for a command channel. Notification data arrives on stdin and in DSH_NOTIFY_* environment variables.',
  ),
  timeoutMs: Schema.number().step(1).min(1000).max(120000).default(15000).description(
    'Timeout in milliseconds for a command channel.',
  ),
})

export const Config = Schema.object({
  channels: Schema.array(Channel).default(DEFAULT_CHANNELS.map((channel) => ({
    ...channel,
    headers: { ...channel.headers },
  }))).volatile().description(
    'Notification channels. The settings panel edits this list through the config editor.',
  ),
  events: Schema.object({
    turnComplete: Schema.boolean().default(DEFAULT_EVENTS.turnComplete).description(
      'Notify when a conversation turn completes.',
    ),
    turnError: Schema.boolean().default(DEFAULT_EVENTS.turnError).description(
      'Notify when a turn ends with an error.',
    ),
    approvalNeeded: Schema.boolean().default(DEFAULT_EVENTS.approvalNeeded).description(
      'Notify when an agent requests approval for a tool call.',
    ),
  }).default({ ...DEFAULT_EVENTS }).volatile().description(
    'Which session events trigger a notification.',
  ),
  bodyMaxChars: Schema.number()
    .step(1)
    .min(MIN_BODY_MAX_CHARS)
    .max(MAX_BODY_MAX_CHARS)
    .default(DEFAULT_BODY_MAX_CHARS)
    .description('Maximum notification body length in characters.'),
})
