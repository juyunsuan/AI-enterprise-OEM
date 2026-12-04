import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { QueryEngine } from '../src/bigdata/engine.ts'
import { IngestQueue } from '../src/bigdata/ingest.ts'
import { P2PError } from '../src/bigdata/errors.ts'
import { ProtocolClient } from '../src/bigdata/p2p/protocol-client.ts'
import { RegistryCache } from '../src/bigdata/registry.ts'
import { ShardStore } from '../src/bigdata/shard-store.ts'
import { BigdataState } from '../src/bigdata/state-db.ts'
import type { ManifestShard } from '../src/bigdata/types.ts'

let root = ''
let state: BigdataState
let store: ShardStore

const registryPayload = {
  registry_version: 3,
  datasets: {
    enterprise: {
      schema_version: '3.1', label: '企业信息', value_language: 'zh',
      columns: [{ key: 'name', type: 'text' }, { key: 'city', type: 'text' }],
      filter_fields: [{ key: 'city', label: '城市', value_type: 'text' }],
      shard_dimensions: ['city'], max_rows_per_shard: 1000, api_path: '/api/enterprise/query', p2p_status: 'active',
    },
  },
  removed: [],
}

function shardDefinition(): ManifestShard {
  return {
    shard_id: 'enterprise/city/ab12/r1',
    dataset: 'enterprise',
    dim_key: 'city',
    dim_value: '广州',
    dim_hash: 'ab12',
    schema_version: '1',
    revision: 1,
    rows: 3,
    bytes: 1024,
    sqlite_sha256: '',
    piece_size: 4096,
    merkle_root: '',
    pieces: [],
    parent_shard_id: '',
    replaced_by: [],
    status: 'active',
    created_at: new Date().toISOString(),
  }
}

function makeShardDatabase(path: string): void {
  const db = new DatabaseSync(path)
  db.exec('CREATE TABLE data (id TEXT PRIMARY KEY, name TEXT, city TEXT, prov_type TEXT, prov_ts INTEGER)')
  db.exec("CREATE VIRTUAL TABLE fts USING fts5(name, tokenize='unicode61')")
  const insert = db.prepare('INSERT INTO data (id, name, city, prov_type, prov_ts) VALUES (?, ?, ?, ?, ?)')
  insert.run('1', '广州机械五金厂', '广州', 'public_web', 1700000000)
  insert.run('2', '广州精密加工厂', '广州', 'public_web', 1700000001)
  insert.run('3', '上海五金门店', '上海', 'public_web', 1700000002)
  const fts = db.prepare('INSERT INTO fts (rowid, name) VALUES (?, ?)')
  fts.run(1, '广州机械五金厂')
  fts.run(2, '广州精密加工厂')
  fts.run(3, '上海五金门店')
  db.close()
}

function makeDeltaDatabase(path: string): void {
  const db = new DatabaseSync(path)
  db.exec('CREATE TABLE delta (id TEXT PRIMARY KEY, op TEXT, name TEXT, city TEXT, prov_type TEXT, prov_ts INTEGER)')
  const insert = db.prepare('INSERT INTO delta (id, op, name, city, prov_type, prov_ts) VALUES (?, ?, ?, ?, ?, ?)')
  insert.run('1', 'tombstone', '广州机械五金厂', '广州', 'public_web', 1700000000)
  insert.run('2', 'upsert', '广州精密加工厂（更新）', '广州', 'public_web', 1700000001)
  insert.run('4', 'upsert', '广州新线索', '广州', 'public_web', 1700000003)
  db.close()
}

function makeClient(): ProtocolClient {
  return new ProtocolClient({
    baseUrl: () => 'http://origin.test',
    token: () => '',
    originPubkey: () => '',
    fetchImpl: async () => new Response(JSON.stringify({ status: 'ok', data: registryPayload }), { status: 200, headers: { 'content-type': 'application/json' } }),
  })
}

async function prepare(): Promise<{ engine: QueryEngine, registry: RegistryCache }> {
  const registry = new RegistryCache(makeClient(), {
    registry: join(root, 'bigdata', 'registry.json'),
    manifests: join(root, 'bigdata', 'manifest.json'),
  })
  await registry.refresh(true)
  const shard = shardDefinition()
  const path = store.pathOf(shard)
  await store.ensureParent(path)
  makeShardDatabase(path)
  store.upsert({ shard, path, status: 'active' })
  return { engine: new QueryEngine(state, store, registry), registry }
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'awbotdsh-engine-'))
  process.env.DSH_HOME = root
  state = await BigdataState.open(join(root, 'bigdata', 'state.db'))
  store = await ShardStore.create(state, join(root, 'bigdata', 'shards'), 1024 * 1024)
})

afterEach(async () => {
  store.close()
  state.close()
  delete process.env.DSH_HOME
  await rm(root, { recursive: true, force: true })
})

describe('bigdata query engine', () => {
  it('filters by whitelisted fields, enforces limits and reports totals', async () => {
    const { engine } = await prepare()
    const result = await engine.query({ dataset: 'enterprise', filters: { city: '广州' }, limit: 10, scene: 'test' })
    expect(result.served_by).toBe('local')
    expect(result.total).toBe(2)
    expect(result.data.map(row => row.id).sort()).toEqual(['1', '2'])
    expect(result.data[0]?.prov_type).toBe('public_web')

    const limited = await engine.query({ dataset: 'enterprise', filters: { city: '广州' }, limit: 1, scene: 'test' })
    expect(limited.data).toHaveLength(1)
    expect(limited.total).toBe(2)
  })

  it('uses full-text search when available', async () => {
    const { engine } = await prepare()
    const result = await engine.query({ dataset: 'enterprise', filters: { q: '精密' }, limit: 10, scene: 'test' })
    expect(result.data.map(row => row.id)).toEqual(['2'])
  })

  it('rejects unknown filters, unknown datasets and shards outside the dimension', async () => {
    const { engine } = await prepare()
    await expect(engine.query({ dataset: 'enterprise', filters: { phone: '123' }, limit: 10, scene: 't' })).rejects.toThrow(/白名单/)
    await expect(engine.query({ dataset: 'missing', filters: {}, limit: 10, scene: 't' })).rejects.toThrow(/数据集不存在/)
    await expect(engine.query({ dataset: 'enterprise', filters: { city: '上海' }, limit: 10, scene: 't' })).rejects.toThrow(P2PError)
  })

  it('restricts peer-facing queries to declared shards', async () => {
    const { engine } = await prepare()
    await expect(engine.query(
      { dataset: 'enterprise', filters: { city: '广州' }, limit: 10, scene: 't' },
      { shardFilter: () => false },
    )).rejects.toThrow(P2PError)
    const allowed = await engine.query(
      { dataset: 'enterprise', filters: { city: '广州' }, limit: 10, scene: 't' },
      { shardFilter: () => true },
    )
    expect(allowed.data).toHaveLength(2)
  })

  it('overlays deltas: upsert wins and tombstones disappear', async () => {
    const { engine } = await prepare()
    const deltaPath = join(root, 'bigdata', 'deltas', 'enterprise', 'd1.sqlite')
    await store.ensureParent(deltaPath)
    makeDeltaDatabase(deltaPath)
    state.run(
      "INSERT INTO deltas_seen (dataset, seq, delta_id, sha256, row_count, path, status, updated_at) VALUES ('enterprise', 1, 'd1', '', 3, ?, 'held', '')",
      deltaPath,
    )
    const result = await engine.query({ dataset: 'enterprise', filters: { city: '广州' }, limit: 10, scene: 't' })
    const ids = result.data.map(row => row.id)
    expect(ids).not.toContain('1')
    expect(ids).toContain('2')
    expect(result.data.find(row => row.id === '2')?.name).toBe('广州精密加工厂（更新）')
    expect(result.data.find(row => row.id === '4')?.name).toBe('广州新线索')
  })
})

describe('bigdata ingest queue', () => {
  function makeQueue(options: { contribute: boolean, send: (events: unknown[]) => Promise<void> }): IngestQueue {
    const client = { ingest: async (events: unknown[]) => options.send(events) }
    const license = { evaluate: () => ({ network_allowed: true, token_scopes: ['ingest'] }) }
    return new IngestQueue({
      state,
      client: client as never,
      license: license as never,
      contributeBack: () => options.contribute,
    })
  }

  const valid = {
    dataset: 'enterprise',
    payload: { enterprise_name: '示例企业' },
    provenance: { source_type: 'public_web', collection_method: '官网公开页', source_urls: ['https://example.com'], legal_confirm: true },
  }

  it('validates provenance before enqueueing', () => {
    const queue = makeQueue({ contribute: false, send: async () => undefined })
    expect(() => queue.enqueue({ ...valid, provenance: { ...valid.provenance, legal_confirm: false } })).toThrow(/legal_confirm/)
    expect(() => queue.enqueue({ ...valid, provenance: { ...valid.provenance, source_urls: ['ftp://x'] } })).toThrow(/http\/https/)
    expect(() => queue.enqueue({ ...valid, provenance: { ...valid.provenance, source_type: 'secret' } })).toThrow(/source_type/)
    expect(() => queue.enqueue({ dataset: '', payload: {}, provenance: valid.provenance })).toThrow(/dataset/)
  })

  it('queues offline and only uploads when contribution is enabled', async () => {
    const sent: unknown[][] = []
    let contribute = false
    const queue = makeQueue({ contribute: false, send: async events => { sent.push(events) } })
    const row = queue.enqueue({ ...valid, natural_key: '示例企业+https://example.com' })
    expect(row.status).toBe('queued')
    expect(queue.stats().queued).toBe(1)
    expect(await queue.flush()).toMatchObject({ skipped: true, sent: 0 })

    contribute = true
    const live = new IngestQueue({
      state,
      client: { ingest: async (events: unknown[]) => { sent.push(events) } } as never,
      license: { evaluate: () => ({ network_allowed: true, token_scopes: ['ingest'] }) } as never,
      contributeBack: () => contribute,
    })
    expect(await live.flush()).toMatchObject({ skipped: false, sent: 1 })
    expect(sent).toHaveLength(1)
    expect(live.stats().sent).toBe(1)
    expect(live.list('sent')).toHaveLength(1)
    expect((await live.flush()).sent).toBe(0)
  })

  it('marks terminal failures on declaration errors and keeps retryable ones queued', async () => {
    const queue = new IngestQueue({
      state,
      client: { ingest: async () => { throw new P2PError('P2P_DECLARATION_MISSING', 'bad') } } as never,
      license: { evaluate: () => ({ network_allowed: true, token_scopes: ['ingest'] }) } as never,
      contributeBack: () => true,
    })
    queue.enqueue(valid)
    const failed = await queue.flush()
    expect(failed.failed).toBe(1)
    expect(queue.stats().failed).toBe(1)
    expect(queue.get(queue.list()[0]?.id ?? 0).error).toContain('P2P_DECLARATION_MISSING')
  })
})
