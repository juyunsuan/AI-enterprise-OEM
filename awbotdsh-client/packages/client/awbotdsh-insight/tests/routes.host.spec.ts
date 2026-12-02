import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { registerRoutes } from '../src/routes.ts'
import { InsightService } from '../src/service.ts'

type Handler = WebRoute['handler']
type Peer = Parameters<Handler>[2]

interface CapturedRoute {
  kind: string
  path: string
  auth?: string
  handler: Handler
}

function request (method: string, url: string, body?: unknown): IncomingMessage {
  const source = method === 'POST' ? Readable.from([JSON.stringify(body ?? {})]) : Readable.from([])
  return Object.assign(source, { method, url, headers: {} }) as IncomingMessage
}

function peer (kind = 'owner'): Peer {
  return { principal: { kind } } as Peer
}

function reply (): { res: ServerResponse; status: () => number; text: () => string } {
  let status = 0
  let body = ''
  const res = {
    headersSent: false,
    writeHead (code: number) {
      status = code
      return this
    },
    end (chunk?: string) {
      body += chunk ?? ''
      return this
    },
  } as ServerResponse
  return { res, status: () => status, text: () => body }
}

function stubService (): InsightService {
  return Object.create(InsightService.prototype) as InsightService
}

function routes (service: InsightService): CapturedRoute[] {
  const ctx = new Context()
  const captured: CapturedRoute[] = []
  Object.defineProperty(ctx, 'effect', { value: (fn: () => unknown) => { fn() } })
  ctx.provide('webServer', {
    register (route: CapturedRoute) {
      captured.push(route)
      return () => {}
    },
  } as never)
  registerRoutes(ctx, service)
  return captured
}

describe('insight routes', () => {
  it('serves the panel and static assets only to the owner', async () => {
    const captured = routes(stubService())
    const panel = captured.find(route => route.path === '/insight')
    if (!panel) throw new Error('panel route missing')
    expect(panel.auth).toBe('required')
    for (const deniedPeer of [undefined, peer('guest')]) {
      const denied = reply()
      await panel.handler(request('GET', '/insight'), denied.res, deniedPeer)
      expect(denied.status()).toBe(403)
    }
    const allowed = reply()
    await panel.handler(request('GET', '/insight'), allowed.res, peer())
    expect(allowed.status()).toBe(200)
    expect(allowed.text()).toContain('/insight/app.js')

    const script = captured.find(route => route.path === '/insight/app.js')
    if (!script) throw new Error('app.js route missing')
    const scriptReply = reply()
    await script.handler(request('GET', '/insight/app.js'), scriptReply.res, peer())
    expect(scriptReply.status()).toBe(200)
    expect(scriptReply.text()).toContain('InsightLocales')
  })

  it('dispatches scoped service actions', async () => {
    const service = stubService()
    const saveSource = vi.fn(async () => ({ id: 1 }))
    const state = vi.fn(async () => ({ scope: 'trend' }))
    service.saveSource = saveSource as never
    service.state = state as never
    const api = routes(service).find(route => route.path === '/api/insight')
    if (!api) throw new Error('api route missing')

    const saved = reply()
    await api.handler(request('POST', '/api/insight/source/save', { scope: 'trend', kind: 'ecomList' }), saved.res, peer())
    expect(saved.status()).toBe(200)
    expect(saveSource).toHaveBeenCalledWith({ scope: 'trend', kind: 'ecomList' })

    const loaded = reply()
    await api.handler(request('GET', '/api/insight/state?scope=trend&days=30'), loaded.res, peer())
    expect(loaded.status()).toBe(200)
    expect(state).toHaveBeenCalledWith('trend', 30)
  })

  it('returns an actionable error for unknown actions and non-owner calls', async () => {
    const api = routes(stubService()).find(route => route.path === '/api/insight')
    if (!api) throw new Error('api route missing')
    const missing = reply()
    await api.handler(request('GET', '/api/insight/nope'), missing.res, peer())
    expect(missing.status()).toBe(404)
    expect(JSON.parse(missing.text())).toEqual({ error: '接口不存在' })

    const denied = reply()
    await api.handler(request('GET', '/api/insight/state'), denied.res, peer('guest'))
    expect(denied.status()).toBe(403)
  })
})
