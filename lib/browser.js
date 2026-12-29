/**
 * dsh-notify — browser notification hub.
 *
 * System notifications are displayed by the DSH browser client through the
 * standard Web Notification API. The host never calls local notifier binaries,
 * so the same code works on every operating system that can run the browser.
 * The host keeps Server-Sent Event subscribers from the client plugin and
 * pushes each notification to every connected browser.
 */

const encoder = new TextEncoder()

export function createBrowserNotificationHub() {
  const subscribers = new Set()
  let sequence = 0

  function subscribe(controller) {
    subscribers.add(controller)
    return () => {
      subscribers.delete(controller)
    }
  }

  function send(notification) {
    const payload = JSON.stringify({
      id: ++sequence,
      at: notification?.at,
      kind: notification?.kind,
      title: notification?.title ?? '',
      body: notification?.body ?? '',
      sessionId: notification?.sessionId ?? '',
      sessionTitle: notification?.sessionTitle ?? '',
      workspace: notification?.workspace ?? '',
      toolName: notification?.toolName,
      approvalReason: notification?.approvalReason,
    })
    const event = `data: ${payload}\n\n`
    let delivered = false
    for (const controller of subscribers) {
      try {
        controller.enqueue(encoder.encode(event))
        delivered = true
      } catch {
        subscribers.delete(controller)
      }
    }
    if (!delivered) {
      return { ok: false, status: 503, error: 'No browser notification client is connected' }
    }
    return { ok: true, status: 200 }
  }

  function closeAll() {
    for (const controller of subscribers) {
      try {
        controller.close()
      } catch {
        /* already closed */
      }
    }
    subscribers.clear()
  }

  return {
    subscribe,
    send,
    closeAll,
    subscriberCount: () => subscribers.size,
  }
}

export function browserEventsResponse(hub, request) {
  let controllerRef
  let unsubscribe = () => {}
  let closed = false

  const cleanup = (closeController = true) => {
    if (closed) return
    closed = true
    unsubscribe()
    if (closeController) {
      try {
        controllerRef?.close()
      } catch {
        /* already closed */
      }
    }
  }

  const stream = new ReadableStream({
    start(controller) {
      controllerRef = controller
      unsubscribe = hub.subscribe(controller)
      controller.enqueue(encoder.encode(': connected\n\n'))
      if (request.signal?.aborted) cleanup()
    },
    cancel() {
      cleanup(false)
    },
  })

  request.signal?.addEventListener('abort', () => cleanup(), { once: true })

  return new Response(stream, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      'x-accel-buffering': 'no',
    },
  })
}
