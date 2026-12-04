---
description: "把 DSH Agent 可见的全部工具通过带鉴权的 Streamable HTTP 暴露给外部 MCP 客户端的本地服务器，供部署与排查使用。"
kind: "package-reference"
---

# @deepseek-ai/dsh-mcp-server

[English](README.md) | 中文

## 概述

`dsh-mcp-server` 把实时 DSH 工具注册表通过 Streamable HTTP 提供给外部 MCP 客户端。一个专用 Agent 暴露已加载 bundle 与默认 preset 注册的工具，因此插件只需注册工具，就能通过 MCP 调用，无需第二份目录。Computer Use 提供方启用时，它还提供 `cua` API 参考、程序重置、串行程序调用，以及提供方映射的截图版本。请求需要 Harness home 下的 bearer 令牌。Web profile 将其挂载在 `/mcp`；连接无状态，并共用一个 Agent。

## 目录

- [使用本包](#use-this-package)
- [配置](#configuration)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

Web/Desktop profile 通过 AWBotDSH MCP 插件默认挂载该行；自定义 profile 也可以直接添加。使用令牌记录把 MCP 客户端连接到 Harness 源：

```yaml
- id: mcp-server
  name: '@deepseek-ai/dsh-mcp-server'
  config:
    path: /mcp
    consent: elicit
```

从 `$DSH_HOME/mcp-server.json` 读取令牌，然后通过 `Authorization: Bearer <token>` 或 `x-mcp-token` 发送。该行首次激活时以 `0600` 权限创建文件。缺失或错误的令牌会在开始任何 Agent 工作前返回 `401`。

端点接受 MCP Streamable HTTP JSON-RPC 请求。典型客户端流程为：

1. `initialize`
2. `tools/list`
3. 使用工具的 JSON 参数调用 `tools/call`

`tools/call` 无需先执行 `tools/list`；它在派发时按 Agent 的当前注册表解析工具。文本与图片块会投影为 MCP 内容；其他块类型以文本说明，而不是静默丢弃。

Computer Use 启用时，目录还包含 `cua_get_api_reference`、`cua_reset`，以及移除了沙箱升级字段的 `cua_run_code` 注册。程序调用逐个执行；重置会取消正在运行的程序，等待其释放，并阻止后续程序。CUA 截图使用提供方选择的请求图片，因此程序文本中的坐标与交付图片一致。

### 授权

工具审批遵循 DSH 策略。`consent: elicit` 通过 MCP elicitation 把审批问题转发给 MCP 客户端。不支持 elicitation 的客户端无法批准敏感调用，会收到可行动的报错。仅在可信本地客户端使用 `consent: allow`：它会批准该服务器 Agent 提出的所有审批问题。

<a id="configuration"></a>
## 配置

| 字段 | 默认值 | 含义 |
|---|---|---|
| `path` | `/mcp` | 现有 Web 监听器上的精确 HTTP 路径 |
| `consent` | `elicit` | `elicit` 把审批转发给 MCP 客户端；`allow` 直接批准 |
| `workspace` | `$DSH_HOME/mcp-server/workspace` | 服务器 Agent Session 记录的工作目录；激活时创建 |
| `tokenFile` | `$DSH_HOME/mcp-server.json` | bearer 令牌记录；缺失时以 `0600` 创建 |

该行注入 `webServer`、`tools`、`agents` 与 `attachments`。它注册匿名精确路由，因为端点使用自己的令牌而不是浏览器会话 Cookie 鉴权。插件卸载时移除路由并释放 Agent。

<a id="understand-the-implementation"></a>
## 理解实现

激活时不会立即创建 Agent。首个通过鉴权的请求会使用 profile 的默认 preset 创建一个 Agent，并在插件生命周期内保留，因此 `tools/list` 能反映之后的 bundle 加载与卸载。传输不携带会话标识；每个请求都到达同一个进程内 Agent。

每次调用都通过 `ctx.agents.withInitiator` 作为 Agent 的维护活动执行，因此取消、日志与工具审批仍由 DSH 持有。请求信号与插件生命周期、MCP 请求信号合并，客户端断开即取消调用。

`tools/list` 使用 MCP `Tool` schema 校验每个注册，无法表示的注册会被省略。`tools/call` 在执行前通过 `ctx.tools.get` 检查可见性。

<a id="further-exploration"></a>
## 进一步探索

- [MCP 包组说明](../README.zh.md) — 出站客户端、管理器、资源与本地服务器。
- [AWBotDSH MCP 插件](../../client/awbotdsh-mcp/README.zh.md) — 默认挂载本服务器的 bundle。
- [MCP 客户端](../mcp-client/README.zh.md) — 相反方向：从 DSH 调用外部 MCP 服务器。
- [Web 服务器](../../host/webserver/README.zh.md) — 路由注册、准入与响应所有权。
- [工具子系统](../../../docs/subsystems/tools.zh.md) — 本包投影的注册表。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

- 仅暴露工具。插件 HTTP 路由、未注册为工具的 Cordis 服务、提示词与资源均不投影。
- Agent 使用 profile 的默认 preset。作用于其他 preset 的工具，除非该 preset 为此 Agent 挂载，否则不可见。
- 一个令牌与一个共享 Agent 服务所有客户端。没有按客户端身份、会话隔离或并发审批路由。
- 仅支持无状态 Streamable HTTP。服务器不发送主动通知，也不保留可恢复的事件流。
- CUA 附加工具仅在 `ctx.cuaPrograms` 与提供方 `cua` 指引存在时出现。缺少提供方时，`cua_get_api_reference` 返回失败，而不是另起服务器。

### Dev Note

<details>
<summary>维护者工作上下文 — 点击展开</summary>

端点刻意只做投影，不建立第二份工具注册表。增加目录会导致两者漂移；实时 `ctx.tools` 视图是名称与 schema 的唯一来源。

</details>
