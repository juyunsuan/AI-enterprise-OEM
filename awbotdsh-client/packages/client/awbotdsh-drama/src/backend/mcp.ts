import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createInterface, type Interface } from 'node:readline'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { platform } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { DramaSettings } from '../types.js'
import { backendApiKey, resolveBackendConfig, type BackendConfig } from './manager.js'
import { backendEnvironment, terminateChildTree } from './process.js'

interface Pending {
  id: number
  resolve(value: unknown): void
  reject(error: Error): void
  timer: ReturnType<typeof setTimeout>
}

interface Client {
  key: string
  process: ChildProcessWithoutNullStreams
  reader: Interface
  pending: Map<number, Pending>
  nextId: number
  tools: McpTool[]
  closed: boolean
}

interface McpResponse {
  id?: number
  error?: { message?: string }
  result?: unknown
}

export interface McpTool {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
}

const BACKEND_TOOL_PREFIXES = ['aipdd_drama_']

function isBackendTool(name: string): boolean {
  return BACKEND_TOOL_PREFIXES.some(prefix => name.startsWith(prefix))
}

async function mcpCommand(repo: string): Promise<{ command: string; args: string[] }> {
  const venvPython = platform() === 'win32'
    ? join(repo, '.venv', 'Scripts', 'python.exe')
    : join(repo, '.venv', 'bin', 'python')
  const exists = await stat(venvPython).then(info => info.isFile()).catch(() => false)
  if (exists) return { command: venvPython, args: ['-m', 'novelvideo.chat.aipdd_drama_mcp'] }
  return { command: 'uv', args: ['run', '--project', repo, 'python', '-m', 'novelvideo.chat.aipdd_drama_mcp'] }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class DramaMcpBridge {
  private client: Client | null = null
  private creating: Promise<Client> | null = null
  private creatingKey = ''
  private readonly registrations = new Map<string, () => void>()
  private lastError = ''
  private disposed = false

  constructor(
    private readonly ctx: Context,
    private readonly getSettings: () => DramaSettings,
  ) {}

  status(): Record<string, unknown> {
    return {
      registered: this.registrations.size,
      toolNames: [...this.registrations.keys()],
      running: Boolean(this.client && !this.client.closed),
      lastError: this.lastError,
    }
  }

  async listTools(settings: DramaSettings): Promise<McpTool[]> {
    const cli = await this.ensureClient(settings)
    if (cli.tools.length > 0) return cli.tools
    const result = await this.request(cli, 'tools/list', {}, 60_000) as { tools?: McpTool[] }
    cli.tools = Array.isArray(result?.tools) ? result.tools : []
    return cli.tools
  }

  async callTool(settings: DramaSettings, name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
    const cli = await this.ensureClient(settings)
    const result = await this.request(cli, 'tools/call', { name, arguments: args }, 300_000, signal) as {
      content?: Array<{ type?: string; text?: string }>
      isError?: boolean
    }
    const text = (result?.content || [])
      .filter(item => item?.type === 'text')
      .map(item => String(item.text || ''))
      .join('\n')
      .trim()
    if (result?.isError) throw new Error(text || `当前系统工具 ${name} 失败`)
    return text || JSON.stringify(result ?? null)
  }

  async registerTools(): Promise<Record<string, unknown>> {
    if (this.disposed) throw new Error('插件已卸载，不能注册当前系统工具')
    let tools: McpTool[]
    try {
      tools = await this.listTools(this.getSettings())
    } catch (error) {
      this.lastError = errorMessage(error)
      await this.stopClient()
      throw new Error(`当前系统 Agent 工具注册失败：${this.lastError}。请确认仓库路径、Python 环境（.venv 或 uv）与后端地址。`)
    }
    if (this.disposed) throw new Error('插件已卸载，不能注册当前系统工具')
    let count = 0
    for (const tool of tools) {
      if (!tool?.name || !isBackendTool(tool.name) || this.registrations.has(tool.name)) continue
      const parameters = tool.inputSchema && typeof tool.inputSchema === 'object'
        ? tool.inputSchema as ToolDefinition['parameters']
        : { type: 'object' as const, properties: {} }
      const definition: ToolDefinition = {
        name: tool.name,
        description: `${tool.description || tool.name}（当前 AIPDD 系统工具；需先启动当前系统后端）`,
        parameters,
        output: {
          schema: { type: 'string' },
          render: (_args, value) => [{ type: 'text', text: String(value) }],
        },
        timeoutMs: 300_000,
        deferLoading: true,
        execute: async (args: unknown, exec) => {
          if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('当前系统工具参数必须是对象')
          return this.callTool(this.getSettings(), tool.name, args as Record<string, unknown>, exec.signal)
        },
      }
      try {
        ctxEffectRegister(this.ctx, this.registrations, definition)
        count += 1
      } catch (error) {
        this.ctx.logger?.warn?.(`[drama-mcp] 跳过 ${tool.name}：${errorMessage(error)}`)
      }
    }
    this.lastError = ''
    this.ctx.logger?.info(`视频/短剧：本次注册当前系统 ${count} 个 Agent 工具（aipdd_drama_*），累计 ${this.registrations.size} 个`)
    return { registered: count, total: this.registrations.size, running: Boolean(this.client && !this.client.closed) }
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    const creating = this.creating
    await this.stopClient()
    if (creating) await creating.catch(() => undefined)
    for (const dispose of this.registrations.values()) dispose()
    this.registrations.clear()
  }

  private async ensureClient(settings: DramaSettings): Promise<Client> {
    if (this.disposed) throw new Error('插件已卸载')
    const config = await resolveBackendConfig(settings)
    if (this.disposed) throw new Error('插件已卸载')
    const token = (await backendApiKey(this.ctx)) || 'local'
    if (this.disposed) throw new Error('插件已卸载')
    const fingerprint = createHash('sha256').update(token).digest('hex')
    const key = `${config.repo}|${config.url}|${fingerprint}`
    if (this.client && this.client.key === key && !this.client.closed && !this.client.process.killed) return this.client
    if (this.creating) {
      if (this.creatingKey === key) return this.creating
      await this.creating.catch(() => undefined)
      return this.ensureClient(settings)
    }
    this.creatingKey = key
    this.creating = this.createClient(config, key, token).finally(() => {
      this.creating = null
      this.creatingKey = ''
    })
    return this.creating
  }

  private async createClient(config: BackendConfig, key: string, token: string): Promise<Client> {
    if (this.disposed) throw new Error('插件已卸载')
    if (!config.repo) throw new Error('没有找到当前系统源码目录：请在设置里填写包含 src/novelvideo 的仓库路径')
    if (this.client && this.client.key === key && !this.client.closed && !this.client.process.killed) return this.client
    await this.stopClient()
    if (this.disposed) throw new Error('插件已卸载')
    const env = backendEnvironment({
      DRAMACLAW_API_URL: config.url,
      DRAMACLAW_AGENT_TOKEN: token,
      AIPDD_DRAMA_AGENT_TOKEN: token,
    })
    const { command, args } = await mcpCommand(config.repo)
    if (this.disposed) throw new Error('插件已卸载')
    const proc = spawn(command, args, {
      cwd: config.repo,
      env,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const reader = createInterface({ input: proc.stdout })
    const created: Client = { key, process: proc, reader, pending: new Map(), nextId: 1, tools: [], closed: false }
    this.client = created
    reader.on('line', (line) => {
      let message: McpResponse
      try {
        message = JSON.parse(line) as McpResponse
      } catch {
        return
      }
      const id = Number(message.id)
      if (!Number.isFinite(id)) return
      const pending = created.pending.get(id)
      if (!pending) return
      created.pending.delete(id)
      clearTimeout(pending.timer)
      if (message.error) pending.reject(new Error(String(message.error.message || message.error)))
      else pending.resolve(message.result)
    })
    proc.stderr.on('data', () => {
      this.ctx.logger?.warn?.('[drama-mcp] 当前系统进程输出异常，请检查后端日志')
    })
    proc.on('error', (error) => {
      this.lastError = error.message
      this.rejectPending(created, new Error('当前系统 MCP server 启动失败；请确认后端与 Python 环境'))
    })
    proc.stdin.on('error', (error) => {
      this.lastError = error.message
      this.rejectPending(created, new Error('当前系统 MCP server 输入通道已断开；请确认后端与 Python 环境'))
    })
    proc.on('close', () => {
      created.closed = true
      reader.close()
      this.rejectPending(created, new Error('当前系统 MCP server 已退出；请确认后端与 Python 环境'))
      if (this.client === created) this.client = null
    })
    try {
      await this.request(created, 'initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'awbotdsh-drama', version: '0.1.0' },
      }, 30_000)
      this.send(created, { jsonrpc: '2.0', method: 'notifications/initialized', params: {} })
      return created
    } catch (error) {
      await this.stopClient(created)
      throw error
    }
  }

  private send(cli: Client, message: unknown): void {
    if (cli.closed) throw new Error('当前系统 MCP server 已退出')
    cli.process.stdin.write(`${JSON.stringify(message)}\n`)
  }

  private request(cli: Client, method: string, params: unknown, timeoutMs = 300_000, signal?: AbortSignal): Promise<unknown> {
    if (cli.closed || this.disposed) return Promise.reject(new Error('当前系统 MCP server 已停止'))
    if (signal?.aborted) return Promise.reject(new Error('当前系统工具调用已取消'))
    const id = cli.nextId++
    return new Promise((resolve, reject) => {
      let settled = false
      const cleanup = (): void => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
      }
      const succeed = (value: unknown): void => {
        if (settled) return
        settled = true
        cleanup()
        resolve(value)
      }
      const fail = (error: unknown): void => {
        if (settled) return
        settled = true
        cleanup()
        reject(error)
      }
      const abort = (): void => {
        cli.pending.delete(id)
        this.notifyCancelled(cli, id, '用户取消')
        fail(new Error('当前系统工具调用已取消'))
      }
      const timer = setTimeout(() => {
        cli.pending.delete(id)
        this.notifyCancelled(cli, id, '请求超时')
        fail(new Error(`当前系统 MCP 请求超时：${method}`))
      }, timeoutMs)
      signal?.addEventListener('abort', abort, { once: true })
      cli.pending.set(id, { id, resolve: succeed, reject: fail, timer })
      try {
        this.send(cli, { jsonrpc: '2.0', id, method, params })
      } catch (error) {
        cli.pending.delete(id)
        fail(error)
      }
    })
  }

  private notifyCancelled(cli: Client, id: number, reason: string): void {
    try {
      this.send(cli, {
        jsonrpc: '2.0',
        method: 'notifications/cancelled',
        params: { requestId: id, reason },
      })
    } catch (error) {
      this.lastError = errorMessage(error)
    }
  }

  private rejectPending(cli: Client, error: Error): void {
    for (const pending of cli.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    cli.pending.clear()
  }

  private async stopClient(target = this.client): Promise<void> {
    if (!target) return
    if (this.client === target) this.client = null
    this.rejectPending(target, new Error('当前系统 MCP server 已停止'))
    target.closed = true
    target.reader.close()
    await terminateChildTree(target.process)
  }
}

function ctxEffectRegister(ctx: Context, registrations: Map<string, () => void>, definition: ToolDefinition): void {
  ctx.effect(() => {
    const dispose = ctx.tools.register(definition)
    registrations.set(definition.name, dispose)
    return () => {
      dispose()
      if (registrations.get(definition.name) === dispose) registrations.delete(definition.name)
    }
  })
}
