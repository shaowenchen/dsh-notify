import test from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  findExecutable,
  hermesChannelInfo,
  resetWebhookFormatCache,
  resolveHermesCommand,
  sendCommandNotification,
  sendHermesNotification,
  sendSystemNotification,
  sendToChannel,
  sendWebhookNotification,
  systemChannelInfo,
} from '../lib/channels.js'
import { buildNotification } from '../lib/core.js'

const notification = buildNotification({
  kind: 'turnComplete',
  sessionId: 's1',
  sessionTitle: 'Deploy',
  assistantText: 'Finished.',
  at: 1700000000000,
})

test('sendWebhookNotification posts the JSON payload with merged headers', async () => {
  let captured
  const fetch = async (url, init) => {
    captured = { url, init }
    return new Response('ok', { status: 200 })
  }
  const result = await sendWebhookNotification(
    notification,
    {
      id: 'hook',
      type: 'webhook',
      url: 'https://example.test/hook',
      headers: { Authorization: 'Bearer token', 'X-Add': '1' },
    },
    { fetch },
  )
  assert.equal(result.ok, true)
  assert.equal(result.status, 200)
  assert.equal(captured.url, 'https://example.test/hook')
  assert.equal(captured.init.method, 'POST')
  assert.equal(captured.init.headers.Authorization, 'Bearer token')
  assert.equal(captured.init.headers['X-Add'], '1')
  assert.equal(captured.init.headers['content-type'], 'application/json')
  const body = JSON.parse(captured.init.body)
  assert.equal(body.event, 'turnComplete')
  assert.equal(body.title, 'Deploy')
  assert.equal(body.body, 'Finished.')
  assert.ok(captured.init.signal, 'request carries a timeout signal')
})

test('webhook failures are reported without throwing', async () => {
  const bad = await sendWebhookNotification(notification, { url: 'not a url' }, { fetch: async () => new Response('') })
  assert.equal(bad.ok, false)
  assert.match(bad.error, /invalid/)

  const empty = await sendWebhookNotification(notification, { url: '' })
  assert.equal(empty.ok, false)
  assert.match(empty.error, /empty/)

  const nonOk = await sendWebhookNotification(
    notification,
    { url: 'https://example.test/hook' },
    { fetch: async () => new Response('nope', { status: 500 }) },
  )
  assert.equal(nonOk.ok, false)
  assert.equal(nonOk.status, 500)
  assert.match(nonOk.error, /HTTP 500/)

  const thrown = await sendWebhookNotification(
    notification,
    { url: 'https://example.test/hook' },
    { fetch: async () => { throw new Error('connection refused') } },
  )
  assert.equal(thrown.ok, false)
  assert.match(thrown.error, /connection refused/)
})

test('systemChannelInfo reports unsupported platforms and missing executables', () => {
  const unsupported = systemChannelInfo({ PATH: '' }, 'win32')
  assert.equal(unsupported.available, false)
  assert.match(unsupported.reason, /not supported/)
  const missing = systemChannelInfo({ PATH: '' }, 'linux')
  assert.equal(missing.available, false)
  assert.match(missing.reason, /notify-send/)
  const missingMac = systemChannelInfo({ PATH: '' }, 'darwin')
  assert.equal(missingMac.available, false)
  assert.match(missingMac.reason, /osascript/)
})

test('system notification detects the binary, invokes it, and reports failures', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-notify-bin-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const binary = join(directory, 'notify-send')
  await writeFile(binary, '#!/bin/sh\nexit 0\n')
  await chmod(binary, 0o755)
  const env = { PATH: directory }
  assert.equal(findExecutable('notify-send', env), binary)
  assert.equal(systemChannelInfo(env, 'linux').available, true)

  const calls = []
  const ok = await sendSystemNotification(notification, {
    platform: 'linux',
    env,
    run: async (command, args, options) => {
      calls.push({ command, args, options })
      return { stdout: '', stderr: '' }
    },
  })
  assert.equal(ok.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].command, binary)
  assert.deepEqual(calls[0].args.slice(-3), ['--', 'Deploy', 'Finished.'])
  assert.equal(calls[0].args.includes('-a'), true)

  const failed = await sendSystemNotification(notification, {
    platform: 'linux',
    env,
    run: async () => { throw new Error('no display') },
  })
  assert.equal(failed.ok, false)
  assert.match(failed.error, /no display/)

  const unavailable = await sendSystemNotification(notification, { platform: 'linux', env: { PATH: '' } })
  assert.equal(unavailable.ok, false)
  assert.match(unavailable.error, /notify-send/)
})

test('macOS system notifications use osascript with escaped strings', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-notify-mac-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const binary = join(directory, 'osascript')
  await writeFile(binary, '#!/bin/sh\nexit 0\n')
  await chmod(binary, 0o755)
  const calls = []
  const result = await sendSystemNotification(
    buildNotification({ kind: 'turnComplete', sessionTitle: 'Say "hi"', assistantText: 'line1\nline2', at: 1 }),
    {
      platform: 'darwin',
      env: { PATH: directory },
      run: async (command, args) => {
        calls.push({ command, args })
        return { stdout: '', stderr: '' }
      },
    },
  )
  assert.equal(result.ok, true)
  assert.equal(calls[0].command, binary)
  assert.equal(calls[0].args[0], '-e')
  assert.match(calls[0].args[1], /^display notification "line1 line2" with title "Say \\"hi\\""$/)
})

test('system notification duration is passed as notify-send -t only when positive', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-notify-duration-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const binary = join(directory, 'notify-send')
  await writeFile(binary, '#!/bin/sh\nexit 0\n')
  await chmod(binary, 0o755)
  const env = { PATH: directory }

  const calls = []
  const run = async (command, args) => {
    calls.push({ command, args })
    return { stdout: '', stderr: '' }
  }
  await sendSystemNotification(notification, { platform: 'linux', env, run, durationMs: 8000 })
  assert.equal(calls[0].args.includes('-t'), true)
  assert.equal(calls[0].args[calls[0].args.indexOf('-t') + 1], '8000')
  assert.deepEqual(calls[0].args.slice(-3), ['--', 'Deploy', 'Finished.'])

  await sendSystemNotification(notification, { platform: 'linux', env, run, durationMs: 0 })
  assert.equal(calls[1].args.includes('-t'), false)
})

test('sendToChannel routes by type and keeps channel identity', async () => {
  const system = await sendToChannel(notification, { id: 'sys', type: 'system' }, { platform: 'linux', env: { PATH: '' } })
  assert.equal(system.channelId, 'sys')
  assert.equal(system.channelType, 'system')
  assert.equal(system.ok, false)

  const webhook = await sendToChannel(
    notification,
    { id: 'hook', type: 'webhook', url: 'https://example.test/hook', headers: {} },
    { fetch: async () => new Response('', { status: 200 }) },
  )
  assert.equal(webhook.channelId, 'hook')
  assert.equal(webhook.channelType, 'webhook')
  assert.equal(webhook.ok, true)
  assert.equal(webhook.status, 200)
})

test('auto format tries payload shapes in order and accepts the first success', async () => {
  const bodies = []
  const result = await sendWebhookNotification(
    notification,
    {
      id: 'hook',
      type: 'webhook',
      url: 'https://example.test/hook',
      headers: {},
      format: 'auto',
    },
    {
      fetch: async (_url, init) => {
        const body = JSON.parse(init.body)
        bodies.push(body)
        if (body.msgtype === 'markdown') return new Response('{"result":"ok"}', { status: 200 })
        return new Response('{"result":"InvalidArgument","msg":"msgtype is error."}', { status: 400 })
      },
    },
  )
  assert.equal(result.ok, true)
  assert.equal(result.format, 'markdown')
  assert.equal(bodies.length, 2)
  assert.equal(bodies[0].event, 'turnComplete')
  assert.deepEqual(bodies[1], { msgtype: 'markdown', markdown: { title: 'Deploy', text: 'Finished.' } })
})

test('explicit markdown sends only the markdown title/text payload', async () => {
  let body
  const result = await sendWebhookNotification(
    notification,
    { id: 'hook', type: 'webhook', url: 'https://example.test/hook', format: 'markdown' },
    {
      fetch: async (_url, init) => {
        body = JSON.parse(init.body)
        return new Response('{"result":"ok"}', { status: 200 })
      },
    },
  )
  assert.equal(result.ok, true)
  assert.deepEqual(body, { msgtype: 'markdown', markdown: { title: 'Deploy', text: 'Finished.' } })
})

test('HTTP 200 error bodies fail text and markdown deliveries', async () => {
  const invalid = await sendWebhookNotification(
    notification,
    { id: 'hook', type: 'webhook', url: 'https://example.test/hook', format: 'markdown' },
    {
      fetch: async () =>
        new Response('{"result":"InvalidArgument","msg":"msgtype is error."}', { status: 200 }),
    },
  )
  assert.equal(invalid.ok, false)
  assert.match(invalid.error, /msgtype is error/)

  const textError = await sendWebhookNotification(
    notification,
    { id: 'hook', type: 'webhook', url: 'https://example.test/hook', format: 'text' },
    {
      fetch: async () => new Response('{"errcode":40013,"errmsg":"invalid corpid"}', { status: 200 }),
    },
  )
  assert.equal(textError.ok, false)
  assert.match(textError.error, /40013/)

  const genericJson = await sendWebhookNotification(
    notification,
    { id: 'hook', type: 'webhook', url: 'https://example.test/hook', format: 'json' },
    {
      fetch: async () => new Response('{"code":200,"msg":"received"}', { status: 200 }),
    },
  )
  assert.equal(genericJson.ok, true, 'generic JSON receivers are judged by HTTP status')
})

test('auto format stops after a network error', async () => {
  let calls = 0
  const result = await sendWebhookNotification(
    notification,
    { id: 'hook', type: 'webhook', url: 'https://example.test/hook', format: 'auto' },
    {
      fetch: async () => {
        calls += 1
        throw new Error('connection refused')
      },
    },
  )
  assert.equal(result.ok, false)
  assert.equal(calls, 1)
  assert.match(result.error, /connection refused/)
})

test('Hermes command resolution checks explicit paths, home candidates, and PATH', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-notify-hermes-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const home = join(root, 'home')
  const localBin = join(home, '.local', 'bin')
  await mkdir(localBin, { recursive: true })
  const hermes = join(localBin, 'hermes')
  await writeFile(hermes, '#!/bin/sh\nexit 0\n')
  await chmod(hermes, 0o755)

  assert.equal(resolveHermesCommand('', { PATH: '' }, home), hermes)
  assert.equal(resolveHermesCommand('~/.local/bin/hermes', { PATH: '' }, home), hermes)
  assert.equal(resolveHermesCommand('hermes', { PATH: localBin }, root), hermes)
  assert.equal(resolveHermesCommand('/does/not/exist/hermes', { PATH: '' }, home), undefined)
  assert.equal(hermesChannelInfo('', { PATH: '' }, home).available, true)
  assert.equal(hermesChannelInfo('/does/not/exist/hermes', { PATH: '' }, home).available, false)
})

test('sendHermesNotification sends one combined message through hermes send', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-notify-hermes-run-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const binary = join(root, 'hermes')
  await writeFile(binary, '#!/bin/sh\nexit 0\n')
  await chmod(binary, 0o755)
  const calls = []
  const run = async (command, args, options) => {
    calls.push({ command, args, options })
    return { stdout: '{"success":true}', stderr: '' }
  }
  const result = await sendHermesNotification(
    notification,
    { id: 'hermes-1', type: 'hermes', target: 'weixin', command: binary },
    { run },
  )
  assert.equal(result.ok, true)
  assert.equal(calls[0].command, binary)
  assert.deepEqual(calls[0].args, [
    'send',
    '--to',
    'weixin',
    '--file',
    '-',
    '--json',
  ])
  assert.equal(calls[0].options.input, '[dsh-notify]\nDeploy\nFinished.')
  assert.ok(calls[0].options.timeout > 0)

  const channel = { id: 'hermes-1', type: 'hermes', target: 'weixin', command: binary }
  const custom = await sendHermesNotification(notification, { ...channel, prefix: '  [ops]  ' }, { run })
  assert.equal(custom.ok, true)
  assert.equal(calls[1].options.input, '[ops]\nDeploy\nFinished.')
  const omitted = await sendHermesNotification(notification, { ...channel, prefix: '' }, { run })
  assert.equal(omitted.ok, true)
  assert.equal(calls[2].options.input, 'Deploy\nFinished.')
  const multiline = await sendHermesNotification(notification, { ...channel, prefix: '[a]\n[b]' }, { run })
  assert.equal(multiline.ok, true)
  assert.equal(calls[3].options.input, '[a] [b]\nDeploy\nFinished.')
})

test('Hermes send failures and JSON error results are reported', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-notify-hermes-fail-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const binary = join(root, 'hermes')
  await writeFile(binary, '#!/bin/sh\nexit 0\n')
  await chmod(binary, 0o755)
  const channel = { id: 'hermes-1', type: 'hermes', target: 'weixin', command: binary }

  const jsonFailure = await sendHermesNotification(notification, channel, {
    run: async () => ({ stdout: '{"success":false,"error":"gateway offline"}', stderr: '' }),
  })
  assert.equal(jsonFailure.ok, false)
  assert.match(jsonFailure.error, /gateway offline/)

  const exitFailure = await sendHermesNotification(notification, channel, {
    run: async () => {
      throw new Error('hermes send exited with 1: gateway offline')
    },
  })
  assert.equal(exitFailure.ok, false)
  assert.match(exitFailure.error, /exited with 1/)

  const jsonExitFailure = await sendHermesNotification(notification, channel, {
    run: async () => ({ code: 1, stdout: '{"error":"session not ready"}', stderr: '' }),
  })
  assert.equal(jsonExitFailure.ok, false)
  assert.match(jsonExitFailure.error, /session not ready/)
  assert.equal(jsonExitFailure.code, 'session-not-ready')

  const missing = await sendHermesNotification(notification, {
    id: 'hermes-1',
    type: 'hermes',
    target: 'weixin',
    command: '/does/not/exist/hermes',
  })
  assert.equal(missing.ok, false)
  assert.match(missing.error, /Hermes|hermes CLI/)
})

test('sendToChannel routes Hermes channels and keeps their identity', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-notify-hermes-route-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const binary = join(root, 'hermes')
  await writeFile(binary, '#!/bin/sh\nexit 0\n')
  await chmod(binary, 0o755)
  const result = await sendToChannel(
    notification,
    { id: 'hermes-1', type: 'hermes', target: 'weixin', command: binary },
    { run: async () => ({ stdout: '{"success":true}', stderr: '' }) },
  )
  assert.equal(result.channelId, 'hermes-1')
  assert.equal(result.channelType, 'hermes')
  assert.equal(result.ok, true)
})

test('webhook template format uses the configured method and rendered body', async () => {
  let captured
  const result = await sendWebhookNotification(
    notification,
    {
      id: 'hook',
      type: 'webhook',
      url: 'https://example.test/template',
      method: 'PUT',
      format: 'template',
      bodyTemplate: '{"text":"{{text}}","event":"{{event}}"}',
      headers: { 'X-Test': '1' },
    },
    {
      fetch: async (url, init) => {
        captured = { url, init }
        return new Response('{}', { status: 200 })
      },
    },
  )
  assert.equal(result.ok, true)
  assert.equal(captured.init.method, 'PUT')
  assert.deepEqual(JSON.parse(captured.init.body), { text: 'Deploy\nFinished.', event: 'turnComplete' })
  assert.equal(captured.init.headers['X-Test'], '1')

  const empty = await sendWebhookNotification(notification, {
    id: 'hook',
    type: 'webhook',
    url: 'https://example.test/template',
    format: 'template',
    bodyTemplate: '',
  })
  assert.equal(empty.ok, false)
  assert.match(empty.error, /body template is empty/)
})

test('auto webhook format remembers the successful shape for a URL', async (t) => {
  resetWebhookFormatCache()
  t.after(resetWebhookFormatCache)
  const bodies = []
  const fetch = async (_url, init) => {
    const body = JSON.parse(init.body)
    bodies.push(body)
    if (body.msgtype === 'markdown') return new Response('{"result":"ok"}', { status: 200 })
    return new Response('{"result":"InvalidArgument","msg":"msgtype is error."}', { status: 400 })
  }
  const channel = { id: 'hook', type: 'webhook', url: 'https://example.test/cache-hook', format: 'auto' }
  const first = await sendWebhookNotification(notification, channel, { fetch })
  assert.equal(first.ok, true)
  assert.equal(first.format, 'markdown')
  assert.equal(bodies.length, 2)
  bodies.length = 0
  const second = await sendWebhookNotification(notification, channel, { fetch })
  assert.equal(second.ok, true)
  assert.equal(second.format, 'markdown')
  assert.equal(bodies.length, 1, 'cached shape is tried first on the next send')
})

test('sendCommandNotification passes payload on stdin and DSH_NOTIFY environment variables', async () => {
  const calls = []
  const run = async (command, args, options) => {
    calls.push({ command, args, options })
    return { code: 0, stdout: '', stderr: '' }
  }
  const result = await sendCommandNotification(
    notification,
    { id: 'cmd', type: 'command', commandLine: '/path/to/notify.sh --flag', timeoutMs: 5000 },
    { run, env: { EXTRA: '1' } },
  )
  assert.equal(result.ok, true)
  assert.equal(calls[0].command, process.platform === 'win32' ? 'cmd.exe' : '/bin/sh')
  assert.deepEqual(
    calls[0].args,
    process.platform === 'win32'
      ? ['/d', '/s', '/c', '/path/to/notify.sh --flag']
      : ['-c', '/path/to/notify.sh --flag'],
  )
  assert.equal(calls[0].options.timeout, 5000)
  assert.equal(calls[0].options.env.EXTRA, '1')
  assert.equal(calls[0].options.env.DSH_NOTIFY_EVENT, 'turnComplete')
  assert.equal(calls[0].options.env.DSH_NOTIFY_TITLE, 'Deploy')
  assert.equal(calls[0].options.env.DSH_NOTIFY_TEXT, 'Deploy\nFinished.')
  const payload = JSON.parse(calls[0].options.input)
  assert.equal(payload.title, 'Deploy')
  assert.equal(payload.text, 'Deploy\nFinished.')

  const failed = await sendCommandNotification(
    notification,
    { id: 'cmd', type: 'command', commandLine: 'false' },
    { run: async () => ({ code: 2, stdout: '', stderr: 'bad command' }) },
  )
  assert.equal(failed.ok, false)
  assert.match(failed.error, /exited with 2/)
  assert.match(failed.error, /bad command/)

  const empty = await sendCommandNotification(notification, { node: true, type: 'command', commandLine: '' })
  assert.equal(empty.ok, false)
  assert.match(empty.error, /empty/)

  const routed = await sendToChannel(
    notification,
    { id: 'cmd', type: 'command', commandLine: '/path/to/notify.sh' },
    { run: async () => ({ code: 0, stdout: '', stderr: '' }) },
  )
  assert.equal(routed.channelType, 'command')
  assert.equal(routed.ok, true)
})

test('command channel really runs through the shell and receives stdin', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-notify-command-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const output = join(root, 'capture.json')
  const script = join(root, 'capture.mjs')
  await writeFile(
    script,
    [
      "import fs from 'node:fs'",
      "fs.writeFileSync(process.env.CAPTURE_FILE, JSON.stringify({",
      "  stdin: fs.readFileSync(0, 'utf8'),",
      "  title: process.env.DSH_NOTIFY_TITLE,",
      "  event: process.env.DSH_NOTIFY_EVENT,",
      "}))",
    ].join('\n'),
  )
  const result = await sendCommandNotification(
    notification,
    { id: 'cmd', type: 'command', commandLine: `${process.execPath} ${script}`, timeoutMs: 5000 },
    { env: { CAPTURE_FILE: output } },
  )
  assert.equal(result.ok, true)
  const captured = JSON.parse(await readFile(output, 'utf8'))
  assert.equal(captured.title, 'Deploy')
  assert.equal(captured.event, 'turnComplete')
  assert.equal(JSON.parse(captured.stdin).body, 'Finished.')
})
