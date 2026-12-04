---
description: "AWBotDSH 默认 MCP 网关插件：用一个带鉴权的本地端点提供全部 DSH 工具与 Computer Use 程序能力。"
kind: "package-reference"
---

# @aipdd/dsh-awbotdsh-mcp

[English](README.md) | 中文

## 概述

`dsh-awbotdsh-mcp` 是 AWBotDSH 的默认插件，把实时 DSH 工具注册表暴露给外部 MCP 客户端。一个位于 `/mcp` 的带鉴权 Streamable HTTP 端点提供已加载 bundle 注册的全部工具，包括 Computer Use 启用时的 `cua_run_code`，以及 CUA API 参考与重置工具。请求使用 Harness home 下的 bearer 令牌。Web/Desktop profile 默认挂载它，并在插件页显示为已启用。

## 目录

- [使用本包](#use-this-package)
- [配置](#configuration)
- [Computer Use](#computer-use)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

插件在 Web 与 Desktop profile 中默认启用。把 MCP 客户端连接到 Harness 源与 `/mcp` 路径：

```json
{
  "mcpServers": {
    "awbotdsh": {
      "url": "http://127.0.0.1:<port>/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

从 `$DSH_HOME/mcp-server.json` 读取令牌。网关首次激活时以 `0600` 权限创建文件。缺失或错误的令牌会在开始任何 Agent 工作前返回 `401`。连接后调用 `tools/list` 获取当前目录，调用 `tools/call` 执行工具。

<a id="configuration"></a>
## 配置

| 字段 | 默认值 | 含义 |
|---|---|---|
| `path` | `/mcp` | 现有 Web 监听器上的精确 HTTP 路径 |
| `consent` | `elicit` | `elicit` 把审批转发给 MCP 客户端；`allow` 直接批准 |
| `workspace` | `$DSH_HOME/mcp-server/workspace` | 网关 Agent Session 记录的工作目录 |
| `tokenFile` | `$DSH_HOME/mcp-server.json` | bearer 令牌记录 |

<a id="computer-use"></a>
## Computer Use

Computer Use 提供方启用时，目录包含：

- `cua_run_code` — DSH 程序工具，已移除沙箱升级字段。
- `cua_get_api_reference` — 当前 Agent 的完整 `cua` API 指引。
- `cua_reset` — 丢弃保留的程序环境，不改变应用授权。

`cua_run_code` 调用逐个执行。重置会取消正在运行的程序，等待其释放，并在环境清空前阻止后续程序。截图按提供方选择的请求版本返回，因此程序文本中的像素坐标与 MCP 客户端收到的图片一致。

<a id="understand-the-implementation"></a>
## 理解实现

本包是 bundle 与一个很薄的 Cordis 插件，复用 `@deepseek-ai/dsh-mcp-server`；patch 插入一条 `awbotdsh-mcp` 行。激活时不会立即创建 Agent。首个通过鉴权的请求使用 profile 默认 preset 创建一个 Agent，并在插件生命周期内保留，因此之后加载的 bundle 会出现在 `tools/list`。

每次调用都通过 `ctx.agents.withInitiator` 作为 Agent 的维护活动执行，取消、日志与审批仍由 DSH 持有。传输无状态，多个客户端共用一个 Agent。

<a id="further-exploration"></a>
## 进一步探索

- [本地 MCP 服务器](../../mcp/mcp-server/README.zh.md) — 本 bundle 挂载的实现。
- [Computer Use 组件](../../experimental/cua-bundle/README.zh.md) — 工具进入目录所依赖的提供方。
- [MCP 包组](../../mcp/README.zh.md) — 出站客户端、管理与资源。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

- 仅暴露工具。插件 HTTP 路由、未注册为工具的 Cordis 服务、提示词与资源均不投影。
- Agent 使用 profile 的默认 preset。作用于其他 preset 的工具，除非该 preset 为此 Agent 挂载，否则不可见。
- 一个令牌与一个共享 Agent 服务所有客户端。没有按客户端身份或会话隔离。
- 独立的 `@deepseek-ai/dsh-cua-mcp` stdio profile 仍保留给专用外部进程；本插件不启动子进程。

### Dev Note

<details>
<summary>维护者工作上下文 — 点击展开</summary>

bundle 的存在让 MCP 网关成为一等、默认可见的 AWBotDSH 插件。服务器仍位于 `packages/mcp/mcp-server`，使诊断与 CUA 行为只有一份实现。

</details>
