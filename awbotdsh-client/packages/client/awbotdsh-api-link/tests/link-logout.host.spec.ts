/**
 * 退出登录的宿主侧行为：先带主机令牌让平台把本机置为离线，再清空 link.json 的账号与配对凭据；
 * 平台不可达时本机仍然完成退出，不会把凭据留在盘上。
 */
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Context } from '@deepseek-ai/cordis'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { apply, inject, name } from '../src/platform/index.ts'

type Transport = (input: unknown, init?: { method?: string; headers?: Headers }) => Promise<Response>
interface RouteResult { status: number; body: Record<string, unknown> }

let home = ''

async function seedLink(): Promise<void> {
  await mkdir(join(home, 'awbotdsh-link'), { recursive: true })
  await writeFile(join(home, 'awbotdsh-link', 'link.json'), JSON.stringify({
    baseUrl: 'https://platform.test', username: '张三', avatar: '', siteName: '测试站',
    userToken: 'user-token', token: 'bot-token', hostId: 7, hostName: 'PC · AWBotDSH', pairedAt: '2026-12-09T00:00:00Z',
    servers: {
      'https://platform.test': {
        baseUrl: 'https://platform.test', username: '张三', avatar: '', siteName: '测试站',
        userToken: 'user-token', token: 'bot-token', hostId: 7, hostName: 'PC · AWBotDSH', pairedAt: '2026-12-09T00:00:00Z',
      },
    },
    active: 'https://platform.test',
  }), 'utf8')
}

async function readSaved(): Promise<Record<string, unknown>> {
  const saved: unknown = JSON.parse(await readFile(join(home, 'awbotdsh-link', 'link.json'), 'utf8'))
  return typeof saved === 'object' && saved !== null ? saved as Record<string, unknown> : {}
}

/** 启动本插件的宿主半，返回按 action 调用 /api/platform/link 的驱动器。 */
async function boot(transport: Transport): Promise<(action: string) => Promise<RouteResult>> {
  vi.stubGlobal('fetch', vi.fn(transport))
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse, peer?: unknown) => Promise<void>) | null = null
  ctx.provide('webServer', {
    register: (route: { path: string; handler: typeof handler }) => {
      if (route.path === '/api/platform/link') handler = route.handler
      return () => {}
    },
  } as never)
  ctx.provide('settings', { mutate: async () => undefined } as never)
  ctx.provide('credentials', {
    resolve: async () => undefined, describe: async () => ({ configured: false, writable: true }), unset: async () => undefined,
  } as never)
  await ctx.plugin({ name, inject, apply }).await()
  if (!handler) throw new Error('设备绑定宿主路由未注册')
  const active = handler as (req: IncomingMessage, res: ServerResponse, peer?: unknown) => Promise<void>
  return async (action: string) => {
    const req = Readable.from([JSON.stringify({ method: action })]) as unknown as IncomingMessage
    ;(req as unknown as { url: string }).url = `/api/platform/link/${action}`
    let status = 0
    let raw = ''
    const res = {
      writeHead: (code: number) => { status = code },
      end: (chunk?: string) => { raw = chunk ?? '' },
    } as unknown as ServerResponse
    await active(req, res, { principal: { kind: 'owner' } })
    const body: unknown = JSON.parse(raw || '{}')
    return { status, body: typeof body === 'object' && body !== null ? body as Record<string, unknown> : {} }
  }
}

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), 'awbotdsh-link-logout-'))
  process.env.DSH_HOME = home
})

afterAll(async () => {
  delete process.env.DSH_HOME
  await rm(home, { recursive: true, force: true })
})

beforeEach(async () => {
  await rm(join(home, 'awbotdsh-link'), { recursive: true, force: true })
  await seedLink()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('设备绑定退出登录', () => {
  it('退出前用主机令牌通知平台置离线，并清空本机凭据', async () => {
    const calls: Array<{ url: string; method: string; token: string }> = []
    const invoke = await boot(async (input, init) => {
      const headers = new Headers(init?.headers)
      calls.push({ url: String(input), method: (init?.method || 'GET').toUpperCase(), token: headers.get('x-bot-token') || '' })
      return new Response(JSON.stringify({ ok: true, code: 0, data: {} }), { status: 200 })
    })
    const response = await invoke('logout')
    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({ loggedIn: false, paired: false, baseUrl: '' })
    const offline = calls.find(call => call.url === 'https://platform.test/api/public/awbotdsh/logout')
    expect(offline).toMatchObject({ method: 'POST', token: 'bot-token' })
    expect(await readSaved()).toMatchObject({ baseUrl: '', userToken: '', token: '', servers: {}, active: '' })
  })

  it('平台不可达时仍然完成本机退出', async () => {
    const invoke = await boot(async (input) => {
      if (String(input).endsWith('/logout')) throw new Error('网络不可达')
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    })
    const response = await invoke('logout')
    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({ loggedIn: false, paired: false })
    expect(await readSaved()).toMatchObject({ baseUrl: '', userToken: '', token: '' })
  })
})
