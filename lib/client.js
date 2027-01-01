/**
 * dsh-notify — browser half.
 *
 * Sidebar entry "通知" opening the notification settings panel. The panel has
 * two parts:
 *   1. 通知渠道 (channels): native system notifications, JSON webhooks,
 *      local commands, and local Hermes sends.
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
    const AUTO_SAVE_DELAY_MS = 500

    const ZH = {
      'panel.title': '通知',
      'panel.subtitle': '对话完成时提醒你',
      'panel.back': '返回',
      'panel.refresh': '刷新',
      'panel.saved': '已保存',
      'panel.refreshing': '刷新中…',
      'panel.unsaved': '有未保存的更改',
      'panel.discardConfirm': '有未保存的更改，仍要离开？',
      'panel.loading': '正在读取通知设置…',
      'panel.loadError': '加载失败：{message}',
      'panel.retry': '重试',
      'tabs.label': '通知设置分区',
      'tabs.channels': '渠道',
      'tabs.channelsTitle': '通知渠道',
      'tabs.events': '事件',
      'tabs.eventsTitle': '通知事件',
      'channels.sub': '通知会发送到所有已启用的渠道。每个渠道可以单独测试。',
      'channels.system.name': '系统通知',
      'channels.system.desc': '在运行 DSH 的主机上弹出系统桌面通知；插件内置 Linux、macOS、Windows 原生适配，不依赖本机通知命令。',
      'channels.system.unavailable': '不可用：{reason}',
      'channels.system.available': '系统通知可用（{backend}）',
      'channels.system.unsupported': '当前平台（{platform}）不支持系统通知。',
      'channels.system.backend.dbus': 'Linux D-Bus',
      'channels.system.backend.terminalNotifier': 'macOS 通知中心',
      'channels.system.backend.snoretoast': 'Windows Toast',
      'channels.system.blockHint': '系统可能屏蔽桌面通知（勿扰模式、通知权限或通知中心设置）。点击“发送测试”后如果没有弹出，请检查系统通知设置。',
      'channels.system.testOkHint': '已发送；若系统没有弹出通知，可能被勿扰模式或通知权限屏蔽。',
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
      'channels.add': '添加',
      'channels.addTitle': '添加渠道',
      'channels.addHint': '选择要添加的通知渠道类型。',
      'channels.close': '关闭',
      'channels.closeTitle': '关闭类型选择',
      'channels.add.webhookLabel': 'Webhook',
      'channels.add.hermesLabel': '微信',
      'channels.add.commandLabel': '命令',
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
      'channels.webhook.format.auto': '自动',
      'channels.webhook.format.autoFull': '自动（依次尝试）',
      'channels.webhook.format.json': 'JSON',
      'channels.webhook.format.jsonFull': '通用 JSON',
      'channels.webhook.format.markdown': 'Markdown',
      'channels.webhook.format.markdownFull': 'Markdown（title + text）',
      'channels.webhook.format.text': '文本',
      'channels.webhook.format.textFull': '文本消息（content）',
      'channels.webhook.format.template': '模板',
      'channels.webhook.format.templateFull': '自定义模板',
      'channels.webhook.formatHint': '自动会依次尝试通用 JSON、Markdown、文本消息，直到接收端返回成功，并记住该 URL 可用的格式；自定义模板仅在显式选择时使用。',
      'channels.webhook.template': '请求体模板',
      'channels.webhook.templatePlaceholder': '{"text":"{{text}}"}',
      'channels.webhook.templateHint': '可用 {{title}}、{{body}}、{{text}}、{{event}}、{{sessionId}}、{{sessionTitle}}、{{workspace}}、{{turn}}、{{time}}、{{timeISO}}、{{payload}} 等占位符；字符串变量按 JSON 字符串转义，加 _raw 后缀则不转义。',
      'channels.webhook.templateEmpty': '已启用的 Webhook 选择自定义模板时，需要填写请求体模板。',
      'channels.enabled': '启用',
      'channels.test': '测试',
      'channels.testTitle': '发送测试',
      'channels.testing': '测试中',
      'channels.testingTitle': '正在发送测试',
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
      'panel.saved': 'Saved',
      'panel.refreshing': 'Refreshing…',
      'panel.unsaved': 'Unsaved changes',
      'panel.discardConfirm': 'You have unsaved changes. Leave anyway?',
      'panel.loading': 'Loading notification settings…',
      'panel.loadError': 'Could not load settings: {message}',
      'panel.retry': 'Retry',
      'tabs.label': 'Notification settings sections',
      'tabs.channels': 'Channels',
      'tabs.channelsTitle': 'Notification channels',
      'tabs.events': 'Events',
      'tabs.eventsTitle': 'Notification events',
      'channels.sub': 'Notifications go to every enabled channel. You can test each channel on its own.',
      'channels.system.name': 'System notification',
      'channels.system.desc': 'Show a native desktop notification on the DSH host; the plugin includes its own Linux, macOS, and Windows adapters without requiring local notifier commands.',
      'channels.system.unavailable': 'Unavailable: {reason}',
      'channels.system.available': 'System notifications ready ({backend})',
      'channels.system.unsupported': 'System notifications are not supported on {platform}.',
      'channels.system.backend.dbus': 'Linux D-Bus',
      'channels.system.backend.terminalNotifier': 'macOS Notification Center',
      'channels.system.backend.snoretoast': 'Windows Toast',
      'channels.system.blockHint': 'The system may block desktop notifications (Do Not Disturb, notification permission, or notification center settings). If Send test shows nothing, check those settings.',
      'channels.system.testOkHint': 'Sent; if no desktop notification appeared, the system may have blocked it (Do Not Disturb or notification permission).',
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
      'channels.add': 'Add',
      'channels.addTitle': 'Add channel',
      'channels.addHint': 'Choose the notification channel type to add.',
      'channels.close': 'Close',
      'channels.closeTitle': 'Close type picker',
      'channels.add.webhookLabel': 'Webhook',
      'channels.add.hermesLabel': 'Hermes',
      'channels.add.commandLabel': 'Command',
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
      'channels.webhook.format.auto': 'Auto',
      'channels.webhook.format.autoFull': 'Auto (try each)',
      'channels.webhook.format.json': 'JSON',
      'channels.webhook.format.jsonFull': 'Generic JSON',
      'channels.webhook.format.markdown': 'Markdown',
      'channels.webhook.format.markdownFull': 'Markdown (title + text)',
      'channels.webhook.format.text': 'Text',
      'channels.webhook.format.textFull': 'Text message (content)',
      'channels.webhook.format.template': 'Template',
      'channels.webhook.format.templateFull': 'Custom template',
      'channels.webhook.formatHint': 'Auto tries generic JSON, Markdown, then text until the receiver reports success, then remembers the working shape for that URL; the custom template is used only when selected explicitly.',
      'channels.webhook.template': 'Body template',
      'channels.webhook.templatePlaceholder': '{"text":"{{text}}"}',
      'channels.webhook.templateHint': 'Available placeholders include {{title}}, {{body}}, {{text}}, {{event}}, {{sessionId}}, {{sessionTitle}}, {{workspace}}, {{turn}}, {{time}}, {{timeISO}}, and {{payload}}. String values are JSON-escaped; add a _raw suffix for the unescaped text.',
      'channels.webhook.templateEmpty': 'An enabled webhook using the template format needs a body template.',
      'channels.enabled': 'Enable',
      'channels.test': 'Test',
      'channels.testTitle': 'Send test',
      'channels.testing': 'Testing',
      'channels.testingTitle': 'Sending test',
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

    function draftMatchesConfig(draft, config) {
      if (!draft || !config) return false
      const saved = configToDraft(config)
      return (
        JSON.stringify({ channels: draft.channels, events: draft.events }) ===
        JSON.stringify({ channels: saved.channels, events: saved.events })
      )
    }

    function mergeSavedChannels(draft, savedConfig, removedId) {
      const savedDraft = configToDraft(savedConfig)
      const previous = new Map(draft.channels.map((channel) => [channel.id, channel]))
      return {
        ...draft,
        channels: savedDraft.channels.map((savedChannel) => {
          if (savedChannel.id === removedId) return savedChannel
          const current = previous.get(savedChannel.id)
          return current ? { ...savedChannel, ...current } : savedChannel
        }),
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

    /* ---------- controls ---------- */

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
      const {
        channel,
        t,
        systemInfo,
        hermesInfo,
        testResult,
        testing,
        saving,
        onChange,
        onRemove,
        onTest,
        onToggle,
      } = props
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
      const safeId = String(channel.id ?? '').replace(/[^A-Za-z0-9_-]/g, '-')
      const controlId = (name) => `dsn-field-${safeId}-${name}`
      const field = (name, label, hint, renderControl) =>
        h(
          'div',
          { className: 'dsn-field' },
          h('label', { className: 'dsn-field-label', htmlFor: controlId(name) }, label),
          renderControl(controlId(name)),
          hint ? h('span', { className: 'dsn-hint' }, hint) : null,
        )
      const systemBackend =
        systemInfo?.backend === 'dbus'
          ? t('channels.system.backend.dbus')
          : systemInfo?.backend === 'terminal-notifier'
            ? t('channels.system.backend.terminalNotifier')
            : systemInfo?.backend === 'snoretoast'
              ? t('channels.system.backend.snoretoast')
              : String(systemInfo?.backend || '')
      const systemText = systemInfo?.available
        ? t('channels.system.available', { backend: systemBackend })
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
          field('name', t('channels.webhook.nameLabel'), null, (id) =>
            h('input', {
              id,
              disabled: saving,
              className: 'dsn-input',
              type: 'text',
              value: channel.name ?? '',
              placeholder: t('channels.hermes.namePlaceholder'),
              onChange: (event) => update({ name: event.target.value }),
            }),
          ),
          field('target', t('channels.hermes.target'), null, (id) =>
            h('input', {
              id,
              disabled: saving,
              className: 'dsn-input',
              type: 'text',
              value: channel.target ?? 'weixin',
              placeholder: t('channels.hermes.targetPlaceholder'),
              spellCheck: false,
              autoComplete: 'off',
              onChange: (event) => update({ target: event.target.value }),
            }),
          ),
          field('command', t('channels.hermes.command'), null, (id) =>
            h('input', {
              id,
              disabled: saving,
              className: 'dsn-input',
              type: 'text',
              value: channel.command ?? '',
              placeholder: t('channels.hermes.commandPlaceholder'),
              spellCheck: false,
              autoComplete: 'off',
              onChange: (event) => update({ command: event.target.value }),
            }),
          ),
          field('prefix', t('channels.hermes.prefix'), t('channels.hermes.prefixHint'), (id) =>
            h('input', {
              id,
              disabled: saving,
              className: 'dsn-input',
              type: 'text',
              value: channel.prefix ?? '',
              placeholder: t('channels.hermes.prefixPlaceholder'),
              spellCheck: false,
              autoComplete: 'off',
              onChange: (event) => update({ prefix: event.target.value }),
            }),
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
          field('name', t('channels.webhook.nameLabel'), null, (id) =>
            h('input', {
              id,
              disabled: saving,
              className: 'dsn-input',
              type: 'text',
              value: channel.name ?? '',
              placeholder: t('channels.webhook.namePlaceholder'),
              onChange: (event) => update({ name: event.target.value }),
            }),
          ),
          field('commandLine', t('channels.command.line'), null, (id) =>
            h('input', {
              id,
              disabled: saving,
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
          field('timeoutMs', t('channels.command.timeout'), null, (id) =>
            h('input', {
              id,
              disabled: saving,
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
              label: `${t('channels.enabled')} · ${title}`,
              disabled: Boolean(saving),
              onChange: (value) => onToggle(channel.id, value),
            }),
            h(
              'button',
              {
                type: 'button',
                className: 'dsn-btn dsn-btn-sm',
                disabled: Boolean(testing) || Boolean(saving),
                title: testing ? t('channels.testingTitle') : t('channels.testTitle'),
                'aria-label': testing ? t('channels.testingTitle') : t('channels.testTitle'),
                onClick: () => onTest(channel),
              },
              testing ? t('channels.testing') : t('channels.test'),
            ),
            !isSystem
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsn-btn dsn-btn-sm dsn-btn-ghost',
                    disabled: Boolean(saving),
                    onClick: () => onRemove(channel.id),
                  },
                  t('channels.remove'),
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
            )
          : isHermes
            ? hermesFields
            : isCommand
              ? commandFields
              : h(
                'div',
                { className: 'dsn-fields' },
                field('name', t('channels.webhook.nameLabel'), null, (id) =>
                  h('input', {
                    id,
                    disabled: saving,
                    className: 'dsn-input',
                    type: 'text',
                    value: channel.name ?? '',
                    placeholder: t('channels.webhook.namePlaceholder'),
                    onChange: (event) => update({ name: event.target.value }),
                  }),
                ),
                field('url', t('channels.webhook.url'), null, (id) =>
                  h('input', {
                    id,
                    disabled: saving,
                    className: 'dsn-input',
                    type: 'url',
                    value: channel.url ?? '',
                    placeholder: t('channels.webhook.urlPlaceholder'),
                    spellCheck: false,
                    autoComplete: 'off',
                    onChange: (event) => update({ url: event.target.value }),
                  }),
                ),
                field('method', t('channels.webhook.method'), null, (id) =>
                  h(
                    'select',
                    {
                      id,
                      disabled: saving,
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
                field('format', t('channels.webhook.format'), t('channels.webhook.formatHint'), (id) =>
                  h(
                    'select',
                    {
                      id,
                      disabled: saving,
                      className: 'dsn-input',
                      'data-field': 'format',
                      title: t(`channels.webhook.format.${normalizeFormat(channel.format)}Full`),
                      value: normalizeFormat(channel.format),
                      onChange: (event) => update({ format: event.target.value }),
                    },
                    ['auto', 'json', 'markdown', 'text', 'template'].map((format) =>
                      h(
                        'option',
                        {
                          key: format,
                          value: format,
                          title: t(`channels.webhook.format.${format}Full`),
                          'aria-label': t(`channels.webhook.format.${format}Full`),
                        },
                        t(`channels.webhook.format.${format}`),
                      ),
                    ),
                  ),
                ),
                normalizeFormat(channel.format) === 'template'
                  ? field('bodyTemplate', t('channels.webhook.template'), t('channels.webhook.templateHint'), (id) =>
                      h('textarea', {
                        id,
                        disabled: saving,
                        className: 'dsn-textarea',
                        'data-field': 'template',
                        rows: 4,
                        value: channel.bodyTemplate ?? '',
                        placeholder: t('channels.webhook.templatePlaceholder'),
                        spellCheck: false,
                        onChange: (event) => update({ bodyTemplate: event.target.value }),
                      }),
                    )
                  : null,
                field('headersText', t('channels.webhook.headers'), t('channels.webhook.headersHint'), (id) =>
                  h('textarea', {
                    id,
                    disabled: saving,
                    className: 'dsn-textarea',
                    rows: 3,
                    value: channel.headersText ?? '',
                    placeholder: t('channels.webhook.headersPlaceholder'),
                    spellCheck: false,
                    onChange: (event) => update({ headersText: event.target.value }),
                  }),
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
      const [phase, setPhase] = useState('loading')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState(null)
      const [tab, setTab] = useState('channels')
      const [saving, setSaving] = useState(false)
      const [testing, setTesting] = useState(null)
      const [testResults, setTestResults] = useState({})
      const [addOpen, setAddOpen] = useState(false)
      const savingRef = useRef(false)
      const draftRef = useRef(null)
      const autoSaveTimer = useRef(null)
      const pendingAutoSave = useRef(false)
      const flushAutoSaveRef = useRef(null)
      const dirty = Boolean(draft && server?.config && !draftMatchesConfig(draft, server.config))

      useEffect(() => {
        mounted.current = true
        return () => {
          mounted.current = false
          if (autoSaveTimer.current) {
            clearTimeout(autoSaveTimer.current)
            autoSaveTimer.current = null
          }
        }
      }, [])

      useEffect(() => {
        draftRef.current = draft
      }, [draft])

      useEffect(() => {
        if (!addOpen || typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
          return undefined
        }
        const onKeyDown = (event) => {
          if (event.key === 'Escape') setAddOpen(false)
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [addOpen])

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
          return updater(previous)
        })
        setNotice(null)
      }, [])

      const scheduleAutoSave = useCallback(() => {
        pendingAutoSave.current = true
        if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current)
        autoSaveTimer.current = setTimeout(() => {
          autoSaveTimer.current = null
          void flushAutoSaveRef.current?.()
        }, AUTO_SAVE_DELAY_MS)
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
          scheduleAutoSave()
        },
        [editDraft, scheduleAutoSave],
      )

      const persistConfig = useCallback(async (nextConfig, onSuccess) => {
        if (savingRef.current) return false
        savingRef.current = true
        setSaving(true)
        setNotice(null)
        setError('')
        try {
          const response = await fetch(API, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ op: 'save', ...nextConfig }),
          })
          const payload = await response.json().catch(() => null)
          if (!response.ok || !payload || payload.ok !== true) {
            throw new Error(payload?.error || `HTTP ${response.status}`)
          }
          if (!mounted.current) return false
          setServer((previous) => ({ ...(previous ?? {}), ...payload }))
          setPhase('ready')
          if (onSuccess) {
            setDraft((previous) => (previous ? onSuccess(previous, payload.config) : previous))
          }
          setNotice({ tone: 'ok', text: t('panel.saved') })
          return true
        } catch (caught) {
          if (mounted.current) {
            setNotice({ tone: 'error', text: t('common.error', { message: errorMessage(caught) }) })
          }
          return false
        } finally {
          savingRef.current = false
          if (mounted.current) setSaving(false)
        }
      }, [t])

      const flushAutoSave = useCallback(async () => {
        if (savingRef.current || !pendingAutoSave.current) return
        const current = draftRef.current
        if (!current) return
        pendingAutoSave.current = false
        const invalid = validateDraft(current, t)
        if (invalid) {
          setNotice({ tone: 'error', text: invalid })
          return
        }
        await persistConfig(draftToConfig(current), (_previous, savedConfig) =>
          configToDraft(savedConfig),
        )
      }, [persistConfig, t])

      useEffect(() => {
        flushAutoSaveRef.current = flushAutoSave
      }, [flushAutoSave])

      useEffect(() => {
        if (!saving) void flushAutoSaveRef.current?.()
      }, [saving])

      const saveChannelEnabled = useCallback(
        (channelId, value) => {
          if (savingRef.current || !draft || !server?.config) return
          const base = configToDraft(server.config)
          const target = base.channels.find((channel) => channel.id === channelId)
          if (!target) return
          const previousEnabled = target.enabled
          target.enabled = value
          const invalid = validateDraft(base, t)
          if (invalid) {
            setNotice({ tone: 'error', text: invalid })
            return
          }
          setDraft((previous) =>
            previous
              ? {
                  ...previous,
                  channels: previous.channels.map((channel) =>
                    channel.id === channelId ? { ...channel, enabled: value } : channel,
                  ),
                }
              : previous,
          )
          void persistConfig(draftToConfig(base), (previous, savedConfig) => {
            const saved = configToDraft(savedConfig).channels.find((channel) => channel.id === channelId)
            if (!saved) return previous
            return {
              ...previous,
              channels: previous.channels.map((channel) =>
                channel.id === channelId ? { ...channel, enabled: saved.enabled } : channel,
              ),
            }
          }).then((ok) => {
            if (ok || !mounted.current) return
            setDraft((previous) =>
              previous
                ? {
                    ...previous,
                    channels: previous.channels.map((channel) =>
                      channel.id === channelId ? { ...channel, enabled: previousEnabled } : channel,
                    ),
                  }
                : previous,
            )
          })
        },
        [draft, server, persistConfig, t],
      )

      const saveEventSwitch = useCallback(
        (id, value) => {
          if (savingRef.current || !draft || !server?.config) return
          const base = configToDraft(server.config)
          const previousValue = base.events[id]
          base.events = { ...base.events, [id]: value }
          setDraft((previous) =>
            previous
              ? { ...previous, events: { ...previous.events, [id]: value } }
              : previous,
          )
          void persistConfig(draftToConfig(base), (previous, savedConfig) => {
            const saved = configToDraft(savedConfig).events
            return {
              ...previous,
              events: { ...previous.events, [id]: saved[id] },
            }
          }).then((ok) => {
            if (ok || !mounted.current) return
            setDraft((previous) =>
              previous
                ? { ...previous, events: { ...previous.events, [id]: previousValue } }
                : previous,
            )
          })
        },
        [draft, server, persistConfig],
      )

      const addChannelDraft = useCallback(
        (draftChannel) => {
          if (savingRef.current || !draft || !server?.config) return
          const base = configToDraft(server.config)
          base.channels = [...base.channels, draftChannel]
          const invalid = validateDraft(base, t)
          if (invalid) {
            setNotice({ tone: 'error', text: invalid })
            return
          }
          void persistConfig(draftToConfig(base), (previous, savedConfig) => {
            const saved = configToDraft(savedConfig).channels.find((channel) => channel.id === draftChannel.id)
            if (!saved || previous.channels.some((channel) => channel.id === draftChannel.id)) return previous
            return { ...previous, channels: [...previous.channels, saved] }
          })
        },
        [draft, server, persistConfig, t],
      )

      const addWebhook = useCallback(() => {
        const ids = new Set((draft?.channels ?? []).map((channel) => channel.id))
        let id = `webhook-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
        while (ids.has(id)) id = `${id}-${Math.random().toString(36).slice(2, 4)}`
        addChannelDraft({
          id,
          type: 'webhook',
          name: '',
          enabled: false,
          url: '',
          headersText: '',
          format: 'auto',
          method: 'POST',
          bodyTemplate: '',
        })
      }, [draft, addChannelDraft])

      const addCommand = useCallback(() => {
        const ids = new Set((draft?.channels ?? []).map((channel) => channel.id))
        let id = `command-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
        while (ids.has(id)) id = `${id}-${Math.random().toString(36).slice(2, 4)}`
        addChannelDraft({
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
        })
      }, [draft, addChannelDraft])

      const addHermes = useCallback(() => {
        const ids = new Set((draft?.channels ?? []).map((channel) => channel.id))
        let id = `hermes-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
        while (ids.has(id)) id = `${id}-${Math.random().toString(36).slice(2, 4)}`
        addChannelDraft({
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
        })
      }, [draft, addChannelDraft])

      const removeChannel = useCallback(
        (id) => {
          if (savingRef.current) return
          if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
            if (!window.confirm(t('channels.removeConfirm'))) return
          }
          if (!draft || !server?.config) return
          const base = configToDraft(server.config)
          base.channels = base.channels.filter((channel) => channel.id !== id || channel.type === 'system')
          const invalid = validateDraft(base, t)
          if (invalid) {
            setNotice({ tone: 'error', text: invalid })
            return
          }
          void persistConfig(draftToConfig(base), (previous, savedConfig) =>
            mergeSavedChannels(previous, savedConfig, id),
          )
        },
        [draft, server, persistConfig, t],
      )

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
            ? h('button', { type: 'button', className: 'dsn-btn dsn-btn-ghost', onClick: handleBack }, t('panel.back'))
            : null,
          h(
            'button',
            {
              type: 'button',
              className: 'dsn-btn dsn-btn-ghost',
              disabled: saving || dirty || !draft || phase === 'loading',
              onClick: () => void load(),
            },
            phase === 'loading' ? t('panel.refreshing') : t('panel.refresh'),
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
                  h('button', { type: 'button', className: 'dsn-btn', onClick: () => void load() }, t('panel.retry')),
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
      const addTypeOption = (type, label, title, description, add) =>
        h(
          'button',
          {
            key: type,
            type: 'button',
            className: 'dsn-add-option',
            'data-add-type': type,
            title: `${title} — ${description}`,
            'aria-label': `${title} — ${description}`,
            disabled: Boolean(saving),
            onClick: () => {
              if (saving) return
              add()
              setAddOpen(false)
            },
          },
          h('span', { className: 'dsn-add-option-title' }, label),
        )

      const channelsView = h(
        'div',
        { className: 'dsn-view' },
        h('p', { className: 'dsn-section-sub' }, t('channels.sub')),
        enabledCount === 0
          ? h('div', { className: 'dsn-warning' }, t('channels.disabledNote'))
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
              saving: Boolean(saving),
              testing: testing === channel.id,
              testResult: testResults[channel.id],
              onChange: changeChannel,
              onRemove: removeChannel,
              onTest: (item) => void testChannel(item),
              onToggle: saveChannelEnabled,
            }),
          ),
        ),
        h(
          'div',
          { className: 'dsn-add-row' },
          h(
            'button',
            {
              type: 'button',
              className: 'dsn-btn',
              disabled: Boolean(saving),
              title: t('channels.addTitle'),
              'aria-label': t('channels.addTitle'),
              'aria-expanded': addOpen ? 'true' : 'false',
              'aria-controls': 'dsn-add-picker',
              onClick: () => setAddOpen((open) => !open),
            },
            t('channels.add'),
          ),
        ),
        addOpen
          ? h(
              React.Fragment,
              null,
              h('div', {
                className: 'dsn-picker-backdrop',
                'aria-hidden': 'true',
                onClick: () => setAddOpen(false),
              }),
              h(
                'div',
                {
                  className: 'dsn-add-picker',
                  id: 'dsn-add-picker',
                  role: 'dialog',
                  'aria-label': t('channels.addTitle'),
                },
                h(
                  'div',
                  { className: 'dsn-picker-head' },
                  h('p', { className: 'dsn-hint' }, t('channels.addHint')),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsn-btn dsn-btn-sm dsn-picker-close',
                      title: t('channels.closeTitle'),
                      'aria-label': t('channels.closeTitle'),
                      onClick: () => setAddOpen(false),
                    },
                    t('channels.close'),
                  ),
                ),
                h(
                  'div',
                  { className: 'dsn-add-options' },
                  addTypeOption(
                    'webhook',
                    t('channels.add.webhookLabel'),
                    t('channels.webhook.name'),
                    t('channels.add.webhookDesc'),
                    addWebhook,
                  ),
                  addTypeOption(
                    'hermes',
                    t('channels.add.hermesLabel'),
                    t('channels.hermes.name'),
                    t('channels.add.hermesDesc'),
                    addHermes,
                  ),
                  addTypeOption(
                    'command',
                    t('channels.add.commandLabel'),
                    t('channels.command.name'),
                    t('channels.add.commandDesc'),
                    addCommand,
                  ),
                ),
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
                label: `${t('channels.enabled')} · ${title}`,
                disabled: Boolean(saving),
                onChange: (value) => saveEventSwitch(definition.id, value),
              }),
            )
          }),
        ),
        h('p', { className: 'dsn-hint dsn-footer-note' }, t('events.footer')),
      )

      const tabButton = (key, labelKey, titleKey) =>
        h(
          'button',
          {
            type: 'button',
            'aria-pressed': tab === key ? 'true' : 'false',
            'aria-label': t(titleKey),
            title: t(titleKey),
            className: 'dsn-tab',
            'data-active': tab === key ? 'true' : 'false',
            onClick: () => setTab(key),
          },
          t(labelKey),
        )
      const segmentedTabs = () =>
        h(
          'div',
          { className: 'dsn-segmented', role: 'group', 'aria-label': t('tabs.label') },
          tabButton('channels', 'tabs.channels', 'tabs.channelsTitle'),
          tabButton('events', 'tabs.events', 'tabs.eventsTitle'),
        )
      const tabs = h(
        'div',
        { className: 'dsn-toolbar' },
        segmentedTabs(),
        dirty ? h('span', { className: 'dsn-dirty' }, t('panel.unsaved')) : null,
      )
      const mobileNav = h(
        'nav',
        { className: 'dsn-mobile-nav', 'aria-label': t('tabs.label') },
        segmentedTabs(),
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
        mobileNav,
      )
    }

    /* ---------- styles ---------- */

    const CSS = `
.dsn-root{container-type:inline-size;min-width:0;width:100%;height:100%;overflow:auto;overflow-x:hidden;overscroll-behavior:contain;box-sizing:border-box;background:var(--dsw-alias-bg-base,#fafafa);color:var(--dsw-alias-label-primary,#1a1a1a);font-size:14px;line-height:1.5;overflow-wrap:anywhere;font-family:var(--dsw-font-family,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif);-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%}
.dsn-root *{box-sizing:border-box}
.dsn-page{--dsn-inline:clamp(24px,4vw,48px);width:100%;max-width:calc(960px + 2*var(--dsn-inline));margin:0 auto;padding:calc(28px + env(safe-area-inset-top,0px)) calc(var(--dsn-inline) + env(safe-area-inset-right,0px)) calc(48px + env(safe-area-inset-bottom,0px)) calc(var(--dsn-inline) + env(safe-area-inset-left,0px));display:flex;flex-direction:column;gap:16px;min-width:0}
.dsn-header{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;min-width:0}
.dsn-heading{display:flex;align-items:center;gap:12px;min-width:0}
.dsn-logo{width:42px;height:42px;border-radius:12px;display:flex;align-items:center;justify-content:center;flex:none;background:var(--dsw-alias-bg-layer-2,#f0f1f3);border:1px solid var(--dsw-alias-border-l1,#e6e6e6);color:var(--dsw-alias-brand-primary,#4d6bfe)}
.dsn-title-wrap{display:flex;flex-direction:column;gap:2px;min-width:0}
.dsn-title{font-size:21px;font-weight:650;letter-spacing:-.01em;color:var(--dsw-alias-label-primary,#1a1a1a);line-height:1.3;margin:0;min-width:0}
.dsn-sub{font-size:12.5px;color:var(--dsw-alias-label-secondary,#6b6b6b)}
.dsn-head-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.dsn-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:34px;padding:0 12px;border:1px solid var(--dsw-alias-border-l1,#e2e2e2);border-radius:9px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-secondary,#555);font:inherit;font-size:12.5px;font-weight:500;cursor:pointer;white-space:nowrap;touch-action:manipulation;transition:background .15s ease,border-color .15s ease,color .15s ease}
.dsn-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2,#f5f5f5);color:var(--dsw-alias-label-primary,#1a1a1a);border-color:var(--dsw-alias-border-l2,#d0d0d0)}
.dsn-btn:disabled{opacity:.55;cursor:default}
.dsn-btn-ghost{border-color:transparent;background:transparent}
.dsn-btn-sm{height:30px;padding:0 10px;font-size:12px}
.dsn-btn-primary{border-color:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#4d6bfe));background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#4d6bfe));color:var(--dsw-alias-label-primary-foreground,#fff)}
.dsn-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#4d6bfe)));color:var(--dsw-alias-label-primary-foreground,#fff)}
.dsn-btn:focus-visible,.dsn-tab:focus-visible,.dsn-switch:focus-visible,.dsn-input:focus-visible,.dsn-textarea:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:2px}
.dsn-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.dsn-mobile-nav{display:none}
.dsn-segmented{display:inline-flex;gap:2px;padding:4px;border-radius:10px;background:var(--dsw-alias-bg-layer-2,#f0f1f3);border:1px solid transparent}
.dsn-tab{border:0;background:transparent;color:var(--dsw-alias-label-secondary,#6b6b6b);font:inherit;font-size:13px;font-weight:500;padding:8px 16px;border-radius:7px;cursor:pointer;white-space:nowrap;touch-action:manipulation;display:inline-flex;align-items:center;gap:6px;transition:background .15s ease,color .15s ease}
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
.dsn-input,.dsn-textarea{width:100%;max-width:100%;min-width:0;border:1px solid var(--dsw-alias-border-l1,#e2e2e2);border-radius:9px;background:var(--dsw-alias-bg-base,#fafafa);color:var(--dsw-alias-label-primary,#1a1a1a);font:inherit;font-size:13px;line-height:1.5;outline:0;padding:8px 10px;transition:border-color .15s ease,box-shadow .15s ease}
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
.dsn-picker-backdrop{display:none}
.dsn-picker-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;min-width:0}
.dsn-picker-head .dsn-hint{flex:1;min-width:0}
.dsn-picker-close{display:none;flex:0 0 auto}
.dsn-add-options{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:8px}
.dsn-add-option{display:flex;flex-direction:column;gap:4px;min-width:0;text-align:left;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1,#e6e6e6);border-radius:10px;background:var(--dsw-alias-bg-base,#fafafa);color:var(--dsw-alias-label-primary,#1a1a1a);font:inherit;cursor:pointer;touch-action:manipulation;transition:background .15s ease,border-color .15s ease}
.dsn-add-option:hover{border-color:var(--dsw-alias-border-l2,#d0d0d0);background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2,#f5f5f5))}
.dsn-add-option:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:2px}
.dsn-add-option-title{font-size:13px;font-weight:600;line-height:1.4}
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
.dsn-switch{box-sizing:border-box;position:relative;flex:0 0 auto;width:36px;height:20px;padding:2px;border:0;border-radius:999px;background:var(--dsw-alias-border-l3,#c9c9c9);cursor:pointer;touch-action:manipulation}
.dsn-switch::after{content:"";position:absolute;inset:-8px -4px}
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
@media (min-width:768px) and (max-width:1024px){.dsn-page{--dsn-inline:clamp(20px,3vw,32px)}}
@media (max-width:1024px){.dsn-btn{height:auto;min-height:44px;padding:0 14px;font-size:13px}.dsn-btn-sm{min-height:44px;padding:0 12px}.dsn-tab{min-height:44px}.dsn-input,.dsn-textarea{font-size:16px;min-height:44px;padding:10px 12px}.dsn-textarea{min-height:96px}.dsn-add-option{min-height:44px}.dsn-switch{display:flex;align-items:center;width:48px;height:44px;padding:8px 3px;background-clip:content-box}.dsn-switch::after{content:none}.dsn-switch-thumb{width:22px;height:22px}.dsn-switch[aria-checked="true"] .dsn-switch-thumb{transform:translateX(20px)}}
@media (max-width:767px){.dsn-page{--dsn-inline:14px;gap:14px;padding:calc(16px + env(safe-area-inset-top,0px)) calc(var(--dsn-inline) + env(safe-area-inset-right,0px)) calc(32px + env(safe-area-inset-bottom,0px)) calc(var(--dsn-inline) + env(safe-area-inset-left,0px))}.dsn-header{align-items:flex-start;gap:12px}.dsn-heading,.dsn-head-actions{width:100%}.dsn-title{font-size:19px;line-height:1.35}.dsn-toolbar{gap:8px}.dsn-segmented{width:100%}.dsn-tab{flex:1;justify-content:center;padding:10px 12px}.dsn-view{gap:12px}.dsn-channel-list,.dsn-event-list{gap:12px}.dsn-card{padding:12px;gap:10px;border-radius:12px}.dsn-card-head{flex-direction:column;align-items:stretch;gap:10px}.dsn-card-controls{width:100%;gap:8px}.dsn-fields{gap:12px}.dsn-field-label{font-size:13px}.dsn-hint{font-size:12px;line-height:1.55}.dsn-card-desc,.dsn-section-sub{font-size:12.5px}.dsn-add-row .dsn-btn{width:100%}.dsn-add-picker{padding:12px}.dsn-add-options{grid-template-columns:1fr}.dsn-add-option{padding:12px}.dsn-event-row{flex-direction:column;align-items:stretch;gap:10px}.dsn-event-row .dsn-switch{align-self:flex-start}.dsn-recent-row{align-items:flex-start;gap:4px 8px}.dsn-recent-state{flex:1 1 100%}.dsn-empty{padding:20px 16px}}
@media (max-width:767px){.dsn-root{display:flex;flex-direction:column;overflow:hidden}.dsn-page{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch}.dsn-toolbar{display:none}.dsn-mobile-nav{display:flex;flex:0 0 auto;flex-direction:column;gap:6px;padding:8px calc(14px + env(safe-area-inset-right,0px)) calc(8px + env(safe-area-inset-bottom,0px)) calc(14px + env(safe-area-inset-left,0px));background:var(--dsw-alias-bg-base,#fafafa);border-top:1px solid var(--dsw-alias-border-l1,#e6e6e6);box-shadow:0 -4px 16px color-mix(in srgb,var(--dsw-alias-label-primary,#1a1a1a) 8%,transparent);z-index:30}.dsn-mobile-nav .dsn-segmented{width:100%}.dsn-mobile-nav .dsn-tab{flex:1;min-height:48px;justify-content:center;padding:10px 12px}.dsn-mobile-nav .dsn-dirty{order:-1;text-align:center}.dsn-picker-backdrop{display:block;position:fixed;inset:0;z-index:60;background:rgba(0,0,0,.38);-webkit-tap-highlight-color:transparent}.dsn-add-picker{position:fixed;left:0;right:0;bottom:0;z-index:70;width:100%;max-width:100vw;max-height:100dvh;overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;border-radius:16px 16px 0 0;border-left:0;border-right:0;border-bottom:0;padding:16px calc(14px + env(safe-area-inset-right,0px)) calc(16px + env(safe-area-inset-bottom,0px)) calc(14px + env(safe-area-inset-left,0px));box-shadow:0 -12px 32px color-mix(in srgb,var(--dsw-alias-label-primary,#1a1a1a) 16%,transparent)}.dsn-picker-close{display:inline-flex}}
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
                  label: () => t('panel.title'),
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
                (props) =>
                  h(Panel, {
                    ...props,
                    t,
                    onBack: canGoBack ? goBack : undefined,
                  }),
              ),
            ),
          'dsh-notify: main panel',
        )
      },
    }
  },
})
