---
description: "Local MCP server that exposes every tool visible to a DSH Agent over authenticated Streamable HTTP, for deployment and debugging."
kind: "package-reference"
---

# @deepseek-ai/dsh-mcp-server

English | [中文](README.zh.md)

## Summary

`dsh-mcp-server` serves the live DSH tool registry to external MCP clients over Streamable HTTP. One dedicated Agent projects the tools registered by the loaded bundles and the default preset, so a plugin that registers a tool becomes callable through MCP without a second catalog. When the Computer Use provider is active, it also serves the `cua` API reference, program reset, serialized program calls, and the screenshot version the provider mapped. Requests need a bearer token stored under the Harness home. The AWBotDSH MCP plugin mounts it at `/mcp`; sessions are stateless and share one Agent.

## Table of Contents

- [Use this package](#use-this-package)
- [Configuration](#configuration)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The AWBotDSH MCP plugin mounts this row by default; a custom profile can add it directly. Connect an MCP client to the Harness origin with the token record:

```yaml
- id: mcp-server
  name: '@deepseek-ai/dsh-mcp-server'
  config:
    path: /mcp
    consent: elicit
```

Read the token from `$DSH_HOME/mcp-server.json`, then send it as `Authorization: Bearer <token>` or `x-mcp-token`. The file is created with `0600` permissions the first time the row activates. A missing or wrong token receives `401` before any agent work starts.

The endpoint accepts MCP Streamable HTTP JSON-RPC requests. A typical client flow is:

1. `initialize`
2. `tools/list`
3. `tools/call` with the tool's JSON arguments

`tools/call` does not require a preceding `tools/list`; it resolves the tool against the Agent's current registry at dispatch. Text and image blocks are projected into MCP content. Other block kinds are named in text rather than silently dropped.

When Computer Use is active, the catalog also carries `cua_get_api_reference`, `cua_reset`, and the `cua_run_code` registration with its sandbox-escalation fields removed. Program calls run one at a time; a reset cancels the running program, waits for its release, and holds later programs. CUA screenshots use the provider-selected request image, so coordinates in program text match the delivered image.

### Consent

Tool approval follows DSH policy. `consent: elicit` forwards approval questions to the MCP client through MCP elicitation. A client without elicitation support cannot approve a sensitive call and receives an actionable error. Use `consent: allow` only on a trusted local client: it grants every approval question asked by this server's Agent.

<a id="configuration"></a>
## Configuration

| Field | Default | Meaning |
|---|---|---|
| `path` | `/mcp` | Exact HTTP path on the existing Web listener |
| `consent` | `elicit` | `elicit` forwards approvals to the MCP client; `allow` grants them |
| `workspace` | `$DSH_HOME/mcp-server/workspace` | Working directory recorded on the server's Agent Session; created on activation |
| `tokenFile` | `$DSH_HOME/mcp-server.json` | Bearer-token record; created with `0600` when absent |

The row injects `webServer`, `tools`, `agents`, and `attachments`. It registers an anonymous exact route because the endpoint authenticates with its own token rather than the browser session cookie. The route is removed, and the Agent is disposed, when the plugin unloads.

<a id="understand-the-implementation"></a>
## Understand the implementation

Activation creates no Agent eagerly. The first authenticated request creates one Agent with the profile's default preset and keeps it for the plugin lifetime, so `tools/list` reflects later bundle loads and unloads. The transport uses no session identifier; every request reaches the same in-process Agent.

Each call runs as the Agent's maintenance activity through `ctx.agents.withInitiator`, so cancellation, logging, and tool approval stay owned by DSH. The request signal is combined with the plugin lifetime and the MCP request signal, so a dropped client connection cancels the call.

`tools/list` validates each registration against the MCP `Tool` schema and omits a registration that cannot be represented. `tools/call` checks visibility with `ctx.tools.get` before execution.

<a id="further-exploration"></a>
## Further Exploration

- [MCP group README](../README.md) — the outbound client, manager, resources, and this local server.
- [AWBotDSH MCP plugin](../../client/awbotdsh-mcp/README.md) — the default bundle that mounts this server.
- [MCP client](../mcp-client/README.md) — the opposite direction: calling an external MCP server from DSH.
- [Web server](../../host/webserver/README.md) — route registration, admission, and response ownership.
- [Tools subsystem](../../../docs/subsystems/tools.md) — the registry this package projects.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- Only tools are exposed. Plugin HTTP routes, Cordis services without a tool registration, prompts, and resources are not projected.
- The Agent uses the profile's default preset. Tools scoped to a different preset are not visible unless that preset mounts them for this Agent.
- One token and one shared Agent serve every client. There is no per-client identity, session isolation, or concurrent approval routing.
- Stateless Streamable HTTP only. The server sends no server-initiated notifications and keeps no resumable event stream.
- CUA additions appear only while `ctx.cuaPrograms` and the provider's `cua` guidance are present. A missing provider yields `cua_get_api_reference` failures rather than a second server.

### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The endpoint is intentionally a projection, not a second tool registry. Adding a catalog would let the two drift; the live `ctx.tools` view is the only source of names and schemas.

</details>
