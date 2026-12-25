/**
 * dsh-notify — pure helpers shared by the host, the browser half, and tests.
 *
 * The host derives notifications from durable session events (`turn/end`,
 * `approval/asked`, assistant messages). Nothing in this module touches the
 * filesystem, the clock, the network, or Cordis; it only shapes values.
 */

export const PLUGIN_NAME = 'dsh-notify'
export const PLUGIN_VERSION = '0.1.0'

/** Notification event ids, in display order. */
export const EVENT_IDS = ['turnComplete', 'turnError', 'approvalNeeded']

export const DEFAULT_EVENTS = Object.freeze({
  turnComplete: true,
  turnError: true,
  approvalNeeded: true,
})

export const WEBHOOK_FORMATS = ['auto', 'json', 'markdown', 'text', 'template']
export const WEBHOOK_METHODS = ['POST', 'PUT', 'PATCH']

/** First-line tag prepended to Hermes channel messages unless customized. */
export const DEFAULT_HERMES_PREFIX = '[dsh-notify]'

export const DEFAULT_CHANNELS = Object.freeze([
  Object.freeze({
    id: 'system',
    type: 'system',
    name: '',
    enabled: true,
    url: '',
    headers: Object.freeze({}),
    format: 'auto',
    durationMs: 0,
  }),
  Object.freeze({
    id: 'webhook-1',
    type: 'webhook',
    name: '',
    enabled: false,
    url: '',
    headers: Object.freeze({}),
    format: 'auto',
    durationMs: 0,
    method: 'POST',
    bodyTemplate: '',
  }),
  Object.freeze({
    id: 'hermes-1',
    type: 'hermes',
    name: '',
    enabled: false,
    url: '',
    headers: Object.freeze({}),
    format: 'auto',
    durationMs: 0,
    target: 'weixin',
    command: '',
    prefix: DEFAULT_HERMES_PREFIX,
  }),
  Object.freeze({
    id: 'command-1',
    type: 'command',
    name: '',
    enabled: false,
    url: '',
    headers: Object.freeze({}),
    format: 'auto',
    durationMs: 0,
    commandLine: '',
    timeoutMs: 15000,
  }),
])

export const DEFAULT_BODY_MAX_CHARS = 300
export const MIN_BODY_MAX_CHARS = 40
export const MAX_BODY_MAX_CHARS = 2000

/**
 * Read a config value that may be a plain value or a Cordis volatile reference
 * (`{ get() }`). Schemastery `.volatile()` fields reach `apply` as references.
 */
export function readConfigValue(value, fallback) {
  let resolved = value
  if (resolved && typeof resolved === 'object' && typeof resolved.get === 'function') {
    try {
      resolved = resolved.get()
    } catch {
      return fallback
    }
  }
  return resolved === undefined || resolved === null ? fallback : resolved
}

/** Normalize a header map: plain object of non-empty string keys and values. */
export function normalizeHeaders(raw) {
  const headers = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return headers
  let count = 0
  for (const [rawKey, rawValue] of Object.entries(raw)) {
    if (count >= 32) break
    const key = String(rawKey ?? '').trim()
    if (!key) continue
    const value = typeof rawValue === 'string' ? rawValue : rawValue == null ? '' : String(rawValue)
    headers[key] = value
    count += 1
  }
  return headers
}

/** Normalize one configured channel. Unknown types become webhooks. */
export function normalizeChannel(raw, index = 0) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const type =
    source.type === 'system'
      ? 'system'
      : source.type === 'hermes'
        ? 'hermes'
        : source.type === 'command'
          ? 'command'
          : 'webhook'
  let id = typeof source.id === 'string' ? source.id.trim() : ''
  if (!id) {
    id =
      type === 'system'
        ? 'system'
        : type === 'hermes'
          ? `hermes-${index + 1}`
          : type === 'command'
            ? `command-${index + 1}`
            : `webhook-${index + 1}`
  }
  const channel = {
    id,
    type,
    name: typeof source.name === 'string' ? source.name.trim().slice(0, 80) : '',
    enabled: source.enabled !== false,
    url: typeof source.url === 'string' ? source.url.trim() : '',
    headers: normalizeHeaders(source.headers),
    format: normalizeWebhookFormat(source.format),
    durationMs: normalizeDurationMs(source.durationMs),
  }
  if (type === 'hermes') {
    channel.target = normalizeHermesTarget(source.target)
    channel.command = typeof source.command === 'string' ? source.command.trim().slice(0, 500) : ''
    channel.prefix = normalizeHermesPrefix(source.prefix)
  }
  if (type === 'webhook') {
    channel.method = normalizeWebhookMethod(source.method)
    channel.bodyTemplate = typeof source.bodyTemplate === 'string' ? source.bodyTemplate : ''
  }
  if (type === 'command') {
    channel.commandLine = typeof source.commandLine === 'string' ? source.commandLine.trim().slice(0, 2000) : ''
    channel.timeoutMs = normalizeTimeoutMs(source.timeoutMs)
  }
  return channel
}

export function normalizeHermesTarget(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  return text.slice(0, 300) || 'weixin'
}

/** Normalize a Hermes first-line tag; empty means no tag line. */
export function normalizeHermesPrefix(value) {
  if (value === undefined || value === null) return DEFAULT_HERMES_PREFIX
  return String(value).replace(/\s+/g, ' ').trim().slice(0, 120)
}

export function normalizeWebhookFormat(value) {
  return WEBHOOK_FORMATS.includes(value) ? value : 'auto'
}

export function normalizeWebhookMethod(value) {
  const method = typeof value === 'string' ? value.trim().toUpperCase() : ''
  return WEBHOOK_METHODS.includes(method) ? method : 'POST'
}

export function normalizeTimeoutMs(value, fallback = 15000) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(120000, Math.max(1000, Math.floor(number)))
}

/** Bound a desktop-notification duration; 0 means the desktop's default. */
export function normalizeDurationMs(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return 0
  return Math.min(600000, Math.max(0, Math.floor(number)))
}

/** Normalize the event toggles; missing values use the documented defaults. */
export function normalizeEvents(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  return {
    turnComplete: source.turnComplete !== false,
    turnError: source.turnError !== false,
    approvalNeeded: source.approvalNeeded !== false,
  }
}

function clampBodyMaxChars(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return DEFAULT_BODY_MAX_CHARS
  return Math.min(MAX_BODY_MAX_CHARS, Math.max(MIN_BODY_MAX_CHARS, Math.floor(number)))
}

/**
 * Normalize a complete settings object. Keeps exactly the fields this plugin
 * owns and guarantees one system channel row exists so the panel can always
 * display and toggle it.
 */
export function normalizeSettings(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const channelsRaw = Array.isArray(source.channels) ? source.channels : DEFAULT_CHANNELS
  const channels = channelsRaw.map((channel, index) => normalizeChannel(channel, index))
  if (!channels.some((channel) => channel.type === 'system')) {
    channels.unshift({ id: 'system', type: 'system', name: '', enabled: false, url: '', headers: {} })
  }
  if (!channels.some((channel) => channel.type === 'hermes')) {
    const usedIds = new Set(channels.map((channel) => channel.id))
    let index = 1
    let id = 'hermes-1'
    while (usedIds.has(id)) {
      index += 1
      id = `hermes-${index}`
    }
    channels.push(normalizeChannel({ id, type: 'hermes', enabled: false, target: 'weixin' }, channels.length))
  }
  if (!channels.some((channel) => channel.type === 'command')) {
    const usedIds = new Set(channels.map((channel) => channel.id))
    let index = 1
    let id = 'command-1'
    while (usedIds.has(id)) {
      index += 1
      id = `command-${index}`
    }
    channels.push(normalizeChannel({ id, type: 'command', enabled: false, commandLine: '' }, channels.length))
  }
  return {
    channels,
    events: normalizeEvents(source.events),
    bodyMaxChars: clampBodyMaxChars(source.bodyMaxChars),
  }
}

/** Validate normalized settings; returns human-readable problems. */
export function validateSettings(settings) {
  const errors = []
  const systemChannels = settings.channels.filter((channel) => channel.type === 'system')
  if (systemChannels.length > 1) errors.push('Only one system notification channel is supported')
  const seen = new Set()
  for (const channel of settings.channels) {
    if (seen.has(channel.id)) errors.push(`Duplicate channel id: ${channel.id}`)
    seen.add(channel.id)
    if (channel.type === 'hermes') {
      if (channel.enabled && typeof channel.target === 'string' && channel.target.startsWith('-')) {
        errors.push(`Hermes channel "${channel.name || channel.id}" has an invalid target`)
      }
      continue
    }
    if (channel.type === 'command') {
      if (channel.enabled && !String(channel.commandLine ?? '').trim()) {
        errors.push(`Command channel "${channel.name || channel.id}" has no command line`)
      }
      continue
    }
    if (channel.type !== 'webhook') continue
    if (channel.enabled && channel.format === 'template' && !String(channel.bodyTemplate ?? '').trim()) {
      errors.push(`Webhook channel "${channel.name || channel.id}" uses the template format but has no body template`)
    }
    if (!channel.url) {
      if (channel.enabled) errors.push(`Webhook channel "${channel.name || channel.id}" has no URL`)
      continue
    }
    let parsed
    try {
      parsed = new URL(channel.url)
    } catch {
      errors.push(`Webhook channel "${channel.name || channel.id}" has an invalid URL`)
      continue
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      errors.push(`Webhook channel "${channel.name || channel.id}" must use http:// or https://`)
    }
  }
  return errors
}

/** Concatenate the assistant-visible text blocks of one message. */
export function extractAssistantText(message) {
  if (!message || !Array.isArray(message.content)) return ''
  const parts = []
  for (const block of message.content) {
    if (block && block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join('\n').trim()
}

/** Flatten an error-ish value into one readable line. */
export function formatError(error) {
  if (!error) return ''
  if (typeof error === 'string') return error
  if (typeof error === 'object') {
    if (typeof error.message === 'string' && error.message.trim()) return error.message.trim()
    if (typeof error.code === 'string' && error.code.trim()) return error.code.trim()
  }
  return String(error)
}

/** Bound text by code points and mark the cut with an ellipsis. */
export function truncateText(text, max) {
  const value = String(text ?? '')
  const limit = Number.isFinite(Number(max)) ? Math.max(0, Math.floor(Number(max))) : 0
  if (limit === 0 || value.length <= limit) return value
  return `${value.slice(0, Math.max(0, limit - 1)).trimEnd()}…`
}

/** Collapse runs of whitespace so a notification body keeps one compact block. */
export function compactWhitespace(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

function baseName(path) {
  const trimmed = String(path ?? '').trim().replace(/[\\/]+$/, '')
  if (!trimmed) return ''
  const parts = trimmed.split(/[\\/]/)
  return parts[parts.length - 1] ?? ''
}

/** Whether a session should emit user-facing notifications. */
export function isNotifiableSession(session) {
  const header = session && typeof session === 'object' ? session.header : undefined
  if (!header || typeof header !== 'object') return true
  if (header.origin === 'subagent') return false
  if (typeof header.delegationDepth === 'number' && header.delegationDepth > 0) return false
  return true
}

/**
 * Build the normalized notification object delivered to every channel.
 *
 * @param input.kind - `turnComplete`, `turnError`, `approvalNeeded`, or `test`.
 */
export function buildNotification(input) {
  const kind = typeof input.kind === 'string' ? input.kind : 'turnComplete'
  const sessionTitle = typeof input.sessionTitle === 'string' ? input.sessionTitle.trim() : ''
  const workspace = typeof input.workspace === 'string' ? input.workspace.trim() : ''
  const title = truncateText(sessionTitle || baseName(workspace) || 'DeepSeek Harness', 120)
  const maxChars = clampBodyMaxChars(input.bodyMaxChars)

  let body = ''
  if (kind === 'turnComplete') {
    body = compactWhitespace(input.assistantText)
    if (!body) body = input.reasonKind === 'max-tokens' ? 'Turn stopped at the output token limit.' : 'Turn completed.'
  } else if (kind === 'turnError') {
    const message = compactWhitespace(formatError(input.error))
    body = message ? `Turn failed: ${message}` : 'Turn failed.'
  } else if (kind === 'approvalNeeded') {
    const tool = compactWhitespace(input.toolName) || 'tool'
    const reason = compactWhitespace(input.approvalReason)
    body = reason ? `Approval requested: ${tool} — ${reason}` : `Approval requested: ${tool}`
  } else if (kind === 'test') {
    body = 'This is a test notification from dsh-notify.'
  } else {
    body = compactWhitespace(input.assistantText) || 'Notification'
  }

  return {
    kind,
    title,
    body: truncateText(body, maxChars),
    sessionId: typeof input.sessionId === 'string' ? input.sessionId : '',
    sessionTitle,
    workspace,
    turn: Number.isFinite(Number(input.turn)) ? Number(input.turn) : undefined,
    reasonKind: typeof input.reasonKind === 'string' ? input.reasonKind : undefined,
    durationMs: Number.isFinite(Number(input.durationMs)) ? Number(input.durationMs) : undefined,
    toolName: typeof input.toolName === 'string' ? input.toolName : undefined,
    approvalReason: typeof input.approvalReason === 'string' ? input.approvalReason : undefined,
    at: Number.isFinite(Number(input.at)) ? Number(input.at) : Date.now(),
  }
}

/** The JSON POST body sent to webhook channels. */
export function webhookPayload(notification) {
  const payload = {
    source: PLUGIN_NAME,
    version: 1,
    event: notification.kind,
    title: notification.title,
    body: notification.body,
    message: notification.body,
    time: notification.at,
    timeISO: new Date(notification.at).toISOString(),
  }
  if (notification.sessionId) payload.sessionId = notification.sessionId
  if (notification.sessionTitle) payload.sessionTitle = notification.sessionTitle
  if (notification.workspace) payload.workspace = notification.workspace
  if (notification.turn !== undefined) payload.turn = notification.turn
  if (notification.reasonKind) payload.reason = notification.reasonKind
  if (notification.durationMs !== undefined) payload.durationMs = notification.durationMs
  if (notification.toolName) payload.toolName = notification.toolName
  if (notification.approvalReason) payload.approvalReason = notification.approvalReason
  return payload
}

/** Plain title + body text used by the text payload format. */
export function webhookTextContent(notification) {
  const title = String(notification?.title ?? '').trim()
  const body = String(notification?.body ?? '').trim()
  if (title && body) return `${title}\n${body}`
  return title || body
}

/** The effective payload format for one channel. */
export function resolveWebhookFormat(channel) {
  return normalizeWebhookFormat(channel?.format)
}

/** Build the outbound JSON body for one webhook payload format. */
export function buildWebhookBody(notification, format) {
  if (format === 'text') {
    return { msgtype: 'text', text: { content: webhookTextContent(notification) } }
  }
  if (format === 'markdown') {
    return {
      msgtype: 'markdown',
      markdown: { title: notification.title, text: notification.body },
    }
  }
  return webhookPayload(notification)
}

/**
 * Render a custom webhook body template.
 *
 * String placeholders are escaped for use inside a JSON string (`{{title}}`),
 * while `*_raw` variants stay as plain text. Numeric placeholders render as
 * numbers (or `null`), and `{{payload}}` expands to the complete generic
 * payload object.
 */
export function renderWebhookTemplate(template, notification) {
  const at = Number.isFinite(Number(notification?.at)) ? Number(notification.at) : Date.now()
  const text = webhookTextContent(notification)
  const strings = {
    title: notification?.title ?? '',
    body: notification?.body ?? '',
    message: notification?.body ?? '',
    text,
    event: notification?.kind ?? '',
    kind: notification?.kind ?? '',
    sessionId: notification?.sessionId ?? '',
    sessionTitle: notification?.sessionTitle ?? '',
    workspace: notification?.workspace ?? '',
    reason: notification?.reasonKind ?? '',
    toolName: notification?.toolName ?? '',
    approvalReason: notification?.approvalReason ?? '',
    timeISO: new Date(at).toISOString(),
  }
  const raw = {}
  for (const [key, value] of Object.entries(strings)) raw[`${key}_raw`] = String(value)
  const numbers = {
    turn: Number.isFinite(Number(notification?.turn)) ? String(Number(notification.turn)) : 'null',
    time: String(at),
    durationMs: Number.isFinite(Number(notification?.durationMs))
      ? String(Number(notification.durationMs))
      : 'null',
  }
  const payload = JSON.stringify(webhookPayload(notification))
  return String(template ?? '').replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (match, name) => {
    if (Object.prototype.hasOwnProperty.call(strings, name)) {
      return JSON.stringify(String(strings[name])).slice(1, -1)
    }
    if (Object.prototype.hasOwnProperty.call(raw, name)) return raw[name]
    if (Object.prototype.hasOwnProperty.call(numbers, name)) return numbers[name]
    if (name === 'payload') return payload
    return match
  })
}

/** Diagnostic labels shared by the host route and the browser panel. */
export function channelTypeLabel(type) {
  return type === 'system' ? 'system' : type === 'hermes' ? 'hermes' : type === 'command' ? 'command' : 'webhook'
}

/** Convert a draft channel-headers textarea into a header map. */
export function parseHeadersText(text) {
  return normalizeHeaders(
    Object.fromEntries(
      String(text ?? '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const index = line.indexOf(':')
          if (index <= 0) return null
          const key = line.slice(0, index).trim()
          if (!key) return null
          return [key, line.slice(index + 1).trim()]
        })
        .filter(Boolean),
    ),
  )
}

/** Render a header map back into one editable line per header. */
export function formatHeadersText(headers) {
  const normalized = normalizeHeaders(headers)
  return Object.entries(normalized)
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n')
}

/** Browser draft shape helpers (kept here so both halves agree on headers). */
export function channelToDraft(channel) {
  const draft = {
    id: channel.id,
    type: channel.type,
    name: channel.name ?? '',
    enabled: channel.enabled !== false,
    url: channel.url ?? '',
    headersText: formatHeadersText(channel.headers),
    format: normalizeWebhookFormat(channel.format),
    durationMs: normalizeDurationMs(channel.durationMs),
  }
  if (channel.type === 'hermes') {
    draft.target = normalizeHermesTarget(channel.target)
    draft.command = typeof channel.command === 'string' ? channel.command : ''
    draft.prefix = normalizeHermesPrefix(channel.prefix)
  }
  if (channel.type === 'webhook') {
    draft.method = normalizeWebhookMethod(channel.method)
    draft.bodyTemplate = typeof channel.bodyTemplate === 'string' ? channel.bodyTemplate : ''
  }
  if (channel.type === 'command') {
    draft.commandLine = typeof channel.commandLine === 'string' ? channel.commandLine : ''
    draft.timeoutMs = normalizeTimeoutMs(channel.timeoutMs)
  }
  return draft
}

export function draftToChannel(channel) {
  const type =
    channel.type === 'system'
      ? 'system'
      : channel.type === 'hermes'
        ? 'hermes'
        : channel.type === 'command'
          ? 'command'
          : 'webhook'
  const result = {
    id: channel.id,
    type,
    name: typeof channel.name === 'string' ? channel.name.trim() : '',
    enabled: channel.enabled !== false,
    url: typeof channel.url === 'string' ? channel.url.trim() : '',
    headers: parseHeadersText(channel.headersText),
    format: normalizeWebhookFormat(channel.format),
    durationMs: normalizeDurationMs(channel.durationMs),
  }
  if (type === 'hermes') {
    result.target = normalizeHermesTarget(channel.target)
    result.command = typeof channel.command === 'string' ? channel.command.trim() : ''
    result.prefix = normalizeHermesPrefix(channel.prefix)
  }
  if (type === 'webhook') {
    result.method = normalizeWebhookMethod(channel.method)
    result.bodyTemplate = typeof channel.bodyTemplate === 'string' ? channel.bodyTemplate : ''
  }
  if (type === 'command') {
    result.commandLine = typeof channel.commandLine === 'string' ? channel.commandLine.trim() : ''
    result.timeoutMs = normalizeTimeoutMs(channel.timeoutMs)
  }
  return result
}

export function configToDraft(config) {
  const settings = normalizeSettings(config)
  return {
    channels: settings.channels.map(channelToDraft),
    events: settings.events,
  }
}

export function draftToConfig(draft) {
  return {
    channels: Array.isArray(draft?.channels) ? draft.channels.map(draftToChannel) : [],
    events: normalizeEvents(draft?.events),
  }
}
