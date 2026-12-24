import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_EVENTS, normalizeSettings } from '../lib/core.js'
import { createNotifyEngine } from '../lib/notify.js'

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function makeEngine(overrides = {}) {
  const sent = []
  let settings = normalizeSettings({
    channels: [
      { id: 'system', type: 'system', enabled: true },
      { id: 'hook', type: 'webhook', enabled: true, url: 'https://example.test/hook' },
      { id: 'disabled', type: 'webhook', enabled: false, url: 'https://example.test/off' },
    ],
    events: { ...DEFAULT_EVENTS },
  })
  const engine = createNotifyEngine({
    getSettings: () => settings,
    dispatch: async (notification, channels) => {
      sent.push({ notification, channels })
      return channels.map((channel) => ({
        channelId: channel.id,
        channelType: channel.type,
        ok: true,
      }))
    },
    getTitle: () => 'Test session',
    ...overrides,
  })
  return {
    engine,
    sent,
    setSettings: (next) => {
      settings = next
    },
  }
}

function session(id = 's1', header = { cwd: '/tmp/project' }) {
  return { id, header }
}

test('completed turn notifies with the assistant text and enabled channels only', async () => {
  const { engine, sent } = makeEngine()
  const s = session()
  engine.handleSessionEvent(s, { type: 'turn/start', time: 1000, data: { turn: 1 } })
  engine.handleSessionEvent(s, {
    type: 'assistant/message',
    data: { turn: 1, message: { content: [{ type: 'text', text: 'All done.' }] } },
  })
  engine.handleSessionEvent(s, {
    type: 'turn/end',
    time: 2500,
    data: { turn: 1, reason: { kind: 'completed' } },
  })
  await settle()

  assert.equal(sent.length, 1)
  const { notification, channels } = sent[0]
  assert.equal(notification.kind, 'turnComplete')
  assert.equal(notification.title, 'Test session')
  assert.equal(notification.body, 'All done.')
  assert.equal(notification.durationMs, 1500)
  assert.equal(notification.turn, 1)
  assert.deepEqual(channels.map((channel) => channel.id), ['system', 'hook'])

  const recent = engine.recent()
  assert.equal(recent.length, 2)
  assert.ok(recent.every((entry) => entry.ok === true && entry.kind === 'turnComplete'))
})

test('disabled events and aborted turns stay silent', async () => {
  const { engine, sent, setSettings } = makeEngine()
  setSettings(
    normalizeSettings({
      channels: [{ id: 'system', type: 'system', enabled: true }],
      events: { turnComplete: false, turnError: false, approvalNeeded: false },
    }),
  )
  const s = session()
  engine.handleSessionEvent(s, { type: 'turn/start', time: 1, data: { turn: 1 } })
  engine.handleSessionEvent(s, { type: 'turn/end', time: 2, data: { turn: 1, reason: { kind: 'completed' } } })
  await settle()
  assert.equal(sent.length, 0)

  setSettings(
    normalizeSettings({
      channels: [{ id: 'system', type: 'system', enabled: true }],
      events: { turnComplete: true, turnError: true, approvalNeeded: false },
    }),
  )
  engine.handleSessionEvent(s, { type: 'turn/start', time: 3, data: { turn: 2 } })
  engine.handleSessionEvent(s, { type: 'turn/end', time: 4, data: { turn: 2, reason: { kind: 'aborted' } } })
  await settle()
  assert.equal(sent.length, 0)
})

test('failed turns notify with the error message', async () => {
  const { engine, sent, setSettings } = makeEngine()
  setSettings(
    normalizeSettings({
      channels: [{ id: 'system', type: 'system', enabled: true }],
      events: { turnComplete: true, turnError: true, approvalNeeded: false },
    }),
  )
  const s = session()
  engine.handleSessionEvent(s, { type: 'turn/start', time: 1, data: { turn: 1 } })
  engine.handleSessionEvent(s, {
    type: 'turn/end',
    time: 2,
    data: { turn: 1, reason: { kind: 'error', error: { message: 'provider exploded', code: 'X' } } },
  })
  await settle()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].notification.kind, 'turnError')
  assert.equal(sent[0].notification.body, 'Turn failed: provider exploded')
})

test('subagent sessions are ignored', async () => {
  const { engine, sent } = makeEngine()
  const child = session('child', { cwd: '/tmp/project', origin: 'subagent', delegationDepth: 1 })
  engine.handleSessionEvent(child, { type: 'turn/start', time: 1, data: { turn: 1 } })
  engine.handleSessionEvent(child, { type: 'turn/end', time: 2, data: { turn: 1, reason: { kind: 'completed' } } })
  await settle()
  assert.equal(sent.length, 0)
})

test('cold cache recovers assistant text from the session log', async () => {
  const { engine, sent } = makeEngine()
  const s = {
    id: 'resumed',
    header: { cwd: '/tmp/project' },
    async readEvents() {
      return [
        { type: 'assistant/message', data: { turn: 7, message: { content: [{ type: 'text', text: 'Recovered.' }] } } },
      ]
    },
  }
  engine.handleSessionEvent(s, { type: 'turn/end', time: 2, data: { turn: 7, reason: { kind: 'completed' } } })
  await settle()
  await settle()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].notification.body, 'Recovered.')
})

test('max-tokens completion and pending approval notify', async () => {
  const { engine, sent, setSettings } = makeEngine()
  setSettings(
    normalizeSettings({
      channels: [{ id: 'system', type: 'system', enabled: true }],
      events: { turnComplete: true, turnError: false, approvalNeeded: true },
    }),
  )
  const s = session()
  engine.handleSessionEvent(s, { type: 'turn/start', time: 1, data: { turn: 1 } })
  engine.handleSessionEvent(s, { type: 'turn/end', time: 2, data: { turn: 1, reason: { kind: 'max-tokens' } } })
  await settle()
  assert.equal(sent[0].notification.kind, 'turnComplete')
  assert.equal(sent[0].notification.body, 'Turn stopped at the output token limit.')

  engine.handleSessionEvent(s, {
    type: 'approval/asked',
    data: { id: 'a1', toolName: 'Bash', reason: 'install packages' },
  })
  await settle()
  assert.equal(sent[1].notification.kind, 'approvalNeeded')
  assert.equal(sent[1].notification.body, 'Approval requested: Bash — install packages')
})

test('testChannel sends only to the supplied channel and records it', async () => {
  const { engine, sent } = makeEngine()
  const results = await engine.testChannel({
    id: 'draft-hook',
    type: 'webhook',
    name: '',
    enabled: false,
    url: 'https://example.test/draft',
    headers: {},
  })
  assert.equal(results.length, 1)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].notification.kind, 'test')
  assert.deepEqual(sent[0].channels.map((channel) => channel.id), ['draft-hook'])
  const recent = engine.recent()
  assert.equal(recent[0].kind, 'test')
})
