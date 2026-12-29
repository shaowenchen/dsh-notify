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

async function flushAutoSave() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 650))
  })
}

async function editValue(element, value) {
  const prototype =
    element.tagName === 'SELECT'
      ? dom.window.HTMLSelectElement.prototype
      : element.tagName === 'TEXTAREA'
        ? dom.window.HTMLTextAreaElement.prototype
        : dom.window.HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value').set
  await act(async () => {
    setter.call(element, value)
    element.dispatchEvent(new dom.window.Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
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

function installFakeNotification(initialPermission = 'granted') {
  const original = dom.window.Notification
  const notifications = []
  let permission = initialPermission
  class FakeNotification {
    static get permission() {
      return permission
    }

    static requestPermission = async () => {
      permission = 'granted'
      return permission
    }

    constructor(title, options = {}) {
      this.title = title
      this.options = options
      notifications.push({ title, options })
    }

    close() {}
  }
  dom.window.Notification = FakeNotification
  return {
    notifications,
    setPermission(next) {
      permission = next
    },
    restore() {
      if (original === undefined) delete dom.window.Notification
      else dom.window.Notification = original
    },
  }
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

test('panel loads, autosaves fields and switches, and shows browser notifications', async (t) => {
  const originalFetch = globalThis.fetch
  const calls = []
  let savedConfig = baseConfig()
  const hermes = {
    '': { available: true, command: '/usr/bin/hermes' },
    'hermes-1': { available: true, command: '/usr/bin/hermes' },
  }
  let eventsController = null
  const notificationMock = installFakeNotification('default')
  t.after(() => notificationMock.restore())

  globalThis.fetch = async (url, init = {}) => {
    if (url === '/api/dsh.notify/events') {
      const signal = init.signal
      const stream = new ReadableStream({
        start(controller) {
          eventsController = controller
          const abort = () => {
            try {
              controller.close()
            } catch {
              /* already closed */
            }
          }
          if (signal?.aborted) abort()
          else signal?.addEventListener?.('abort', abort, { once: true })
        },
      })
      return { ok: true, status: 200, body: stream }
    }
    calls.push({ url, init })
    const method = init.method ?? 'GET'
    if (method === 'GET') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          config: savedConfig,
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
        json: async () => ({ ok: true, config: savedConfig, hermes, recent: [] }),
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

  const saveCalls = () =>
    calls.filter((entry) => entry.init.method === 'POST' && JSON.parse(entry.init.body).op === 'save')
  const lastSaveBody = () => JSON.parse(saveCalls().at(-1).init.body)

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
  assert.match(text(), /系统通知/)
  assert.match(text(), /尚未授权浏览器通知/)
  assert.match(text(), /浏览器通知需要站点授权/)
  assert.match(text(), /Webhook/)
  assert.match(text(), /本地 Hermes 微信/)
  assert.match(text(), /已找到 · \/usr\/bin\/hermes/)
  assert.match(text(), /本地命令/)
  assert.ok(button(container, '添加渠道'))
  assert.equal(button(container, '保存设置'), undefined, 'global save button is removed')
  assert.equal(container.querySelector('[data-add-type="webhook"]'), null)
  assert.match(text(), /首行标识/)
  assert.equal(container.querySelectorAll('.dsn-field button').length, 0, 'fields have no save buttons')
  assert.equal(container.querySelector('[data-save-field]'), null)
  const disabledSystemTest = button(container, '发送测试')
  assert.ok(disabledSystemTest)
  assert.equal(disabledSystemTest.disabled, true, 'system test waits for notification permission')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, '/api/dsh.notify')

  // Granting permission starts the browser notification stream and enables the system test.
  const enableNotifications = button(container, '开启浏览器通知')
  assert.ok(enableNotifications)
  await act(async () => click(enableNotifications))
  for (let attempt = 0; attempt < 25; attempt += 1) {
    if (eventsController && /浏览器通知已启用/.test(text())) break
    await flush()
  }
  assert.ok(eventsController, 'browser event stream connects after permission is granted')
  assert.match(text(), /浏览器通知已启用/)
  assert.equal(button(container, '开启浏览器通知'), undefined)
  assert.equal(button(container, '发送测试').disabled, false)

  // Notifications pushed by the host appear through the Web Notification API.
  await act(async () => {
    eventsController.enqueue(
      new TextEncoder().encode('data: {"id":1,"title":"Deploy","body":"Finished.","kind":"turnComplete"}\n\n'),
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
  assert.equal(notificationMock.notifications.length, 1)
  assert.equal(notificationMock.notifications[0].title, 'Deploy')
  assert.equal(notificationMock.notifications[0].options.body, 'Finished.')
  assert.equal(notificationMock.notifications[0].options.tag, 'dsh-notify-1')

  // Events tab: turn completion is on, the optional events are off.
  await act(async () => click(tab(container, '通知事件')))
  assert.match(text(), /每轮对话完成/)
  assert.match(text(), /对话出错/)
  assert.match(text(), /等待确认/)
  const eventSwitches = switches(container)
  assert.deepEqual(eventSwitches.map((element) => element.getAttribute('aria-checked')), ['true', 'false', 'false'])
  assert.equal(eventSwitches[0].getAttribute('aria-label'), '启用 · 每轮对话完成')

  // Event switches save themselves, without a dirty state or global save.
  const savesBeforeEvents = saveCalls().length
  await act(async () => click(eventSwitches[0]))
  await flush()
  assert.equal(switches(container)[0].getAttribute('aria-checked'), 'false')
  assert.equal(saveCalls().length, savesBeforeEvents + 1)
  let saveBody = lastSaveBody()
  assert.equal(saveBody.events.turnComplete, false)
  assert.equal(saveBody.events.turnError, false)
  assert.equal(saveBody.events.approvalNeeded, false)
  assert.equal(saveBody.channels[1].url, 'https://example.test/hook')
  assert.equal(savedConfig.events.turnComplete, false)
  assert.doesNotMatch(text(), /有未保存的更改/)
  assert.equal(button(container, '刷新').disabled, false)

  await act(async () => click(switches(container)[0]))
  await flush()
  assert.equal(switches(container)[0].getAttribute('aria-checked'), 'true')
  assert.equal(saveCalls().length, savesBeforeEvents + 2)
  saveBody = lastSaveBody()
  assert.equal(saveBody.events.turnComplete, true)
  assert.equal(savedConfig.events.turnComplete, true)
  assert.doesNotMatch(text(), /有未保存的更改/)

  // Channels tab: fields autosave after a short debounce, with no Save buttons.
  await act(async () => click(tab(container, '通知渠道')))
  const urlInput = container.querySelector('#dsn-field-hook-url')
  assert.ok(urlInput, 'webhook URL input exists')
  const formatSelect = container.querySelector('#dsn-field-hook-format')
  assert.ok(formatSelect, 'webhook format select exists')
  assert.equal(formatSelect.value, 'auto')
  assert.deepEqual(
    [...formatSelect.options].map((option) => option.value),
    ['auto', 'json', 'markdown', 'text', 'template'],
  )
  const methodSelect = container.querySelector('#dsn-field-hook-method')
  assert.ok(methodSelect, 'webhook method select exists')
  assert.equal(methodSelect.value, 'POST')
  const commandLineInput = container.querySelector('#dsn-field-command-1-commandLine')
  assert.ok(commandLineInput, 'command channel command line input exists')
  assert.equal(commandLineInput.value, '')
  const prefixInput = container.querySelector('#dsn-field-hermes-1-prefix')
  assert.ok(prefixInput, 'Hermes first-line tag input exists')
  assert.equal(prefixInput.value, '[dsh-notify]')
  for (const selector of [
    '#dsn-field-hook-name',
    '#dsn-field-hook-url',
    '#dsn-field-hook-method',
    '#dsn-field-hook-format',
    '#dsn-field-hook-headersText',
    '#dsn-field-hermes-1-prefix',
    '#dsn-field-command-1-commandLine',
  ]) {
    const control = container.querySelector(selector)
    assert.ok(control, `${selector} exists`)
    const field = control.closest('.dsn-field')
    assert.ok(field, `${selector} is inside a field`)
    assert.equal(field.querySelector('label')?.getAttribute('for'), control.id)
    assert.equal(field.querySelectorAll('button').length, 0, `${selector} has no save button`)
  }

  await editValue(urlInput, 'https://example.test/updated')
  await editValue(prefixInput, '[ops]')
  await editValue(commandLineInput, '/path/to/hook.sh')
  await editValue(methodSelect, 'PUT')
  await editValue(formatSelect, 'markdown')
  assert.equal(urlInput.value, 'https://example.test/updated')
  assert.equal(formatSelect.value, 'markdown')
  assert.equal(methodSelect.value, 'PUT')
  assert.equal(prefixInput.value, '[ops]')
  assert.equal(commandLineInput.value, '/path/to/hook.sh')
  assert.equal(saveCalls().length, savesBeforeEvents + 2, 'field edits wait for the debounce')
  assert.match(text(), /有未保存的更改/)

  await editValue(formatSelect, 'template')
  assert.equal(formatSelect.value, 'template')
  const templateInput = container.querySelector('#dsn-field-hook-bodyTemplate')
  assert.ok(templateInput, 'webhook template field appears for the template format')
  assert.equal(templateInput.tagName, 'TEXTAREA')
  await editValue(templateInput, '{"text":"{{text}}"}')
  assert.equal(templateInput.value, '{"text":"{{text}}"}')
  assert.equal(saveCalls().length, savesBeforeEvents + 2)

  await flushAutoSave()
  assert.equal(saveCalls().length, savesBeforeEvents + 3)
  saveBody = lastSaveBody()
  assert.equal(saveBody.channels[1].url, 'https://example.test/updated')
  assert.equal(saveBody.channels[1].format, 'template')
  assert.equal(saveBody.channels[1].method, 'PUT')
  assert.equal(saveBody.channels[1].bodyTemplate, '{"text":"{{text}}"}')
  assert.equal(saveBody.channels[2].prefix, '[ops]')
  assert.equal(saveBody.channels[3].commandLine, '/path/to/hook.sh')
  assert.equal(saveBody.events.turnComplete, true)
  assert.equal(savedConfig.channels[1].url, 'https://example.test/updated')
  assert.equal(savedConfig.channels[1].format, 'template')
  assert.equal(savedConfig.channels[2].prefix, '[ops]')
  assert.equal(savedConfig.channels[3].commandLine, '/path/to/hook.sh')
  assert.match(text(), /已保存/)
  assert.doesNotMatch(text(), /有未保存的更改/)
  assert.equal(button(container, '刷新').disabled, false)

  // Another field edit triggers another autosave and keeps saved fields.
  await editValue(container.querySelector('#dsn-field-hook-url'), 'https://example.test/final')
  assert.equal(saveCalls().length, savesBeforeEvents + 3)
  await flushAutoSave()
  assert.equal(saveCalls().length, savesBeforeEvents + 4)
  saveBody = lastSaveBody()
  assert.equal(saveBody.channels[1].url, 'https://example.test/final')
  assert.equal(saveBody.channels[1].format, 'template')
  assert.equal(savedConfig.channels[1].url, 'https://example.test/final')
  assert.doesNotMatch(text(), /有未保存的更改/)

  // Send a test notification through the system channel with browser permission.
  const testButton = button(container, '发送测试')
  assert.ok(testButton)
  assert.equal(testButton.disabled, false)
  await act(async () => click(testButton))
  await flush()
  const testCall = calls.find((entry) => entry.init.method === 'POST' && JSON.parse(entry.init.body).op === 'test')
  assert.ok(testCall, 'test POST was sent')
  const testBody = JSON.parse(testCall.init.body)
  assert.equal(testBody.channel.type, 'system')
  assert.match(text(), /已发送/)
  assert.match(text(), /若浏览器没有弹出通知/)
  assert.match(text(), /最近通知/)

  // Adding a channel starts with a type chooser and saves the new channel.
  const addButton = button(container, '添加渠道')
  await act(async () => click(addButton))
  assert.equal(addButton.getAttribute('aria-expanded'), 'true')
  assert.ok(container.querySelector('[data-add-type="webhook"]'))
  assert.ok(container.querySelector('[data-add-type="hermes"]'))
  assert.ok(container.querySelector('[data-add-type="command"]'))
  const urlInputsBefore = container.querySelectorAll('input[type="url"]').length
  const channelsBeforeAdd = savedConfig.channels.length
  const savesBeforeAdd = saveCalls().length
  await act(async () => click(container.querySelector('[data-add-type="webhook"]')))
  assert.equal(container.querySelector('[data-add-type="webhook"]'), null)
  await flush()
  assert.equal(container.querySelectorAll('input[type="url"]').length, urlInputsBefore + 1)
  assert.equal(saveCalls().length, savesBeforeAdd + 1)
  const addBody = lastSaveBody()
  assert.equal(addBody.channels.length, channelsBeforeAdd + 1)
  const added = addBody.channels.at(-1)
  assert.equal(added.type, 'webhook')
  assert.equal(added.enabled, false)
  assert.equal(savedConfig.channels.length, channelsBeforeAdd + 1)
  assert.equal(savedConfig.channels.at(-1).id, added.id)

  // Removing a channel also saves immediately.
  const addedCard = [...container.querySelectorAll('.dsn-channel-list .dsn-card')].at(-1)
  const removeButton = [...addedCard.querySelectorAll('button')].find((element) => element.textContent.trim() === '删除')
  assert.ok(removeButton, 'added channel has a remove button')
  const originalConfirm = dom.window.confirm
  dom.window.confirm = () => true
  const savesBeforeRemove = saveCalls().length
  await act(async () => click(removeButton))
  dom.window.confirm = originalConfirm
  await flush()
  assert.equal(saveCalls().length, savesBeforeRemove + 1)
  const removeBody = lastSaveBody()
  assert.equal(removeBody.channels.length, channelsBeforeAdd)
  assert.equal(removeBody.channels.some((channel) => channel.id === added.id), false)
  assert.equal(savedConfig.channels.length, channelsBeforeAdd)
  assert.equal(container.querySelectorAll('input[type="url"]').length, urlInputsBefore)
  assert.doesNotMatch(text(), /有未保存的更改/)
})

test('panel reports unsupported browser notifications and load failures', async (t) => {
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
  assert.match(container.textContent, /当前浏览器不支持系统通知/)
  assert.doesNotMatch(container.textContent, /没有已启用的渠道/)
  assert.match(container.textContent, /已启用的渠道当前不可用，通知不会发送/)
})
