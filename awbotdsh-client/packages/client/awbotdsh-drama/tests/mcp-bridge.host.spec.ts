import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir, platform } from 'node:os'
import { dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DramaMcpBridge } from '../src/backend/mcp.js'
import { defaultSettings } from '../src/settings.js'
import type { DramaSettings } from '../src/types.js'

interface McpMessage {
  id?: number
  method?: string
  params?: { requestId?: number; reason?: string }
}

const processMocks = vi.hoisted(() => ({ spawn: vi.fn(), terminate: vi.fn() }))
vi.mock('node:child_process', () => ({ spawn: processMocks.spawn, execFile: vi.fn() }))
vi.mock('../src/backend/process.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/backend/process.js')>(),
  terminateChildTree: processMocks.terminate,
}))

class FakeChild extends EventEmitter {
  respondToolsList = true
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly messages: McpMessage[] = []
  private readonly messageWaiters = new Map<string, Array<(message: McpMessage) => void>>()
  readonly stdin = {
    write: (line: string) => {
      const message = JSON.parse(line) as McpMessage
      this.messages.push(message)
      for (const resolve of this.messageWaiters.get(message.method || '')?.splice(0) || []) resolve(message)
      if (message.method === 'initialize') {
        this.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: {} })}\n`)
      } else if (message.method === 'tools/list' && this.respondToolsList) {
        this.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: [] } })}\n`)
      }
      return true
    },
    on: vi.fn(),
  }
  readonly pid = undefined
  exitCode: number | null = null
  readonly signalCode: null = null
  readonly killed = false
  readonly kill = vi.fn(() => true)

  nextMessage(method: string): Promise<McpMessage> {
    const existing = this.messages.find(message => message.method === method)
    if (existing) return Promise.resolve(existing)
    return new Promise((resolve) => {
      const waiters = this.messageWaiters.get(method) || []
      waiters.push(resolve)
      this.messageWaiters.set(method, waiters)
    })
  }
}

const directories: string[] = []
const spawned: FakeChild[] = []
const childWaiters: Array<(child: FakeChild) => void> = []
let token = 'token-alpha'
let settings: DramaSettings
let ctx: Context
let bridge: DramaMcpBridge

function nextChild(index = spawned.length): Promise<FakeChild> {
  const existing = spawned[index]
  if (existing) return Promise.resolve(existing)
  return new Promise(resolve => childWaiters.push(resolve))
}

beforeEach(async () => {
  token = 'token-alpha'
  vi.stubEnv('DSH_TEST_SECRET', 'do-not-inherit')
  const repo = await mkdtemp(join(tmpdir(), 'drama-mcp-'))
  directories.push(repo)
  await mkdir(join(repo, 'src', 'novelvideo'), { recursive: true })
  const python = platform() === 'win32'
    ? join(repo, '.venv', 'Scripts', 'python.exe')
    : join(repo, '.venv', 'bin', 'python')
  await mkdir(dirname(python), { recursive: true })
  await writeFile(python, '')
  settings = { ...defaultSettings(), backendRepo: repo, backendUrl: 'http://127.0.0.1:8780' }
  ctx = new Context()
  ctx.provide('credentials', {
    resolve: vi.fn(async () => ({ value: token })),
  } as never)
  bridge = new DramaMcpBridge(ctx, () => settings)
  processMocks.spawn.mockImplementation(() => {
    const child = new FakeChild()
    spawned.push(child)
    for (const resolve of childWaiters.splice(0)) resolve(child)
    return child
  })
  processMocks.terminate.mockImplementation(async (child: FakeChild) => {
    child.exitCode = 0
    child.emit('close', 0)
  })
})

afterEach(async () => {
  await bridge.dispose()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
  spawned.length = 0
  childWaiters.length = 0
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

describe('drama MCP bridge lifecycle', () => {
  it('notifies the backend when an Agent call is aborted', async () => {
    const controller = new AbortController()
    const pending = bridge.callTool(settings, 'aipdd_drama_test', {}, controller.signal)
    const child = await nextChild()
    const call = await child.nextMessage('tools/call')
    controller.abort()
    await expect(pending).rejects.toThrow('已取消')
    expect(child.messages.find(message => message.method === 'notifications/cancelled')?.params).toEqual({
      requestId: call.id,
      reason: '用户取消',
    })
  })

  it('notifies the backend and rejects when a request times out', async () => {
    vi.useFakeTimers()
    const pending = bridge.listTools(settings)
    const child = await nextChild()
    child.respondToolsList = false
    const request = await child.nextMessage('tools/list')
    const rejection = expect(pending).rejects.toThrow('请求超时')
    await vi.advanceTimersByTimeAsync(60_001)
    await rejection
    expect(child.messages.find(message => message.method === 'notifications/cancelled')?.params).toEqual({
      requestId: request.id,
      reason: '请求超时',
    })
  })

  it('recreates the MCP child after credential rotation without inheriting Host secrets', async () => {
    await bridge.listTools(settings)
    token = 'token-beta'
    await bridge.listTools(settings)
    expect(processMocks.spawn).toHaveBeenCalledTimes(2)
    expect(processMocks.terminate).toHaveBeenCalledTimes(1)
    const firstEnv = processMocks.spawn.mock.calls[0]![2].env as NodeJS.ProcessEnv
    const secondEnv = processMocks.spawn.mock.calls[1]![2].env as NodeJS.ProcessEnv
    expect(firstEnv.DRAMACLAW_AGENT_TOKEN).toBe('token-alpha')
    expect(secondEnv.DRAMACLAW_AGENT_TOKEN).toBe('token-beta')
    expect(firstEnv).not.toHaveProperty('DSH_TEST_SECRET')
    expect(secondEnv).not.toHaveProperty('DSH_TEST_SECRET')
  })
})
