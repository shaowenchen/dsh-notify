import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, resolveSettings, name, inject, BROWSER_EVENTS_ROUTE } from '../lib/index.js'

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function ref(value) {
  return { get: () => value }
}

function createFakeContext(options = {}) {
  const listeners = new Map()
  const routes = []
  const disposers = []
  const scope = {
    connection: {
      fetch: {
        register(route) {
          routes.push(route)
          return () => {}
        },
      },
    },
    effect(callback) {
      const dispose = callback()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
  }
  const ctx = {
    logger: { warn() {} },
    fiber: { entry: options.entry },
    on(event, listener) {
      const bucket = listeners.get(event) ?? []
      bucket.push(listener)
      listeners.set(event, bucket)
      const dispose = () => {
        const current = listeners.get(event) ?? []
        const index = current.indexOf(listener)
        if (index >= 0) current.splice(index, 1)
      }
      disposers.push(dispose)
      return dispose
    },
    effect(callback) {
      const dispose = callback()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    inject(dependencies, callback) {
      callback(scope)
    },
    get(service) {
      if (service === 'configEditor') return options.configEditor
      if (service === 'sessionTitle') return options.sessionTitle
      return undefined
    },
  }
  return {
    ctx,
    routes,
    emit(event, ...args) {
      for (const listener of listeners.get(event) ?? []) listener(...args)
    },
    dispose() {
      for (const dispose of disposers) dispose()
    },
  }
}

function makeConfig(channels) {
  const config = {
    channels: ref(channels),
    events: ref({ turnComplete: true, turnError: false, approvalNeeded: false }),
    bodyMaxChars: 300,
  }
  return config
}

const entry = { options: { id: 'dsh-notify' }, fiber: {} }

test('host settings resolution reads volatile references and applies defaults', () => {
  const settings = resolveSettings({
    channels: ref([{ id: 'system', type: 'system', enabled: true }]),
    events: ref({ turnComplete: false }),
    bodyMaxChars: ref(120),
  })
  assert.equal(settings.channels[0].id, 'system')
  assert.equal(settings.events.turnComplete, false)
  assert.equal(settings.events.turnError, true)
  assert.equal(settings.events.approvalNeeded, true)
  assert.equal(settings.bodyMaxChars, 120)
  assert.equal(name, 'dsh-notify')
  assert.deepEqual(inject, [])
})

test('host subscribes to durable session events and posts webhooks', async (t) => {
  const originalFetch = globalThis.fetch
  const requests = []
  globalThis.fetch = async (url, init) => {
    requests.push({ url, init })
    return new Response('', { status: 200 })
  }
  t.after(() => {
    globalThis.fetch = originalFetch
  })

  const config = makeConfig([
    { id: 'system', type: 'system', enabled: false },
    { id: 'hook', type: 'webhook', enabled: true, url: 'https://example.test/hook', headers: {} },
  ])
  const fake = createFakeContext({ entry, configEditor: { edit: async () => {} } })
  const dispose = apply(fake.ctx, config)
  t.after(() => {
    if (typeof dispose === 'function') dispose()
    fake.dispose()
  })

  const session = { id: 's1', header: { cwd: '/tmp/project' } }
  fake.emit('session/event', session, { type: 'turn/start', time: 10, data: { turn: 1 } })
  fake.emit('session/event', session, {
    type: 'assistant/message',
    data: { turn: 1, message: { content: [{ type: 'text', text: 'All done.' }] } },
  })
  fake.emit('session/event', session, { type: 'turn/end', time: 20, data: { turn: 1, reason: { kind: 'completed' } } })
  await settle()
  await settle()

  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, 'https://example.test/hook')
  const body = JSON.parse(requests[0].init.body)
  assert.equal(body.event, 'turnComplete')
  assert.equal(body.sessionId, 's1')
  assert.equal(body.body, 'All done.')
  assert.equal(body.workspace, '/tmp/project')
})

test('host route returns settings and saves through the config editor', async (t) => {
  const config = makeConfig([
    { id: 'system', type: 'system', enabled: true },
    { id: 'hook', type: 'webhook', enabled: false, url: '', headers: {} },
  ])
  const edits = []
  const configEditor = {
    async edit(target, change) {
      const raw = { channels: config.channels.get(), events: config.events.get(), bodyMaxChars: 300 }
      const next = change(raw, {})
      edits.push({ target, change, next })
      config.channels = ref(next.channels)
      config.events = ref(next.events)
    },
  }
  const fake = createFakeContext({ entry, configEditor })
  apply(fake.ctx, config)
  assert.equal(fake.routes.length, 2)
  const route = fake.routes[0]
  assert.equal(route.path, '/api/dsh.notify')
  assert.deepEqual(route.methods, ['GET', 'POST'])

  const getResponse = await route.fetch(new Request('http://127.0.0.1/api/dsh.notify'))
  const getPayload = await getResponse.json()
  assert.equal(getResponse.status, 200)
  assert.equal(getPayload.ok, true)
  assert.equal(getPayload.config.channels[0].id, 'system')
  assert.equal('system' in getPayload, false)
  assert.equal(getPayload.config.channels.some((channel) => channel.type === 'hermes'), true)
  assert.ok(getPayload.hermes && typeof getPayload.hermes[''].available === 'boolean')
  assert.deepEqual(getPayload.recent, [])

  const saveResponse = await route.fetch(
    new Request('http://127.0.0.1/api/dsh.notify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        op: 'save',
        channels: [
          { id: 'system', type: 'system', enabled: false },
          { id: 'hook', type: 'webhook', enabled: true, url: 'https://example.test/hook', headers: { A: 'b' } },
        ],
        events: { turnComplete: false, turnError: true, approvalNeeded: false },
      }),
    }),
  )
  const savePayload = await saveResponse.json()
  assert.equal(saveResponse.status, 200)
  assert.equal(savePayload.ok, true)
  assert.equal(edits.length, 1)
  assert.equal(edits[0].target, entry)
  assert.equal(edits[0].next.events.turnError, true)
  assert.equal(savePayload.config.events.turnComplete, false)
  assert.equal(savePayload.config.events.turnError, true)
  assert.equal(savePayload.config.channels[1].url, 'https://example.test/hook')
})

test('host route rejects invalid saves and unknown operations', async () => {
  const config = makeConfig([{ id: 'system', type: 'system', enabled: true }])
  const configEditor = { edit: async () => { throw new Error('should not be called') } }
  const fake = createFakeContext({ entry, configEditor })
  apply(fake.ctx, config)
  const route = fake.routes[0]

  const invalid = await route.fetch(
    new Request('http://127.0.0.1/api/dsh.notify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        op: 'save',
        channels: [
          { id: 'system', type: 'system', enabled: false },
          { id: 'hook', type: 'webhook', enabled: true, url: '' },
        ],
        events: { turnComplete: true },
      }),
    }),
  )
  const invalidPayload = await invalid.json()
  assert.equal(invalid.status, 400)
  assert.equal(invalidPayload.ok, false)
  assert.match(invalidPayload.error, /has no URL/)

  const unknown = await route.fetch(
    new Request('http://127.0.0.1/api/dsh.notify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'explode' }),
    }),
  )
  assert.equal(unknown.status, 400)
  assert.match((await unknown.json()).error, /unknown op/)
})

test('system notifications stream to the browser client without local binaries', async (t) => {
  const config = makeConfig([{ id: 'system', type: 'system', enabled: true }])
  const fake = createFakeContext({ entry, configEditor: { edit: async () => {} } })
  apply(fake.ctx, config)
  t.after(() => fake.dispose())
  const settingsRoute = fake.routes.find((route) => route.path === '/api/dsh.notify')
  const eventsRoute = fake.routes.find((route) => route.path === BROWSER_EVENTS_ROUTE)
  assert.ok(settingsRoute)
  assert.ok(eventsRoute)
  assert.deepEqual(eventsRoute.methods, ['GET'])

  const session = { id: 's1', header: { cwd: '/tmp/project' } }
  fake.emit('session/event', session, { type: 'turn/start', time: 10, data: { turn: 1 } })
  fake.emit('session/event', session, {
    type: 'assistant/message',
    data: { turn: 1, message: { content: [{ type: 'text', text: 'All done.' }] } },
  })
  fake.emit('session/event', session, { type: 'turn/end', time: 20, data: { turn: 1, reason: { kind: 'completed' } } })
  await settle()
  await settle()
  const failedSnapshot = await (
    await settingsRoute.fetch(new Request('http://127.0.0.1/api/dsh.notify'))
  ).json()
  assert.equal(failedSnapshot.recent[0].ok, false)
  assert.match(failedSnapshot.recent[0].error, /browser notification/i)

  const response = await eventsRoute.fetch(new Request('http://127.0.0.1/api/dsh.notify/events'))
  assert.match(response.headers.get('content-type'), /text\/event-stream/)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  t.after(async () => {
    await reader.cancel()
  })
  const initial = await reader.read()
  assert.match(decoder.decode(initial.value), /connected/)

  const testResponse = await settingsRoute.fetch(
    new Request('http://127.0.0.1/api/dsh.notify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'test', channel: { id: 'draft', type: 'system', enabled: true } }),
    }),
  )
  const testPayload = await testResponse.json()
  assert.equal(testPayload.ok, true)
  assert.equal(testPayload.result.ok, true)
  assert.equal(testPayload.result.channelType, 'system')
  assert.equal(testPayload.recent[0].channelType, 'system')
  assert.equal(testPayload.recent[0].ok, true)
  const delivered = await reader.read()
  const eventLine = decoder
    .decode(delivered.value)
    .split('\n')
    .find((line) => line.startsWith('data: '))
  assert.ok(eventLine)
  const event = JSON.parse(eventLine.slice(6))
  assert.equal(event.kind, 'test')
  assert.equal(event.body, 'This is a test notification from dsh-notify.')
})

test('test operation sends a synthetic notification to the draft channel', async (t) => {
  const originalFetch = globalThis.fetch
  let captured
  globalThis.fetch = async (url, init) => {
    captured = { url, init }
    return new Response('', { status: 200 })
  }
  t.after(() => {
    globalThis.fetch = originalFetch
  })

  const config = makeConfig([{ id: 'system', type: 'system', enabled: true }])
  const fake = createFakeContext({ entry, configEditor: { edit: async () => {} } })
  apply(fake.ctx, config)
  const route = fake.routes[0]

  const response = await route.fetch(
    new Request('http://127.0.0.1/api/dsh.notify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        op: 'test',
        channel: { id: 'draft', type: 'webhook', enabled: false, url: 'https://example.test/draft', headers: {} },
      }),
    }),
  )
  const payload = await response.json()
  assert.equal(response.status, 200)
  assert.equal(payload.ok, true)
  assert.equal(payload.result.ok, true)
  assert.equal(payload.result.channelId, 'draft')
  assert.equal(captured.url, 'https://example.test/draft')
  assert.equal(JSON.parse(captured.init.body).event, 'test')
  assert.equal(payload.recent.length, 1)
  assert.equal(payload.recent[0].kind, 'test')
})
