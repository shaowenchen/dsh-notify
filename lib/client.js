/**
 * dsh-notify — browser half.
 *
 * Sidebar entry "通知" opening the notification settings panel. The panel has
 * two parts:
 *   1. 通知渠道 (channels): desktop system notifications and JSON webhooks.
 *   2. 通知事件 (events): which conversation events trigger a notification;
 *      every completed turn is enabled by default.
 *
 * The panel talks to the authenticated `/api/dsh.notify` host route. Channel
 * and event changes are saved through the profile config editor; secrets such
 * as webhook headers stay in that profile's plugin configuration.
 */
window.__ModuleLoader__.load({
  id: 'dsh-notify',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    const NS = 'dshNotify'
    const PANEL_ID = 'notify'
    const API = '/api/dsh.notify'

    const ZH = {
      'panel.title': '通知',
      'panel.subtitle': '对话完成时提醒你',
      'panel.back': '返回',
      'panel.refresh': '刷新',
      'panel.save': '保存设置',
      'panel.saving': '保存中…',
      'panel.saved': '已保存',
      'panel.savedOlder': '已保存，但你在保存期间还有新的更改未保存。',
      'panel.refreshing': '刷新中…',
      'panel.unsaved': '有未保存的更改',
      'panel.discardConfirm': '有未保存的更改，仍要离开？',
      'panel.loading': '正在读取通知设置…',
      'panel.loadError': '加载失败：{message}',
      'panel.retry': '重试',
      'tabs.label': '通知设置分区',
      'tabs.channels': '通知渠道',
      'tabs.events': '通知事件',
      'channels.sub': '通知会发送到所有已启用的渠道。每个渠道可以单独测试。',
      'channels.system.name': '系统通知',
      'channels.system.desc': '在运行 DSH 的机器上弹出桌面通知；没有打开页面时也会提醒。',
      'channels.system.unavailable': '不可用：{reason}',
      'channels.system.available': '已找到 · {command}（投递未验证）',
      'channels.system.missingNotifySend': '未找到 notify-send，无法发送桌面通知。',
      'channels.system.missingOsascript': '未找到 osascript，无法发送桌面通知。',
      'channels.system.unsupported': '当前平台（{platform}）不支持桌面通知。',
      'channels.system.blockHint': '系统可能屏蔽桌面通知（勿扰模式、通知权限、通知中心设置）。点击“发送测试”后如果没有弹出，请检查系统通知设置。',
      'channels.system.testOkHint': '已发送；若系统没有弹出通知，可能被勿扰模式或通知权限屏蔽。',
      'channels.system.duration': '显示时长（毫秒）',
      'channels.system.durationHint': '0 表示使用桌面环境默认时长。部分桌面环境（如 GNOME）可能忽略该值；macOS 的显示时长由系统设置决定。',
      'channel.hermes': 'Hermes',
      'channels.hermes.name': '本地 Hermes 微信',
      'channels.hermes.desc': '通过本机 Hermes 的 send 命令发送到已配置的目标（默认 weixin，即微信 home channel）。',
      'channels.hermes.available': '已找到 · {command}',
      'channels.hermes.unavailable': '不可用：{reason}',
      'channels.hermes.target': 'Hermes 目标',
      'channels.hermes.targetPlaceholder': 'weixin',
      'channels.hermes.command': 'Hermes 命令（可选）',
      'channels.hermes.commandPlaceholder': '留空自动查找（~/.local/bin/hermes 或 PATH）',
      'channels.hermes.prefix': '首行标识',
      'channels.hermes.prefixPlaceholder': '[dsh-notify]',
      'channels.hermes.prefixHint': '显示在通知第一行，第二行开始是通知内容；留空则不添加标识行。',
      'channels.hermes.namePlaceholder': '例如：微信',
      'channels.hermes.hint': '需要本机 Hermes 网关已连接对应平台；通知通过 hermes send 发送，不经过大模型。',
      'channels.hermes.testOkHint': '已提交给本机 Hermes；若微信未收到，请检查 Hermes 网关连接。',
      'channels.hermes.invalidTarget': 'Hermes 目标不能以 “-” 开头。',
      'channels.hermes.sessionNotReady': '微信会话已过期：请先在微信里给 Hermes 机器人发一条消息，再重试。',
      'channel.command': '命令',
      'channels.command.name': '本地命令',
      'channels.command.desc': '在本机运行一条命令来发送通知，适合接入已有的推送脚本。',
      'channels.command.line': '命令',
      'channels.command.linePlaceholder': '例如：/path/to/notify.sh',
      'channels.command.timeout': '超时（毫秒）',
      'channels.command.hint': '命令通过 /bin/sh -c 执行（Windows 使用 cmd）；通知内容以 JSON 写入 stdin，并提供环境变量 DSH_NOTIFY_EVENT、DSH_NOTIFY_TITLE、DSH_NOTIFY_BODY、DSH_NOTIFY_TEXT、DSH_NOTIFY_SESSION_ID、DSH_NOTIFY_SESSION_TITLE、DSH_NOTIFY_WORKSPACE、DSH_NOTIFY_TIME。',
      'channels.command.empty': '已启用的本地命令渠道需要填写命令。',
      'channels.add': '添加渠道',
      'channels.addHint': '选择要添加的通知渠道类型。',
      'channels.add.webhookDesc': 'HTTP 请求：通用 JSON、Markdown、文本或自定义模板',
      'channels.add.hermesDesc': '通过本机 Hermes 发送到已配置目标（默认微信）',
      'channels.add.commandDesc': '运行本机命令，通知数据通过 stdin 和环境变量传入',
      'channels.webhook.name': 'Webhook',
      'channels.webhook.desc': '向以下 URL 发送 HTTP 请求。',
      'channels.webhook.url': 'URL',
      'channels.webhook.urlPlaceholder': 'https://example.com/hook',
      'channels.webhook.nameLabel': '名称（可选）',
      'channels.webhook.namePlaceholder': '例如：自动化通知',
      'channels.webhook.headers': '请求头（可选）',
      'channels.webhook.headersPlaceholder': '每行一条，例如：\nAuthorization: Bearer xxx',
      'channels.webhook.headersHint': '每行一条 “名称: 值”。请求体格式由下方选择。',
      'channels.webhook.method': '请求方法',
      'channels.webhook.format': '请求格式',
      'channels.webhook.format.auto': '自动（依次尝试）',
      'channels.webhook.format.json': '通用 JSON',
      'channels.webhook.format.markdown': 'Markdown（title + text）',
      'channels.webhook.format.text': '文本消息（content）',
      'channels.webhook.format.template': '自定义模板',
      'channels.webhook.formatHint': '自动会依次尝试通用 JSON、Markdown、文本消息，直到接收端返回成功，并记住该 URL 可用的格式；自定义模板仅在显式选择时使用。',
      'channels.webhook.template': '请求体模板',
      'channels.webhook.templatePlaceholder': '{"text":"{{text}}"}',
      'channels.webhook.templateHint': '可用 {{title}}、{{body}}、{{text}}、{{event}}、{{sessionId}}、{{sessionTitle}}、{{workspace}}、{{turn}}、{{time}}、{{timeISO}}、{{payload}} 等占位符；字符串变量按 JSON 字符串转义，加 _raw 后缀则不转义。',
      'channels.webhook.templateEmpty': '已启用的 Webhook 选择自定义模板时，需要填写请求体模板。',
      'channels.enabled': '启用',
      'channels.test': '发送测试',
      'channels.testing': '发送中…',
      'channels.testOk': '已发送',
      'channels.testOkDisabled': '已发送（仅测试，渠道仍为停用）',
      'channels.testFail': '发送失败：{message}',
      'channels.remove': '删除',
      'channels.removeConfirm': '删除这个渠道？',
      'channels.recent': '最近通知',
      'channels.recentEmpty': '还没有发送记录。',
      'channels.recentFail': '失败',
      'channels.recentOk': '成功',
      'channels.disabledNote': '没有已启用的渠道，通知不会发送。',
      'channels.unavailableNote': '已启用的渠道当前不可用，通知不会发送。',
      'channels.webhookNeedsUrl': '已启用的 Webhook 需要填写以 http:// 或 https:// 开头的 URL。',
      'channels.urlInvalid': 'Webhook URL 必须以 http:// 或 https:// 开头。',
      'channels.badHeader': '请求头格式不正确：{line}（应为 “名称: 值”）',
      'events.sub': '选择哪些事件会触发通知。',
      'events.turnComplete.title': '每轮对话完成',
      'events.turnComplete.desc': '一轮对话结束时发送通知，包含会话标题与助手回复摘要。',
      'events.turnError.title': '对话出错',
      'events.turnError.desc': '一轮对话因错误结束时通知，包含错误信息。',
      'events.approvalNeeded.title': '等待确认',
      'events.approvalNeeded.desc': 'Agent 请求你审批工具调用时通知。',
      'events.test.title': '测试通知',
      'events.defaultBadge': '默认开启',
      'events.footer': '通知包含会话标题、助手可见文本摘要、工作区路径与事件元数据；出错时附错误信息，等待确认时附工具名与审批原因。不发送推理内容或工具输出，子代理会话不会触发通知。',
      'footer.note': '设置保存在当前 profile 的插件配置中；删除插件不会删除 profile 里其他插件的配置。',
      'channel.system': '系统通知',
      'channel.webhook': 'Webhook',
      'common.error': '操作失败：{message}',
    }

    const EN = {
      'panel.title': 'Notifications',
      'panel.subtitle': 'Get told when a turn finishes',
      'panel.back': 'Back',
      'panel.refresh': 'Refresh',
      'panel.save': 'Save settings',
      'panel.saving': 'Saving…',
      'panel.saved': 'Saved',
      'panel.savedOlder': 'Saved, but you have newer unsaved changes.',
      'panel.refreshing': 'Refreshing…',
      'panel.unsaved': 'Unsaved changes',
      'panel.discardConfirm': 'You have unsaved changes. Leave anyway?',
      'panel.loading': 'Loading notification settings…',
      'panel.loadError': 'Could not load settings: {message}',
      'panel.retry': 'Retry',
      'tabs.label': 'Notification settings sections',
      'tabs.channels': 'Channels',
      'tabs.events': 'Events',
      'channels.sub': 'Notifications go to every enabled channel. You can test each channel on its own.',
      'channels.system.name': 'System notification',
      'channels.system.desc': 'Show a desktop notification on the machine running DSH. It also works when no page is open.',
      'channels.system.unavailable': 'Unavailable: {reason}',
      'channels.system.available': 'Found · {command} (delivery not verified)',
      'channels.system.missingNotifySend': 'notify-send was not found, so desktop notifications cannot be sent.',
      'channels.system.missingOsascript': 'osascript was not found, so desktop notifications cannot be sent.',
      'channels.system.unsupported': 'Desktop notifications are not supported on {platform}.',
      'channels.system.blockHint': 'The system may block desktop notifications (Do Not Disturb, notification permission, or notification center settings). If Send test shows nothing, check those settings.',
      'channels.system.testOkHint': 'Sent; if no desktop notification appeared, the system may have blocked it (Do Not Disturb or notification permission).',
      'channels.system.duration': 'Display duration (ms)',
      'channels.system.durationHint': '0 uses the desktop default. Some desktops (such as GNOME) may ignore this value; on macOS the duration is controlled by system settings.',
      'channel.hermes': 'Hermes',
      'channels.hermes.name': 'Local Hermes WeChat',
      'channels.hermes.desc': 'Sends through the local Hermes send command to a configured target (default weixin, the WeChat home channel).',
      'channels.hermes.available': 'Found · {command}',
      'channels.hermes.unavailable': 'Unavailable: {reason}',
      'channels.hermes.target': 'Hermes target',
      'channels.hermes.targetPlaceholder': 'weixin',
      'channels.hermes.command': 'Hermes command (optional)',
      'channels.hermes.commandPlaceholder': 'Leave empty to auto-detect (~/.local/bin/hermes or PATH)',
      'channels.hermes.prefix': 'First-line tag',
      'channels.hermes.prefixPlaceholder': '[dsh-notify]',
      'channels.hermes.prefixHint': 'Shown alone on the first line; the notification content starts on the second line. Leave empty to omit the tag line.',
      'channels.hermes.namePlaceholder': 'For example: WeChat',
      'channels.hermes.hint': 'Requires the local Hermes gateway to be connected to that platform; the notification is sent with hermes send, without an LLM call.',
      'channels.hermes.testOkHint': 'Handed to local Hermes; if WeChat did not receive it, check the Hermes gateway connection.',
      'channels.hermes.invalidTarget': 'The Hermes target must not start with “-”.',
      'channels.hermes.sessionNotReady': 'The WeChat session expired: send the Hermes bot a message in WeChat first, then retry.',
      'channel.command': 'Command',
      'channels.command.name': 'Local command',
      'channels.command.desc': 'Run a local command to deliver notifications; useful for wiring in an existing push script.',
      'channels.command.line': 'Command',
      'channels.command.linePlaceholder': 'For example: /path/to/notify.sh',
      'channels.command.timeout': 'Timeout (ms)',
      'channels.command.hint': 'The command runs through /bin/sh -c (cmd on Windows). Notification data is written to stdin as JSON and exposed in DSH_NOTIFY_EVENT, DSH_NOTIFY_TITLE, DSH_NOTIFY_BODY, DSH_NOTIFY_TEXT, DSH_NOTIFY_SESSION_ID, DSH_NOTIFY_SESSION_TITLE, DSH_NOTIFY_WORKSPACE, and DSH_NOTIFY_TIME.',
      'channels.command.empty': 'An enabled local command channel needs a command.',
      'channels.add': 'Add channel',
      'channels.addHint': 'Choose the notification channel type to add.',
      'channels.add.webhookDesc': 'HTTP request: generic JSON, Markdown, text, or a custom template',
      'channels.add.hermesDesc': 'Send through local Hermes to a configured target (default WeChat)',
      'channels.add.commandDesc': 'Run a local command; notification data arrives on stdin and in environment variables',
      'channels.webhook.name': 'Webhook',
      'channels.webhook.desc': 'Send an HTTP request to the URL below.',
      'channels.webhook.url': 'URL',
      'channels.webhook.urlPlaceholder': 'https://example.com/hook',
      'channels.webhook.nameLabel': 'Name (optional)',
      'channels.webhook.namePlaceholder': 'For example: automation notifications',
      'channels.webhook.headers': 'Headers (optional)',
      'channels.webhook.headersPlaceholder': 'One per line, for example:\nAuthorization: Bearer xxx',
      'channels.webhook.headersHint': 'One “Name: value” per line. The body format is chosen below.',
      'channels.webhook.method': 'Method',
      'channels.webhook.format': 'Payload format',
      'channels.webhook.format.auto': 'Auto (try each)',
      'channels.webhook.format.json': 'Generic JSON',
      'channels.webhook.format.markdown': 'Markdown (title + text)',
      'channels.webhook.format.text': 'Text message (content)',
      'channels.webhook.format.template': 'Custom template',
      'channels.webhook.formatHint': 'Auto tries generic JSON, Markdown, then text until the receiver reports success, then remembers the working shape for that URL; the custom template is used only when selected explicitly.',
      'channels.webhook.template': 'Body template',
      'channels.webhook.templatePlaceholder': '{"text":"{{text}}"}',
      'channels.webhook.templateHint': 'Available placeholders include {{title}}, {{body}}, {{text}}, {{event}}, {{sessionId}}, {{sessionTitle}}, {{workspace}}, {{turn}}, {{time}}, {{timeISO}}, and {{payload}}. String values are JSON-escaped; add a _raw suffix for the unescaped text.',
      'channels.webhook.templateEmpty': 'An enabled webhook using the template format needs a body template.',
      'channels.enabled': 'Enable',
      'channels.test': 'Send test',
      'channels.testing': 'Sending…',
      'channels.testOk': 'Sent',
      'channels.testOkDisabled': 'Sent (test only; the channel is still disabled)',
      'channels.testFail': 'Send failed: {message}',
      'channels.remove': 'Remove',
      'channels.removeConfirm': 'Remove this channel?',
      'channels.recent': 'Recent notifications',
      'channels.recentEmpty': 'Nothing sent yet.',
      'channels.recentFail': 'Failed',
      'channels.recentOk': 'Sent',
      'channels.disabledNote': 'No channel is enabled, so no notification will be sent.',
      'channels.unavailableNote': 'The enabled channels are unavailable, so nothing will be sent.',
      'channels.webhookNeedsUrl': 'An enabled webhook needs a URL starting with http:// or https://.',
      'channels.urlInvalid': 'A webhook URL must start with http:// or https://.',
      'channels.badHeader': 'Invalid header line: {line} (use “Name: value”)',
      'events.sub': 'Choose which events send a notification.',
      'events.turnComplete.title': 'Every completed turn',
      'events.turnComplete.desc': 'Notify when a turn ends, with the session title and an assistant reply summary.',
      'events.turnError.title': 'Turn failed',
      'events.turnError.desc': 'Notify when a turn ends with an error, including the error message.',
      'events.approvalNeeded.title': 'Approval needed',
      'events.approvalNeeded.desc': 'Notify when an agent asks you to approve a tool call.',
      'events.test.title': 'Test notification',
      'events.defaultBadge': 'On by default',
      'events.footer': 'Notifications contain the session title, the assistant’s visible text, the workspace path, and event metadata; failures include the error text, and approval requests include the tool name and reason. No reasoning or tool output is sent, and subagent sessions never trigger notifications.',
      'footer.note': 'Settings live in this profile’s plugin configuration; removing the plugin does not touch other plugins’ entries.',
      'channel.system': 'System',
      'channel.webhook': 'Webhook',
      'common.error': 'Operation failed: {message}',
    }

    const EVENT_DEFS = [
      { id: 'turnComplete', defaultOn: true },
      { id: 'turnError', defaultOn: true },
      { id: 'approvalNeeded', defaultOn: true },
    ]

    const KIND_KEYS = {
      turnComplete: 'events.turnComplete.title',
      turnError: 'events.turnError.title',
      approvalNeeded: 'events.approvalNeeded.title',
      test: 'events.test.title',
    }

    function eventEnabled(events, id) {
      const value = events ? events[id] : undefined
      if (typeof value === 'boolean') return value
      const def = EVENT_DEFS.find((item) => item.id === id)
      return def ? def.defaultOn : false
    }

    function errorMessage(error) {
      if (error && typeof error.message === 'string') return error.message
      return String(error ?? '')
    }

    function formatTime(at) {
      try {
        return new Date(at).toLocaleTimeString()
      } catch {
        return ''
      }
    }

    function formatHeadersText(headers) {
      if (!headers || typeof headers !== 'object') return ''
      return Object.entries(headers)
        .filter(([key]) => typeof key === 'string' && key.trim())
        .map(([key, value]) => `${key}: ${value ?? ''}`)
        .join('\n')
    }

    function parseHeadersText(text) {
      const headers = {}
      for (const raw of String(text ?? '').split(/\r?\n/)) {
        const line = raw.trim()
        if (!line) continue
        const index = line.indexOf(':')
        if (index <= 0) continue
        const key = line.slice(0, index).trim()
        if (!key) continue
        headers[key] = line.slice(index + 1).trim()
      }
      return headers
    }

    function channelToDraft(channel) {
      const type =
        channel.type === 'system'
          ? 'system'
          : channel.type === 'hermes'
            ? 'hermes'
            : channel.type === 'command'
              ? 'command'
              : 'webhook'
      const draft = {
        id: channel.id,
        type,
        name: channel.name ?? '',
        enabled: channel.enabled !== false,
        url: channel.url ?? '',
        headersText: formatHeadersText(channel.headers),
        format: normalizeFormat(channel.format),
        durationMs: normalizeDuration(channel.durationMs),
      }
      if (type === 'hermes') {
        draft.target = channel.target ?? 'weixin'
        draft.command = channel.command ?? ''
        draft.prefix = channel.prefix ?? '[dsh-notify]'
      }
      if (type === 'webhook') {
        draft.method = normalizeMethod(channel.method)
        draft.bodyTemplate = typeof channel.bodyTemplate === 'string' ? channel.bodyTemplate : ''
      }
      if (type === 'command') {
        draft.commandLine = typeof channel.commandLine === 'string' ? channel.commandLine : ''
        draft.timeoutMs = normalizeTimeout(channel.timeoutMs)
      }
      return draft
    }

    function normalizeFormat(value) {
      return ['auto', 'json', 'markdown', 'text', 'template'].includes(value) ? value : 'auto'
    }

    function normalizeMethod(value) {
      const method = typeof value === 'string' ? value.trim().toUpperCase() : ''
      return ['POST', 'PUT', 'PATCH'].includes(method) ? method : 'POST'
    }

    function normalizeTimeout(value) {
      const number = Number(value)
      if (!Number.isFinite(number)) return 15000
      return Math.min(120000, Math.max(1000, Math.floor(number)))
    }

    function normalizeDuration(value) {
      const number = Number(value)
      if (!Number.isFinite(number)) return 0
      return Math.min(600000, Math.max(0, Math.floor(number)))
    }

    function draftToChannel(channel) {
      const type =
        channel.type === 'system'
          ? 'system'
          : channel.type === 'hermes'
            ? 'hermes'
            : channel.type === 'command'
              ? 'command'
              : 'webhook'
      const result = {
        id: channel.id,
        type,
        name: typeof channel.name === 'string' ? channel.name.trim() : '',
        enabled: channel.enabled !== false,
        url: typeof channel.url === 'string' ? channel.url.trim() : '',
        headers: parseHeadersText(channel.headersText),
        format: normalizeFormat(channel.format),
        durationMs: normalizeDuration(channel.durationMs),
      }
      if (type === 'hermes') {
        result.target = typeof channel.target === 'string' && channel.target.trim() ? channel.target.trim() : 'weixin'
        result.command = typeof channel.command === 'string' ? channel.command.trim() : ''
        result.prefix = typeof channel.prefix === 'string' ? channel.prefix : '[dsh-notify]'
      }
      if (type === 'webhook') {
        result.method = normalizeMethod(channel.method)
        result.bodyTemplate = typeof channel.bodyTemplate === 'string' ? channel.bodyTemplate : ''
      }
      if (type === 'command') {
        result.commandLine = typeof channel.commandLine === 'string' ? channel.commandLine.trim() : ''
        result.timeoutMs = normalizeTimeout(channel.timeoutMs)
      }
      return result
    }

    function configToDraft(config) {
      const channels = Array.isArray(config?.channels) ? config.channels : []
      const events = config?.events && typeof config.events === 'object' ? config.events : {}
      return { channels: channels.map(channelToDraft), events: { ...events } }
    }

    function draftToConfig(draft) {
      return {
        channels: Array.isArray(draft?.channels) ? draft.channels.map(draftToChannel) : [],
        events: {
          turnComplete: eventEnabled(draft?.events, 'turnComplete'),
          turnError: eventEnabled(draft?.events, 'turnError'),
          approvalNeeded: eventEnabled(draft?.events, 'approvalNeeded'),
        },
      }
    }

    function validateDraft(draft, t) {
      for (const channel of draft?.channels ?? []) {
        if (channel.type === 'hermes') {
          if (String(channel.target ?? '').trim().startsWith('-')) return t('channels.hermes.invalidTarget')
          continue
        }
        if (channel.type === 'command') {
          if (channel.enabled && !String(channel.commandLine ?? '').trim()) return t('channels.command.empty')
          continue
        }
        if (channel.type !== 'webhook') continue
        const url = String(channel.url ?? '').trim()
        if (channel.enabled && !url) return t('channels.webhookNeedsUrl')
        if (url && !/^https?:\/\//i.test(url)) return t('channels.urlInvalid')
        if (channel.enabled && normalizeFormat(channel.format) === 'template' && !String(channel.bodyTemplate ?? '').trim()) {
          return t('channels.webhook.templateEmpty')
        }
        for (const raw of String(channel.headersText ?? '').split(/\r?\n/)) {
          const line = raw.trim()
          if (!line) continue
          if (line.indexOf(':') <= 0) return t('channels.badHeader', { line })
        }
      }
      return ''
    }

    /* ---------- icons ---------- */

    function IconBell({ size = 16 }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
        },
        h('path', { d: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9' }),
        h('path', { d: 'M10.3 21a2 2 0 0 0 3.4 0' }),
      )
    }

    function StrokeIcon({ size = 16, children }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          focusable: false,
        },
        children,
      )
    }

    function IconArrowLeft({ size = 18 }) {
      return h(StrokeIcon, { size }, h('path', { d: 'M19 12H5' }), h('path', { d: 'm12 19-7-7 7-7' }))
    }

    function IconRefresh({ size = 18 }) {
      return h(
        StrokeIcon,
        { size },
        h('path', { d: 'M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8' }),
        h('path', { d: 'M3 3v5h5' }),
        h('path', { d: 'M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16' }),
        h('path', { d: 'M16 16h5v5' }),
      )
    }

    function IconCheck({ size = 18 }) {
      return h(StrokeIcon, { size }, h('path', { d: 'M20 6 9 17l-5-5' }))
    }

    function IconPlus({ size = 16 }) {
      return h(StrokeIcon, { size }, h('path', { d: 'M12 5v14' }), h('path', { d: 'M5 12h14' }))
    }

    function IconSend({ size = 16 }) {
      return h(
        StrokeIcon,
        { size },
        h('path', { d: 'M22 2 11 13' }),
        h('path', { d: 'm22 2-7 20-4-9-9-4Z' }),
      )
    }

    function IconTrash({ size = 16 }) {
      return h(
        StrokeIcon,
        { size },
        h('path', { d: 'M3 6h18' }),
        h('path', { d: 'M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2' }),
        h('path', { d: 'm19 6-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' }),
        h('path', { d: 'M10 11v6' }),
        h('path', { d: 'M14 11v6' }),
      )
    }

    function IconGlobe({ size = 18 }) {
      return h(
        StrokeIcon,
        { size },
        h('circle', { cx: 12, cy: 12, r: 9 }),
        h('path', { d: 'M3 12h18' }),
        h('path', { d: 'M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18' }),
      )
    }

    function IconChat({ size = 18 }) {
      return h(
        StrokeIcon,
        { size },
        h('path', { d: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' }),
      )
    }

    function IconTerminal({ size = 18 }) {
      return h(
        StrokeIcon,
        { size },
        h('path', { d: 'm4 17 6-6-6-6' }),
        h('path', { d: 'M12 19h8' }),
      )
    }

    function IconLayers({ size = 16 }) {
      return h(
        StrokeIcon,
        { size },
        h('path', { d: 'm12 2 10 5-10 5L2 7l10-5Z' }),
        h('path', { d: 'm2 17 10 5 10-5' }),
        h('path', { d: 'm2 12 10 5 10-5' }),
      )
    }

    function IconZap({ size = 16 }) {
      return h(StrokeIcon, { size }, h('path', { d: 'M13 2 3 14h9l-1 8 10-12h-9l1-8Z' }))
    }

    /* ---------- controls ---------- */

    function IconButton({ label, className = '', children, ...props }) {
      return h(
        'button',
        {
          type: 'button',
          className: className ? `dsn-icon-btn ${className}` : 'dsn-icon-btn',
          'aria-label': label,
          title: label,
          ...props,
        },
        children,
      )
    }

    function Switch({ checked, disabled = false, label, onChange }) {
      return h(
        'button',
        {
          type: 'button',
          role: 'switch',
          'aria-checked': checked ? 'true' : 'false',
          'aria-label': label,
          title: label,
          className: 'dsn-switch',
          disabled,
          onClick: () => {
            if (!disabled) onChange(!checked)
          },
        },
        h('span', { className: 'dsn-switch-thumb' }),
      )
    }

    /* ---------- channel card ---------- */

    function ChannelCard(props) {
      const { channel, t, systemInfo, hermesInfo, testResult, testing, onChange, onRemove, onTest } = props
      const isSystem = channel.type === 'system'
      const isHermes = channel.type === 'hermes'
      const isCommand = channel.type === 'command'
      const title =
        String(channel.name ?? '').trim() ||
        t(
          isSystem
            ? 'channels.system.name'
            : isHermes
              ? 'channels.hermes.name'
              : isCommand
                ? 'channels.command.name'
                : 'channels.webhook.name',
        )
      const update = (patch) => onChange({ ...channel, ...patch })
      const systemText = systemInfo?.available
        ? t('channels.system.available', { command: systemInfo.command || 'notify-send' })
        : systemInfo?.code === 'missing-notify-send'
          ? t('channels.system.missingNotifySend')
          : systemInfo?.code === 'missing-osascript'
            ? t('channels.system.missingOsascript')
            : systemInfo?.code === 'unsupported-platform'
              ? t('channels.system.unsupported', { platform: systemInfo.platform || '' })
              : t('channels.system.unavailable', { reason: systemInfo?.reason || 'unavailable' })
      const hermesText = hermesInfo?.available
        ? t('channels.hermes.available', { command: hermesInfo.command || 'hermes' })
        : t('channels.hermes.unavailable', { reason: hermesInfo?.reason || 'unavailable' })
      const hermesFields = h(
        React.Fragment,
        null,
        h(
          'div',
          { className: 'dsn-status', 'data-tone': hermesInfo?.available ? 'ok' : 'warn' },
          h('span', { className: 'dsn-status-dot', 'aria-hidden': true }),
          h('span', { className: 'dsn-status-text' }, hermesText),
        ),
        h(
          'div',
          { className: 'dsn-fields' },
          h(
            'label',
            { className: 'dsn-field' },
            h('span', { className: 'dsn-field-label' }, t('channels.webhook.nameLabel')),
            h('input', {
              className: 'dsn-input',
              type: 'text',
              value: channel.name ?? '',
              placeholder: t('channels.hermes.namePlaceholder'),
              onChange: (event) => update({ name: event.target.value }),
            }),
          ),
          h(
            'label',
            { className: 'dsn-field' },
            h('span', { className: 'dsn-field-label' }, t('channels.hermes.target')),
            h('input', {
              className: 'dsn-input',
              type: 'text',
              value: channel.target ?? 'weixin',
              placeholder: t('channels.hermes.targetPlaceholder'),
              spellCheck: false,
              autoComplete: 'off',
              onChange: (event) => update({ target: event.target.value }),
            }),
          ),
          h(
            'label',
            { className: 'dsn-field' },
            h('span', { className: 'dsn-field-label' }, t('channels.hermes.command')),
            h('input', {
              className: 'dsn-input',
              type: 'text',
              value: channel.command ?? '',
              placeholder: t('channels.hermes.commandPlaceholder'),
              spellCheck: false,
              autoComplete: 'off',
              onChange: (event) => update({ command: event.target.value }),
            }),
          ),
          h(
            'label',
            { className: 'dsn-field' },
            h('span', { className: 'dsn-field-label' }, t('channels.hermes.prefix')),
            h('input', {
              className: 'dsn-input',
              type: 'text',
              value: channel.prefix ?? '',
              placeholder: t('channels.hermes.prefixPlaceholder'),
              spellCheck: false,
              autoComplete: 'off',
              onChange: (event) => update({ prefix: event.target.value }),
            }),
            h('span', { className: 'dsn-hint' }, t('channels.hermes.prefixHint')),
          ),
        ),
        h('p', { className: 'dsn-hint' }, t('channels.hermes.hint')),
      )
      const commandFields = h(
        React.Fragment,
        null,
        h(
          'div',
          { className: 'dsn-fields' },
          h(
            'label',
            { className: 'dsn-field' },
            h('span', { className: 'dsn-field-label' }, t('channels.webhook.nameLabel')),
            h('input', {
              className: 'dsn-input',
              type: 'text',
              value: channel.name ?? '',
              placeholder: t('channels.webhook.namePlaceholder'),
              onChange: (event) => update({ name: event.target.value }),
            }),
          ),
          h(
            'label',
            { className: 'dsn-field' },
            h('span', { className: 'dsn-field-label' }, t('channels.command.line')),
            h('input', {
              className: 'dsn-input',
              type: 'text',
              'data-field': 'command-line',
              value: channel.commandLine ?? '',
              placeholder: t('channels.command.linePlaceholder'),
              spellCheck: false,
              autoComplete: 'off',
              onChange: (event) => update({ commandLine: event.target.value }),
            }),
          ),
          h(
            'label',
            { className: 'dsn-field' },
            h('span', { className: 'dsn-field-label' }, t('channels.command.timeout')),
            h('input', {
              className: 'dsn-input',
              type: 'number',
              'data-field': 'command-timeout',
              min: 1000,
              max: 120000,
              step: 1000,
              value: channel.timeoutMs ?? 15000,
              onChange: (event) => update({ timeoutMs: normalizeTimeout(event.target.value) }),
            }),
          ),
        ),
        h('p', { className: 'dsn-hint' }, t('channels.command.hint')),
      )

      return h(
        'section',
        { className: `dsn-card${channel.enabled ? '' : ' dsn-card-off'}` },
        h(
          'div',
          { className: 'dsn-card-head' },
          h(
            'div',
            { className: 'dsn-card-title-wrap' },
            h(
              'div',
              { className: 'dsn-card-title-row' },
              h('span', { className: 'dsn-card-title' }, title),
              h('span', { className: 'dsn-chip' }, t(isSystem ? 'channel.system' : isHermes ? 'channel.hermes' : isCommand ? 'channel.command' : 'channel.webhook')),
            ),
            h('p', { className: 'dsn-card-desc' }, t(isSystem ? 'channels.system.desc' : isHermes ? 'channels.hermes.desc' : isCommand ? 'channels.command.desc' : 'channels.webhook.desc')),
          ),
          h(
            'div',
            { className: 'dsn-card-controls' },
            h(Switch, {
              checked: channel.enabled,
              label: channel.enabled ? 'Disable channel' : 'Enable channel',
              onChange: (value) => update({ enabled: value }),
            }),
            h(
              IconButton,
              {
                className: 'dsn-icon-btn-sm',
                label: testing ? 'Sending' : 'Send test',
                'data-action': 'test-channel',
                disabled: Boolean(testing),
                onClick: () => onTest(channel),
              },
              h(IconSend, { size: 16 }),
            ),
            !isSystem
              ? h(
                  IconButton,
                  {
                    className: 'dsn-icon-btn-sm',
                    label: 'Delete',
                    'data-action': 'remove-channel',
                    onClick: () => onRemove(channel.id),
                  },
                  h(IconTrash, { size: 16 }),
                )
              : null,
          ),
        ),
        isSystem
          ? h(
              React.Fragment,
              null,
              h(
                'div',
                { className: 'dsn-status', 'data-tone': systemInfo?.available ? 'ok' : 'warn' },
                h('span', { className: 'dsn-status-dot', 'aria-hidden': true }),
                h('span', { className: 'dsn-status-text' }, systemText),
              ),
              h('p', { className: 'dsn-hint' }, t('channels.system.blockHint')),
              h(
                'label',
                { className: 'dsn-field' },
                h('span', { className: 'dsn-field-label' }, t('channels.system.duration')),
                h('input', {
                  className: 'dsn-input',
                  type: 'number',
                  min: 0,
                  max: 600000,
                  step: 1000,
                  value: channel.durationMs ?? 0,
                  onChange: (event) => update({ durationMs: normalizeDuration(event.target.value) }),
                }),
                h('span', { className: 'dsn-hint' }, t('channels.system.durationHint')),
              ),
            )
          : isHermes
            ? hermesFields
            : isCommand
              ? commandFields
              : h(
              'div',
              { className: 'dsn-fields' },
              h(
                'label',
                { className: 'dsn-field' },
                h('span', { className: 'dsn-field-label' }, t('channels.webhook.nameLabel')),
                h('input', {
                  className: 'dsn-input',
                  type: 'text',
                  value: channel.name ?? '',
                  placeholder: t('channels.webhook.namePlaceholder'),
                  onChange: (event) => update({ name: event.target.value }),
                }),
              ),
              h(
                'label',
                { className: 'dsn-field' },
                h('span', { className: 'dsn-field-label' }, t('channels.webhook.url')),
                h('input', {
                  className: 'dsn-input',
                  type: 'url',
                  value: channel.url ?? '',
                  placeholder: t('channels.webhook.urlPlaceholder'),
                  spellCheck: false,
                  autoComplete: 'off',
                  onChange: (event) => update({ url: event.target.value }),
                }),
              ),
              h(
                'label',
                { className: 'dsn-field' },
                h('span', { className: 'dsn-field-label' }, t('channels.webhook.method')),
                h(
                  'select',
                  {
                    className: 'dsn-input',
                    'data-field': 'method',
                    value: normalizeMethod(channel.method),
                    onChange: (event) => update({ method: event.target.value }),
                  },
                  ['POST', 'PUT', 'PATCH'].map((method) =>
                    h('option', { key: method, value: method }, method),
                  ),
                ),
              ),
              h(
                'label',
                { className: 'dsn-field' },
                h('span', { className: 'dsn-field-label' }, t('channels.webhook.format')),
                h(
                  'select',
                  {
                    className: 'dsn-input',
                    'data-field': 'format',
                    value: normalizeFormat(channel.format),
                    onChange: (event) => update({ format: event.target.value }),
                  },
                  ['auto', 'json', 'markdown', 'text', 'template'].map((format) =>
                    h(
                      'option',
                      { key: format, value: format },
                      t(`channels.webhook.format.${format}`),
                    ),
                  ),
                ),
                h('span', { className: 'dsn-hint' }, t('channels.webhook.formatHint')),
              ),
              normalizeFormat(channel.format) === 'template'
                ? h(
                    'label',
                    { className: 'dsn-field' },
                    h('span', { className: 'dsn-field-label' }, t('channels.webhook.template')),
                    h('textarea', {
                      className: 'dsn-textarea',
                      'data-field': 'template',
                      rows: 4,
                      value: channel.bodyTemplate ?? '',
                      placeholder: t('channels.webhook.templatePlaceholder'),
                      spellCheck: false,
                      onChange: (event) => update({ bodyTemplate: event.target.value }),
                    }),
                    h('span', { className: 'dsn-hint' }, t('channels.webhook.templateHint')),
                  )
                : null,
              h(
                'label',
                { className: 'dsn-field' },
                h('span', { className: 'dsn-field-label' }, t('channels.webhook.headers')),
                h('textarea', {
                  className: 'dsn-textarea',
                  rows: 3,
                  value: channel.headersText ?? '',
                  placeholder: t('channels.webhook.headersPlaceholder'),
                  spellCheck: false,
                  onChange: (event) => update({ headersText: event.target.value }),
                }),
                h('span', { className: 'dsn-hint' }, t('channels.webhook.headersHint')),
              ),
            ),
        testResult
          ? h(
              'div',
              {
                className: 'dsn-test-result',
                role: 'status',
                'aria-live': 'polite',
                'data-tone': testResult.state === 'fail' ? 'error' : testResult.state === 'ok' ? 'ok' : 'pending',
              },
              testResult.state === 'pending'
                ? t('channels.testing')
                : testResult.state === 'ok'
                  ? channel.enabled
                    ? t('channels.testOk')
                    : t('channels.testOkDisabled')
                  : t('channels.testFail', { message: testResult.message || '' }),
            )
          : null,
        isSystem && testResult && testResult.state === 'ok'
          ? h('div', { className: 'dsn-hint', role: 'status', 'aria-live': 'polite' }, t('channels.system.testOkHint'))
          : null,
        isHermes && testResult && testResult.state === 'ok'
          ? h('div', { className: 'dsn-hint', role: 'status', 'aria-live': 'polite' }, t('channels.hermes.testOkHint'))
          : null,
        isHermes && testResult && testResult.state === 'fail' && testResult.code === 'session-not-ready'
          ? h(
              'div',
              { className: 'dsn-hint', 'data-tone': 'warn', role: 'status', 'aria-live': 'polite' },
              t('channels.hermes.sessionNotReady'),
            )
          : null,
      )
    }

    /* ---------- recent deliveries ---------- */

    function RecentBlock({ recent, t }) {
      const list = Array.isArray(recent) ? recent : []
      return h(
        'section',
        { className: 'dsn-recent' },
        h('h3', { className: 'dsn-subtitle' }, t('channels.recent')),
        list.length === 0
          ? h('p', { className: 'dsn-hint' }, t('channels.recentEmpty'))
          : h(
              'ul',
              { className: 'dsn-recent-list' },
              list.slice(0, 8).map((entry) =>
                h(
                  'li',
                  { key: entry.id ?? `${entry.at}-${entry.channelId}`, className: 'dsn-recent-row' },
                  h('span', { className: 'dsn-recent-time' }, formatTime(entry.at)),
                  h(
                    'span',
                    { className: 'dsn-recent-kind' },
                    KIND_KEYS[entry.kind] ? t(KIND_KEYS[entry.kind]) : String(entry.kind ?? ''),
                  ),
                  h(
                    'span',
                    { className: 'dsn-recent-channel' },
                    entry.channelType === 'system'
                      ? t('channel.system')
                      : entry.channelType === 'hermes'
                        ? t('channel.hermes')
                        : entry.channelType === 'command'
                          ? t('channel.command')
                          : entry.channelType === 'webhook'
                            ? t('channel.webhook')
                            : String(entry.channelId ?? ''),
                  ),
                  h(
                    'span',
                    { className: 'dsn-recent-state', 'data-tone': entry.ok ? 'ok' : 'error' },
                    entry.ok
                      ? t('channels.recentOk')
                      : `${t('channels.recentFail')}${entry.error ? `: ${entry.error}` : ''}`,
                  ),
                ),
              ),
            ),
      )
    }

    /* ---------- panel ---------- */

    function Panel({ t, onBack }) {
      const mounted = useRef(true)
      const editVersion = useRef(0)
      const loadSeq = useRef(0)
      const [server, setServer] = useState(null)
      const [draft, setDraft] = useState(null)
      const [dirty, setDirty] = useState(false)
      const [phase, setPhase] = useState('loading')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState(null)
      const [tab, setTab] = useState('channels')
      const [saving, setSaving] = useState(false)
      const [testing, setTesting] = useState(null)
      const [testResults, setTestResults] = useState({})
      const [addOpen, setAddOpen] = useState(false)

      useEffect(() => {
        mounted.current = true
        return () => {
          mounted.current = false
        }
      }, [])

      const load = useCallback(async () => {
        const seq = ++loadSeq.current
        const version = editVersion.current
        setPhase('loading')
        setError('')
        try {
          const response = await fetch(API, {
            method: 'GET',
            headers: { accept: 'application/json' },
            credentials: 'include',
          })
          const payload = await response.json().catch(() => null)
          if (!response.ok || !payload || payload.ok !== true) {
            throw new Error(payload?.error || `HTTP ${response.status}`)
          }
          if (!mounted.current || seq !== loadSeq.current) return
          setServer(payload)
          if (editVersion.current === version) {
            setDraft(configToDraft(payload.config))
            setDirty(false)
            setTestResults({})
          }
          setPhase('ready')
        } catch (caught) {
          if (!mounted.current || seq !== loadSeq.current) return
          setError(errorMessage(caught))
          setPhase('error')
        }
      }, [])

      useEffect(() => {
        void load()
      }, [load])

      /** Refresh only the read-only recent/system summary; never replace the draft. */
      const pollRecent = useCallback(async () => {
        try {
          const response = await fetch(API, {
            method: 'GET',
            headers: { accept: 'application/json' },
            credentials: 'include',
          })
          if (!response.ok) return
          const payload = await response.json().catch(() => null)
          if (!payload || payload.ok !== true || !mounted.current) return
          setServer((previous) =>
            previous
              ? {
                  ...previous,
                  recent: payload.recent ?? previous.recent,
                  system: payload.system ?? previous.system,
                  hermes: payload.hermes ?? previous.hermes,
                }
              : previous,
          )
        } catch {
          /* periodic refresh is best-effort */
        }
      }, [])

      useEffect(() => {
        if (typeof setInterval !== 'function') return undefined
        const timer = setInterval(() => {
          if (typeof document !== 'undefined' && document.hidden) return
          void pollRecent()
        }, 15000)
        return () => clearInterval(timer)
      }, [pollRecent])

      const editDraft = useCallback((updater) => {
        editVersion.current += 1
        setDraft((previous) => {
          if (!previous) return previous
          const next = updater(previous)
          return next
        })
        setDirty(true)
        setNotice(null)
      }, [])

      const changeChannel = useCallback(
        (nextChannel) => {
          setTestResults((previous) => {
            if (!(nextChannel.id in previous)) return previous
            const next = { ...previous }
            delete next[nextChannel.id]
            return next
          })
          editDraft((previous) => ({
            ...previous,
            channels: previous.channels.map((channel) =>
              channel.id === nextChannel.id ? nextChannel : channel,
            ),
          }))
        },
        [editDraft],
      )

      const addWebhook = useCallback(() => {
        editDraft((previous) => {
          const ids = new Set(previous.channels.map((channel) => channel.id))
          let id = `webhook-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
          while (ids.has(id)) id = `${id}-${Math.random().toString(36).slice(2, 4)}`
          return {
            ...previous,
            channels: [
              ...previous.channels,
              {
                id,
                type: 'webhook',
                name: '',
                enabled: false,
                url: '',
                headersText: '',
                format: 'auto',
                method: 'POST',
                bodyTemplate: '',
              },
            ],
          }
        })
      }, [editDraft])

      const addCommand = useCallback(() => {
        editDraft((previous) => {
          const ids = new Set(previous.channels.map((channel) => channel.id))
          let id = `command-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
          while (ids.has(id)) id = `${id}-${Math.random().toString(36).slice(2, 4)}`
          return {
            ...previous,
            channels: [
              ...previous.channels,
              {
                id,
                type: 'command',
                name: '',
                enabled: false,
                url: '',
                headersText: '',
                format: 'auto',
                durationMs: 0,
                commandLine: '',
                timeoutMs: 15000,
              },
            ],
          }
        })
      }, [editDraft])

      const addHermes = useCallback(() => {
        editDraft((previous) => {
          const ids = new Set(previous.channels.map((channel) => channel.id))
          let id = `hermes-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
          while (ids.has(id)) id = `${id}-${Math.random().toString(36).slice(2, 4)}`
          return {
            ...previous,
            channels: [
              ...previous.channels,
              {
                id,
                type: 'hermes',
                name: '',
                enabled: false,
                url: '',
                headersText: '',
                format: 'auto',
                durationMs: 0,
                target: 'weixin',
                command: '',
                prefix: '[dsh-notify]',
              },
            ],
          }
        })
      }, [editDraft])

      const removeChannel = useCallback(
        (id) => {
          if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
            if (!window.confirm(t('channels.removeConfirm'))) return
          }
          editDraft((previous) => ({
            ...previous,
            channels: previous.channels.filter((channel) => channel.id !== id || channel.type === 'system'),
          }))
        },
        [editDraft, t],
      )

      const toggleEvent = useCallback(
        (id, value) => {
          editDraft((previous) => ({
            ...previous,
            events: { ...previous.events, [id]: value },
          }))
        },
        [editDraft],
      )

      const save = useCallback(async () => {
        if (!draft || saving) return
        const invalid = validateDraft(draft, t)
        if (invalid) {
          setNotice({ tone: 'error', text: invalid })
          return
        }
        const version = editVersion.current
        setSaving(true)
        setNotice(null)
        setError('')
        try {
          const response = await fetch(API, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ op: 'save', ...draftToConfig(draft) }),
          })
          const payload = await response.json().catch(() => null)
          if (!response.ok || !payload || payload.ok !== true) {
            throw new Error(payload?.error || `HTTP ${response.status}`)
          }
          if (!mounted.current) return
          setServer((previous) => ({ ...(previous ?? {}), ...payload }))
          setPhase('ready')
          if (editVersion.current === version) {
            setDraft(configToDraft(payload.config))
            setDirty(false)
            setNotice({ tone: 'ok', text: t('panel.saved') })
          } else {
            setDirty(true)
            setNotice({ tone: 'warn', text: t('panel.savedOlder') })
          }
        } catch (caught) {
          if (mounted.current) {
            setNotice({ tone: 'error', text: t('common.error', { message: errorMessage(caught) }) })
          }
        } finally {
          if (mounted.current) setSaving(false)
        }
      }, [draft, saving, t])

      const testChannel = useCallback(
        async (channel) => {
          if (testing) return
          setTesting(channel.id)
          setTestResults((previous) => ({ ...previous, [channel.id]: { state: 'pending', message: '' } }))
          try {
            const response = await fetch(API, {
              method: 'POST',
              headers: { 'content-type': 'application/json', accept: 'application/json' },
              credentials: 'include',
              body: JSON.stringify({ op: 'test', channel: draftToChannel(channel) }),
            })
            const payload = await response.json().catch(() => null)
            if (!response.ok || !payload || payload.ok !== true) {
              throw new Error(payload?.error || `HTTP ${response.status}`)
            }
            if (!mounted.current) return
            const result = payload.result ?? {}
            setTestResults((previous) => ({
              ...previous,
              [channel.id]: {
                state: result.ok ? 'ok' : 'fail',
                message: result.error || '',
                code: result.code,
              },
            }))
            setServer((previous) =>
              previous
                ? {
                    ...previous,
                    recent: payload.recent ?? previous.recent,
                    system: payload.system ?? previous.system,
                    hermes: payload.hermes ?? previous.hermes,
                  }
                : previous,
            )
          } catch (caught) {
            if (!mounted.current) return
            setTestResults((previous) => ({
              ...previous,
              [channel.id]: { state: 'fail', message: errorMessage(caught) },
            }))
          } finally {
            if (mounted.current) setTesting(null)
          }
        },
        [testing],
      )

      const handleBack = () => {
        if (!onBack) return
        if (dirty && typeof window !== 'undefined' && typeof window.confirm === 'function') {
          if (!window.confirm(t('panel.discardConfirm'))) return
        }
        onBack()
      }

      const header = h(
        'header',
        { className: 'dsn-header' },
        h(
          'div',
          { className: 'dsn-heading' },
          h('div', { className: 'dsn-logo' }, h(IconBell, { size: 22 })),
          h(
            'div',
            { className: 'dsn-title-wrap' },
            h('h2', { className: 'dsn-title' }, t('panel.title')),
            h('div', { className: 'dsn-sub' }, t('panel.subtitle')),
          ),
        ),
        h(
          'div',
          { className: 'dsn-head-actions' },
          onBack
            ? h(
                IconButton,
                {
                  label: 'Back',
                  'data-action': 'back',
                  onClick: handleBack,
                },
                h(IconArrowLeft, { size: 18 }),
              )
            : null,
          h(
            IconButton,
            {
              label: phase === 'loading' ? 'Refreshing' : 'Refresh',
              'data-action': 'refresh',
              disabled: saving || dirty || !draft || phase === 'loading',
              onClick: () => void load(),
            },
            h(IconRefresh, { size: 18 }),
          ),
          h(
            IconButton,
            {
              className: 'dsn-icon-btn-primary',
              label: saving ? 'Saving' : 'Save',
              'data-action': 'save',
              disabled: saving || !dirty || !draft,
              onClick: () => void save(),
            },
            h(IconCheck, { size: 18 }),
          ),
        ),
      )

      if (!draft) {
        return h(
          'div',
          { className: 'dsn-root' },
          h(
            'div',
            { className: 'dsn-page' },
            header,
            phase === 'error'
              ? h(
                  'div',
                  { className: 'dsn-empty' },
                  h('div', { className: 'dsn-empty-title' }, t('panel.loadError', { message: error })),
                  h(
                    IconButton,
                    {
                      label: 'Retry',
                      'data-action': 'retry',
                      onClick: () => void load(),
                    },
                    h(IconRefresh, { size: 18 }),
                  ),
                )
              : h(
                  'div',
                  { className: 'dsn-empty' },
                  h('div', { className: 'dsn-skeleton' }),
                  h('div', { className: 'dsn-hint' }, t('panel.loading')),
                ),
          ),
        )
      }

      const enabledCount = draft.channels.filter((channel) => channel.enabled).length
      const hermesInfoFor = (channel) => server?.hermes?.[channel.id] ?? server?.hermes?.['']
      const deliverableCount = draft.channels.filter((channel) => {
        if (!channel.enabled) return false
        if (channel.type === 'system') return server?.system?.available === true
        if (channel.type === 'hermes') return hermesInfoFor(channel)?.available === true
        if (channel.type === 'command') return String(channel.commandLine ?? '').trim() !== ''
        return true
      }).length
      const addTypeOption = (type, label, Icon, add) =>
        h(
          IconButton,
          {
            key: type,
            className: 'dsn-add-option',
            label,
            'data-add-type': type,
            onClick: () => {
              add()
              setAddOpen(false)
            },
          },
          h(Icon, { size: 18 }),
        )

      const channelsView = h(
        'div',
        { className: 'dsn-view' },
        h('p', { className: 'dsn-section-sub' }, t('channels.sub')),
        enabledCount === 0
          ? h('div', { className: 'dsn-warning' }, t('channels.disabledNote'))
          : deliverableCount === 0
            ? h('div', { className: 'dsn-warning', 'data-tone': 'warn' }, t('channels.unavailableNote'))
            : null,
        h(
          'div',
          { className: 'dsn-channel-list' },
          draft.channels.map((channel) =>
            h(ChannelCard, {
              key: channel.id,
              channel,
              t,
              systemInfo: server?.system,
              hermesInfo: hermesInfoFor(channel),
              testing: testing === channel.id,
              testResult: testResults[channel.id],
              onChange: changeChannel,
              onRemove: removeChannel,
              onTest: (item) => void testChannel(item),
            }),
          ),
        ),
        h(
          'div',
          { className: 'dsn-add-row' },
          h(
            IconButton,
            {
              label: addOpen ? 'Close' : 'Add channel',
              'data-action': 'add-channel',
              'aria-expanded': addOpen ? 'true' : 'false',
              'aria-controls': 'dsn-add-picker',
              onClick: () => setAddOpen((open) => !open),
            },
            h(IconPlus, { size: 18 }),
          ),
        ),
        addOpen
          ? h(
              'div',
              { className: 'dsn-add-picker', id: 'dsn-add-picker' },
              h('p', { className: 'dsn-hint' }, t('channels.addHint')),
              h(
                'div',
                { className: 'dsn-add-options' },
                addTypeOption('webhook', 'Add webhook', IconGlobe, addWebhook),
                addTypeOption('hermes', 'Add Hermes WeChat', IconChat, addHermes),
                addTypeOption('command', 'Add command', IconTerminal, addCommand),
              ),
            )
          : null,
        h(RecentBlock, { recent: server?.recent, t }),
      )

      const eventsView = h(
        'div',
        { className: 'dsn-view' },
        h('p', { className: 'dsn-section-sub' }, t('events.sub')),
        h(
          'div',
          { className: 'dsn-event-list' },
          EVENT_DEFS.map((definition) => {
            const title = t(`events.${definition.id}.title`)
            return h(
              'section',
              { key: definition.id, className: 'dsn-card dsn-event-row' },
              h(
                'div',
                { className: 'dsn-event-text' },
                h(
                  'div',
                  { className: 'dsn-card-title-row' },
                  h('span', { className: 'dsn-card-title' }, title),
                  definition.defaultOn ? h('span', { className: 'dsn-chip' }, t('events.defaultBadge')) : null,
                ),
                h('p', { className: 'dsn-card-desc' }, t(`events.${definition.id}.desc`)),
              ),
              h(Switch, {
                checked: eventEnabled(draft.events, definition.id),
                label: eventEnabled(draft.events, definition.id) ? 'Disable event' : 'Enable event',
                onChange: (value) => toggleEvent(definition.id, value),
              }),
            )
          }),
        ),
        h('p', { className: 'dsn-hint dsn-footer-note' }, t('events.footer')),
      )

      const tabs = h(
        'div',
        { className: 'dsn-toolbar' },
        h(
          'div',
          { className: 'dsn-segmented', role: 'group', 'aria-label': 'Notification sections' },
          h(
            IconButton,
            {
              label: 'Channels',
              'data-tab': 'channels',
              'aria-pressed': tab === 'channels' ? 'true' : 'false',
              className: 'dsn-tab',
              'data-active': tab === 'channels' ? 'true' : 'false',
              onClick: () => setTab('channels'),
            },
            h(IconLayers, { size: 16 }),
          ),
          h(
            IconButton,
            {
              label: 'Events',
              'data-tab': 'events',
              'aria-pressed': tab === 'events' ? 'true' : 'false',
              className: 'dsn-tab',
              'data-active': tab === 'events' ? 'true' : 'false',
              onClick: () => setTab('events'),
            },
            h(IconZap, { size: 16 }),
          ),
        ),
        dirty ? h('span', { className: 'dsn-dirty' }, t('panel.unsaved')) : null,
      )

      return h(
        'div',
        { className: 'dsn-root' },
        h(
          'div',
          { className: 'dsn-page' },
          header,
          notice
            ? h(
                'div',
                {
                  className: 'dsn-warning',
                  'data-tone': notice.tone,
                  role: notice.tone === 'error' ? 'alert' : 'status',
                  'aria-live': notice.tone === 'error' ? 'assertive' : 'polite',
                },
                notice.text,
              )
            : null,
          error && phase === 'error'
            ? h(
                'div',
                { className: 'dsn-warning', 'data-tone': 'error', role: 'alert' },
                t('panel.loadError', { message: error }),
              )
            : null,
          tabs,
          tab === 'channels' ? channelsView : eventsView,
          h('p', { className: 'dsn-hint dsn-footer-note' }, t('footer.note')),
        ),
      )
    }

    /* ---------- styles ---------- */

    const CSS = `
.dsn-root{container-type:inline-size;min-width:0;width:100%;height:100%;overflow:auto;box-sizing:border-box;background:var(--dsw-alias-bg-base,#fafafa);color:var(--dsw-alias-label-primary,#1a1a1a);font-size:14px;line-height:1.5;font-family:var(--dsw-font-family,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif);-webkit-font-smoothing:antialiased}
.dsn-root *{box-sizing:border-box}
.dsn-page{max-width:960px;margin:0 auto;padding:28px 32px 56px;display:flex;flex-direction:column;gap:16px}
.dsn-header{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
.dsn-heading{display:flex;align-items:center;gap:12px;min-width:0}
.dsn-logo{width:42px;height:42px;border-radius:12px;display:flex;align-items:center;justify-content:center;flex:none;background:var(--dsw-alias-bg-layer-2,#f0f1f3);border:1px solid var(--dsw-alias-border-l1,#e6e6e6);color:var(--dsw-alias-brand-primary,#4d6bfe)}
.dsn-title-wrap{display:flex;flex-direction:column;gap:2px;min-width:0}
.dsn-title{font-size:21px;font-weight:650;letter-spacing:-.01em;color:var(--dsw-alias-label-primary,#1a1a1a);line-height:1.3;margin:0}
.dsn-sub{font-size:12.5px;color:var(--dsw-alias-label-secondary,#6b6b6b)}
.dsn-head-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dsn-icon-btn{display:inline-flex;align-items:center;justify-content:center;flex:none;width:32px;height:32px;padding:0;border:1px solid transparent;border-radius:9px;background:transparent;color:var(--dsw-alias-label-secondary,#555);cursor:pointer;transition:background .15s ease,border-color .15s ease,color .15s ease}
.dsn-icon-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2,#f5f5f5));color:var(--dsw-alias-label-primary,#1a1a1a)}
.dsn-icon-btn:disabled{opacity:.45;cursor:default}
.dsn-icon-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:2px}
.dsn-icon-btn svg{display:block}
.dsn-icon-btn-primary{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#4d6bfe));color:var(--dsw-alias-label-primary-foreground,#fff)}
.dsn-icon-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#4d6bfe)));color:var(--dsw-alias-label-primary-foreground,#fff)}
.dsn-icon-btn-sm{width:28px;height:28px}
.dsn-icon-btn-sm svg{width:16px;height:16px}
.dsn-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:34px;padding:0 12px;border:1px solid var(--dsw-alias-border-l1,#e2e2e2);border-radius:9px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-secondary,#555);font:inherit;font-size:12.5px;font-weight:500;cursor:pointer;white-space:nowrap;transition:background .15s ease,border-color .15s ease,color .15s ease}
.dsn-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2,#f5f5f5);color:var(--dsw-alias-label-primary,#1a1a1a);border-color:var(--dsw-alias-border-l2,#d0d0d0)}
.dsn-btn:disabled{opacity:.55;cursor:default}
.dsn-btn-ghost{border-color:transparent;background:transparent}
.dsn-btn-sm{height:30px;padding:0 10px;font-size:12px}
.dsn-btn-primary{border-color:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#4d6bfe));background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#4d6bfe));color:var(--dsw-alias-label-primary-foreground,#fff)}
.dsn-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#4d6bfe)));color:var(--dsw-alias-label-primary-foreground,#fff)}
.dsn-btn:focus-visible,.dsn-tab:focus-visible,.dsn-switch:focus-visible,.dsn-input:focus-visible,.dsn-textarea:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:2px}
.dsn-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.dsn-segmented{display:inline-flex;gap:2px;padding:4px;border-radius:10px;background:var(--dsw-alias-bg-layer-2,#f0f1f3);border:1px solid transparent}
.dsn-tab{border:0;background:transparent;color:var(--dsw-alias-label-secondary,#6b6b6b);font:inherit;padding:0;width:34px;height:34px;border-radius:7px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;transition:background .15s ease,color .15s ease}
.dsn-tab:hover{color:var(--dsw-alias-label-primary,#1a1a1a)}
.dsn-tab[data-active="true"]{background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1a1a1a);font-weight:600;box-shadow:0 1px 2px color-mix(in srgb,var(--dsw-alias-label-primary,#1a1a1a) 10%,transparent)}
.dsn-dirty{font-size:12px;color:var(--dsw-alias-state-warn-primary,#d97706)}
.dsn-view{display:flex;flex-direction:column;gap:14px;min-width:0}
.dsn-section-sub{font-size:12.5px;color:var(--dsw-alias-label-secondary,#6b6b6b);margin:0}
.dsn-channel-list,.dsn-event-list{display:flex;flex-direction:column;gap:12px;min-width:0}
.dsn-card{background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l1,#e6e6e6);border-radius:14px;padding:14px 16px;display:flex;flex-direction:column;gap:12px;min-width:0}
.dsn-card-off{border-style:dashed}
.dsn-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}
.dsn-card-title-wrap{display:flex;flex-direction:column;gap:4px;min-width:0}
.dsn-card-title-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.dsn-card-title{font-size:14px;font-weight:650;color:var(--dsw-alias-label-primary,#1a1a1a);line-height:1.4;overflow-wrap:anywhere}
.dsn-card-desc{font-size:12px;color:var(--dsw-alias-label-tertiary,#8a8a8a);margin:0;line-height:1.55}
.dsn-chip{display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,#e6e6e6);background:var(--dsw-alias-bg-layer-2,#f0f1f3);font-size:11px;color:var(--dsw-alias-label-secondary,#6b6b6b);white-space:nowrap}
.dsn-card-controls{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dsn-fields{display:flex;flex-direction:column;gap:10px;min-width:0}
.dsn-field{display:flex;flex-direction:column;gap:5px;font-size:12px;color:var(--dsw-alias-label-secondary,#6b6b6b);min-width:0}
.dsn-field-label{font-size:12px;font-weight:500;color:var(--dsw-alias-label-secondary,#6b6b6b)}
.dsn-input,.dsn-textarea{width:100%;border:1px solid var(--dsw-alias-border-l1,#e2e2e2);border-radius:9px;background:var(--dsw-alias-bg-base,#fafafa);color:var(--dsw-alias-label-primary,#1a1a1a);font:inherit;font-size:13px;line-height:1.5;outline:0;padding:8px 10px;transition:border-color .15s ease,box-shadow .15s ease}
.dsn-textarea{resize:vertical;min-height:84px;font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:12px}
.dsn-input:focus,.dsn-textarea:focus{border-color:var(--dsw-alias-brand-primary,#4d6bfe);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary,#4d6bfe) 12%,transparent)}
.dsn-input::placeholder,.dsn-textarea::placeholder{color:var(--dsw-alias-label-tertiary,#9a9a9a)}
.dsn-hint{font-size:11.5px;color:var(--dsw-alias-label-tertiary,#8a8a8a);line-height:1.55;margin:0}
.dsn-hint[data-tone="warn"]{color:var(--dsw-alias-state-warn-primary,#d97706)}
.dsn-footer-note{margin-top:2px}
.dsn-status{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary,#6b6b6b);min-width:0}
.dsn-status-dot{width:7px;height:7px;border-radius:50%;flex:none;background:var(--dsw-alias-state-success-primary,#16a34a)}
.dsn-status[data-tone="warn"] .dsn-status-dot{background:var(--dsw-alias-state-warn-primary,#d97706)}
.dsn-status-text{overflow-wrap:anywhere}
.dsn-test-result{font-size:12px;line-height:1.5;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary,#6b6b6b)}
.dsn-test-result[data-tone="ok"]{color:var(--dsw-alias-state-success-primary,#16a34a)}
.dsn-test-result[data-tone="error"]{color:var(--dsw-alias-state-error-primary,#e5484d)}
.dsn-test-result[data-tone="pending"]{color:var(--dsw-alias-label-tertiary,#8a8a8a)}
.dsn-warning{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:10px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1,#e6e6e6);background:var(--dsw-alias-bg-layer-1,#fff);font-size:12.5px;line-height:1.5;overflow-wrap:anywhere}
.dsn-warning[data-tone="warn"]{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d97706) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d97706) 7%,transparent);color:var(--dsw-alias-state-warn-primary,#d97706)}
.dsn-warning[data-tone="error"]{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#e5484d) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#e5484d) 7%,transparent);color:var(--dsw-alias-state-error-primary,#e5484d)}
.dsn-warning[data-tone="ok"]{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#16a34a) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#16a34a) 7%,transparent);color:var(--dsw-alias-state-success-primary,#16a34a)}
.dsn-add-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dsn-add-picker{display:flex;flex-direction:column;gap:8px;padding:12px;border:1px solid var(--dsw-alias-border-l1,#e6e6e6);border-radius:12px;background:var(--dsw-alias-bg-layer-1,#fff)}
.dsn-add-options{display:flex;flex-wrap:wrap;gap:8px}
.dsn-add-option{width:40px;height:40px;border:1px solid var(--dsw-alias-border-l1,#e6e6e6);border-radius:10px;background:var(--dsw-alias-bg-base,#fafafa);color:var(--dsw-alias-label-secondary,#6b6b6b);cursor:pointer;transition:background .15s ease,border-color .15s ease,color .15s ease}
.dsn-add-option:hover{border-color:var(--dsw-alias-border-l2,#d0d0d0);background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2,#f5f5f5))}
.dsn-add-option:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:2px}
.dsn-event-row{flex-direction:row;align-items:center;justify-content:space-between;gap:16px}
.dsn-event-text{display:flex;flex-direction:column;gap:4px;min-width:0}
.dsn-recent{display:flex;flex-direction:column;gap:8px;min-width:0}
.dsn-subtitle{font-size:13px;font-weight:650;color:var(--dsw-alias-label-primary,#1a1a1a);margin:6px 0 0}
.dsn-recent-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px;min-width:0}
.dsn-recent-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:7px 10px;border-radius:9px;background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l1,#e6e6e6);font-size:11.5px;color:var(--dsw-alias-label-secondary,#6b6b6b);min-width:0}
.dsn-recent-time{font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary,#8a8a8a);flex:none}
.dsn-recent-kind{font-weight:500;color:var(--dsw-alias-label-secondary,#6b6b6b);flex:none}
.dsn-recent-channel{color:var(--dsw-alias-label-tertiary,#8a8a8a);flex:none}
.dsn-recent-state{min-width:0;overflow-wrap:anywhere;flex:1 1 120px}
.dsn-recent-state[data-tone="ok"]{color:var(--dsw-alias-state-success-primary,#16a34a)}
.dsn-recent-state[data-tone="error"]{color:var(--dsw-alias-state-error-primary,#e5484d)}
.dsn-switch{box-sizing:border-box;position:relative;flex:0 0 auto;width:36px;height:20px;padding:2px;border:0;border-radius:999px;background:var(--dsw-alias-border-l3,#c9c9c9);cursor:pointer}
.dsn-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary,#4d6bfe)}
.dsn-switch:disabled{cursor:default;opacity:.5}
.dsn-switch-thumb{display:block;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-label-primary-foreground,#fff);transition:transform 120ms ease}
.dsn-switch[aria-checked="false"] .dsn-switch-thumb{background:var(--dsw-alias-switch-thumb,#fff)}
.dsn-switch[aria-checked="true"] .dsn-switch-thumb{transform:translateX(16px)}
.dsn-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;min-height:220px;padding:24px;text-align:center;color:var(--dsw-alias-label-secondary,#6b6b6b);background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l1,#e6e6e6);border-radius:14px}
.dsn-empty-title{font-size:12.5px;color:var(--dsw-alias-label-secondary,#6b6b6b);overflow-wrap:anywhere}
.dsn-skeleton{width:min(320px,80%);height:10px;border-radius:99px;background:linear-gradient(90deg,var(--dsw-alias-bg-layer-2,#f0f1f3),var(--dsw-alias-bg-layer-1,#fff),var(--dsw-alias-bg-layer-2,#f0f1f3));background-size:200% 100%;animation:dsn-shimmer 1.4s linear infinite}
@keyframes dsn-shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}
@media (prefers-reduced-motion: reduce){.dsn-skeleton{animation:none}.dsn-switch-thumb{transition:none}}
@media (max-width:720px){.dsn-page{padding:20px 18px 42px}.dsn-event-row{flex-direction:column;align-items:flex-start}.dsn-card-head{flex-direction:column}.dsn-card-controls{width:100%}}
`

    function installStyles() {
      const style = document.createElement('style')
      style.setAttribute('data-dsh-notify', '')
      style.textContent = CSS
      document.head.appendChild(style)
      return () => {
        style.remove()
      }
    }

    return {
      name: 'dsh-notify',
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'dsh-notify: dictionaries')
        const t = ctx.locale.bind(NS)
        ctx.effect(() => installStyles(), 'dsh-notify: styles')

        let layout
        try {
          layout = typeof ctx.get === 'function' ? ctx.get('layout') : undefined
        } catch {
          layout = undefined
        }
        const canGoBack = Boolean(layout && typeof layout.selectPanel === 'function')
        const goBack = () => {
          if (!canGoBack) return
          try {
            layout.selectPanel(null)
          } catch {
            /* ignore */
          }
        }

        ctx.effect(
          () =>
            ctx.slots.inject('sidebar.panellist', () =>
              ctx.slots.register(
                {
                  name: 'sidebar.panellist',
                  id: PANEL_ID,
                  order: 22,
                  label: () => 'Notifications',
                  locale: NS,
                },
                ({ size }) => h(IconBell, { size: typeof size === 'number' ? size : 16 }),
              ),
            ),
          'dsh-notify: sidebar entry',
        )

        ctx.effect(
          () =>
            ctx.slots.inject('main', () =>
              ctx.slots.register(
                {
                  name: 'main',
                  key: PANEL_ID,
                  locale: NS,
                },
                (props) => h(Panel, { ...props, t, onBack: canGoBack ? goBack : undefined }),
              ),
            ),
          'dsh-notify: main panel',
        )
      },
    }
  },
})
