import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createBridgeServer } from '../src/webchat/bridge-server.ts'

const ALLOWED_ORIGIN = 'chrome-extension://hadiefimeiaaaheoffhkalggnkmlnlbg'
const FOREIGN_ORIGIN = 'https://evil.example'

let root = ''
let stopBridge: (() => void) | null = null

async function boot(): Promise<{ token: string; base: string }> {
  root = await mkdtemp(join(tmpdir(), 'awbotdsh-bridge-'))
  const bridge = createBridgeServer({
    dataDir: root,
    bundledExtensionsDir: join(root, 'no-bundled-extensions'),
    port: 0,
  })
  stopBridge = () =>{  bridge.stop() }
  const started = await bridge.start()
  if (!started.ok || !started.port) throw new Error('桥未起来：' + (started.error ?? 'no port'))
  return { token: bridge.status().token, base: `http://127.0.0.1:${started.port}` }
}

afterEach(async () => {
  stopBridge?.()
  stopBridge = null
  if (root) await rm(root, { recursive: true, force: true })
  root = ''
})

describe('webchat bridge server', () => {
  it('accepts the header token and refuses the query token', async () => {
    const { token, base } = await boot()
    const viaQuery = await fetch(`${base}/status?token=${token}`)
    expect(viaQuery.status).toBe(401)

    const viaHeader = await fetch(`${base}/status`, { headers: { 'x-bridge-token': token } })
    expect(viaHeader.status).toBe(200)
    expect((await viaHeader.json() as { status: { running: boolean } }).status.running).toBe(true)
  })

  it('grants CORS only to allowlisted extension origins', async () => {
    const { token, base } = await boot()
    const headers = { 'x-bridge-token': token }

    const allowed = await fetch(`${base}/status`, { headers: { ...headers, origin: ALLOWED_ORIGIN } })
    expect(allowed.headers.get('access-control-allow-origin')).toBe(ALLOWED_ORIGIN)
    expect(allowed.headers.get('vary')).toBe('origin')

    const foreign = await fetch(`${base}/status`, { headers: { ...headers, origin: FOREIGN_ORIGIN } })
    expect(foreign.status).toBe(200)
    expect(foreign.headers.get('access-control-allow-origin')).toBeNull()
    expect(foreign.headers.get('vary')).toBe('origin')
  })

  it('pairs only with allowlisted extension origins', async () => {
    const { token, base } = await boot()

    const allowed = await fetch(`${base}/bootstrap`, { headers: { origin: ALLOWED_ORIGIN } })
    expect(allowed.status).toBe(200)
    expect((await allowed.json() as { token: string }).token).toBe(token)

    const foreign = await fetch(`${base}/bootstrap`, { headers: { origin: FOREIGN_ORIGIN } })
    expect(foreign.status).toBe(403)
    expect(JSON.stringify(await foreign.json())).not.toContain(token)
  })
})
