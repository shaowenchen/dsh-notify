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

test('panel loads, autosaves fields and switches, and tests channels', async (t) => {
  const originalFetch = globalThis.fetch
  const calls = []
  let savedConfig = baseConfig()
  const system = { available: true, platform: 'linux', backend: 'dbus' }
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
  assert.match(text(), /系统通知可用（Linux D-Bus）/)
  assert.match(text(), /系统可能屏蔽桌面通知/)
  assert.match(text(), /Webhook/)
  assert.match(text(), /本地 Hermes 微信/)
  assert.match(text(), /已找到 · \/usr\/bin\/hermes/)
  assert.match(text(), /本地命令/)
  assert.equal(container.querySelectorAll('.dsn-mobile-nav .dsn-tab').length, 2)
  const addChannelButton = button(container, '添加')
  assert.ok(addChannelButton)
  assert.equal(addChannelButton.getAttribute('title'), '添加渠道')
  assert.equal(addChannelButton.getAttribute('aria-label'), '添加渠道')
  assert.equal(button(container, '保存设置'), undefined, 'global save button is removed')
  assert.equal(container.querySelector('[data-add-type="webhook"]'), null)
  assert.match(text(), /首行标识/)
  assert.equal(container.querySelectorAll('.dsn-field button').length, 0, 'fields have no save buttons')
  assert.equal(container.querySelector('[data-save-field]'), null)
  const systemTestButton = button(container, '测试')
  assert.ok(systemTestButton)
  assert.equal(systemTestButton.disabled, false)
  assert.equal(systemTestButton.getAttribute('title'), '发送测试')
  assert.equal(systemTestButton.getAttribute('aria-label'), '发送测试')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, '/api/dsh.notify')

  // Events tab: turn completion is on, the optional events are off.
  assert.equal(tab(container, '渠道').getAttribute('title'), '通知渠道')
  assert.equal(tab(container, '事件').getAttribute('title'), '通知事件')
  await act(async () => click(tab(container, '事件')))
  assert.match(text(), /每轮对话完成/)
  assert.match(text(), /对话出错/)
  assert.match(text(), /等待确认/)
  const eventSwitches = switches(container)
  assert.deepEqual(eventSwitches.map((element) => element.getAttribute('aria-checked')), ['true', 'false', 'false'])
  assert.equal(eventSwitches[0].getAttribute('aria-label'), '启用 · 每轮对话完成')
  assert.equal(eventSwitches[0].getAttribute('title'), '启用 · 每轮对话完成')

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
  await act(async () => click(tab(container, '渠道')))
  const urlInput = container.querySelector('#dsn-field-hook-url')
  assert.ok(urlInput, 'webhook URL input exists')
  const formatSelect = container.querySelector('#dsn-field-hook-format')
  assert.ok(formatSelect, 'webhook format select exists')
  assert.equal(formatSelect.value, 'auto')
  assert.deepEqual(
    [...formatSelect.options].map((option) => option.value),
    ['auto', 'json', 'markdown', 'text', 'template'],
  )
  assert.deepEqual(
    [...formatSelect.options].map((option) => option.textContent),
    ['自动', 'JSON', 'Markdown', '文本', '模板'],
  )
  assert.equal(formatSelect.options[0].getAttribute('title'), '自动（依次尝试）')
  assert.equal(formatSelect.getAttribute('title'), '自动（依次尝试）')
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

  // Send a test notification through the system channel.
  const testButton = button(container, '测试')
  assert.ok(testButton)
  assert.equal(testButton.disabled, false)
  await act(async () => click(testButton))
  await flush()
  const testCall = calls.find((entry) => entry.init.method === 'POST' && JSON.parse(entry.init.body).op === 'test')
  assert.ok(testCall, 'test POST was sent')
  const testBody = JSON.parse(testCall.init.body)
  assert.equal(testBody.channel.type, 'system')
  assert.match(text(), /已发送/)
  assert.match(text(), /若系统没有弹出通知/)
  assert.match(text(), /最近通知/)

  // Adding a channel starts with a type chooser and saves the new channel.
  const addButton = button(container, '添加')
  await act(async () => click(addButton))
  assert.equal(addButton.getAttribute('aria-expanded'), 'true')
  assert.ok(container.querySelector('.dsn-picker-backdrop'))
  const closeButton = button(container, '关闭')
  assert.ok(closeButton)
  assert.equal(closeButton.getAttribute('title'), '关闭类型选择')
  await act(async () => click(closeButton))
  assert.equal(container.querySelector('.dsn-add-picker'), null)
  await act(async () => click(button(container, '添加')))
  assert.ok(container.querySelector('.dsn-add-picker'))
  const webhookOption = container.querySelector('[data-add-type="webhook"]')
  const hermesOption = container.querySelector('[data-add-type="hermes"]')
  const commandOption = container.querySelector('[data-add-type="command"]')
  assert.ok(webhookOption)
  assert.ok(hermesOption)
  assert.ok(commandOption)
  assert.deepEqual(
    [webhookOption, hermesOption, commandOption].map((element) => element.textContent.trim()),
    ['Webhook', '微信', '命令'],
  )
  assert.match(webhookOption.getAttribute('title'), /Webhook — HTTP 请求/)
  assert.match(hermesOption.getAttribute('title'), /本地 Hermes 微信 — 通过本机 Hermes/)
  assert.match(commandOption.getAttribute('title'), /本地命令 — 运行本机命令/)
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

test('panel reports unavailable system notifications and load failures', async (t) => {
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
          code: 'missing-dbus-session',
          reason: 'D-Bus session bus is not available',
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
  assert.match(container.textContent, /不可用：D-Bus session bus is not available/)
  assert.doesNotMatch(container.textContent, /没有已启用的渠道/)
  assert.doesNotMatch(container.textContent, /已启用的渠道当前不可用/)
})

test('client styles keep responsive mobile, tablet, and safe-area rules', () => {
  assert.match(clientSource, /overflow-x:hidden/)
  assert.match(clientSource, /env\(safe-area-inset-top,0px\)/)
  assert.match(clientSource, /env\(safe-area-inset-bottom,0px\)/)
  assert.match(clientSource, /@media \(min-width:768px\) and \(max-width:1024px\)/)
  assert.match(clientSource, /@media \(max-width:1024px\)/)
  assert.match(clientSource, /@media \(max-width:767px\)/)
  assert.match(clientSource, /--dsn-inline:14px/)
  assert.match(clientSource, /min-height:44px/)
  assert.match(clientSource, /minmax\(min\(220px,100%\),1fr\)/)
  assert.match(clientSource, /\.dsn-mobile-nav\{display:none\}/)
  assert.match(clientSource, /\.dsn-root\{display:flex;flex-direction:column;overflow:hidden\}/)
  assert.match(clientSource, /max-height:100dvh/)
  assert.match(clientSource, /max-width:100vw/)
  assert.match(clientSource, /\.dsn-picker-backdrop\{display:block/)
})

test('clickable labels stay one word while full descriptions remain on hover', () => {
  const host = makeHost()
  plugin.apply(host.ctx)
  const zh = host.locales.get('dshNotify').zh
  const en = host.locales.get('dshNotify').en
  const clickableKeys = [
    'panel.title',
    'panel.back',
    'panel.refresh',
    'panel.refreshing',
    'panel.retry',
    'tabs.channels',
    'tabs.events',
    'channels.test',
    'channels.testing',
    'channels.remove',
    'channels.add',
    'channels.close',
    'channels.add.webhookLabel',
    'channels.add.hermesLabel',
    'channels.add.commandLabel',
    'channels.webhook.format.auto',
    'channels.webhook.format.json',
    'channels.webhook.format.markdown',
    'channels.webhook.format.text',
    'channels.webhook.format.template',
  ]
  for (const key of clickableKeys) {
    assert.doesNotMatch(en[key], /\s/, `English clickable label is one word: ${key}`)
    if (/^[\x00-\x7F]+$/.test(zh[key])) {
      assert.doesNotMatch(zh[key], /\s/, `Chinese-locale English label is one word: ${key}`)
    } else {
      assert.ok([...zh[key]].length >= 2 && [...zh[key]].length <= 4, `Chinese clickable label is 2-4 chars: ${key}`)
    }
  }
  assert.equal(en['channels.testTitle'], 'Send test')
  assert.equal(zh['channels.testTitle'], '发送测试')
  assert.equal(en['channels.addTitle'], 'Add channel')
  assert.equal(zh['channels.addTitle'], '添加渠道')
  assert.equal(en['channels.closeTitle'], 'Close type picker')
  assert.equal(zh['channels.closeTitle'], '关闭类型选择')
  assert.equal(en['tabs.channelsTitle'], 'Notification channels')
  assert.equal(zh['tabs.channelsTitle'], '通知渠道')
  assert.equal(en['channels.webhook.format.templateFull'], 'Custom template')
  assert.equal(zh['channels.webhook.format.templateFull'], '自定义模板')
  host.dispose()
})
