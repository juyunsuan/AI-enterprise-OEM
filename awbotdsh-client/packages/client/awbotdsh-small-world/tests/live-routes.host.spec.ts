// oxlint-disable typescript/no-unsafe-assignment, typescript/no-unsafe-call
// oxlint-disable typescript/no-unsafe-member-access -- runtime modules are plain JavaScript.
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error -- runtime JavaScript has no generated declarations.
import { createLocalServer } from '../runtime/lib/http.js'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup() })

describe('public live viewer routes', () => {
  it('rejects loopback requests before exposing live signaling', async () => {
    const runtime = {
      open: true,
      store: { setting: (key: string) => key === 'port' ? '17630' : 'PUBLIC' },
      publicConfig: () => null,
    }
    const server = await createLocalServer(runtime, { host: '::1', port: 0 })
    cleanups.push(async () => {
      server.closeAllConnections()
      await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    })
    const port = (server.address() as AddressInfo).port
    const response = await fetch(`http://[::1]:${port}/api/live/signals?sessionId=session-1&peerId=viewer12345`, { headers: { host: '[::1]:17630' } })
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'Host/Origin not allowed' })
  })
})
