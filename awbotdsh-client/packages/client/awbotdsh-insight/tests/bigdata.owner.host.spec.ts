import { describe, expect, it } from 'vitest'
import { OwnerServer, ownerKeyMatches, type OwnerSurface } from '../src/bigdata/owner-server.ts'
import { P2PError } from '../src/bigdata/errors.ts'
import { ProtocolClient } from '../src/bigdata/p2p/protocol-client.ts'

function surface(options: { ok?: boolean } = {}): OwnerSurface {
  return {
    checkPairing: async provided => (options.ok ?? true) && provided === 'secret',
    ownerQuery: async body => {
      if ((body as { dataset?: string }).dataset === 'bad') throw new P2PError('P2P_SHARD_NOT_HELD', '未持有')
      return {
        status: 'ok',
        data: [{ id: '1' }],
        total: 1,
        total_capped: false,
        served_by: 'local',
        data_version: { delta_seq: 0 },
        dataset: 'kol',
      }
    },
    ownerStatus: () => ({ joined: false, token_valid: false, datasets_cached: 0, listen_ok: false }),
  }
}

async function start(options: { ok?: boolean } = {}): Promise<{ server: OwnerServer, port: number }> {
  const server = new OwnerServer(surface(options))
  const ok = await server.start(0, 'secret')
  expect(ok).toBe(true)
  return { server, port: server.listeningPort }
}

describe('owner api server', () => {
  it('compares pairing keys without leaking length', () => {
    expect(ownerKeyMatches('abc', 'abc')).toBe(true)
    expect(ownerKeyMatches('abcd', 'abc')).toBe(false)
    expect(ownerKeyMatches('', 'abc')).toBe(false)
  })

  it('requires the pairing key for status and query', async () => {
    const { server, port } = await start()
    const denied = await fetch(`http://127.0.0.1:${port}/bigdata/status`)
    expect(denied.status).toBe(401)
    const wrong = await fetch(`http://127.0.0.1:${port}/bigdata/query`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dataset: 'kol' }),
    })
    expect(wrong.status).toBe(401)
    await server.stop()
  })

  it('serves status and query in the OEM contract shape', async () => {
    const { server, port } = await start()
    const status = await fetch(`http://127.0.0.1:${port}/bigdata/status`, { headers: { 'x-pairing-key': 'secret' } })
    expect(status.status).toBe(200)
    expect(await status.json()).toMatchObject({ joined: false, listen_ok: false })

    const query = await fetch(`http://127.0.0.1:${port}/bigdata/query`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-pairing-key': 'secret' },
      body: JSON.stringify({ dataset: 'kol', filters: { channel: 'MCN' }, limit: 5, scene: 'oem' }),
    })
    expect(query.status).toBe(200)
    const payload = await query.json() as Record<string, unknown>
    expect(payload.status).toBe('ok')
    expect(payload.served_by).toBe('local')
    expect(Array.isArray(payload.data)).toBe(true)
    await server.stop()
  })

  it('reports protocol errors and method/path failures', async () => {
    const { server, port } = await start()
    const bad = await fetch(`http://127.0.0.1:${port}/bigdata/query`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-pairing-key': 'secret' },
      body: JSON.stringify({ dataset: 'bad' }),
    })
    expect(bad.status).toBe(400)
    expect(await bad.json()).toMatchObject({ status: 'error', error_code: 'P2P_SHARD_NOT_HELD' })

    expect((await fetch(`http://127.0.0.1:${port}/bigdata/status`, { method: 'POST', headers: { 'x-pairing-key': 'secret' } })).status).toBe(405)
    expect((await fetch(`http://127.0.0.1:${port}/bigdata/nope`, { headers: { 'x-pairing-key': 'secret' } })).status).toBe(404)
    await server.stop()
  })

  it('returns false when the configured port is busy', async () => {
    const first = await start()
    const second = new OwnerServer(surface())
    expect(await second.start(first.port, 'secret')).toBe(false)
    await first.server.stop()
  })
})

describe('overlay download', () => {
  it('accepts SQLite overlays and rejects other payloads', async () => {
    const sqlite = Buffer.concat([Buffer.from('SQLite format 3\u0000', 'latin1'), Buffer.alloc(16)])
    const ok = new ProtocolClient({
      baseUrl: () => 'http://origin.test',
      token: () => 'T',
      originPubkey: () => '',
      fetchImpl: (async () => new Response(sqlite, { status: 200 })) as typeof fetch,
    })
    expect((await ok.overlay()).length).toBe(sqlite.length)

    const bad = new ProtocolClient({
      baseUrl: () => 'http://origin.test',
      token: () => 'T',
      originPubkey: () => '',
      fetchImpl: (async () => new Response('not-sqlite', { status: 200 })) as typeof fetch,
    })
    await expect(bad.overlay()).rejects.toMatchObject({ code: 'P2P_UPSTREAM_UNAVAILABLE' })
  })
})
