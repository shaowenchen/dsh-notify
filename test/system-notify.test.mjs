import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import {
  sendSystemNotification,
  systemChannelInfo,
  systemNotificationBinary,
} from '../lib/system-notify.js'
import { buildNotification } from '../lib/core.js'

const notification = buildNotification({
  kind: 'turnComplete',
  sessionId: 's1',
  sessionTitle: 'Deploy',
  assistantText: 'Finished.',
  at: 1700000000000,
})

function fakeBus(calls, { fail = false } = {}) {
  return {
    getService(name) {
      calls.push(['service', name])
      if (fail) throw new Error('no session bus')
      return {
        getInterface: async (path, iface) => {
          calls.push(['interface', path, iface])
          return {
            Notify: async (...args) => {
              calls.push(['notify', ...args])
            },
          }
        },
      }
    },
    async close() {
      calls.push(['close'])
    },
  }
}

function makeSpawn({ error, event = 'spawn' } = {}) {
  const calls = []
  const state = { unrefed: false }
  const spawn = (binary, args, options) => {
    const child = new EventEmitter()
    child.unref = () => {
      state.unrefed = true
    }
    calls.push({ binary, args, options })
    queueMicrotask(() => {
      if (error) child.emit('error', error)
      else child.emit(event)
    })
    return child
  }
  return { calls, state, spawn }
}

test('Linux system notifications use the session D-Bus notification service', async () => {
  const calls = []
  const result = await sendSystemNotification(
    notification,
    { durationMs: 8000 },
    { platform: 'linux', createBus: () => fakeBus(calls) },
  )
  assert.equal(result.ok, true)
  assert.deepEqual(calls, [
    ['service', 'org.freedesktop.Notifications'],
    ['interface', '/org/freedesktop/Notifications', 'org.freedesktop.Notifications'],
    ['notify', 'dsh-notify', 0, '', 'Deploy', 'Finished.', [], [], 8000],
    ['close'],
  ])
})

test('Linux system notifications use the default timeout and close the bus on failure', async () => {
  const calls = []
  await sendSystemNotification(notification, {}, { platform: 'linux', createBus: () => fakeBus(calls) })
  assert.equal(calls.at(-2)[8], -1)
  assert.deepEqual(calls.at(-1), ['close'])

  const failedCalls = []
  const failed = await sendSystemNotification(
    notification,
    {},
    { platform: 'linux', createBus: () => fakeBus(failedCalls, { fail: true }) },
  )
  assert.equal(failed.ok, false)
  assert.match(failed.error, /no session bus/)
  assert.deepEqual(failedCalls.at(-1), ['close'])
})

test('macOS and Windows adapters launch the bundled notifiers', async () => {
  const mac = makeSpawn()
  const macResult = await sendSystemNotification(notification, {}, { platform: 'darwin', spawn: mac.spawn })
  assert.equal(macResult.ok, true)
  assert.equal(mac.calls[0].binary, systemNotificationBinary('darwin'))
  assert.deepEqual(mac.calls[0].args, ['-title', 'Deploy', '-message', 'Finished.'])
  assert.equal(mac.calls[0].options.windowsHide, true)
  assert.equal(mac.state.unrefed, true)

  const win = makeSpawn()
  const winResult = await sendSystemNotification(
    notification,
    {},
    { platform: 'win32', arch: 'x64', spawn: win.spawn },
  )
  assert.equal(winResult.ok, true)
  assert.equal(win.calls[0].binary, systemNotificationBinary('win32', 'x64'))
  assert.deepEqual(win.calls[0].args, ['-t', 'Deploy', '-m', 'Finished.'])
  assert.equal(win.state.unrefed, true)
})

test('system notification adapters report spawn and platform failures', async () => {
  const failed = makeSpawn({ error: new Error('spawn failed') })
  const result = await sendSystemNotification(notification, {}, { platform: 'darwin', spawn: failed.spawn })
  assert.equal(result.ok, false)
  assert.match(result.error, /spawn failed/)

  const unsupported = await sendSystemNotification(notification, {}, { platform: 'aix' })
  assert.equal(unsupported.ok, false)
  assert.match(unsupported.error, /not supported/)
})

test('systemChannelInfo selects the bundled backend for each platform', () => {
  const linux = systemChannelInfo({ DBUS_SESSION_BUS_ADDRESS: 'unix:path=/tmp/bus' }, 'linux')
  assert.equal(linux.available, true)
  assert.equal(linux.backend, 'dbus')

  const mac = systemChannelInfo({}, 'darwin')
  assert.equal(mac.backend, 'terminal-notifier')
  assert.equal(mac.available, existsSync(systemNotificationBinary('darwin')))

  const win = systemChannelInfo({}, 'win32')
  assert.equal(win.backend, 'snoretoast')
  assert.equal(win.available, existsSync(systemNotificationBinary('win32', process.arch)))

  const unsupported = systemChannelInfo({}, 'aix')
  assert.equal(unsupported.available, false)
  assert.match(unsupported.reason, /not supported/)
})
