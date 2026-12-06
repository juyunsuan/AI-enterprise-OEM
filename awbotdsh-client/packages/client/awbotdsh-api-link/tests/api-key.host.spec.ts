import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  anyKeyConfigured,
  awcoinBalance,
  clearKey,
  describeKey,
  maskKey,
  readKeyMeta,
  saveKey,
  testKey,
  validateKeyFormat,
} from '../src/platform/api-key.ts'

const KEY = `sk-${'b'.repeat(48)}`

interface Vault {
  value?: string | undefined
  setCalls: string[]
  unsetCalls: number
}

function contextWith (vault: Vault): Context {
  const ctx = new Context()
  ctx.provide('credentials', {
    resolve: async () => (vault.value === undefined ? undefined : { value: vault.value, source: 'file' }),
    describe: async () => ({
      configured: vault.value !== undefined,
      ...vault.value === undefined ? {} : { source: 'file' },
      writable: true,
    }),
    set: async (_ref: string, value: string) => {
      vault.setCalls.push(value)
      vault.value = value
    },
    unset: async () => {
      vault.unsetCalls += 1
      vault.value = undefined
    },
  } as never)
  return ctx
}

function stubFetch (status: number): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async () => new Response('{}', { status }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('aggregate AIPDD key', () => {
  let home = ''

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'awbotdsh-link-key-'))
    process.env.DSH_HOME = home
  })

  afterAll(async () => {
    delete process.env.DSH_HOME
    await rm(home, { recursive: true, force: true })
  })

  beforeEach(() => {
    vi.unstubAllGlobals()
    process.env.AIWORKIN_BASE_URL = ''
    delete process.env.AIPDD_ACCOUNT_BASE_URL
    delete process.env.AIPDD_BALANCE_PATH
  })

  it('reports an unconfigured key without touching the platform', async () => {
    const fetchMock = stubFetch(200)
    const status = await describeKey(contextWith({ setCalls: [], unsetCalls: 0 }))
    expect(status.configured).toBe(false)
    expect(status.masked).toBe('')
    expect(status.baseUrl).toBe('https://api.aiworkin.com')
    expect(status.platformSites).toBe('https://www.aipdd.work / https://www.aiworkin.com')
    expect(status.sharedWith).toContain('小世界')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects a malformed key before any network or storage', async () => {
    const fetchMock = stubFetch(200)
    const vault: Vault = { setCalls: [], unsetCalls: 0 }
    expect(() => validateKeyFormat('sk-short')).toThrow('格式不正确')
    await expect(saveKey(contextWith(vault), 'sk-short')).rejects.toThrow('格式不正确')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(vault.setCalls).toEqual([])
  })

  it('verifies then stores the key and never returns the plaintext', async () => {
    const fetchMock = stubFetch(200)
    const vault: Vault = { setCalls: [], unsetCalls: 0 }
    const status = await saveKey(contextWith(vault), KEY)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/market/listings')
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${KEY}`)
    expect(init.redirect).toBe('manual')
    expect(vault.setCalls).toEqual([KEY])
    expect(status.configured).toBe(true)
    expect(status.masked).toBe(maskKey(KEY))
    expect(status.masked).toBe('sk-****bbbb')
    expect(JSON.stringify(status)).not.toContain(KEY)
    expect((await readKeyMeta()).verifiedAt).not.toBe('')
  })

  it('does not store a key the platform rejects', async () => {
    stubFetch(401)
    const vault: Vault = { setCalls: [], unsetCalls: 0 }
    await expect(saveKey(contextWith(vault), KEY)).rejects.toThrow('无效')
    expect(vault.setCalls).toEqual([])
    expect(vault.value).toBeUndefined()
  })

  it('tests the stored key and keeps the verification time', async () => {
    stubFetch(200)
    const vault: Vault = { value: KEY, setCalls: [], unsetCalls: 0 }
    const status = await testKey(contextWith(vault))
    expect(status.configured).toBe(true)
    expect(status.verifiedAt).not.toBe('')
    await expect(testKey(contextWith({ setCalls: [], unsetCalls: 0 }))).rejects.toThrow('API 聚合设置')
  })

  it('clears the shared key and re-closes the gate', async () => {
    const vault: Vault = { value: KEY, setCalls: [], unsetCalls: 0 }
    const status = await clearKey(contextWith(vault))
    expect(vault.unsetCalls).toBe(1)
    expect(status.configured).toBe(false)
    expect(status.masked).toBe('')
  })

  it('treats any configured provider key as onboarding-complete', async () => {
    expect(await anyKeyConfigured(contextWith({ setCalls: [], unsetCalls: 0 }))).toBe(false)
    expect(await anyKeyConfigured(contextWith({ value: 'deepseek-key', setCalls: [], unsetCalls: 0 }))).toBe(true)
  })

  it('reads the AWcoin balance from the upstream user profile', async () => {
    process.env.AIPDD_ACCOUNT_BASE_URL = 'https://awcoin.test'
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ code: 0, data: { availableBalance: 1536 } }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await awcoinBalance(contextWith({ value: KEY, setCalls: [], unsetCalls: 0 }))
    expect(result).toEqual({ value: 1536, source: '/user/info' })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://awcoin.test/user/info')
    expect((init.headers as Record<string, string>)['x-api-key']).toBe(KEY)
  })

  it('reports an unbound or unavailable AWcoin balance without inventing a number', async () => {
    const fetchMock = stubFetch(200)
    expect(await awcoinBalance(contextWith({ setCalls: [], unsetCalls: 0 }))).toEqual({ value: null, source: 'unbound' })
    expect(fetchMock).not.toHaveBeenCalled()
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
    expect(await awcoinBalance(contextWith({ value: KEY, setCalls: [], unsetCalls: 0 })))
      .toEqual({ value: null, source: 'unavailable' })
  })
})
