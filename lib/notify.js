/**
 * dsh-notify — event-driven notification engine.
 *
 * Derives notifiable facts from the durable session event feed and hands
 * normalized notifications to the channel dispatcher. In-memory maps are only
 * a cache of the latest assistant text per live turn; when the cache is cold
 * (for example after a host restart) the engine reads the session log once to
 * recover the same text. Nothing here appends to the session or changes the
 * turn lifecycle.
 */

import {
  buildNotification,
  extractAssistantText,
  formatError,
  isNotifiableSession,
} from './core.js'

const MAX_RECENT = 50

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

export function turnEndKind(reasonKind) {
  if (reasonKind === 'error') return 'turnError'
  if (reasonKind === 'completed' || reasonKind === 'max-tokens') return 'turnComplete'
  return null
}

/**
 * @param options.getSettings - returns the current normalized settings.
 * @param options.dispatch - async (notification, channels) => channel results.
 * @param options.getTitle - returns the durable session title (or '').
 * @param options.logger - optional Cordis-style logger.
 * @param options.now - clock, injectable for tests.
 */
export function createNotifyEngine(options) {
  const getSettings = options.getSettings
  const dispatch = options.dispatch
  const getTitle = typeof options.getTitle === 'function' ? options.getTitle : () => ''
  const logger = options.logger
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const maxRecent = Number.isFinite(Number(options.maxRecent)) ? Math.max(1, Number(options.maxRecent)) : MAX_RECENT

  /** sessionId -> { turn, startedAt, assistantText } */
  const turns = new Map()
  const recent = []
  let sequence = 0

  function pushRecent(entry) {
    sequence += 1
    recent.unshift({ id: sequence, ...entry })
    if (recent.length > maxRecent) recent.length = maxRecent
  }

  function metaFor(session) {
    let title = ''
    try {
      const value = getTitle(session)
      if (typeof value === 'string') title = value
    } catch (error) {
      logger?.warn?.(`dsh-notify: title lookup failed: ${errorMessage(error)}`)
    }
    const header = session && typeof session === 'object' ? session.header : undefined
    return {
      sessionTitle: title.trim(),
      workspace: header && typeof header.cwd === 'string' ? header.cwd : '',
    }
  }

  async function dispatchNotification(notification, channels) {
    const targets = Array.isArray(channels) ? channels : []
    if (targets.length === 0) return []
    let results = []
    try {
      const value = await dispatch(notification, targets)
      results = Array.isArray(value) ? value : []
    } catch (error) {
      logger?.warn?.(`dsh-notify: dispatch failed: ${errorMessage(error)}`)
      results = [{ channelId: '*', channelType: '*', ok: false, error: errorMessage(error) }]
    }
    for (const result of results) {
      pushRecent({
        at: notification.at,
        kind: notification.kind,
        title: notification.title,
        sessionId: notification.sessionId,
        channelId: result.channelId ?? '*',
        channelType: result.channelType ?? '*',
        ok: result.ok === true,
        status: result.status,
        error: result.error,
      })
    }
    return results
  }

  function emit(kind, payload, settings) {
    if (!settings || !settings.events || settings.events[kind] !== true) return Promise.resolve([])
    const channels = (settings.channels ?? [])
      .filter((channel) => channel && channel.enabled)
      .map((channel) => ({ ...channel, enabled: true }))
    if (channels.length === 0) return Promise.resolve([])
    const notification = buildNotification({
      ...payload,
      kind,
      bodyMaxChars: settings.bodyMaxChars,
      at: now(),
    })
    return dispatchNotification(notification, channels)
  }

  async function recoverAssistantText(session, turn) {
    if (!session || typeof session.readEvents !== 'function') return ''
    try {
      const events = await session.readEvents()
      for (let index = events.length - 1; index >= 0; index -= 1) {
        const event = events[index]
        if (event?.type !== 'assistant/message') continue
        if (event.data?.turn !== turn) continue
        const text = extractAssistantText(event.data.message)
        if (text) return text
      }
    } catch (error) {
      logger?.warn?.(`dsh-notify: assistant text recovery failed: ${errorMessage(error)}`)
    }
    return ''
  }

  /**
   * Feed one committed session event. Safe to call synchronously; work that
   * needs I/O is launched and contained.
   */
  function handleSessionEvent(session, event) {
    if (!session || !event || !isNotifiableSession(session)) return
    const sessionId = session.id
    if (typeof sessionId !== 'string' || !sessionId) return

    switch (event.type) {
      case 'turn/start': {
        turns.set(sessionId, {
          turn: event.data?.turn,
          startedAt: Number.isFinite(Number(event.time)) ? Number(event.time) : now(),
          assistantText: '',
        })
        return
      }
      case 'assistant/message': {
        const entry = turns.get(sessionId) ?? {
          turn: event.data?.turn,
          startedAt: undefined,
          assistantText: '',
        }
        if (Number.isFinite(Number(event.data?.turn)) && entry.turn !== event.data.turn) {
          entry.turn = event.data.turn
          entry.startedAt = undefined
        }
        const text = extractAssistantText(event.data?.message)
        if (text) entry.assistantText = text
        turns.set(sessionId, entry)
        return
      }
      case 'turn/end': {
        const turn = event.data?.turn
        const reason = event.data?.reason ?? {}
        const kind = turnEndKind(reason.kind)
        const cached = turns.get(sessionId)
        turns.delete(sessionId)
        if (!kind) return
        const meta = metaFor(session)
        const payload = {
          ...meta,
          sessionId,
          turn,
          reasonKind: reason.kind,
          durationMs:
            cached && cached.turn === turn && Number.isFinite(Number(cached.startedAt)) && Number.isFinite(Number(event.time))
              ? Math.max(0, Number(event.time) - Number(cached.startedAt))
              : undefined,
          assistantText: cached && cached.turn === turn ? cached.assistantText : '',
          error: reason.kind === 'error' ? formatError(reason.error) : '',
        }
        const settings = safeSettings()
        if (!settings || !settings.events || settings.events[kind] !== true) return
        if (payload.assistantText) {
          void emit(kind, payload, settings)
          return
        }
        void recoverAssistantText(session, turn)
          .then((text) => emit(kind, { ...payload, assistantText: text }, settings))
          .catch((error) => logger?.warn?.(`dsh-notify: turn notification failed: ${errorMessage(error)}`))
        return
      }
      case 'approval/asked': {
        const meta = metaFor(session)
        void emit(
          'approvalNeeded',
          {
            ...meta,
            sessionId,
            turn: turns.get(sessionId)?.turn,
            toolName: typeof event.data?.toolName === 'string' ? event.data.toolName : '',
            approvalReason: typeof event.data?.reason === 'string' ? event.data.reason : '',
          },
          safeSettings(),
        )
        return
      }
      default:
        return
    }
  }

  function safeSettings() {
    try {
      return getSettings()
    } catch (error) {
      logger?.warn?.(`dsh-notify: settings resolution failed: ${errorMessage(error)}`)
      return null
    }
  }

  /** Send a synthetic notification through exactly the supplied channel. */
  async function testChannel(channel) {
    const settings = safeSettings() ?? { bodyMaxChars: undefined }
    const notification = buildNotification({
      kind: 'test',
      bodyMaxChars: settings.bodyMaxChars,
      at: now(),
    })
    const normalized = channel ? { ...channel, enabled: true } : undefined
    if (!normalized) return []
    const results = await dispatchNotification(notification, [normalized])
    return results
  }

  return {
    handleSessionEvent,
    testChannel,
    recent: () => recent.slice(),
    /** Drop turn caches for a session that went away. */
    forget: (sessionId) => {
      turns.delete(sessionId)
    },
    dispose: () => {
      turns.clear()
    },
  }
}
