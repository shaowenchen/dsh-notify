/**
 * dsh-notify — channel transports.
 *
 * Built-in channels:
 *  - `system`: a desktop notification on the machine running the DSH host
 *    (notify-send on Linux, osascript on macOS). It also works when no browser
 *    page is open.
 *  - `webhook`: a JSON POST request with a stable payload.
 *  - `hermes`: delegates delivery to the local Hermes CLI (`hermes send`), so
 *    it can reuse any platform connection the local Hermes gateway owns.
 *  - `command`: runs a user-supplied local command, passing notification data
 *    on stdin and through DSH_NOTIFY_* environment variables.
 *
 * Transports are isolated here so the plugin's event handling stays testable
 * and a channel failure never propagates into the session log.
 */

import { execFile, spawn } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import {
  buildWebhookBody,
  normalizeHermesPrefix,
  normalizeWebhookMethod,
  renderWebhookTemplate,
  resolveWebhookFormat,
  webhookPayload,
  webhookTextContent,
} from './core.js'

const EXEC_TIMEOUT_MS = 8000
const WEBHOOK_TIMEOUT_MS = 10000
const HERMES_TIMEOUT_MS = 30000
const COMMAND_TIMEOUT_MS = 15000

/** Remember which auto format worked per URL so later sends skip failed shapes. */
const webhookFormatCache = new Map()

export function resetWebhookFormatCache() {
  webhookFormatCache.clear()
}

function rememberWebhookFormat(url, format) {
  webhookFormatCache.delete(url)
  webhookFormatCache.set(url, format)
  while (webhookFormatCache.size > 100) {
    const oldest = webhookFormatCache.keys().next().value
    if (oldest === undefined) break
    webhookFormatCache.delete(oldest)
  }
}

function execFileAsync(command, args, options) {
  return new Promise((resolve, reject) => {
    execFile(command, args, options, (error, stdout, stderr) => {
      if (error) {
        const detail = stderr ? String(stderr).trim().slice(0, 300) : ''
        if (detail) error.message = `${error.message}: ${detail}`
        reject(error)
        return
      }
      resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
    })
  })
}

/** Find an executable on PATH without spawning a shell. */
export function findExecutable(name, env = process.env) {
  const path = String(env?.PATH ?? '')
  for (const directory of path.split(delimiter)) {
    if (!directory) continue
    const candidate = join(directory, name)
    try {
      accessSync(candidate, constants.X_OK)
      return candidate
    } catch {
      /* not here */
    }
  }
  return undefined
}

function isExecutableFile(candidate) {
  try {
    accessSync(candidate, constants.X_OK)
    return true
  } catch {
    return false
  }
}

function expandHomePath(value, home) {
  if (value === '~') return home
  if (value.startsWith('~/')) return join(home, value.slice(2))
  return value
}

/** Resolve the local Hermes CLI binary used by hermes channels. */
export function resolveHermesCommand(explicit, env = process.env, home = homedir()) {
  const configured = typeof explicit === 'string' ? explicit.trim() : ''
  if (configured) {
    const expanded = expandHomePath(configured, home)
    if (expanded.includes('/') || expanded.includes('\\')) {
      return isExecutableFile(expanded) ? expanded : undefined
    }
    return findExecutable(expanded, env)
  }
  const hermesHome = env?.HERMES_HOME ? expandHomePath(String(env.HERMES_HOME), home) : join(home, '.hermes')
  const candidates = [
    join(hermesHome, 'hermes-agent', '.hermes', 'bin', 'hermes'),
    join(hermesHome, 'hermes-agent', 'hermes'),
    join(home, '.local', 'bin', 'hermes'),
  ]
  for (const candidate of candidates) if (isExecutableFile(candidate)) return candidate
  return findExecutable('hermes', env)
}

/** Report whether the local Hermes CLI is available for a hermes channel. */
export function hermesChannelInfo(command, env = process.env, home = homedir()) {
  const binary = resolveHermesCommand(command, env, home)
  if (binary) return { available: true, command: binary }
  return { available: false, reason: 'hermes CLI was not found' }
}

function spawnWithInput(command, args, { input = '', timeout = HERMES_TIMEOUT_MS, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false
    const child = spawn(command, args, { env, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill('SIGKILL')
      reject(new Error(`hermes send timed out after ${timeout}ms`))
    }, timeout)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      if (stdout.length < 65536) stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 16384) stderr += chunk
    })
    child.on('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code, signal) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ code: typeof code === 'number' ? code : 1, signal, stdout, stderr })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(String(input ?? ''))
  })
}

/**
 * Deliver a notification through the local Hermes CLI (`hermes send`).
 * The gateway credentials stay with Hermes; no platform tokens are read here.
 */
export async function sendHermesNotification(notification, channel, options = {}) {
  const target = typeof channel?.target === 'string' && channel.target.trim() ? channel.target.trim() : 'weixin'
  if (target.startsWith('-')) return hermesFailure('hermes target must not start with "-"')
  const command = resolveHermesCommand(channel?.command, options.env ?? process.env, options.home ?? homedir())
  if (!command) return hermesFailure('hermes CLI was not found; install Hermes or set the channel command')
  const args = ['send', '--to', target, '--file', '-', '--json']
  const prefix = normalizeHermesPrefix(channel?.prefix)
  const content = webhookTextContent(notification)
  const input = prefix ? `${prefix}\n${content}` : content
  const run = options.run ?? spawnWithInput
  try {
    const result = await run(command, args, {
      input,
      timeout: options.timeoutMs ?? HERMES_TIMEOUT_MS,
      env: options.env ?? process.env,
    })
    const stdout = typeof result?.stdout === 'string' ? result.stdout.trim() : ''
    let parsed
    if (stdout) {
      try {
        parsed = JSON.parse(stdout)
      } catch {
        /* non-JSON stdout is fine when the process exited successfully */
      }
    }
    const reportedError =
      parsed && typeof parsed === 'object'
        ? parsed.success === false
          ? parsed.error ?? parsed.message ?? 'unknown error'
          : parsed.success !== true && typeof parsed.error === 'string'
            ? parsed.error
            : ''
        : ''
    const code = typeof result?.code === 'number' ? result.code : undefined
    if (code !== undefined && code !== 0) {
      const detail = reportedError || (typeof result?.stderr === 'string' ? result.stderr.trim() : '')
      return hermesFailure(
        `hermes send failed (exit ${code})${detail ? `: ${String(detail).replace(/\s+/g, ' ').slice(0, 300)}` : ''}`,
      )
    }
    if (reportedError) {
      return hermesFailure(`hermes send failed: ${String(reportedError).replace(/\s+/g, ' ').slice(0, 300)}`)
    }
    return { ok: true }
  } catch (error) {
    return hermesFailure(error instanceof Error ? error.message : String(error))
  }
}

function hermesFailure(error) {
  const message = String(error ?? '')
  const result = { ok: false, error: message }
  if (/session not ready|send the bot a message|re-pair/i.test(message)) result.code = 'session-not-ready'
  else if (/hermes CLI was not found/i.test(message)) result.code = 'hermes-not-found'
  return result
}

/**
 * Deliver a notification by running a user-configured local command.
 * The command receives a JSON payload on stdin and DSH_NOTIFY_* environment
 * variables. Notification text is never interpolated into the command line.
 */
export async function sendCommandNotification(notification, channel, options = {}) {
  const commandLine = typeof channel?.commandLine === 'string' ? channel.commandLine.trim() : ''
  if (!commandLine) return { ok: false, error: 'command line is empty' }
  const timeout = Number.isFinite(Number(options.timeoutMs))
    ? Number(options.timeoutMs)
    : Number.isFinite(Number(channel?.timeoutMs))
      ? Math.min(120000, Math.max(1000, Math.floor(Number(channel.timeoutMs))))
      : COMMAND_TIMEOUT_MS
  const text = webhookTextContent(notification)
  const payload = JSON.stringify({ ...webhookPayload(notification), text })
  const env = {
    ...process.env,
    ...(options.env ?? {}),
    DSH_NOTIFY_EVENT: notification.kind ?? '',
    DSH_NOTIFY_TITLE: notification.title ?? '',
    DSH_NOTIFY_BODY: notification.body ?? '',
    DSH_NOTIFY_TEXT: text,
    DSH_NOTIFY_SESSION_ID: notification.sessionId ?? '',
    DSH_NOTIFY_SESSION_TITLE: notification.sessionTitle ?? '',
    DSH_NOTIFY_WORKSPACE: notification.workspace ?? '',
    DSH_NOTIFY_TIME: new Date(
      Number.isFinite(Number(notification.at)) ? Number(notification.at) : Date.now(),
    ).toISOString(),
  }
  const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh'
  const args = process.platform === 'win32' ? ['/d', '/s', '/c', commandLine] : ['-c', commandLine]
  const run = options.run ?? spawnWithInput
  try {
    const result = await run(shell, args, { input: payload, timeout, env })
    const code = typeof result?.code === 'number' ? result.code : 0
    if (code !== 0) {
      const detail = String(result?.stderr || result?.stdout || '').trim().replace(/\s+/g, ' ').slice(0, 300)
      return { ok: false, error: `command exited with ${code}${detail ? `: ${detail}` : ''}` }
    }
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Report whether the host can show a desktop notification.
 * @returns {{ available: boolean, platform: string, command?: string, reason?: string }}
 */
export function systemChannelInfo(env = process.env, platform = process.platform) {
  if (platform === 'linux') {
    const command = findExecutable('notify-send', env)
    if (command) return { available: true, platform, command }
    return {
      available: false,
      platform,
      code: 'missing-notify-send',
      reason: 'notify-send is not installed or is not on PATH',
    }
  }
  if (platform === 'darwin') {
    const command = findExecutable('osascript', env)
    if (command) return { available: true, platform, command }
    return { available: false, platform, code: 'missing-osascript', reason: 'osascript is not available' }
  }
  return {
    available: false,
    platform,
    code: 'unsupported-platform',
    reason: `desktop notifications are not supported on ${platform}`,
  }
}

function systemArgs(platform, notification, durationMs) {
  const title = notification.title || 'DeepSeek Harness'
  const body = notification.body || ''
  if (platform === 'linux') {
    const args = [
      '-a',
      'DeepSeek Harness',
      '-u',
      notification.kind === 'turnError' ? 'critical' : 'normal',
    ]
    if (Number.isFinite(Number(durationMs)) && Number(durationMs) > 0) {
      args.push('-t', String(Math.floor(Number(durationMs))))
    }
    args.push('--', title, body)
    return args
  }
  if (platform === 'darwin') {
    const script = `display notification ${JSON.stringify(body)} with title ${JSON.stringify(title)}`
    return ['-e', script]
  }
  return undefined
}

/**
 * Show one desktop notification.
 *
 * @param notification - the normalized notification.
 * @param options - injectable platform/env/run for tests.
 * @returns {{ ok: boolean, error?: string }}
 */
export async function sendSystemNotification(notification, options = {}) {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const info = systemChannelInfo(env, platform)
  if (!info.available) return { ok: false, error: info.reason ?? 'desktop notifications are unavailable' }
  const args = systemArgs(platform, notification, options.durationMs)
  if (!args) return { ok: false, error: `desktop notifications are not supported on ${platform}` }
  const run = options.run ?? execFileAsync
  try {
    await run(info.command, args, { timeout: EXEC_TIMEOUT_MS, env })
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * POST one notification to a webhook channel.
 *
 * @param notification - the normalized notification.
 * @param channel - normalized webhook channel with `url` and `headers`.
 * @param options - injectable fetch/timeout for tests.
 * @returns {{ ok: boolean, status?: number, error?: string }}
 */
export async function sendWebhookNotification(notification, channel, options = {}) {
  const url = typeof channel?.url === 'string' ? channel.url.trim() : ''
  if (!url) return { ok: false, error: 'webhook URL is empty' }
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return { ok: false, error: 'webhook URL is invalid' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'webhook URL must use http:// or https://' }
  }

  const fetchImpl = options.fetch ?? globalThis.fetch
  if (typeof fetchImpl !== 'function') return { ok: false, error: 'fetch is unavailable in this host' }

  const headers = { 'content-type': 'application/json', 'user-agent': `dsh-notify/1` }
  if (channel.headers && typeof channel.headers === 'object') {
    for (const [key, value] of Object.entries(channel.headers)) {
      if (typeof key === 'string' && key.trim()) headers[key] = String(value ?? '')
    }
  }

  const requested = resolveWebhookFormat(channel)
  if (requested === 'template' && !String(channel?.bodyTemplate ?? '').trim()) {
    return { ok: false, error: 'webhook body template is empty' }
  }
  const method = normalizeWebhookMethod(channel?.method)
  const formatOrder = ['json', 'markdown', 'text']
  let formats
  if (requested === 'auto') {
    const cached = webhookFormatCache.get(url)
    formats =
      cached && formatOrder.includes(cached)
        ? [cached, ...formatOrder.filter((candidate) => candidate !== cached)]
        : formatOrder
  } else {
    formats = [requested]
  }
  const attempts = []
  for (const format of formats) {
    const result = await postWebhook(notification, channel, url, headers, format, method, fetchImpl, options)
    if (result.ok) {
      if (requested === 'auto') rememberWebhookFormat(url, format)
      return { ...result, format }
    }
    attempts.push({ format, ...(result.status !== undefined ? { status: result.status } : {}), error: result.error })
    if (result.status === undefined) break
  }
  if (requested === 'auto') webhookFormatCache.delete(url)
  const last = attempts[attempts.length - 1]
  if (!last) return { ok: false, error: 'webhook request failed' }
  return {
    ok: false,
    ...(last.status !== undefined ? { status: last.status } : {}),
    error:
      attempts.length > 1
        ? `all formats failed (${attempts.map((attempt) => attempt.format).join(', ')}): ${last.error}`
        : last.error,
    attempts,
  }
}

async function postWebhook(notification, channel, url, headers, format, method, fetchImpl, options) {
  let body
  try {
    body =
      format === 'template'
        ? renderWebhookTemplate(channel?.bodyTemplate ?? '', notification)
        : JSON.stringify(buildWebhookBody(notification, format))
  } catch (error) {
    return { ok: false, error: `cannot serialize payload: ${error instanceof Error ? error.message : String(error)}` }
  }

  let signal
  try {
    signal = AbortSignal.timeout(options.timeoutMs ?? WEBHOOK_TIMEOUT_MS)
  } catch {
    signal = undefined
  }

  try {
    const response = await fetchImpl(url, { method, headers, body, signal })
    const text = await response.text().catch(() => '')
    if (!response.ok) {
      const detail = text ? `: ${text.replace(/\s+/g, ' ').trim().slice(0, 200)}` : ''
      return { ok: false, status: response.status, error: `HTTP ${response.status}${detail}` }
    }
    const bodyError = webhookResponseError(format, text)
    if (bodyError) return { ok: false, status: response.status, error: bodyError }
    return { ok: true, status: response.status }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, error: `webhook request failed: ${message}` }
  }
}

/**
 * Some webhook receivers answer HTTP 200 with an error code in the JSON body.
 * Generic dsh-notify JSON receivers decide success by HTTP status alone.
 */
function webhookResponseError(format, text) {
  if (format === 'json' || format === 'template' || !text) return ''
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return ''
  }
  if (!parsed || typeof parsed !== 'object') return ''
  if (format === 'text' || format === 'markdown') {
    if (parsed.errcode !== undefined && Number(parsed.errcode) !== 0) {
      return `webhook error ${parsed.errcode}: ${parsed.errmsg ?? ''}`.trim()
    }
    if (typeof parsed.result === 'string' && parsed.result.toLowerCase() !== 'ok') {
      return `webhook error: ${parsed.msg ?? parsed.result}`
    }
  }
  return ''
}

/**
 * Send one notification to one channel.
 *
 * @param notification - normalized notification.
 * @param channel - normalized channel.
 * @param options - injectable transport dependencies (tests).
 * @returns {{ channelId: string, channelType: string, ok: boolean, status?: number, error?: string }}
 */
export async function sendToChannel(notification, channel, options = {}) {
  const base = {
    channelId: typeof channel?.id === 'string' ? channel.id : '',
    channelType:
      channel?.type === 'system'
        ? 'system'
        : channel?.type === 'hermes'
          ? 'hermes'
          : channel?.type === 'command'
            ? 'command'
            : 'webhook',
  }
  if (channel?.type === 'system') {
    return {
      ...base,
      ...(await sendSystemNotification(notification, { ...options, durationMs: channel?.durationMs })),
    }
  }
  if (channel?.type === 'hermes') {
    return { ...base, ...(await sendHermesNotification(notification, channel, options)) }
  }
  if (channel?.type === 'command') {
    return { ...base, ...(await sendCommandNotification(notification, channel, options)) }
  }
  return { ...base, ...(await sendWebhookNotification(notification, channel, options)) }
}
