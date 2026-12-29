/**
 * dsh-notify — host half.
 *
 * Observes durable session events and sends a notification for each enabled
 * trigger: a completed turn, a failed turn, or a pending approval request.
 * Channels are browser system notifications, JSON webhooks, local commands,
 * and local Hermes sends. Browser notifications are streamed to the client
 * plugin and displayed with the Web Notification API, without calling local
 * notifier binaries.
 * The authenticated exact Fetch route `/api/dsh.notify` serves the sidebar
 * settings panel and saves channel/event choices through the config editor.
 *
 * @module dsh-notify
 */

import { Config } from './config.js'
import {
  PLUGIN_NAME,
  PLUGIN_VERSION,
  normalizeChannel,
  normalizeSettings,
  readConfigValue,
  validateSettings,
} from './core.js'
import { browserEventsResponse, createBrowserNotificationHub } from './browser.js'
import { hermesChannelInfo, sendToChannel } from './channels.js'
import { createNotifyEngine } from './notify.js'

export const name = PLUGIN_NAME

/** No hard service requirements: the route registers when `connection` exists. */
export const inject = []

export { Config }

const ROUTE = '/api/dsh.notify'
export const BROWSER_EVENTS_ROUTE = '/api/dsh.notify/events'

function jsonResponse(payload, status = 200) {
  return Response.json(payload, { status, headers: { 'cache-control': 'no-store' } })
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

function getService(ctx, name) {
  try {
    return typeof ctx.get === 'function' ? ctx.get(name) : undefined
  } catch {
    return undefined
  }
}

/** Effective plugin settings from a Cordis config (plain or volatile refs). */
export function resolveSettings(config) {
  return normalizeSettings({
    channels: readConfigValue(config?.channels, undefined),
    events: readConfigValue(config?.events, undefined),
    bodyMaxChars: readConfigValue(config?.bodyMaxChars, undefined),
  })
}

function sessionTitleOf(ctx, session) {
  try {
    const service = getService(ctx, 'sessionTitle')
    if (!service || typeof service.get !== 'function') return ''
    const snapshot = service.get(session)
    return snapshot && typeof snapshot.title === 'string' ? snapshot.title : ''
  } catch {
    return ''
  }
}

async function dispatch(notification, channels, browserHub) {
  return Promise.all(
    channels.map(async (channel) => {
      if (channel?.type === 'system') {
        return {
          channelId: typeof channel.id === 'string' ? channel.id : '',
          channelType: 'system',
          ...browserHub.send(notification),
        }
      }
      try {
        return await sendToChannel(notification, channel)
      } catch (error) {
        return {
          channelId: channel?.id ?? '',
          channelType:
            channel?.type === 'system'
              ? 'system'
              : channel?.type === 'hermes'
                ? 'hermes'
                : channel?.type === 'command'
                  ? 'command'
                  : 'webhook',
          ok: false,
          error: errorMessage(error),
        }
      }
    }),
  )
}

async function readJsonBody(request) {
  const text = await request.text()
  if (!text) return {}
  const parsed = JSON.parse(text)
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
}

export function apply(ctx, config) {
  const getSettings = () => resolveSettings(config)
  const browserHub = createBrowserNotificationHub()
  const engine = createNotifyEngine({
    getSettings,
    dispatch: (notification, channels) => dispatch(notification, channels, browserHub),
    getTitle: (session) => sessionTitleOf(ctx, session),
    logger: ctx.logger,
  })

  // One durable event feed covers every live session. Subagent sessions are
  // filtered inside the engine so their turns never spam the user.
  ctx.effect(
    () =>
      ctx.on('session/event', (session, event) => {
        try {
          engine.handleSessionEvent(session, event)
        } catch (error) {
          ctx.logger?.warn?.(`dsh-notify: event handling failed: ${errorMessage(error)}`)
        }
      }),
    'dsh-notify: session events',
  )

  ctx.effect(
    () => () => {
      browserHub.closeAll()
      engine.dispose()
    },
    'dsh-notify: engine',
  )

  function snapshot() {
    const settings = getSettings()
    const hermes = { '': hermesChannelInfo() }
    for (const channel of settings.channels) {
      if (channel.type === 'hermes') hermes[channel.id] = hermesChannelInfo(channel.command)
    }
    return {
      ok: true,
      config: settings,
      hermes,
      recent: engine.recent(),
      plugin: { name: PLUGIN_NAME, version: PLUGIN_VERSION },
    }
  }

  async function saveSettings(body) {
    const current = getSettings()
    const next = normalizeSettings({
      channels: Array.isArray(body.channels) ? body.channels : current.channels,
      events: body.events && typeof body.events === 'object' ? body.events : current.events,
      bodyMaxChars: body.bodyMaxChars ?? current.bodyMaxChars,
    })
    const problems = validateSettings(next)
    if (problems.length > 0) {
      return jsonResponse({ ok: false, error: problems.join('; ') }, 400)
    }
    const editor = getService(ctx, 'configEditor')
    const entry = ctx.fiber?.entry
    if (!editor || typeof editor.edit !== 'function' || !entry) {
      return jsonResponse(
        { ok: false, error: 'Configuration cannot be saved in this profile (config editor unavailable)' },
        503,
      )
    }
    try {
      await editor.edit(entry, (raw) => ({
        ...(raw && typeof raw === 'object' ? raw : {}),
        channels: next.channels,
        events: next.events,
      }))
    } catch (error) {
      return jsonResponse({ ok: false, error: errorMessage(error) }, 400)
    }
    return jsonResponse(snapshot())
  }

  async function testChannel(body) {
    let channel
    if (body.channel && typeof body.channel === 'object') {
      channel = normalizeChannel(body.channel, 0)
    } else if (typeof body.channelId === 'string') {
      channel = getSettings().channels.find((candidate) => candidate.id === body.channelId)
    }
    if (!channel) return jsonResponse({ ok: false, error: 'channel not found' }, 404)
    const problems = validateSettings({
      channels: [{ ...channel, enabled: true }],
      events: getSettings().events,
      bodyMaxChars: 300,
    })
    if (problems.length > 0) return jsonResponse({ ok: false, error: problems.join('; ') }, 400)
    const results = await engine.testChannel(channel)
    const result = results[0] ?? { ok: false, error: 'channel did not run' }
    return jsonResponse({ ok: true, result, ...snapshot() })
  }

  ctx.inject(['connection'], (scope) => {
    scope.effect(
      () =>
        scope.connection.fetch.register({
          path: ROUTE,
          methods: ['GET', 'POST'],
          requestBody: 'buffered',
          async fetch(request) {
            try {
              if (request.method === 'GET') return jsonResponse(snapshot())
              let body
              try {
                body = await readJsonBody(request)
              } catch {
                return jsonResponse({ ok: false, error: 'invalid JSON body' }, 400)
              }
              const op = String(body.op ?? '')
              if (op === 'save') return await saveSettings(body)
              if (op === 'test') return await testChannel(body)
              return jsonResponse({ ok: false, error: `unknown op: ${op}` }, 400)
            } catch (error) {
              ctx.logger?.warn?.(`dsh-notify: route failed: ${errorMessage(error)}`)
              return jsonResponse({ ok: false, error: errorMessage(error) }, 500)
            }
          },
        }),
      'dsh-notify: settings route',
    )
    scope.effect(
      () =>
        scope.connection.fetch.register({
          path: BROWSER_EVENTS_ROUTE,
          methods: ['GET'],
          requestBody: 'buffered',
          fetch: async (request) => browserEventsResponse(browserHub, request),
        }),
      'dsh-notify: browser notification events',
    )
  })
}
