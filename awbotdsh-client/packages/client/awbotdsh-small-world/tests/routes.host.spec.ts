import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { Context } from '@deepseek-ai/cordis'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { describe, expect, it, vi } from 'vitest'
import { registerRoutes } from '../src/routes.ts'
import type { SmallWorldRuntime, SmallWorldSession } from '../src/bridge.ts'

type Handler = WebRoute['handler']

function request(method: string, body?: unknown): IncomingMessage {
  const source = method === 'POST' ? Readable.from([JSON.stringify(body ?? {})]) : Readable.from([])
  return Object.assign(source, { method, url: '/api/awbotdsh/small-world', headers: {} }) as IncomingMessage
}

function reply(): { res: ServerResponse; status(): number; body(): unknown } {
  let status = 0
  let text = ''
  const res = {
    writeHead(code: number) { status = code; return this },
    end(chunk?: string) { text += chunk ?? ''; return this },
  } as ServerResponse
  return { res, status: () => status, body: () => JSON.parse(text) as unknown }
}

function harness(session: SmallWorldSession): Handler {
  const routes: WebRoute[] = []
  const ctx = new Context()
  ctx.provide('webServer', { register(route: WebRoute) { routes.push(route); return () => {} } } as never)
  registerRoutes(ctx, session)
  return routes[0]!.handler
}

function session(runtime: SmallWorldRuntime, initialization = Promise.resolve(runtime)): SmallWorldSession {
  return { available: true, initialization, invoke: vi.fn(async () => ({ ok: true })) } as unknown as SmallWorldSession
}

describe('small-world owner route', () => {
  it('denies guests without touching runtime status', async () => {
    const status = vi.fn(() => ({ ipv6: '2001:db8::1', dataDir: 'private' }))
    const handler = harness(session({ status } as unknown as SmallWorldRuntime))
    const denied = reply()
    await handler(request('GET'), denied.res, { principal: { kind: 'guest' } } as never)
    expect(denied.status()).toBe(403)
    expect(status).not.toHaveBeenCalled()
    expect(JSON.stringify(denied.body())).not.toContain('2001:db8')
  })

  it('waits for initialization before returning owner status', async () => {
    let ready!: (runtime: SmallWorldRuntime) => void
    const initialization = new Promise<SmallWorldRuntime>((resolve) => { ready = resolve })
    const status = vi.fn(() => ({ open: false }))
    const handler = harness(session({ status } as unknown as SmallWorldRuntime, initialization))
    const response = reply()
    const pending = handler(request('GET'), response.res, { principal: { kind: 'owner' } } as never)
    await Promise.resolve()
    expect(status).not.toHaveBeenCalled()
    ready({ status } as unknown as SmallWorldRuntime)
    await pending
    expect(response.status()).toBe(200)
    expect(response.body()).toEqual({ status: { open: false } })
  })

  it('accepts a maximum-size theme package inside the JSON action envelope', async () => {
    const invoke = vi.fn(async () => ({ ok: true }))
    const active = Object.assign(session({} as SmallWorldRuntime), { invoke }) as unknown as SmallWorldSession
    const handler = harness(active)
    const response = reply()
    await handler(request('POST', { action: 'small-world:theme-import', content: 'x'.repeat(65536) }), response.res, { principal: { kind: 'owner' } } as never)
    expect(response.status()).toBe(200)
    expect(invoke).toHaveBeenCalledWith('small-world:theme-import', expect.objectContaining({ content: 'x'.repeat(65536) }))
  })

  it('forwards social actions through the owner route', async () => {
    const invoke = vi.fn(async () => ({ ok: true }))
    const active = Object.assign(session({} as SmallWorldRuntime), { invoke }) as unknown as SmallWorldSession
    const handler = harness(active)
    const response = reply()
    await handler(request('POST', { action: 'small-world:social', socialAction: 'message-send', conversationId: 'conversation-1', body: 'Hello' }), response.res, { principal: { kind: 'owner' } } as never)
    expect(response.status()).toBe(200)
    expect(invoke).toHaveBeenCalledWith('small-world:social', expect.objectContaining({ socialAction: 'message-send', conversationId: 'conversation-1', body: 'Hello' }))
  })

  it('rejects unsupported methods, missing actions, and unavailable sessions', async () => {
    const active = session({} as SmallWorldRuntime)
    const handler = harness(active)
    const method = reply()
    await handler(request('PUT'), method.res, { principal: { kind: 'owner' } } as never)
    expect(method.status()).toBe(405)
    const action = reply()
    await handler(request('POST', {}), action.res, { principal: { kind: 'owner' } } as never)
    expect(action.status()).toBe(400)
    const unavailable = reply()
    await harness({ available: false } as SmallWorldSession)(request('GET'), unavailable.res, { principal: { kind: 'owner' } } as never)
    expect(unavailable.status()).toBe(503)
  })
})
