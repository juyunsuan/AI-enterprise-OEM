/** One Agent's complete tool catalog served through MCP. @module */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ImageAttachmentRef, ImageRequestTarget } from '@deepseek-ai/dsh-attachment'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { Server, WebStandardStreamableHTTPServerTransport, specTypeSchemas, type CallToolResult, type Tool } from '@modelcontextprotocol/server'
import { createConsentAnswerer, type ConsentMode, type ElicitationClient } from './consent.ts'
import { projectToolResult, type ImageReader } from './projection.ts'

/** Policy, working directory, and lifetime for one MCP server instance. */
export interface AgentMcpServerOptions {
  readonly consent: ConsentMode
  readonly cwd: string
  readonly signal: AbortSignal
}

/** The protocol server, its HTTP transport, the Agent it serves, and the disposer that releases both. */
export interface AgentMcpServer {
  // oxlint-disable-next-line typescript/no-deprecated -- the SDK keeps this class for dynamic tool lists, see createAgentMcpServer.
  readonly server: Server
  readonly transport: WebStandardStreamableHTTPServerTransport
  readonly agent: Agent
  dispose(): Promise<void>
}

/** Host control over the dedicated `cua_run_code` environments; this server reads only these two operations. */
interface CuaPrograms {
  release(agent: Agent): Promise<void>
  screenshotRequestTarget(image: ImageAttachmentRef): ImageRequestTarget | undefined
}

const SERVER_NAME = 'dsh_tools'
const INSTRUCTIONS = 'DeepSeek Harness tools: this server exposes the complete tool catalog of the current DSH Agent. '
  + 'Call tools/list to discover tools and tools/call to execute one with its JSON arguments. '
  + 'When Computer Use is available, cua_get_api_reference returns the cua API reference and cua_run_code runs a '
  + 'TypeScript program against the desktop; cua_reset discards the program environment. '
  + 'Tool results may include inline images; tool approval follows DSH policy and can be forwarded to the MCP client.'

const CUA_TOOL = 'cua_run_code'
const CUA_REFERENCE = 'cua_get_api_reference'
const CUA_RESET = 'cua_reset'
const CUA_PROMPT_SECTION = 'computer-use:dsh-cua'
const ESCALATION_FIELDS = ['sandbox_permissions', 'justification'] as const

const NO_CUA = 'Computer Use is not available on this Host: enable the Computer Use bundle and provider, then retry.'

const REFERENCE_TOOL: Tool = {
  name: CUA_REFERENCE,
  title: 'Computer use API reference',
  description: 'Return the complete `cua` API reference that every cua_run_code program must follow: methods, signatures, '
    + 'and operating rules. Call it before the first cua_run_code program of a conversation, and again whenever the reference '
    + 'is no longer in your context or a program fails on an unknown `cua` method. It only reads: nothing on the desktop or '
    + 'in the program environment changes.',
  inputSchema: { type: 'object', properties: {} },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
}

const RESET_TOOL: Tool = {
  name: CUA_RESET,
  title: 'Reset computer use program state',
  description: 'Discard the program environment of this connection: every variable, import, and application or '
    + 'window object held by earlier cua_run_code calls. A running cua_run_code program is cancelled. Application access '
    + 'grants and the desktop applications themselves are unaffected; the next cua_run_code call starts a fresh environment. '
    + 'Use it when the environment has become unusable or its retained state must not carry into the next task.',
  inputSchema: { type: 'object', properties: {} },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
}

function text(value: string): CallToolResult {
  return { content: [{ type: 'text', text: value }] }
}

function failure(value: string): CallToolResult {
  return { content: [{ type: 'text', text: value }], isError: true }
}

function isEscalationField(field: string): field is typeof ESCALATION_FIELDS[number] {
  return (ESCALATION_FIELDS as readonly string[]).includes(field)
}

/** Remove the sandbox-escalation fields a connection without a human approval path cannot answer. */
function withoutEscalation(parameters: Record<string, unknown>): Record<string, unknown> {
  const next = { ...parameters }
  const properties = next.properties
  if (typeof properties === 'object' && properties !== null && !Array.isArray(properties)) {
    next.properties = Object.fromEntries(
      Object.entries(properties as Record<string, unknown>).filter(([field]) => !isEscalationField(field)),
    )
  }
  const required = next.required
  if (Array.isArray(required)) {
    next.required = required.filter(value => typeof value === 'string' && !isEscalationField(value))
  }
  return next
}

function projectSchema(definition: ToolDefinition): Tool | undefined {
  const projection = specTypeSchemas.Tool['~standard'].validate({
    name: definition.name,
    description: definition.description,
    inputSchema: {
      type: 'object',
      ...(definition.name === CUA_TOOL ? withoutEscalation(definition.parameters) : definition.parameters),
    },
  })
  return projection.issues === undefined ? projection.value : undefined
}

function readCuaPrograms(ctx: Context): CuaPrograms | undefined {
  const value = ctx.get('cuaPrograms') as CuaPrograms | undefined
  return value !== undefined
    && typeof value.release === 'function'
    && typeof value.screenshotRequestTarget === 'function'
    ? value
    : undefined
}

/** Read kept screenshots from the observed CUA request version when the provider selected one. */
function cuaImageReader(ctx: Context): ImageReader {
  return {
    async read(image, signal) {
      const target = readCuaPrograms(ctx)?.screenshotRequestTarget(image)
      if (target === undefined) {
        const stored = await ctx.attachments.readImage(image, signal)
        return { data: stored.data, mediaType: stored.ref.mediaType }
      }
      const request = await ctx.attachments.readImageRequest(image, target, signal)
      return { data: request.data, mediaType: request.mediaType }
    },
  }
}

/** Read the stored normalized image for tools outside the CUA program surface. */
function storedImageReader(ctx: Context): ImageReader {
  return {
    async read(image, signal) {
      const stored = await ctx.attachments.readImage(image, signal)
      return { data: stored.data, mediaType: stored.ref.mediaType }
    },
  }
}

/**
 * Create one Agent and project its current tool registry to MCP.
 * @param ctx - DSH Host context with agents, tools, attachments, prompts, and optional presets.
 * @param options - Consent mode, working directory, and lifetime.
 * @returns The connected server, its transport, its Agent, and the disposer.
 */
export async function createAgentMcpServer(ctx: Context, options: AgentMcpServerOptions): Promise<AgentMcpServer> {
  const presets = ctx.get('agentPresets')
  const handle = await ctx.agents.create({
    sessionId: brandString<SessionId>(`mcp-server-${randomUUID()}`),
    meta: {
      cwd: options.cwd,
      ...(presets?.defaultId === undefined ? {} : { agentPreset: presets.defaultId }),
    },
    setup: async (agentCtx) => {
      if (presets !== undefined) await presets.mount(agentCtx)
    },
    signal: options.signal,
  })
  const { agent } = handle
  const cuaImages = cuaImageReader(ctx)
  const storedImages = storedImageReader(ctx)
  // oxlint-disable-next-line typescript/no-deprecated -- low-level server for a dynamic tool list, see createAgentMcpServer.
  const server = new Server({ name: SERVER_NAME, version: '1.8.1' }, {
    capabilities: { tools: { listChanged: false } },
    instructions: INSTRUCTIONS,
  })
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  await server.connect(transport)
  const elicitation: ElicitationClient = {
    // oxlint-disable-next-line typescript/no-deprecated -- 2025-era accessor; 2026-07-28 clients use the per-request envelope.
    supportsElicitation: () => server.getClientCapabilities()?.elicitation !== undefined,
    // oxlint-disable-next-line typescript/no-deprecated -- 2025-era request; 2026-07-28 clients use input_required instead.
    elicit: (message, labels, signal) => server.elicitInput({
      mode: 'form',
      message,
      requestedSchema: {
        type: 'object',
        properties: { decision: { type: 'string', title: 'Decision', enum: [...labels] } },
        required: ['decision'],
      },
    }, signal === undefined ? {} : { signal }),
  }
  const unregisterAnswerer = ctx.on('user-questions/request',
    createConsentAnswerer(options.consent, candidate => candidate === agent, elicitation))

  let calls = 0
  let queue: Promise<unknown> = Promise.resolve()
  const serialize = <T>(run: () => Promise<T>): Promise<T> => {
    const next = queue.then(run, run)
    queue = next.catch(() => undefined)
    return next
  }
  let resetting: Promise<CallToolResult> | undefined
  let activeCua = false

  const apiReference = async (): Promise<CallToolResult> => {
    const assembly = await ctx.systemPrompt.assemble({ scope: agent })
    const guidance = assembly.sections.find(section => section.name === CUA_PROMPT_SECTION)?.text
    return guidance === undefined ? failure(NO_CUA) : text(`## cua API reference\n\n${guidance}`)
  }

  const runTool = async (name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<CallToolResult> => {
    const batch = await agent.runMaintenance(maintenance => ctx.agents.withInitiator(agent, () => ctx.tools.execute({
      calls: [{
        type: 'tool-call',
        id: brandString<ToolCallId>(`mcp-server-${String(++calls)}`),
        name,
        arguments: JSON.stringify(args),
      }],
      agent,
      signal: AbortSignal.any([signal, maintenance]),
    })))
    const outcome = batch.results[0]?.result
    if (outcome === undefined) throw new Error('The tool executor settled without a result')
    return projectToolResult(outcome, batch.additionalContexts, name === CUA_TOOL ? cuaImages : storedImages, signal)
  }

  const resetEnvironment = (programs: CuaPrograms): CallToolResult | Promise<CallToolResult> => {
    resetting ??= (async () => {
      if (activeCua) agent.cancel({ kind: 'user' }, { keepInbox: true })
      let outcome: CallToolResult
      try {
        await programs.release(agent)
        outcome = text('Program environment cleared: variables, imports, and application and window objects from earlier calls '
          + 'are gone. Application access granted earlier still applies; select applications again with cua.getApp.')
      } catch (error) {
        outcome = failure(`Program environment reset failed: ${error instanceof Error ? error.message : String(error)}. `
          + 'Call cua_reset again before running another program.')
      }
      await agent.whenIdle()
      return outcome
    })().finally(() => { resetting = undefined })
    return resetting
  }

  server.setRequestHandler('tools/list', () => {
    const programs = readCuaPrograms(ctx)
    const tools: Tool[] = []
    for (const definition of ctx.tools.getAll(agent)) {
      if (definition.name === CUA_REFERENCE || definition.name === CUA_RESET) continue
      const tool = projectSchema(definition)
      if (tool !== undefined) tools.push(tool)
    }
    if (programs !== undefined) tools.push(REFERENCE_TOOL, RESET_TOOL)
    return { tools }
  })
  server.setRequestHandler('tools/call', async (request, extra) => {
    const { name, arguments: args = {} } = request.params
    const signal = AbortSignal.any([options.signal, extra.mcpReq.signal])
    const programs = readCuaPrograms(ctx)
    if (name === CUA_REFERENCE) return programs === undefined ? failure(NO_CUA) : apiReference()
    if (name === CUA_RESET) return programs === undefined ? failure(NO_CUA) : resetEnvironment(programs)
    if (ctx.tools.get(name, agent) === undefined) return failure(`tool ${JSON.stringify(name)} is unavailable`)
    if (name === CUA_TOOL) {
      const escalation = ESCALATION_FIELDS.filter(field => field in args)
      if (escalation.length > 0) {
        return failure(`Program sandbox escalation is not available through MCP: remove ${escalation.join(' and ')}. `
          + 'DSH policy selects the file sandbox of program processes.')
      }
      return serialize(async () => {
        while (resetting !== undefined) await resetting
        activeCua = true
        try {
          return await runTool(name, args, signal)
        } finally {
          activeCua = false
        }
      })
    }
    return runTool(name, args, signal)
  })

  return {
    server,
    transport,
    agent,
    async dispose() {
      unregisterAnswerer()
      try {
        await server.close()
      } finally {
        await resetting
        await queue
        await handle.dispose()
      }
    },
  }
}
