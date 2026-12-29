/**
 * dsh-notify — cross-platform host system notifications.
 *
 * The plugin carries its own platform adapters:
 *  - Linux: a pure-JavaScript D-Bus call to org.freedesktop.Notifications.
 *  - macOS: terminal-notifier bundled with node-notifier.
 *  - Windows: SnoreToast bundled with node-notifier.
 *
 * The host does not require notify-send, osascript, PowerShell, or any other
 * notifier installed on the machine.
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import dbus from 'dbus-native'

const require = createRequire(import.meta.url)

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

function notifierRoot() {
  return dirname(require.resolve('node-notifier/package.json'))
}

export function systemNotificationBinary(platform = process.platform, arch = process.arch) {
  if (platform === 'darwin') {
    return join(
      notifierRoot(),
      'vendor',
      'mac.noindex',
      'terminal-notifier.app',
      'Contents',
      'MacOS',
      'terminal-notifier',
    )
  }
  if (platform === 'win32') {
    return join(
      notifierRoot(),
      'vendor',
      'snoreToast',
      `snoretoast-${arch === 'x64' ? 'x64' : 'x86'}.exe`,
    )
  }
  return undefined
}

function hasDbusSession(env = process.env) {
  if (typeof env?.DBUS_SESSION_BUS_ADDRESS === 'string' && env.DBUS_SESSION_BUS_ADDRESS.trim()) {
    return true
  }
  const runtime = typeof env?.XDG_RUNTIME_DIR === 'string' ? env.XDG_RUNTIME_DIR : ''
  if (runtime) {
    try {
      if (existsSync(join(runtime, 'bus'))) return true
    } catch {
      /* fall through */
    }
  }
  try {
    const uid = typeof process.getuid === 'function' ? process.getuid() : undefined
    if (uid !== undefined && existsSync(`/run/user/${uid}/bus`)) return true
  } catch {
    /* no runtime bus */
  }
  return false
}

/**
 * Report whether the host can show a native system notification and which
 * bundled backend will be used.
 */
export function systemChannelInfo(env = process.env, platform = process.platform) {
  if (platform === 'linux') {
    if (!hasDbusSession(env)) {
      return {
        available: false,
        platform,
        code: 'missing-dbus-session',
        reason: 'D-Bus session bus is not available',
      }
    }
    return { available: true, platform, backend: 'dbus' }
  }
  if (platform === 'darwin' || platform === 'win32') {
    const backend = platform === 'darwin' ? 'terminal-notifier' : 'snoretoast'
    try {
      const binary = systemNotificationBinary(platform, process.arch)
      if (binary && existsSync(binary)) return { available: true, platform, backend, command: binary }
    } catch {
      /* report missing bundle below */
    }
    return {
      available: false,
      platform,
      code: 'missing-notifier',
      reason: `${backend} is missing from the plugin`,
    }
  }
  return {
    available: false,
    platform,
    code: 'unsupported-platform',
    reason: `system notifications are not supported on ${platform}`,
  }
}

function launch(binary, args, spawnImpl = spawn) {
  return new Promise((resolve) => {
    let settled = false
    const settle = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    let child
    try {
      child = spawnImpl(binary, args, { stdio: 'ignore', windowsHide: true })
    } catch (error) {
      settle({ ok: false, error: errorMessage(error) })
      return
    }
    child.once?.('error', (error) => settle({ ok: false, error: errorMessage(error) }))
    child.once?.('spawn', () => {
      try {
        child.unref?.()
      } catch {
        /* the notifier is already detached */
      }
      settle({ ok: true })
    })
  })
}

async function sendLinuxNotification(title, body, channel, options) {
  const createBus =
    options.createBus ??
    (() => dbus.sessionBus({ timeout: Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 5000 }))
  let bus
  try {
    bus = createBus()
    const notifications = await bus
      .getService('org.freedesktop.Notifications')
      .getInterface('/org/freedesktop/Notifications', 'org.freedesktop.Notifications')
    const rawDuration = Number(channel?.durationMs)
    const expireTimeout = Number.isFinite(rawDuration) && rawDuration > 0 ? Math.floor(rawDuration) : -1
    await notifications.Notify('dsh-notify', 0, '', title, body, [], [], expireTimeout)
    return { ok: true }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  } finally {
    if (bus && typeof bus.close === 'function') {
      try {
        await bus.close()
      } catch {
        /* the connection may already be gone */
      }
    }
  }
}

/**
 * Show one native system notification through the current platform adapter.
 */
export async function sendSystemNotification(notification, channel, options = {}) {
  const platform = options.platform ?? process.platform
  const title = notification?.title || 'DeepSeek Harness'
  const body = notification?.body || ''
  if (platform === 'linux') return sendLinuxNotification(title, body, channel, options)
  if (platform === 'darwin' || platform === 'win32') {
    let binary
    try {
      binary = systemNotificationBinary(platform, options.arch ?? process.arch)
    } catch (error) {
      return { ok: false, error: errorMessage(error) }
    }
    if (!binary || !existsSync(binary)) {
      return { ok: false, error: `${platform} notifier binary is missing from the plugin` }
    }
    const args =
      platform === 'darwin'
        ? ['-title', title, '-message', body]
        : ['-t', title, '-m', body]
    return launch(binary, args, options.spawn ?? spawn)
  }
  return { ok: false, error: `system notifications are not supported on ${platform}` }
}
