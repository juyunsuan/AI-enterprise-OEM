import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { P2PError } from '../src/bigdata/errors.ts'
import { ProtocolClient } from '../src/bigdata/p2p/protocol-client.ts'
import { canonicalJson } from '../src/bigdata/p2p/crypto.ts'
import { RegistryCache } from '../src/bigdata/registry.ts'
import type { ManifestSnapshot } from '../src/bigdata/types.ts'

interface Captured {
  url: string
  method: string
  headers: Record<string, string>
  body: string
}

function capture(payload: unknown, options: { status?: number, captured: Captured[] }): typeof fetch {
  return (async (url: URL | string, init?: RequestInit) => {
    options.captured.push({
      url: String(url),
      method: String(init?.method ?? 'GET'),
      headers: { ...(init?.headers as Record<string, string>) },
      body: typeof init?.body === 'string' ? init.body : '',
    })
    return new Response(JSON.stringify(payload), { status: options.status ?? 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
}

let root = ''
async function tempRoot(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), 'awbotdsh-origin-'))
  return root
}
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true })
  root = ''
})

describe('origin protocol compatibility', () => {
  it('heartbeat authenticates and normalizes nested watermarks/challenge', async () => {
    const captured: Captured[] = []
    const client = new ProtocolClient({
      baseUrl: () => 'http://origin.test',
      token: () => 'T',
      originPubkey: () => '',
      fetchImpl: capture({
        status: 'ok',
        data: {
          registry_version: 3,
          watermarks: { kol: { delta_seq: 7 } },
          revocations: ['peer-x'],
          revocation_seq: 4,
          assign: [{ shard_id: 'kol/channel/a/r1', revision: 1, action: 'seed' }],
          revoked: false,
          challenge: { shard_id: 'kol/channel/a/r1', piece_index: 2, nonce: 'n1' },
        },
      }, { captured }),
    })
    const result = await client.heartbeat({
      peer_id: 'p1', token: 'T', endpoint: '', holds: [], watermark: {},
      stats: { uptime_s: 0, served_q: 0, sent_bytes: 0, avg_latency_ms: 0 }, revocation_seq: 5,
    })
    expect(captured[0]?.headers.authorization).toBe('Bearer T')
    expect(JSON.parse(captured[0]?.body ?? '{}').revocation_seq).toBe(5)
    expect(result.watermarks.kol?.delta_seq).toBe(7)
    expect(result.assign).toHaveLength(1)
    expect(result.challenge).toEqual({ shard_id: 'kol/channel/a/r1', piece_index: 2, nonce: 'n1' })
    expect(result.revoked).toBe(false)
  })

  it('turns FastAPI detail envelopes into protocol errors', async () => {
    const client = new ProtocolClient({
      baseUrl: () => 'http://origin.test',
      token: () => 'T',
      originPubkey: () => '',
      fetchImpl: (async () => new Response(JSON.stringify({
        detail: { status: 'error', error_code: 'P2P_SHARD_UNKNOWN', error_message: '未知分片' },
      }), { status: 404 })) as typeof fetch,
    })
    await expect(client.piece('kol', 'channel', 'a', 1, 0)).rejects.toMatchObject({ code: 'P2P_SHARD_UNKNOWN' })
  })

  it('flattens official query bodies and parses the flat envelope', async () => {
    const captured: Captured[] = []
    const client = new ProtocolClient({
      baseUrl: () => 'http://origin.test',
      token: () => 'T',
      platformKey: () => 'K',
      originPubkey: () => '',
      fetchImpl: capture({ status: 'ok', data: [{ id: 1 }], total: 1, total_capped: false, served_by: 'origin', data_version: { delta_seq: 2 } }, { captured }),
    })
    const result = await client.queryOfficial({ dataset: 'kol', filters: { channel: 'MCN' }, limit: 3, scene: 'x' }, '')
    const body = JSON.parse(captured[0]?.body ?? '{}')
    expect(body).toEqual({ channel: 'MCN', page: 1, page_size: 3, limit: 3 })
    expect(captured[0]?.headers.authorization).toBe('Bearer K')
    expect(captured[0]?.url).toContain('/api/kol/query')
    expect(result.data[0]?.id).toBe(1)
    expect(result.total).toBe(1)
  })

  it('keeps the dataset catalog when the registry reports unchanged', async () => {
    const dir = await tempRoot()
    let call = 0
    const registry = new RegistryCache({
      registry: async () => {
        call += 1
        return call === 1
          ? { registry_version: 3, datasets: [{ dataset: 'kol' }], removed: [], unchanged: false, fetched_at: new Date().toISOString() }
          : { registry_version: 3, datasets: [], removed: [], unchanged: true, fetched_at: new Date().toISOString() }
      },
      manifest: async () => { throw new Error('unused') },
    } as never, { registry: join(dir, 'registry.json'), manifests: join(dir, 'manifest.json') })
    await registry.refresh(true)
    const again = await registry.refresh(true)
    expect(again.datasets).toHaveLength(1)
    expect(again.unchanged).toBe(true)
  })

  it('merges incremental manifests without dropping unchanged shards', async () => {
    const dir = await tempRoot()
    const manifestOf = (version: number, shardId: string, verified = true): ManifestSnapshot => ({
      dataset: 'kol', manifest_version: version,
      shards: [{
        shard_id: shardId, dataset: 'kol', dim_key: 'channel', dim_value: 'MCN', dim_hash: shardId.split('/')[2] ?? 'x',
        schema_version: '1.0', revision: 1, rows: 1, bytes: 1, sqlite_sha256: '', piece_size: 1, merkle_root: '',
        pieces: [], parent_shard_id: '', replaced_by: [], status: 'active', created_at: '',
      }],
      deltas: [], watermarks: [{ dataset: 'kol', delta_seq: 1, last_base_revision: 1 }],
      signature: 's', key_id: 'k', canonical: '', verified, fetched_at: new Date().toISOString(),
    })
    let call = 0
    let now = Date.now()
    const registry = new RegistryCache({
      registry: async () => ({ registry_version: 3, datasets: [], removed: [], unchanged: false, fetched_at: '' }),
      manifest: async () => {
        call += 1
        return call === 1 ? manifestOf(18, 'kol/channel/aaaa/r1') : manifestOf(21, 'kol/channel/bbbb/r1')
      },
    } as never, { registry: join(dir, 'registry.json'), manifests: join(dir, 'manifest.json') }, () => now)
    const first = await registry.manifest('kol', true)
    expect(first.shards).toHaveLength(1)
    now += 6 * 60_000
    const merged = await registry.manifest('kol')
    expect(merged.shards.map(shard => shard.shard_id).sort()).toEqual(['kol/channel/aaaa/r1', 'kol/channel/bbbb/r1'])
    expect(merged.manifest_version).toBe(21)
  })

  it('does not merge unverified incremental manifests into the cache', async () => {
    const dir = await tempRoot()
    let call = 0
    const registry = new RegistryCache({
      registry: async () => ({ registry_version: 3, datasets: [], removed: [], unchanged: false, fetched_at: '' }),
      manifest: async () => {
        call += 1
        return {
          dataset: 'kol', manifest_version: call, shards: [], deltas: [], watermarks: [],
          signature: '', key_id: '', canonical: '', verified: false, fetched_at: new Date().toISOString(),
        }
      },
    } as never, { registry: join(dir, 'registry.json'), manifests: join(dir, 'manifest.json') })
    const result = await registry.manifest('kol', true)
    expect(result.verified).toBe(false)
  })

  it('verifies Origin-signed manifests with the published public key', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
    const der = Buffer.from(publicKey.export({ type: 'spki', format: 'pem' }).toString().replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), 'base64')
    const pubkey = der.subarray(der.length - 32).toString('base64')
    const payload = {
      manifest_version: 21, since_version: 0, deltas: [],
      shards: [{
        shard_id: 'kol/channel/d5463fc8/r1', dataset: 'kol', dim: { key: 'channel', value: 'MCN' },
        schema_version: '1.0', revision: 1, rows: 2061, bytes: 675840,
        sqlite_sha256: createHash('sha256').update('x').digest('hex'), piece_size: 1048576,
        merkle_root: createHash('sha256').update('x').digest('hex'),
        pieces: [createHash('sha256').update('x').digest('hex')],
        lineage: { parent: null }, status: 'active', replaced_by: [], created_at: '2026-12-03T19:28:51',
      }],
      watermarks: { kol: { delta_seq: 0, last_base_revision: 1 } },
    }
    const signature = sign(null, Buffer.from(canonicalJson(payload)), privateKey.export({ type: 'pkcs8', format: 'pem' })).toString('base64')
    let call = 0
    const registry = new RegistryCache({
      registry: async () => ({ registry_version: 3, datasets: [], removed: [], unchanged: false, fetched_at: '' }),
      manifest: async () => {
        call += 1
        const { normalizeManifest } = await import('../src/bigdata/p2p/protocol-client.ts')
        return normalizeManifest({ ...payload, signature, key_id: 'k' }, 'kol', pubkey)
      },
    } as never, { registry: join(root = await tempRoot(), 'registry.json'), manifests: join(root, 'manifest.json') })
    const manifest = await registry.manifest('kol', true)
    expect(call).toBe(1)
    expect(manifest.verified).toBe(true)
    expect(manifest.shards[0]?.dim_value).toBe('MCN')
    expect(() => new P2PError('P2P_QUOTA_EXCEEDED')).not.toThrow()
  })
})
