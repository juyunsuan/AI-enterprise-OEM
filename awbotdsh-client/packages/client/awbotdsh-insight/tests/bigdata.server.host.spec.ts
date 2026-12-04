import { generateKeyPairSync, sign as edSign } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LicenseGate } from '../src/bigdata/license.ts'
import { QueryEngine } from '../src/bigdata/engine.ts'
import { PeerServer } from '../src/bigdata/p2p/server.ts'
import { Watermarker } from '../src/bigdata/p2p/watermark.ts'
import { ShardStore } from '../src/bigdata/shard-store.ts'
import { BigdataState } from '../src/bigdata/state-db.ts'
import { defaultBigdataSettings, type BigdataSettings } from '../src/bigdata/settings.ts'

const keyPair = generateKeyPairSync('ed25519')
const privatePem = keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const der = Buffer.from(keyPair.publicKey.export({ type: 'spki', format: 'pem' }).toString().replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), 'base64')
const PUBKEY = der.subarray(der.length - 32).toString('base64')
const other = generateKeyPairSync('ed25519')
const otherPem = other.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()

function mint(claims: Record<string, unknown>, key = privatePem): string {
  const header = Buffer.from(JSON.stringify({ alg: 'EdDSA' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url')
  return `${header}.${payload}.${edSign(null, Buffer.from(`${header}.${payload}`), key).toString('base64url')}`
}

let home = ''
let state: BigdataState
let store: ShardStore
let settings: BigdataSettings
let server: PeerServer

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'bigdata-server2-'))
  process.env.DSH_HOME = home
  settings = { ...defaultBigdataSettings(), enabled: true, originPubkey: PUBKEY, peerBind: '127.0.0.1', peerPort: 0, queryQps: 50 }
  state = await BigdataState.open(join(home, 'state.db'))
  store = await ShardStore.create(state, join(home, 'shards'), 8 * 1024 * 1024)
  const shardPath = join(home, 'shards', 'd', 'city', 'aa', 'r1.sqlite')
  await mkdir(join(home, 'shards', 'd', 'city', 'aa'), { recursive: true })
  await writeFile(shardPath, 'xx')
  const now = new Date().toISOString()
  state.run(
    `INSERT INTO shards (shard_id, dataset, dim_key, dim_value, dim_hash, revision, row_count, bytes, path, sqlite_sha256, merkle_root, piece_size, piece_count, status, declared, last_verified_at, last_queried_at, created_at)
     VALUES ('d/city/aa/r1', 'd', 'city', 'c', 'aa', 1, 1, 1, ?, '', '', 1, 0, 'active', 1, ?, '', ?)`,
    shardPath, now, now,
  )
  state.setLicense('peer_id', 'p2p_self')
  state.setLicense('token', mint({ sub: 'p2p_self', scope: ['query', 'download'], iat: 1, exp: 9_999_999_999, jti: 'j' }))
  state.setMeta('listen_ok', '1')
  state.setLicense('last_heartbeat_at', new Date().toISOString())
  const license = new LicenseGate(state, store, () => settings)
  const registry = {
    registry_version: 1,
    snapshot: () => ({ datasets: [] }),
    dataset: () => ({ dataset: 'd', filter_fields: [], columns: [], shard_dimensions: [], api_path: '/api/d/query', p2p_status: 'active', freshness_strict: false }),
    coerceFilter: (_dataset: unknown, _key: string, value: string | number) => value,
  }
  const engine = new QueryEngine(state, store, registry as never)
  const watermark = new Watermarker(join(home, 'wm.sqlite'), 'p2p_self')
  server = new PeerServer({
    state, store, license, engine, watermark,
    settings: () => settings, originPubkey: () => PUBKEY,
  })
  await server.start()
})
afterEach(async () => {
  await server.stop()
  store.close()
  state.close()
  delete process.env.DSH_HOME
  await rm(home, { recursive: true, force: true })
})

function base(): string {
  return `http://127.0.0.1:${server.listeningPort}`
}

describe('peer server edge responses', () => {
  it('maps malformed tokens, wrong scope and unsigned requests to 401', async () => {
    const noAuth = await fetch(`${base()}/p2p/query`, { method: 'POST', body: '{}' })
    expect(noAuth.status).toBe(401)
    const foreign = mint({ sub: 'p2p_self', scope: ['query'], iat: 1, exp: 9_999_999_999, jti: 'j' }, otherPem)
    expect((await fetch(`${base()}/p2p/query`, { method: 'POST', headers: { authorization: `Bearer ${foreign}` }, body: '{}' })).status).toBe(401)
    const noScope = mint({ sub: 'p2p_self', scope: ['download'], iat: 1, exp: 9_999_999_999, jti: 'j' })
    expect((await fetch(`${base()}/p2p/query`, { method: 'POST', headers: { authorization: `Bearer ${noScope}` }, body: '{}' })).status).toBe(401)
    const token = state.licenseValue('token')
    expect((await fetch(`${base()}/p2p/nope`)).status).toBe(401)
    expect((await fetch(`${base()}/p2p/nope`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(404)
    expect((await fetch(`${base()}/p2p/query`)).status).toBe(401)
  })

  it('rejects oversize, non-object and invalid limit query bodies', async () => {
    const token = state.licenseValue('token')
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}` }
    expect((await fetch(`${base()}/p2p/query`, { method: 'POST', headers, body: 'x'.repeat(70 * 1024) })).status).toBe(429)
    const array = await fetch(`${base()}/p2p/query`, { method: 'POST', headers, body: '[]' })
    expect(array.status).toBe(403)
    const tooBig = await fetch(`${base()}/p2p/query`, {
      method: 'POST', headers,
      body: JSON.stringify({ dataset: 'd', scene: 's', limit: 5000, filters: {} }),
    })
    expect(tooBig.status).toBe(429)
  })

  it('serves health and rejects invalid piece indexes', async () => {
    expect((await fetch(`${base()}/p2p/health`)).status).toBe(200)
    const token = state.licenseValue('token')
    const bad = await fetch(`${base()}/p2p/piece/d/city/aa/r1/x`, { headers: { authorization: `Bearer ${token}` } })
    expect([400, 404]).toContain(bad.status)
    const missing = await fetch(`${base()}/p2p/piece/unknown/city/aa/r1/0`, { headers: { authorization: `Bearer ${token}` } })
    expect(missing.status).toBe(403)
  })
})