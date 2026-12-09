import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchWebScaffold, type WebScaffold } from './scaffold.ts'

describe('web e2e: AWBotDSH api-link plugin', () => {
  let scaffold: WebScaffold

  beforeAll(async () => {
    scaffold = await launchWebScaffold({
      developerTools: false,
      profile: {
        packages: [
          { dir: fileURLToPath(new URL('../../../packages/client/awbotdsh-api-link/', import.meta.url)), enabled: true },
          { dir: fileURLToPath(new URL('../../../packages/client/awbotdsh-media/', import.meta.url)), enabled: true },
        ],
      },
    })
  }, 120_000)

  afterAll(async () => {
    await scaffold?.close()
  })

  it('reads state, connects models into llm-pi-ai, then disconnects', async () => {
    const stateRes = await scaffold.hostFetch('/api/platform/link/env/ollama')
    expect(stateRes.status).toBe(200)
    const state = await stateRes.json() as { installed?: boolean; baseUrl?: string; connected?: string[] }
    expect(typeof state.installed).toBe('boolean')
    expect(state.baseUrl).toBe('http://127.0.0.1:11434/v1')

    const connectRes = await scaffold.hostFetch('/api/platform/link/env/ollama/connect', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ models: ['qwen2.5:7b', 'bad name'] }),
    })
    expect(connectRes.status).toBe(200)
    const connected = await connectRes.json() as { ok?: boolean; state?: { connected?: string[] } }
    expect(connected.ok).toBe(true)
    expect(connected.state?.connected).toEqual(['qwen2.5:7b'])

    const settings = scaffold.ctx.settings?.describe().find(row => row.ns === 'llm-pi-ai')
    const serialized = JSON.stringify(settings?.value ?? settings)
    expect(serialized).toContain('ollama-local')
    expect(serialized).toContain('http://127.0.0.1:11434/v1')

    const disconnectRes = await scaffold.hostFetch('/api/platform/link/env/ollama/disconnect', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    expect(disconnectRes.status).toBe(200)
    const after = scaffold.ctx.settings?.describe().find(row => row.ns === 'llm-pi-ai')
    expect(JSON.stringify(after?.value ?? after)).not.toContain('ollama-local')
  }, 120_000)

  it('writes media API settings into the merged entry namespace', async () => {
    const statusRes = await scaffold.hostFetch('/api/platform/media-api/status')
    expect(statusRes.status).toBe(200)
    const status = await statusRes.json() as { billing?: string; enabled?: boolean }
    expect(['points', 'awcoin']).toContain(status.billing)

    const saveRes = await scaffold.hostFetch('/api/platform/media-api/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: 'billing', value: 'points' }),
    })
    expect(saveRes.status).toBe(200)
    const saved = await saveRes.json() as { billing?: string }
    expect(saved.billing).toBe('points')

    const entry = scaffold.ctx.settings?.describe().find(row => row.ns === 'awbotdsh-api-link')
    expect(JSON.stringify(entry?.value ?? entry)).toContain('"billing":"points"')

    const badRes = await scaffold.hostFetch('/api/platform/media-api/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: 'channel', value: 'points' }),
    })
    expect(badRes.status).toBe(400)
  }, 60_000)

  it('manages the Volcengine MediaKit key from drama settings', async () => {
    const saveRes = await scaffold.hostFetch('/api/drama/saveMediaKit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: 'volc_test_12345678' }),
    })
    expect(saveRes.status).toBe(200)
    const saved = await saveRes.json() as { mediakit?: { configured?: boolean; masked?: string } }
    expect(saved.mediakit?.configured).toBe(true)
    expect(saved.mediakit?.masked).toBeTruthy()
    expect(JSON.stringify(saved)).not.toContain('volc_test_12345678')

    const stateRes = await scaffold.hostFetch('/api/drama/state')
    expect(stateRes.status).toBe(200)
    const state = await stateRes.json() as { mediakit?: { configured?: boolean } }
    expect(state.mediakit?.configured).toBe(true)

    const clearRes = await scaffold.hostFetch('/api/drama/clearMediaKit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    expect(clearRes.status).toBe(200)
    const cleared = await clearRes.json() as { mediakit?: { configured?: boolean } }
    expect(cleared.mediakit?.configured).toBe(false)
  }, 60_000)
})
