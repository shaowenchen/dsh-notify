import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'

const require = createRequire(import.meta.url)
const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
  url: 'http://127.0.0.1:3080/',
  pretendToBeVisual: true,
})
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.HTMLElement = dom.window.HTMLElement
globalThis.Node = dom.window.Node
globalThis.Event = dom.window.Event
globalThis.MouseEvent = dom.window.MouseEvent
globalThis.KeyboardEvent = dom.window.KeyboardEvent
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const React = require('react')
const ReactDOMClient = require('react-dom/client')
const act = React.act

const clientSource = readFileSync(fileURLToPath(new URL('../lib/client.js', import.meta.url)), 'utf8')
let registration = null
dom.window.__ModuleLoader__ = {
  load(value) {
    registration = value
  },
}
new Function('window', clientSource)(dom.window)
assert.ok(registration, 'the client bundle registers a module factory')
const plugin = registration.factory((specifier) => {
  if (specifier === 'react') return React
  return require(specifier)
})

function makeHost() {
  const registrations = []
  const locales = new Map()
  const disposers = []
  const ctx = {
    get() {
      return undefined
    },
    effect(callback) {
      const dispose = callback()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    locale: {
      register(namespace, dictionaries) {
        locales.set(namespace, dictionaries)
        return () => {}
      },
      bind(namespace) {
        return (key, params) => {
          let text = locales.get(namespace)?.zh?.[key] ?? key
          for (const [name, value] of Object.entries(params ?? {})) text = text.replaceAll(`{${name}}`, String(value))
          return text
        }
      },
    },
    slots: {
      inject(_name, callback) {
        return callback()
      },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      },
    },
  }
  return {
    ctx,
    registrations,
    locales,
    dispose() {
      while (disposers.length > 0) disposers.pop()()
    },
  }
}

function click(element) {
  element.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}

function button(scope, text) {
  return [...scope.querySelectorAll('button')].find((element) => element.textContent.trim() === text)
}

function tab(scope, text) {
  return [...scope.querySelectorAll('.dsn-tab')].find((element) => element.textContent.trim() === text)
}

function switches(scope) {
  return [...scope.querySelectorAll('[role="switch"]')]
}

function baseConfig() {
  return {
    channels: [
      { id: 'system', type: 'system', name: '', enabled: true, url: '', headers: {} },
      { id: 'hook', type: 'webhook', name: 'Hook', enabled: false, url: 'https://example.test/hook', headers: {} },
      {
        id: 'hermes-1',
        type: 'hermes',
        name: '',
        enabled: false,
        url: '',
        headers: {},
        target: 'weixin',
        command: '',
        prefix: '[dsh-notify]',
      },
      {
        id: 'command-1',
        type: 'command',
        name: '',
        enabled: false,
        url: '',
        headers: {},
        commandLine: '',
        timeoutMs: 15000,
      },
    ],
    events: { turnComplete: true, turnError: false, approvalNeeded: false },
    bodyMaxChars: 300,
  }
}

test('panel loads, switches tabs, edits, saves, and tests channels', async (t) => {
  const originalFetch = globalThis.fetch
  const calls = []
  let savedConfig = baseConfig()
  const system = { available: true, platform: 'linux', command: '/usr/bin/notify-send' }
  const hermes = {
    '': { available: true, command: '/usr/bin/hermes' },
    'hermes-1': { available: true, command: '/usr/bin/hermes' },
  }

  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url, init })
    const method = init.method ?? 'GET'
    if (method === 'GET') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          config: savedConfig,
          system,
          hermes,
          recent: [],
          plugin: { name: 'dsh-notify', version: '0.1.0' },
        }),
      }
    }
    const body = JSON.parse(init.body)
    if (body.op === 'save') {
      savedConfig = {
        channels: body.channels.map((channel) => ({ ...channel, headers: channel.headers ?? {} })),
        events: body.events,
        bodyMaxChars: 300,
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, config: savedConfig, system, hermes, recent: [] }),
      }
    }
    if (body.op === 'test') {
      const result = { channelId: body.channel.id, channelType: body.channel.type, ok: true, status: 200 }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          result,
          config: savedConfig,
          system,
          hermes,
          recent: [
            {
              id: 1,
              at: 1700000000000,
              kind: 'test',
              title: 'DeepSeek Harness',
              sessionId: '',
              channelId: body.channel.id,
              channelType: body.channel.type,
              ok: true,
            },
          ],
        }),
      }
    }
    throw new Error(`unexpected POST: ${init.body}`)
  }
  t.after(() => {
    globalThis.fetch = originalFetch
  })

  const host = makeHost()
  plugin.apply(host.ctx)
  const sidebar = host.registrations.find((entry) => entry.options.name === 'sidebar.panellist')
  const main = host.registrations.find((entry) => entry.options.name === 'main')
  assert.ok(sidebar, 'sidebar entry is registered')
  assert.equal(sidebar.options.id, 'notify')
  assert.equal(sidebar.options.label(), '通知')
  assert.ok(main, 'main panel is registered')
  assert.equal(main.options.key, 'notify')
  assert.ok(host.locales.get('dshNotify').zh['panel.title'])
  assert.ok(host.locales.get('dshNotify').en['panel.title'])

  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = ReactDOMClient.createRoot(container)
  await act(async () => {
    root.render(React.createElement(main.component, {}))
  })
  await flush()
  t.after(async () => {
    await act(async () => root.unmount())
    host.dispose()
    dom.window.document.body.innerHTML = ''
  })

  const text = () => container.textContent
  assert.match(text(), /通知/)
  assert.match(text(), /通知渠道/)
  assert.match(text(), /系统通知/)
  assert.match(text(), /已找到 · \/usr\/bin\/notify-send/)
  assert.match(text(), /系统可能屏蔽桌面通知/)
  assert.match(text(), /Webhook/)
  assert.match(text(), /本地 Hermes 微信/)
  assert.match(text(), /已找到 · \/usr\/bin\/hermes/)
  assert.match(text(), /本地命令/)
  assert.ok(button(container, '添加渠道'))
  assert.equal(container.querySelector('[data-add-type="webhook"]'), null)
  assert.match(text(), /首行标识/)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, '/api/dsh.notify')

  // Copy the default has no unsaved state: saving is disabled until an edit.
  assert.equal(button(container, '保存设置').disabled, true)

  // Events tab: turn completion is on, the optional events are off.
  await act(async () => click(tab(container, '通知事件')))
  assert.match(text(), /每轮对话完成/)
  assert.match(text(), /对话出错/)
  assert.match(text(), /等待确认/)
  const eventSwitches = switches(container)
  assert.deepEqual(eventSwitches.map((element) => element.getAttribute('aria-checked')), ['true', 'false', 'false'])
  assert.equal(eventSwitches[0].getAttribute('aria-label'), '启用 · 每轮对话完成')

  // Toggle turn completion off, then back on, and confirm dirty tracking.
  await act(async () => click(eventSwitches[0]))
  assert.equal(switches(container)[0].getAttribute('aria-checked'), 'false')
  assert.match(text(), /有未保存的更改/)
  assert.equal(button(container, '保存设置').disabled, false)
  await act(async () => click(switches(container)[0]))
  assert.equal(switches(container)[0].getAttribute('aria-checked'), 'true')

  // Channels tab: edit the webhook URL and save.
  await act(async () => click(tab(container, '通知渠道')))
  const urlInput = container.querySelector('input[type="url"]')
  assert.ok(urlInput, 'webhook URL input exists')
  const formatSelect = container.querySelector('select[data-field="format"]')
  assert.ok(formatSelect, 'webhook format select exists')
  assert.equal(formatSelect.value, 'auto')
  assert.deepEqual(
    [...formatSelect.options].map((option) => option.value),
    ['auto', 'json', 'markdown', 'text', 'template'],
  )
  const methodSelect = container.querySelector('select[data-field="method"]')
  assert.ok(methodSelect, 'webhook method select exists')
  assert.equal(methodSelect.value, 'POST')
  const commandLineInput = container.querySelector('input[data-field="command-line"]')
  assert.ok(commandLineInput, 'command channel command line input exists')
  const durationInput = container.querySelector('input[type="number"]')
  assert.ok(durationInput, 'system notification duration input exists')
  assert.equal(durationInput.value, '0')
  const prefixInput = [...container.querySelectorAll('input.dsn-input')]
    .find((element) => element.value === '[dsh-notify]')
  assert.ok(prefixInput, 'Hermes first-line tag input exists')
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set
  await act(async () => {
    setter.call(urlInput, 'https://example.test/updated')
    urlInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  await act(async () => {
    setter.call(durationInput, '8000')
    durationInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  await act(async () => {
    setter.call(prefixInput, '[ops]')
    prefixInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  await act(async () => {
    setter.call(commandLineInput, '/path/to/hook.sh')
    commandLineInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  const selectSetter = Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value').set
  await act(async () => {
    selectSetter.call(formatSelect, 'markdown')
    formatSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  })
  assert.equal(urlInput.value, 'https://example.test/updated')
  assert.equal(formatSelect.value, 'markdown')
  assert.equal(durationInput.value, '8000')
  await act(async () => {
    selectSetter.call(methodSelect, 'PUT')
    methodSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  })
  await act(async () => {
    selectSetter.call(formatSelect, 'template')
    formatSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  })
  assert.equal(methodSelect.value, 'PUT')
  assert.equal(formatSelect.value, 'template')
  const templateInput = container.querySelector('textarea[data-field="template"]')
  assert.ok(templateInput, 'webhook template field appears for the template format')
  const textareaSetter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set
  await act(async () => {
    textareaSetter.call(templateInput, '{"text":"{{text}}"}')
    templateInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  assert.equal(templateInput.value, '{"text":"{{text}}"}')

  await act(async () => click(button(container, '保存设置')))
  await flush()
  const saveCall = calls.find((entry) => entry.init.method === 'POST' && JSON.parse(entry.init.body).op === 'save')
  assert.ok(saveCall, 'save POST was sent')
  const saveBody = JSON.parse(saveCall.init.body)
  assert.equal(saveBody.channels[1].url, 'https://example.test/updated')
  assert.equal(saveBody.channels[1].format, 'template')
  assert.equal(saveBody.channels[1].method, 'PUT')
  assert.equal(saveBody.channels[1].bodyTemplate, '{"text":"{{text}}"}')
  assert.equal(saveBody.channels[0].durationMs, 8000)
  assert.equal(saveBody.channels[2].prefix, '[ops]')
  assert.equal(saveBody.channels[3].commandLine, '/path/to/hook.sh')
  assert.deepEqual(saveBody.events, { turnComplete: true, turnError: false, approvalNeeded: false })
  assert.equal(savedConfig.channels[1].url, 'https://example.test/updated')
  assert.match(text(), /已保存/)

  // Send a test notification through the system channel (unsaved draft, no save).
  const testButton = button(container, '发送测试')
  assert.ok(testButton)
  await act(async () => click(testButton))
  await flush()
  const testCall = calls.find((entry) => entry.init.method === 'POST' && JSON.parse(entry.init.body).op === 'test')
  assert.ok(testCall, 'test POST was sent')
  assert.equal(JSON.parse(testCall.init.body).channel.type, 'system')
  assert.match(text(), /已发送/)
  assert.match(text(), /若系统没有弹出通知/)
  assert.match(text(), /最近通知/)

  // Adding a channel starts with a type chooser, not a flat row of add buttons.
  const addButton = button(container, '添加渠道')
  await act(async () => click(addButton))
  assert.equal(addButton.getAttribute('aria-expanded'), 'true')
  assert.ok(container.querySelector('[data-add-type="webhook"]'))
  assert.ok(container.querySelector('[data-add-type="hermes"]'))
  assert.ok(container.querySelector('[data-add-type="command"]'))
  const urlInputsBefore = container.querySelectorAll('input[type="url"]').length
  await act(async () => click(container.querySelector('[data-add-type="webhook"]')))
  assert.equal(container.querySelector('[data-add-type="webhook"]'), null)
  assert.equal(container.querySelectorAll('input[type="url"]').length, urlInputsBefore + 1)
})

test('panel shows unavailable system notifications and reports load failures', async (t) => {
  const originalFetch = globalThis.fetch
  let mode = 'error'
  globalThis.fetch = async () => {
    if (mode === 'error') return { ok: false, status: 500, json: async () => ({ ok: false, error: 'host offline' }) }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        config: baseConfig(),
        system: {
          available: false,
          platform: 'linux',
          code: 'missing-notify-send',
          reason: 'notify-send is not installed or is not on PATH',
        },
        recent: [],
      }),
    }
  }
  t.after(() => {
    globalThis.fetch = originalFetch
  })

  const host = makeHost()
  plugin.apply(host.ctx)
  const main = host.registrations.find((entry) => entry.options.name === 'main')
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = ReactDOMClient.createRoot(container)
  await act(async () => {
    root.render(React.createElement(main.component, {}))
  })
  await flush()
  t.after(async () => {
    await act(async () => root.unmount())
    host.dispose()
    dom.window.document.body.innerHTML = ''
  })

  assert.match(container.textContent, /加载失败：host offline/)
  mode = 'ok'
  await act(async () => click(button(container, '重试')))
  await flush()
  assert.match(container.textContent, /未找到 notify-send，无法发送桌面通知/)
  assert.doesNotMatch(container.textContent, /没有已启用的渠道/)
  assert.match(container.textContent, /已启用的渠道当前不可用，通知不会发送/)
})
