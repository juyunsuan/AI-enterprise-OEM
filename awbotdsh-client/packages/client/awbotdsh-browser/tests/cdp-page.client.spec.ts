import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  close: vi.fn(),
  browserSession: vi.fn(),
  listPages: vi.fn(),
}))

vi.mock('../src/vendor-loader.ts', () => ({
  vendorRequire: (name: string) => name === 'launch.cjs'
    ? { open: mocks.open, close: mocks.close }
    : { browserSession: mocks.browserSession, listPages: mocks.listPages },
}))

import { createCdpPageFactory } from '../src/gateway/cdp-page.ts'

const model = { id: 'web-test', name: 'Test', contextWindow: 8000 }

function session(targetId: string, overrides: Record<string, unknown> = {}) {
  return {
    page: { targetId },
    sessionId: 'session-' + targetId,
    call: vi.fn(async (
      _method: string,
      _params?: object,
      _timeoutMs?: number,
      _signal?: AbortSignal,
    ): Promise<unknown> => ({ result: { value: true } })),
    browserCall: vi.fn(async () => ({})),
    close: vi.fn(),
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.close.mockResolvedValue(undefined)
})

describe('CDP page ownership', () => {
  it('uses the reopened port and attaches only to the explicitly created target', async () => {
    mocks.open.mockResolvedValueOnce({ cdpPort: 9222 }).mockResolvedValueOnce({ cdpPort: 9333 })
    const bootstrap = session('bootstrap')
    bootstrap.call.mockImplementation(async (method: string) => method === 'Target.createTarget' ? { targetId: 'created-target' } : {})
    const page = session('created-target')
    const cleanup = session('cleanup')
    mocks.browserSession.mockImplementation(async (port: number, _timeout: number, targetId: string) => {
      if (port === 9222) throw new Error('stale port')
      if (targetId === 'created-target') return page
      return mocks.browserSession.mock.calls.length === 2 ? bootstrap : cleanup
    })
    mocks.listPages.mockResolvedValueOnce([
      { id: 'same-url-other-target', url: 'https://example.com/' },
    ]).mockResolvedValueOnce([
      { id: 'same-url-other-target', url: 'https://example.com/' },
      { id: 'created-target', url: 'https://example.com/' },
    ])
    const factory = createCdpPageFactory({ profileId: 'agent', startUrlFor: () => 'https://example.com/', pageTimeoutMs: 100 })
    const controller = new AbortController()
    const channel = await factory.open(model, controller.signal)
    expect(mocks.browserSession.mock.calls.map((call: readonly unknown[]) => call[0])).toEqual([9222, 9333, 9333])
    expect(mocks.browserSession.mock.calls[2]?.[2]).toBe('created-target')
    await channel.evaluate('location.href', controller.signal)
    expect(page.call).toHaveBeenCalledWith('Runtime.evaluate', expect.any(Object), 25_000, controller.signal)
    await channel.release()
    expect(mocks.browserSession.mock.calls.map((call: readonly unknown[]) => call[0])).toEqual([9222, 9333, 9333, 9333])
    expect(cleanup.browserCall).toHaveBeenCalledWith('Target.closeTarget', { targetId: 'created-target' }, 5000, expect.any(AbortSignal))
  })

  it('closes the owned target when attachment fails instead of adopting a same-host tab', async () => {
    mocks.open.mockResolvedValue({ cdpPort: 9222 })
    const bootstrap = session('bootstrap')
    bootstrap.call.mockImplementation(async (method: string) => method === 'Target.createTarget' ? { targetId: 'created-target' } : {})
    const cleanup = session('cleanup')
    mocks.browserSession.mockImplementation(async (_port: number, _timeout: number, targetId: string) => {
      if (targetId === 'created-target') throw new Error('attach failed')
      return mocks.browserSession.mock.calls.length === 1 ? bootstrap : cleanup
    })
    mocks.listPages.mockResolvedValue([
      { id: 'other-target', url: 'https://example.com/' },
      { id: 'created-target', url: 'https://example.com/' },
    ])
    const factory = createCdpPageFactory({ profileId: 'agent', startUrlFor: () => 'https://example.com/', pageTimeoutMs: 100 })
    await expect(factory.open(model)).rejects.toThrow('attach failed')
    expect(cleanup.browserCall).toHaveBeenCalledWith('Target.closeTarget', { targetId: 'created-target' }, 5000, expect.any(AbortSignal))
  })

  it('propagates cancellation into opening and evaluation', async () => {
    const controller = new AbortController()
    mocks.open.mockRejectedValue(new Error('cancelled'))
    const factory = createCdpPageFactory({ profileId: 'agent', startUrlFor: () => 'https://example.com/' })
    controller.abort(new Error('stop open'))
    await expect(factory.open(model, controller.signal)).rejects.toThrow('stop open')
    expect(mocks.open).not.toHaveBeenCalled()
  })
})
