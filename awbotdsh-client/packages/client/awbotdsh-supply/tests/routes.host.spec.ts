import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { SupplyKeyRequiredError } from '../src/errors.ts'
import { validateKeyFormat } from '../src/key.ts'
import { registerRoutes } from '../src/routes.ts'
import { SupplyService } from '../src/service.ts'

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

function reply (): { res: ServerResponse; status: () => number; text: () => string; header: (name: string) => string } {
  let status = 0
  let body = ''
  let headers: Record<string, string> = {}
  const res = {
    headersSent: false,
    writeHead (code: number, init?: Record<string, string>) {
      status = code
      headers = { ...headers, ...(init ?? {}) }
      return this
    },
    end (chunk?: string | Buffer) {
      body += typeof chunk === 'string' ? chunk : chunk?.toString('utf8') ?? ''
      return this
    },
  } as ServerResponse
  return {
    res,
    status: () => status,
    text: () => body,
    header: name => headers[name] ?? '',
  }
}

function stubService (): SupplyService {
  return Object.assign(Object.create(SupplyService.prototype), {
    status: vi.fn(async () => ({ configured: false, maskedKey: '', verifiedAt: '', baseUrl: 'https://api.aiworkin.com' })),
    market: vi.fn(async () => { throw new SupplyKeyRequiredError() }),
    saveKey: vi.fn(async (value: unknown) => { validateKeyFormat(value); return { configured: true } }),
    records: vi.fn(() => []),
  }) as SupplyService
}

function routes (service: SupplyService): CapturedRoute[] {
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

function pick (captured: CapturedRoute[], path: string): CapturedRoute {
  const found = captured.find(route => route.path === path)
  if (!found) throw new Error(`route missing: ${path}`)
  return found
}

describe('supply routes', () => {
  it('serves the panel and its assets only to the host owner', async () => {
    const captured = routes(stubService())
    const panel = pick(captured, '/supply')
    expect(panel.auth).toBe('required')
    for (const denied of [undefined, peer('guest')]) {
      const res = reply()
      await panel.handler(request('GET', '/supply'), res.res, denied)
      expect(res.status()).toBe(403)
    }
    const ok = reply()
    await panel.handler(request('GET', '/supply'), ok.res, peer())
    expect(ok.status()).toBe(200)
    expect(ok.header('content-security-policy')).toContain("frame-ancestors 'self'")
    expect(ok.text()).toContain('id="app"')
    expect(ok.text()).toContain('/supply/app.js')

    const script = pick(captured, '/supply/app.js')
    const assets = reply()
    await script.handler(request('GET', '/supply/app.js'), assets.res, peer())
    expect(assets.status()).toBe(200)
    expect(assets.header('content-type')).toContain('javascript')
  })

  it('answers the key gate with 428 instead of an empty market', async () => {
    const service = stubService()
    const api = pick(routes(service), '/api/supply')
    const res = reply()
    await api.handler(request('GET', '/api/supply/market?direction=DEMAND'), res.res, peer())
    expect(res.status()).toBe(428)
    expect(JSON.parse(res.text())).toMatchObject({ code: 'AIPDD_KEY_REQUIRED' })
  })

  it('surfaces the key format error instead of storing it', async () => {
    const service = stubService()
    const api = pick(routes(service), '/api/supply')
    const res = reply()
    await api.handler(request('POST', '/api/supply/key', { key: 'sk-short' }), res.res, peer())
    expect(res.status()).toBe(400)
    expect(JSON.parse(res.text())).toMatchObject({ code: 'AIPDD_KEY_FORMAT' })
    // oxlint-disable-next-line typescript/unbound-method -- vi mock property, not a class method
    expect(service.saveKey).toHaveBeenCalledWith('sk-short')

    const ok = reply()
    await api.handler(request('POST', '/api/supply/key', { key: `sk-${'c'.repeat(48)}` }), ok.res, peer())
    expect(ok.status()).toBe(200)
  })

  it('keeps the local record list readable before any key is filled in', async () => {
    const api = pick(routes(stubService()), '/api/supply')
    const res = reply()
    await api.handler(request('GET', '/api/supply/demand/records'), res.res, peer())
    expect(res.status()).toBe(200)
    expect(JSON.parse(res.text())).toEqual({ items: [] })
  })

  it('returns 404 for unknown actions and 405 for unsupported methods', async () => {
    const api = pick(routes(stubService()), '/api/supply')
    const missing = reply()
    await api.handler(request('GET', '/api/supply/nope'), missing.res, peer())
    expect(missing.status()).toBe(404)
    const wrong = reply()
    await api.handler(request('DELETE', '/api/supply/status'), wrong.res, peer())
    expect(wrong.status()).toBe(405)
  })
})
