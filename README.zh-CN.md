# dsh-notify

[English](./README.md) | 简体中文

DeepSeek Harness 的通知插件。在侧边栏打开 **通知**（Notifications）即可配置：

1. **渠道**——内置 Linux、macOS、Windows 适配器的原生系统通知、HTTP Webhook、本地命令，以及本地 Hermes 微信渠道。
2. **事件**——哪些会话事件会触发通知。**三个事件默认全部开启。**

## 安装

从 GitHub 安装：

```sh
dsh plugin --profile web add github:shaowenchen/dsh-notify
```

本地 `link:` / `file:` 安装方式已废弃。本地迭代时先 commit 并 push 到 `github.com/shaowenchen/dsh-notify`，再从 GitHub 更新 profile，确保安装的是仓库源：

```sh
git push
dsh plugin --profile web update dsh-notify
```

之后重启 `dsh web`。包中声明了 `dsh.bundle.patch`，因此 `dsh plugin` 会把 `dsh-notify` 一并加入 profile 的 `dsh.profile.bundles`。

要求：DSH `>=0.3.0-rc.1 <0.5.0`，Node.js `>=22`。系统通知渠道使用插件内置适配器：Linux 通过 D-Bus 调用桌面通知服务，macOS 和 Windows 分别启动随插件打包的 terminal-notifier 和 SnoreToast。不需要机器上安装 `notify-send`、`osascript`、PowerShell 或其他通知工具；Linux 上运行 DSH 的主机需要能访问桌面会话的 D-Bus。Webhook 渠道需要运行 DSH 的主机能访问外网 HTTP(S)；命令渠道需要本机 shell（类 Unix 系统为 `/bin/sh`，Windows 为 `cmd.exe`）；Hermes 渠道需要本机安装 Hermes CLI，并且网关已经连接到目标平台（例如微信）。

### 升级与卸载

本地修改先 push 到 GitHub，再从 GitHub 源更新：

```sh
dsh plugin --profile web update dsh-notify
```

卸载：

```sh
dsh plugin --profile web remove dsh-notify
```

## 用法

1. 安装插件并重启 `dsh web`，打开侧边栏的 **通知**。
2. 在 **渠道** 中启用至少一个渠道，并填写该渠道需要的字段。字段修改会在短暂停顿后自动保存；开关会立即保存。
3. 用 **测试**（悬停显示“发送测试”）验证渠道，然后到 **事件** 中选择触发条件。
4. 此后每个已启用的事件都会发送到所有已启用的渠道。

示例：

- **桌面通知**——启用 **系统通知**，然后点 **测试**（悬停显示“发送测试”）。插件会自动使用内置的 Linux D-Bus、macOS 通知中心或 Windows Toast 适配器，不需要额外安装通知工具。如果操作系统屏蔽通知，测试发送成功也可能看不到弹窗。
- **自定义 HTTP 接收端**——添加 **Webhook**，选择 **通用 JSON**、**Markdown**、**文本消息** 或 **自定义模板**，填写 URL 和请求头（需要时改用 PUT/PATCH），启用后测试。
- **已有的本地脚本**——添加 **本地命令**，填写命令行和超时，从 stdin 或 `DSH_NOTIFY_*` 环境变量读取 JSON 通知。
- **本地 Hermes 微信**——添加 **本地 Hermes 微信**，设置 Hermes 目标（默认 `weixin`），启用后测试。本机 Hermes 网关必须已经连接到该目标。

## 概述

Host 插件监听持久化的 `session/event` 事件流：

- `assistant/message`：缓存当前对话轮次最新的助手文本。
- `turn/end`：原因为 `completed`（或 `max-tokens`）时发送 **每轮对话完成** 通知；原因为 `error` 时发送 **对话出错** 通知。
- `approval/asked`：发送 **等待确认** 通知。

子代理会话（`session.header.origin === 'subagent'`，或 `delegationDepth` 大于 0）会被忽略，避免子代理反复打扰。通知会发送到所有已启用的渠道；投递失败会记录到日志，并显示在面板的 **最近通知** 列表中。失败的通知不会重试，也不会阻塞或改变当前对话。

## 通知面板

侧边栏入口 **通知**（Notifications）会打开包含两个标签页的面板：

### 通知渠道

- **系统通知**（System notification）——在运行 DSH 的主机上弹出原生桌面通知，即使没有打开浏览器页面也会工作。插件内置各平台适配器：Linux 通过桌面 D-Bus 通知服务发送，macOS 使用随插件打包的 terminal-notifier 通知中心组件，Windows 使用随插件打包的 SnoreToast 组件。不需要机器上安装 `notify-send`、`osascript`、PowerShell 或其他通知工具。面板会显示当前平台后端是否可用；操作系统仍可能屏蔽通知（勿扰模式、通知权限或通知中心设置）。启用开关决定该渠道是否接收事件。
- **Webhook**——向配置的 `http://` 或 `https://` URL 发送 HTTP 请求（默认 POST，也可用 PUT/PATCH），可选自定义请求头（每行一条 `名称: 值`），并选择负载格式（自动、通用 JSON、Markdown、文本消息或自定义请求体模板）。可以添加多个 Webhook 渠道，也可以命名、启用/停用、删除和测试。自动格式发送成功后，插件会在当前 Host 进程内记住该 URL 可用的格式，后续发送直接跳过失败的格式。
- **本地命令**（Local command）——执行配置好的 shell 命令，把通知 JSON 写入 stdin，同时设置 `DSH_NOTIFY_*` 环境变量。它是面向已有本地推送脚本的通用出口，不需要填写任何域名。命令行是静态配置，通知内容不会拼接到命令行中。
- **本地 Hermes 微信**（Local Hermes WeChat）——通过本机 `hermes send` 命令发送到配置的 Hermes 目标（默认 `weixin`）。通知标题和正文会合并成一条消息。它复用本机 Hermes 网关已有的平台连接，不调用大模型。渠道可以覆盖 Hermes 可执行文件路径；留空会自动查找内置启动器、`~/.local/bin/hermes` 或 `PATH` 中的 `hermes`。可配置的 **首行标识**（First-line tag，默认 `[dsh-notify]`）会单独显示在第一行，通知内容从第二行开始；留空则不添加标识行。
- **测试**（悬停显示“发送测试”）——使用该渠道当前（即使尚未保存）的表单值发送一条测试通知。
- **最近通知**——当前 Host 最近尝试投递的记录（时间、事件、渠道、成功/失败及错误文本），保存在 Host 内存中。面板打开时会每 15 秒刷新一次该只读摘要，且不会覆盖尚未保存的表单修改。

用 **添加**（悬停显示“添加渠道”；Add channel）添加渠道。点击后会先展开类型选择区，可选 Webhook、微信或命令（完整说明在悬停提示中），不会把所有添加按钮一次性平铺出来；新渠道会立即保存。

渠道启用开关、事件开关以及添加或删除渠道都会立即保存；字段修改会在短暂停顿后自动保存，页面没有单独的保存按钮。无效修改会显示错误，并在修正前不会保存。保存会经过 profile 的配置编辑器；渠道和事件字段都是 `.volatile()`，因此保存后插件会原地更新，无需重启。

### 通知事件

- **每轮对话完成**——默认开启。发送会话标题和助手可见回复文本的摘要。
- **对话出错**——默认开启。发送本轮对话的错误信息。
- **等待确认**——默认开启。发送工具名称和审批原因。

通知正文默认最多 300 个字符（由行配置中的 `bodyMaxChars` 控制，范围 40–2000）。

## Webhook 负载格式

每个 Webhook 渠道单独选择负载格式。**自动**（默认）会依次尝试通用 JSON、Markdown、文本消息，收到第一个成功响应后停止；网络错误会中断整个尝试链。显式格式如下：

**通用 JSON（`json`）**

```json
{
  "source": "dsh-notify",
  "version": 1,
  "event": "turnComplete",
  "title": "Session title (or workspace name)",
  "body": "Assistant reply summary…",
  "message": "Assistant reply summary…",
  "time": 1798100000000,
  "timeISO": "2026-12-23T16:53:20.000Z",
  "sessionId": "…",
  "sessionTitle": "…",
  "workspace": "./project",
  "turn": 4,
  "reason": "completed",
  "durationMs": 12000
}
```

`event` 取值为 `turnComplete`、`turnError`、`approvalNeeded` 或 `test`。出错通知会在 `body` 中附加失败文本；等待确认通知会附加 `toolName` 和 `approvalReason`。不适用字段会被省略。`message` 与 `body` 相同，供期望这个字段名的接收端使用。

**Markdown（`markdown`）**

```json
{
  "msgtype": "markdown",
  "markdown": {
    "title": "Session title",
    "text": "Assistant reply summary…"
  }
}
```

`title` 是通知标题，`text` 是通知正文。

**文本消息（`text`）**

```json
{ "msgtype": "text", "text": { "content": "Session title\nAssistant reply summary…" } }
```

对于 `text` 和 `markdown`，渠道还会检查 JSON 响应体（例如 `errcode` 或 `result`），即使 HTTP 状态码是 200，也会在返回非成功值时报告失败。通用 `json` 接收端只按 HTTP 状态判断成功。

**自定义模板（`template`）**

**请求体模板** 在替换占位符后直接作为请求体发送。JSON 字符串中的占位符会自动转义；在占位符后加 `_raw` 后缀则不转义。数字占位符渲染为数字或 `null`。

```text
{"text":"{{text}}","event":"{{event}}","session":"{{sessionTitle}}"}
```

可用占位符：`title`、`body`、`message`、`text`、`event`、`kind`、`sessionId`、`sessionTitle`、`workspace`、`reason`、`toolName`、`approvalReason`、`timeISO`（均可加 `_raw` 后缀）、数字占位符 `turn`、`time`、`durationMs`，以及完整的通用 JSON 负载 `payload`。例如，只接收简单文本字段的接收端可以用 `{"text":"{{text}}"}`；需要完整结构化负载的接收端可以用 `{{payload}}`。请求方法也可以改为 PUT 或 PATCH。

## 命令渠道

命令通过 `/bin/sh -c` 执行（Windows 上使用 `cmd.exe`）。完整的通知负载会以 JSON 写入 stdin（上面的通用负载再加上一个 `text` 字段）。同时设置以下环境变量：

- `DSH_NOTIFY_EVENT`、`DSH_NOTIFY_TITLE`、`DSH_NOTIFY_BODY`、`DSH_NOTIFY_TEXT`
- `DSH_NOTIFY_SESSION_ID`、`DSH_NOTIFY_SESSION_TITLE`、`DSH_NOTIFY_WORKSPACE`、`DSH_NOTIFY_TIME`

退出码 0 表示成功。非 0 退出会报告退出码，并附带截断后的 stderr/stdout 细节。超时默认 15000 毫秒，可在 1000–120000 毫秒之间配置。命令由用户配置，并以 Host 用户权限运行；通知字段只通过 stdin 和环境变量传入，不会拼接到命令行里，避免把消息内容变成命令注入。

## 隐私与范围

- 一条通知包含会话标题、助手可见的 **文本** 回复摘要、工作区路径和事件元数据。出错通知会附加错误文本；等待确认通知会附加工具名称和原因。不会包含推理内容或工具输出。
- Webhook 的请求头保存在 profile 的插件配置中。请使用专用 token，并适当限制接收端权限。
- Host 路由 `/api/dsh.notify` 注册在 DSH 的认证连接通道上，用于面板和测试请求。
- 不会向会话日志追加任何内容；对话轮次缓存和最近投递记录只保存在 Host 内存中。

## 配置

行配置示例（默认值见 `cordis.patch.yml`）：

```yaml
- id: dsh-notify
  name: dsh-notify
  config:
    channels:
      - id: system
        type: system
        name: ''
        enabled: true
        url: ''
        headers: {}
        format: auto
        durationMs: 0
      - id: webhook-1
        type: webhook
        name: ''
        enabled: false
        url: ''
        headers: {}
        format: auto
        durationMs: 0
        method: POST
        bodyTemplate: ''
      - id: hermes-1
        type: hermes
        name: ''
        enabled: false
        url: ''
        headers: {}
        format: auto
        durationMs: 0
        target: weixin
        command: ''
        prefix: '[dsh-notify]'
      - id: command-1
        type: command
        name: ''
        enabled: false
        url: ''
        headers: {}
        format: auto
        durationMs: 0
        commandLine: ''
        timeoutMs: 15000
    events:
      turnComplete: true
      turnError: true
      approvalNeeded: true
    bodyMaxChars: 300
```

profile 中的覆盖配置会整体替换 `config` 字段，因此需要重新写出你用到的所有字段。面板也是通过配置编辑器写入同一行配置。

## 开发与测试

```sh
npm install
npm test
```

测试覆盖纯通知辅助函数、事件到通知的引擎（包括子代理过滤和冷缓存下的文本恢复），以及使用注入的假实现测试各渠道传输。浏览器部分是一个懒加载的 `window.__ModuleLoader__` 工厂（`lib/client.js`）；样式只使用 Host 主题 token，并且不导入 Harness 客户端包。

## 许可证

MIT。见 [LICENSE](./LICENSE)。
