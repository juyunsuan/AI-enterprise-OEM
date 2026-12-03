import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SupplyService } from '../src/service.ts'

const KEY = `sk-${'b'.repeat(48)}`

let root = ''
let stored: string | undefined
let setCalls: string[]
let fetchCalls: Array<{ url: string; authorization: string; body: string }>

function makeCtx (): Context {
  const ctx = new Context()
  ctx.provide('credentials', {
    resolve: async () => (stored === undefined ? undefined : { value: stored }),
    describe: async () => ({ configured: stored !== undefined, source: 'test', writable: true, masked: '' }),
    set: async (_ref: string, value: string) => { setCalls.push(value); stored = value },
    unset: async () => { stored = undefined },
  } as never)
  return ctx
}

/** 按平台真实形态回应：MCP 走 JSON-RPC，公开市场走 `{ code, data }` 信封。 */
function stubFetch (mode: 'ok' | 'unauthorized' | 'off'): void {
  fetchCalls = []
  const collect = (input: string, init?: RequestInit): string => {
    const headers = (init?.headers ?? {}) as Record<string, string>
    const body = typeof init?.body === 'string' ? init.body : ''
    fetchCalls.push({ url: input, authorization: headers.Authorization ?? '', body })
    return body
  }
  if (mode === 'off') {
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      collect(input, init)
      throw new TypeError('network disabled in test')
    })
    return
  }
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const body = collect(input, init)
    const reply = (payload: unknown, session = ''): Response => new Response(JSON.stringify(payload), {
      status: mode === 'unauthorized' && input.endsWith('/mcp') ? 401 : 200,
      headers: { 'Content-Type': 'application/json', ...(session ? { 'mcp-session-id': session } : {}) },
    })
    if (input.includes('/market/listings')) {
      return reply({ code: 0, data: { list: [{ id: 'listing-1', direction: 'DEMAND', title: '本地探店需求' }], total: 1, page: 1, pageSize: 12 } })
    }
    const message = JSON.parse(body || '{}') as { id?: number; method?: string }
    if (message.method === 'initialize') return reply({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18', capabilities: {} } }, 'session-1')
    if (message.method === 'notifications/initialized') return new Response('', { status: 202 })
    return reply({
      jsonrpc: '2.0',
      id: message.id,
      result: {
        content: [{ type: 'text', text: JSON.stringify({ code: 'OK', data: { listing: { id: 'listing-9', status: 'DRAFT' }, candidates: [{ serviceListingId: 'svc-1', score: 0.9 }] } }) }],
        isError: false,
      },
    })
  })
}

let service: SupplyService

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'awbotdsh-supply-'))
  process.env.DSH_HOME = root
  delete process.env.AIWORKIN_BASE_URL
  stored = undefined
  setCalls = []
  service = await SupplyService.create(makeCtx())
})

afterEach(async () => {
  service.dispose()
  delete process.env.DSH_HOME
  vi.unstubAllGlobals()
  await rm(root, { recursive: true, force: true })
})

describe('aipdd key gate', () => {
  it('reports an unconfigured client without touching the network', async () => {
    stubFetch('off')
    const status = await service.status()
    expect(status).toMatchObject({ configured: false, maskedKey: '', baseUrl: 'https://api.aiworkin.com' })
    expect(fetchCalls).toHaveLength(0)
  })

  it('blocks every platform read until the key is filled in', async () => {
    stubFetch('off')
    const reads = [() => service.market({ direction: 'DEMAND' }), () => service.categories('DEMAND'), () => service.talents({ keyword: '探店' })]
    for (const call of reads) {
      await expect(call()).rejects.toMatchObject({ code: 'AIPDD_KEY_REQUIRED', status: 428 })
    }
    expect(fetchCalls).toHaveLength(0)
  })

  it('never stores a key the platform rejects', async () => {
    stubFetch('unauthorized')
    await expect(service.saveKey(KEY)).rejects.toMatchObject({ code: 'AIPDD_KEY_INVALID' })
    expect(setCalls).toHaveLength(0)
    expect(await service.status()).toMatchObject({ configured: false })
  })

  it('rejects a malformed key before any request', async () => {
    stubFetch('off')
    await expect(service.saveKey('sk-nope')).rejects.toMatchObject({ code: 'AIPDD_KEY_FORMAT' })
    expect(fetchCalls).toHaveLength(0)
    expect(setCalls).toHaveLength(0)
  })

  it('stores a verified key and only ever echoes it masked', async () => {
    stubFetch('ok')
    const status = await service.saveKey(KEY)
    expect(status).toMatchObject({ configured: true, maskedKey: 'sk-****bbbb' })
    expect(status.verifiedAt).toMatch(/^\d{4}-/)
    expect(JSON.stringify(status)).not.toContain(KEY)
  })
})

describe('platform channels', () => {
  beforeEach(() => {
    stored = KEY
    stubFetch('ok')
  })

  it('reads the public market over REST with the bearer key', async () => {
    const page = await service.market({ direction: 'DEMAND', keyword: '探店', pageSize: 999 })
    expect(page.list[0]).toMatchObject({ id: 'listing-1' })
    expect(fetchCalls[0]?.url).toContain('/market/listings?direction=DEMAND')
    expect(fetchCalls[0]?.url).toContain('pageSize=50')
    expect(fetchCalls[0]?.authorization).toBe(`Bearer ${KEY}`)
  })

  it('writes through MCP with a session and returns the inner payload', async () => {
    const result = await service.startMatch('listing-1', ['svc-1', 'svc-1', ' '])
    expect(result).toMatchObject({ listingId: 'listing-1', status: 'DRAFT' })
    const call = fetchCalls.at(-1)
    expect(call?.url).toBe('https://api.aiworkin.com/mcp')
    expect(call?.authorization).toBe(`Bearer ${KEY}`)
    expect(call?.body).toContain('"name":"start_match"')
    expect(call?.body).toContain('"selectedServiceListingIds":["svc-1"]')
    expect(service.records().map(item => item.listingId)).toEqual(['listing-1'])
  })

  it('reuses one idempotency key per demand when matching is retried', async () => {
    const first = await service.startMatch('listing-1', ['svc-1'])
    const body = fetchCalls.at(-1)?.body ?? ''
    const key = /"idempotencyKey":"([^"]+)"/.exec(body)?.[1] ?? ''
    expect(key).toMatch(/^sm_/)
    expect(first.matchRunId).toBe('')
    await service.startMatch('listing-1', ['svc-1'])
    expect(fetchCalls.at(-1)?.body).toContain(`"idempotencyKey":"${key}"`)
  })

  it('clearing the key closes the gate again', async () => {
    const status = await service.clearKey()
    expect(status).toMatchObject({ configured: false, maskedKey: '' })
    await expect(service.market({ direction: 'SUPPLY' })).rejects.toMatchObject({ code: 'AIPDD_KEY_REQUIRED' })
  })
})
