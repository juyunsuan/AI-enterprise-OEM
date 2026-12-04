---
description: "AWBotDSH default MCP gateway plugin: one authenticated local endpoint for every DSH tool and the Computer Use program surface."
kind: "package-reference"
---

# @aipdd/dsh-awbotdsh-mcp

English | [中文](README.zh.md)

## Summary

`dsh-awbotdsh-mcp` is the default AWBotDSH plugin that exposes the live DSH tool registry to external MCP clients. One authenticated Streamable HTTP endpoint at `/mcp` serves every tool registered by the loaded bundles, including `cua_run_code` when Computer Use is active, plus the CUA API-reference and reset tools. Requests use a bearer token under the Harness home. It is mounted by the Web/Desktop profile and appears as an enabled plugin.

## Table of Contents

- [Use this package](#use-this-package)
- [Configuration](#configuration)
- [Computer Use](#computer-use)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The plugin is enabled by default in Web and Desktop profiles. Connect an MCP client to the Harness origin and the `/mcp` path:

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

Read the token from `$DSH_HOME/mcp-server.json`. The file is created with `0600` permissions the first time the gateway activates. A missing or wrong token receives `401` before any Agent work starts. After connecting, call `tools/list` to discover the current catalog and `tools/call` to execute one tool.

<a id="configuration"></a>
## Configuration

| Field | Default | Meaning |
|---|---|---|
| `path` | `/mcp` | Exact HTTP path on the existing Web listener |
| `consent` | `elicit` | `elicit` forwards approvals to the MCP client; `allow` grants them |
| `workspace` | `$DSH_HOME/mcp-server/workspace` | Working directory recorded on the gateway Agent Session |
| `tokenFile` | `$DSH_HOME/mcp-server.json` | Bearer-token record |

<a id="computer-use"></a>
## Computer Use

When the Computer Use provider is active, the catalog includes:

- `cua_run_code` — the DSH program tool, with sandbox-escalation fields removed.
- `cua_get_api_reference` — the complete `cua` API guidance for this Agent.
- `cua_reset` — discards the retained program environment without changing application grants.

`cua_run_code` calls run one at a time. A reset cancels the running program, waits for its release, and holds later programs until the environment is gone. Screenshots are returned from the request version the provider selected, so pixel coordinates in program text match the image the MCP client receives.

<a id="understand-the-implementation"></a>
## Understand the implementation

The package is a bundle and a thin Cordis plugin that reuses `@deepseek-ai/dsh-mcp-server`; the patch inserts one `awbotdsh-mcp` row. Activation creates no Agent eagerly. The first authenticated request creates one Agent with the profile's default preset and keeps it for the plugin lifetime, so later bundle loads appear in `tools/list`.

Each call runs as the Agent's maintenance activity through `ctx.agents.withInitiator`, so cancellation, logging, and approval stay owned by DSH. The transport is stateless and shares one Agent across clients.

<a id="further-exploration"></a>
## Further Exploration

- [Local MCP server](../../mcp/mcp-server/README.md) — the implementation this bundle mounts.
- [Computer Use components](../../experimental/cua-bundle/README.md) — the provider whose tools join the catalog.
- [MCP group](../../mcp/README.md) — outbound clients, management, and resources.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- Only tools are exposed. Plugin HTTP routes, Cordis services without a tool registration, prompts, and resources are not projected.
- The Agent uses the profile's default preset. Tools scoped to a different preset are not visible unless that preset mounts them.
- One token and one shared Agent serve every client. There is no per-client identity or session isolation.
- The standalone `@deepseek-ai/dsh-cua-mcp` stdio profile remains separate for dedicated external processes; this plugin does not start a child process.

### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The bundle exists so the MCP gateway is a first-class, default-visible AWBotDSH plugin. The server stays in `packages/mcp/mcp-server` so diagnostics and CUA behavior have one implementation.

</details>
