import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_EVENTS,
  buildNotification,
  buildWebhookBody,
  channelToDraft,
  compactWhitespace,
  configToDraft,
  draftToChannel,
  draftToConfig,
  extractAssistantText,
  formatHeadersText,
  isNotifiableSession,
  normalizeChannel,
  normalizeEvents,
  normalizeSettings,
  parseHeadersText,
  renderWebhookTemplate,
  resolveWebhookFormat,
  truncateText,
  validateSettings,
  webhookPayload,
  webhookTextContent,
} from '../lib/core.js'

test('normalizeSettings fills defaults and guarantees a system channel', () => {
  const settings = normalizeSettings({})
  assert.deepEqual(settings.events, { ...DEFAULT_EVENTS })
  assert.equal(settings.bodyMaxChars, 300)
  assert.equal(settings.channels.length, 4)
  assert.equal(settings.channels[0].type, 'system')
  assert.equal(settings.channels[0].enabled, true)
  assert.equal(settings.channels[1].type, 'webhook')
  assert.equal(settings.channels[1].method, 'POST')
  assert.equal(settings.channels[2].type, 'hermes')
  assert.equal(settings.channels[2].enabled, false)
  assert.equal(settings.channels[2].target, 'weixin')
  assert.equal(settings.channels[3].type, 'command')
  assert.equal(settings.channels[3].enabled, false)

  const noSystem = normalizeSettings({ channels: [{ id: 'hook', type: 'webhook', url: 'https://x.test' }] })
  assert.equal(noSystem.channels[0].type, 'system')
  assert.equal(noSystem.channels[0].enabled, false)
  assert.equal(noSystem.channels[1].id, 'hook')
  assert.equal(noSystem.channels[2].type, 'hermes')
  assert.equal(noSystem.channels[3].type, 'command')

  assert.deepEqual(normalizeEvents({ turnComplete: false }), {
    turnComplete: false,
    turnError: true,
    approvalNeeded: true,
  })
  assert.equal(normalizeSettings({ bodyMaxChars: 1 }).bodyMaxChars, 40)
  assert.equal(normalizeSettings({ bodyMaxChars: 999999 }).bodyMaxChars, 2000)
})

test('normalizeChannel trims fields and keeps header strings', () => {
  const channel = normalizeChannel({
    id: '  hook  ',
    type: 'webhook',
    name: '  My hook  ',
    enabled: false,
    url: '  https://example.test/hook  ',
    headers: { Authorization: 'Bearer x', ' X-Test ': 1, '': 'ignored' },
    durationMs: 5000,
  })
  assert.equal(channel.id, 'hook')
  assert.equal(channel.name, 'My hook')
  assert.equal(channel.enabled, false)
  assert.equal(channel.url, 'https://example.test/hook')
  assert.deepEqual(channel.headers, { Authorization: 'Bearer x', 'X-Test': '1' })
  assert.equal(channel.durationMs, 5000)
  assert.equal(normalizeChannel({ id: 'sys', type: 'system', durationMs: 999999 }).durationMs, 600000)
  assert.equal(normalizeChannel({ id: 'sys', type: 'system', durationMs: -5 }).durationMs, 0)
})

test('normalizeChannel keeps hermes target and command fields', () => {
  const hermes = normalizeChannel({
    id: 'hermes-test',
    type: 'hermes',
    target: '  platform:target  ',
    command: '  /usr/local/bin/hermes  ',
    enabled: true,
  })
  assert.equal(hermes.type, 'hermes')
  assert.equal(hermes.target, 'platform:target')
  assert.equal(hermes.command, '/usr/local/bin/hermes')
  assert.equal(hermes.prefix, '[dsh-notify]')
  assert.equal(normalizeChannel({ type: 'hermes', prefix: '  [ops]  ' }).prefix, '[ops]')
  assert.equal(normalizeChannel({ type: 'hermes', prefix: '' }).prefix, '')
  assert.equal(normalizeChannel({ type: 'hermes', prefix: '[a]\n[b]' }).prefix, '[a] [b]')
  assert.equal(normalizeChannel({ type: 'hermes' }).target, 'weixin')

  const draft = channelToDraft(hermes)
  assert.equal(draft.target, 'platform:target')
  assert.equal(draft.command, '/usr/local/bin/hermes')
  assert.equal(draft.prefix, '[dsh-notify]')
  const roundTrip = draftToChannel(draft)
  assert.equal(roundTrip.type, 'hermes')
  assert.equal(roundTrip.target, 'platform:target')
  assert.equal(roundTrip.command, '/usr/local/bin/hermes')
  assert.equal(roundTrip.prefix, '[dsh-notify]')
})

test('webhook method and custom template helpers normalize and render', () => {
  const channel = normalizeChannel({
    id: 'hook',
    type: 'webhook',
    method: 'put',
    format: 'template',
    bodyTemplate: '{"text":"{{text}}"}',
  })
  assert.equal(channel.method, 'PUT')
  assert.equal(channel.format, 'template')
  assert.equal(channel.bodyTemplate, '{"text":"{{text}}"}')
  assert.equal(normalizeChannel({ id: 'hook', type: 'webhook', method: 'DELETE' }).method, 'POST')

  const notification = buildNotification({
    kind: 'turnComplete',
    sessionTitle: 'Deploy',
    assistantText: 'Finished.',
    at: 1700000000000,
  })
  assert.equal(
    renderWebhookTemplate('{"text":"{{text}}","title":"{{title}}","event":"{{event}}"}', notification),
    '{"text":"Deploy\\nFinished.","title":"Deploy","event":"turnComplete"}',
  )
  assert.equal(renderWebhookTemplate('{{title_raw}} / {{body_raw}}', notification), 'Deploy / Finished.')
  assert.equal(renderWebhookTemplate('{"turn":{{turn}},"time":{{time}}}', notification), '{"turn":null,"time":1700000000000}')
  const expanded = JSON.parse(renderWebhookTemplate('{{payload}}', notification))
  assert.equal(expanded.title, 'Deploy')
  assert.equal(expanded.event, 'turnComplete')
})

test('command channels normalize command line, timeout, and draft fields', () => {
  const command = normalizeChannel({
    id: 'cmd',
    type: 'command',
    name: '  Script  ',
    commandLine: '  /path/to/notify.sh  ',
    timeoutMs: 999999,
    enabled: true,
  })
  assert.equal(command.type, 'command')
  assert.equal(command.name, 'Script')
  assert.equal(command.commandLine, '/path/to/notify.sh')
  assert.equal(command.timeoutMs, 120000)
  assert.equal(normalizeChannel({ type: 'command', timeoutMs: 10 }).timeoutMs, 1000)

  const draft = channelToDraft(command)
  assert.equal(draft.commandLine, '/path/to/notify.sh')
  assert.equal(draft.timeoutMs, 120000)
  const roundTrip = draftToChannel(draft)
  assert.equal(roundTrip.type, 'command')
  assert.equal(roundTrip.commandLine, '/path/to/notify.sh')
  assert.equal(roundTrip.timeoutMs, 120000)
})

test('validateSettings rejects enabled webhooks without URLs and bad protocols', () => {
  const base = normalizeSettings({ channels: [{ id: 'system', type: 'system', enabled: false }] })
  assert.deepEqual(validateSettings(base), [])

  const missing = normalizeSettings({
    channels: [
      { id: 'system', type: 'system', enabled: false },
      { id: 'hook', type: 'webhook', enabled: true, url: '' },
    ],
  })
  assert.match(validateSettings(missing).join('\n'), /has no URL/)

  const disabledMissing = normalizeSettings({
    channels: [
      { id: 'system', type: 'system', enabled: false },
      { id: 'hook', type: 'webhook', enabled: false, url: '' },
    ],
  })
  assert.deepEqual(validateSettings(disabledMissing), [])

  const bad = normalizeSettings({ channels: [{ id: 'hook', type: 'webhook', enabled: true, url: 'ftp://example.test' }] })
  assert.match(validateSettings(bad).join('\n'), /http:\/\/ or https:\/\//)

  const duplicate = normalizeSettings({
    channels: [
      { id: 'system', type: 'system', enabled: false },
      { id: 'dup', type: 'webhook', enabled: false },
      { id: 'dup', type: 'webhook', enabled: false },
    ],
  })
  assert.match(validateSettings(duplicate).join('\n'), /Duplicate channel id/)

  const twoSystems = normalizeSettings({
    channels: [
      { id: 'system', type: 'system', enabled: false },
      { id: 'system-2', type: 'system', enabled: false },
    ],
  })
  assert.match(validateSettings(twoSystems).join('\n'), /Only one system/)

  const emptyTemplate = normalizeSettings({
    channels: [
      { id: 'system', type: 'system', enabled: false },
      { id: 'hook', type: 'webhook', enabled: true, url: 'https://example.test/hook', format: 'template' },
    ],
  })
  assert.match(validateSettings(emptyTemplate).join('\n'), /body template/)

  const emptyCommand = normalizeSettings({
    channels: [
      { id: 'system', type: 'system', enabled: false },
      { id: 'cmd', type: 'command', enabled: true, commandLine: '' },
    ],
  })
  assert.match(validateSettings(emptyCommand).join('\n'), /no command line/)
})

test('extractAssistantText reads only visible text blocks', () => {
  assert.equal(extractAssistantText(undefined), '')
  assert.equal(
    extractAssistantText({
      content: [
        { type: 'reasoning', text: 'hidden' },
        { type: 'text', text: 'Hello' },
        { type: 'tool-call', name: 'x' },
        { type: 'text', text: 'world' },
      ],
    }),
    'Hello\nworld',
  )
})

test('truncateText and compactWhitespace bound notification text', () => {
  assert.equal(truncateText('abcdefghij', 5), 'abcd…')
  assert.equal(truncateText('short', 10), 'short')
  assert.equal(compactWhitespace('  one\n\n two\tthree  '), 'one two three')
})

test('buildNotification shapes turn, error, approval, and test notifications', () => {
  const turn = buildNotification({
    kind: 'turnComplete',
    sessionId: 's1',
    sessionTitle: 'Fix the build',
    workspace: '/tmp/project',
    assistantText: '  Done.\n\n Tests pass.  ',
    turn: 3,
    reasonKind: 'completed',
    durationMs: 1500,
    at: 1700000000000,
  })
  assert.equal(turn.title, 'Fix the build')
  assert.equal(turn.body, 'Done. Tests pass.')
  assert.equal(turn.durationMs, 1500)

  const untitled = buildNotification({
    kind: 'turnComplete',
    workspace: '/home/user/Code/thing/',
    assistantText: '',
    at: 1,
  })
  assert.equal(untitled.title, 'thing')
  assert.equal(untitled.body, 'Turn completed.')

  const capped = buildNotification({
    kind: 'turnComplete',
    sessionTitle: 'x'.repeat(200),
    assistantText: 'y'.repeat(1000),
    bodyMaxChars: 40,
    at: 1,
  })
  assert.equal(capped.title.length, 120)
  assert.ok(capped.body.length <= 40)
  assert.ok(capped.body.endsWith('…'))

  const failed = buildNotification({
    kind: 'turnError',
    sessionTitle: 'Broken',
    error: { message: 'provider failed', code: 'PROVIDER' },
    at: 1,
  })
  assert.equal(failed.body, 'Turn failed: provider failed')

  const approval = buildNotification({
    kind: 'approvalNeeded',
    sessionTitle: 'Deploy',
    toolName: 'Bash',
    approvalReason: 'package install',
    at: 1,
  })
  assert.equal(approval.body, 'Approval requested: Bash — package install')

  const testNotification = buildNotification({ kind: 'test', at: 42 })
  assert.equal(testNotification.body, 'This is a test notification from dsh-notify.')
  assert.equal(testNotification.at, 42)
})

test('webhookPayload carries event metadata and omits missing fields', () => {
  const notification = buildNotification({
    kind: 'approvalNeeded',
    sessionId: 's1',
    sessionTitle: 'Deploy',
    workspace: '/tmp/app',
    turn: 2,
    toolName: 'Bash',
    approvalReason: 'run a command',
    at: 1700000000000,
  })
  const payload = webhookPayload(notification)
  assert.equal(payload.source, 'dsh-notify')
  assert.equal(payload.version, 1)
  assert.equal(payload.event, 'approvalNeeded')
  assert.equal(payload.title, 'Deploy')
  assert.equal(payload.message, payload.body)
  assert.equal(payload.toolName, 'Bash')
  assert.equal(payload.approvalReason, 'run a command')
  assert.equal(payload.timeISO, new Date(1700000000000).toISOString())
  assert.equal('reason' in payload, false)
  assert.equal('durationMs' in payload, false)
})

test('isNotifiableSession excludes subagents', () => {
  assert.equal(isNotifiableSession({ header: {} }), true)
  assert.equal(isNotifiableSession({ header: { origin: 'subagent' } }), false)
  assert.equal(isNotifiableSession({ header: { delegationDepth: 1 } }), false)
  assert.equal(isNotifiableSession({ header: { origin: 'side', delegationDepth: 0 } }), true)
})

test('header text helpers and draft config helpers round-trip', () => {
  const text = formatHeadersText({ Authorization: 'Bearer x', 'X-Test': '1' })
  assert.deepEqual(parseHeadersText(text), { Authorization: 'Bearer x', 'X-Test': '1' })
  assert.deepEqual(parseHeadersText('invalid line\n: noname\nA: b'), { A: 'b' })

  const draft = configToDraft({
    channels: [
      { id: 'system', type: 'system', enabled: true },
      { id: 'hook', type: 'webhook', name: 'Hook', enabled: true, url: 'https://example.test', headers: { A: 'b' } },
    ],
    events: { turnComplete: true, turnError: true, approvalNeeded: false },
  })
  assert.equal(draft.channels[1].headersText, 'A: b')
  const roundTrip = draftToConfig(draft)
  assert.deepEqual(roundTrip.channels[1].headers, { A: 'b' })
  assert.equal(roundTrip.channels[1].url, 'https://example.test')
  assert.deepEqual(roundTrip.events, { turnComplete: true, turnError: true, approvalNeeded: false })
})

test('webhook format selection uses only explicit payload shapes', () => {
  assert.equal(resolveWebhookFormat({ format: 'auto' }), 'auto')
  assert.equal(resolveWebhookFormat({ format: 'json' }), 'json')
  assert.equal(resolveWebhookFormat({ format: 'markdown' }), 'markdown')
  assert.equal(resolveWebhookFormat({ format: 'text' }), 'text')
  assert.equal(resolveWebhookFormat({ format: 'unknown' }), 'auto')
  assert.equal(resolveWebhookFormat({ url: 'https://example.test/hook' }), 'auto')
})

test('buildWebhookBody builds neutral payload shapes', () => {
  const notification = buildNotification({
    kind: 'turnComplete',
    sessionTitle: 'Deploy',
    assistantText: 'Finished.',
    at: 1,
  })
  assert.equal(webhookTextContent(notification), 'Deploy\nFinished.')
  assert.deepEqual(buildWebhookBody(notification, 'markdown'), {
    msgtype: 'markdown',
    markdown: { title: 'Deploy', text: 'Finished.' },
  })
  assert.deepEqual(buildWebhookBody(notification, 'text'), {
    msgtype: 'text',
    text: { content: 'Deploy\nFinished.' },
  })
  assert.equal(buildWebhookBody(notification, 'json').event, 'turnComplete')
  assert.equal(buildWebhookBody(notification, 'json').title, 'Deploy')
})
