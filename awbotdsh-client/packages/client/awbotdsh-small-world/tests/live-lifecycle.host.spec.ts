// oxlint-disable typescript/no-unsafe-argument, typescript/no-unsafe-member-access
// oxlint-disable typescript/unbound-method -- runtime modules are plain JavaScript and methods are test doubles.
import { describe, expect, it, vi } from 'vitest'
// @ts-expect-error -- runtime JavaScript has no generated declarations.
import { Runtime } from '../runtime/lib/runtime.js'

describe('small-world live lifecycle', () => {
  it('ends the platform lease before closing the world', async () => {
    const stopLive = vi.fn(async () => ({ stopped: true }))
    const runtime = Object.create(Runtime.prototype) as {
      close(): Promise<void>
      open: boolean
      heartbeatTimer: ReturnType<typeof setInterval> | null
      live: { status(): { sessionId: string }; stop(): void }
      platform: { stopLive: typeof stopLive; close(): Promise<void> }
      room: { stop(): Promise<void> }
      server: { close(callback: () => void): void; closeAllConnections(): void }
      controlServer: { close(callback: () => void): void; closeAllConnections(): void }
      store: { setSetting(key: string, value: string): void }
    }
    const server = { close: vi.fn((callback: () => void) => { callback() }), closeAllConnections: vi.fn() }
    Object.assign(runtime, {
      heartbeatTimer: null,
      live: { status: () => ({ sessionId: 'session-1' }), stop: vi.fn() },
      platform: { stopLive, close: vi.fn(async () => {}) },
      room: { stop: vi.fn(async () => {}) },
      server,
      controlServer: { close: vi.fn((callback: () => void) => { callback() }), closeAllConnections: vi.fn() },
      store: { setSetting: vi.fn() },
      open: true,
    })
    await runtime.close()
    expect(stopLive).toHaveBeenCalledWith('session-1')
    expect(runtime.live.stop).toHaveBeenCalled()
    expect(runtime.platform.close).toHaveBeenCalled()
    expect(server.closeAllConnections).toHaveBeenCalled()
    expect(runtime.open).toBe(false)
    expect(runtime.store.setSetting).toHaveBeenCalledWith('online', false)
  })
})
