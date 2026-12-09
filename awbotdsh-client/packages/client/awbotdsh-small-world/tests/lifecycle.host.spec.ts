import { Context } from '@deepseek-ai/cordis'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SmallWorldSession } from '../src/bridge.ts'

const control = vi.hoisted(() => ({
  instances: [] as Array<{
    options: Record<string, unknown>
    open?: boolean
    init(): Promise<unknown>
    shutdown(): Promise<void>
    status(): unknown
  }>,
  startup: undefined as Promise<void> | undefined,
  openCalls: 0,
  ipv6: null as string | null,
  networkReport: {
    globalAddresses: ['2409:8a6c:20:94e1::4b7', '2409:8a6c:20:94e1:4498:7e28:b72a:e13f'],
    preferredAddress: '2409:8a6c:20:94e1::4b7',
  } as { globalAddresses: string[]; preferredAddress: string | null },
  addressChanges: [] as string[],
  obsHosts: [] as Array<string | undefined>,
  whipStops: 0,
}))

vi.mock('../runtime/lib/runtime.js', () => {
  class Runtime {
    options: Record<string, unknown>
    open = false
    constructor(options: Record<string, unknown>) { this.options = options; control.instances.push(this) }
    store = {
      setting(key: string): string | null { return key === 'ipv6' ? control.ipv6 : null },
      setSetting(key: string, value: string): void { if (key === 'ipv6') { control.ipv6 = value; control.addressChanges.push(value) } },
    }
    async init(): Promise<this> { await control.startup; return this }
    async shutdown(): Promise<void> {}
    async listChats(): Promise<unknown> { return { threads: [] } }
    async network(): Promise<unknown> { return control.networkReport }
    address(): string | null { return control.ipv6 }
    status(): unknown { return { open: this.open } }
    obsSetup(input?: { host?: string }): unknown {
      control.obsHosts.push(input?.host)
      return { whipUrl: `http://[${control.ipv6 ?? 'unset'}]:17630/api/live/whip?token=abc`, viewerUrl: `http://[${control.ipv6 ?? 'unset'}]:17630/`, host: control.ipv6 ?? '', active: { active: false, sessionId: null } }
    }
    whipState(): unknown { return { active: true, sessionId: 'whip-1' } }
    whipStop(): unknown { control.whipStops++; return { stopped: true } }
  }
  Object.defineProperty(Runtime.prototype, 'open', {
    value: async function (this: Runtime) {
      if (!this.address()) throw new Error('未检测到全球单播 IPv6，请先诊断并配置')
      this.open = true
      control.openCalls++
      return { open: true }
    },
  })
  return { Runtime }
})

describe('small-world host lifecycle', () => {
  beforeEach(() => {
    control.startup = undefined
    control.openCalls = 0
    control.ipv6 = null
    control.addressChanges = []
    control.obsHosts = []
    control.whipStops = 0
    control.networkReport = {
      globalAddresses: ['2409:8a6c:20:94e1::4b7', '2409:8a6c:20:94e1:4498:7e28:b72a:e13f'],
      preferredAddress: '2409:8a6c:20:94e1::4b7',
    }
  })

  it('owns initialization and shuts down exactly once', async () => {
    const session = new SmallWorldSession(new Context())
    const runtime = await session.initialization
    expect(runtime.status()).toEqual({ open: false })
    const shutdown = vi.spyOn(runtime, 'shutdown')
    await Promise.all([session.dispose(), session.dispose()])
    expect(shutdown).toHaveBeenCalledTimes(1)
    expect(session.available).toBe(false)
  })

  it('waits for in-flight startup before shutdown', async () => {
    let release!: () => void
    control.startup = new Promise<void>((resolve) => { release = resolve })
    const session = new SmallWorldSession(new Context())
    const runtime = await session.runtime
    const shutdown = vi.spyOn(runtime, 'shutdown')
    const disposal = session.dispose()
    release()
    await disposal
    expect(shutdown).toHaveBeenCalledTimes(1)
    control.startup = undefined
  })

  it('opens through the prototype when the runtime state flag shadows the method', async () => {
    const session = new SmallWorldSession(new Context())
    const runtime = await session.initialization
    expect(runtime.status()).toEqual({ open: false })
    await expect(session.invoke('small-world:open', {})).resolves.toEqual({ open: true })
    expect(control.openCalls).toBe(1)
    expect(runtime.status()).toEqual({ open: true })
    await session.dispose()
  })

  it('saves a detected global address during diagnosis and opens without manual configuration', async () => {
    const session = new SmallWorldSession(new Context())
    await session.initialization
    await expect(session.invoke('small-world:ipv6', {})).resolves.toEqual(control.networkReport)
    expect(control.ipv6).toBe('2409:8a6c:20:94e1::4b7')
    await expect(session.invoke('small-world:open', {})).resolves.toEqual({ open: true })
    expect(control.addressChanges).toEqual(['2409:8a6c:20:94e1::4b7'])
    await session.dispose()
  })

  it('keeps a configured global address while it remains assigned to this host', async () => {
    control.ipv6 = '2409:8a6c:20:94e1:4498:7e28:b72a:e13f'
    const session = new SmallWorldSession(new Context())
    await session.initialization
    await expect(session.invoke('small-world:open', {})).resolves.toEqual({ open: true })
    expect(control.ipv6).toBe('2409:8a6c:20:94e1:4498:7e28:b72a:e13f')
    expect(control.addressChanges).toEqual([])
    await session.dispose()
  })

  it('replaces a stale configured address with the current detected address', async () => {
    control.ipv6 = '2001:4860:4860::8888'
    const session = new SmallWorldSession(new Context())
    await session.initialization
    await expect(session.invoke('small-world:open', {})).resolves.toEqual({ open: true })
    expect(control.ipv6).toBe('2409:8a6c:20:94e1::4b7')
    expect(control.addressChanges).toEqual(['2409:8a6c:20:94e1::4b7'])
    await session.dispose()
  })

  it('still refuses to open when no global address is detected', async () => {
    control.networkReport = { globalAddresses: [], preferredAddress: null }
    const session = new SmallWorldSession(new Context())
    await session.initialization
    await expect(session.invoke('small-world:open', {})).rejects.toThrow('未检测到全球单播 IPv6')
    expect(control.openCalls).toBe(0)
    expect(control.addressChanges).toEqual([])
    await session.dispose()
  })

  it('builds the local world home from blog, gallery, assets, channels and chats', async () => {
    const session = new SmallWorldSession(new Context())
    const runtime = await session.initialization
    Object.assign(runtime, {
      store: {
        setting(key: string, fallback = '') { return key === 'name' ? '测试世界' : fallback },
        list(kind: string) { return kind === 'blog' ? [{ id: 'post', kind, title: '第一篇博客', body: '正文', visibility: 'PUBLIC', updated_at: 1 }] : [] },
        db: { prepare(sql: string) { return { all: () => sql.includes('FROM files') ? [{ id: 'file', size: 12, mime: 'image/png', created_at: 2 }] : [{ id: 'channel', name: '摄影', icon: null, custom: 1 }] } } },
      },
      room: { status: { active: false, supported: false, message: '媒体适配器待接入' } },
    })
    await expect(session.invoke('small-world:home', {})).resolves.toMatchObject({
      name: '测试世界',
      contents: [{ title: '第一篇博客' }],
      files: [{ mime: 'image/png' }],
      channels: [{ name: '摄影' }],
      live: { supported: false },
    })
    await session.dispose()
  })

  it('routes the OBS setup and WHIP ingest actions to the runtime', async () => {
    const session = new SmallWorldSession(new Context())
    await session.initialization
    control.ipv6 = '2409:8a6c:20:94e1::4b7'
    await expect(session.invoke('small-world:live-obs', { host: 'obs.example.com' })).resolves.toMatchObject({
      whipUrl: 'http://[2409:8a6c:20:94e1::4b7]:17630/api/live/whip?token=abc',
      viewerUrl: 'http://[2409:8a6c:20:94e1::4b7]:17630/',
    })
    expect(control.obsHosts).toEqual(['obs.example.com'])
    await expect(session.invoke('small-world:whip-state', {})).resolves.toMatchObject({ active: true, sessionId: 'whip-1' })
    await expect(session.invoke('small-world:whip-stop', {})).resolves.toEqual({ stopped: true })
    expect(control.whipStops).toBe(1)
    await session.dispose()
  })

  it('rejects unknown operations without reaching the runtime', async () => {
    const session = new SmallWorldSession(new Context())
    await session.initialization
    await expect(session.invoke('small-world:unknown', {})).rejects.toThrow('unknown small-world action')
    await session.dispose()
  })
})
