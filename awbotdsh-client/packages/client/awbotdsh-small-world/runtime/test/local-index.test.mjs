import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { Store } from '../lib/storage.js'
import { LocalAuth } from '../lib/local-auth.js'
import { LocalContent } from '../lib/local-content.js'
import { LocalIndex } from '../lib/local-index.js'

async function fixture(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'small-index-'))
  const store = new Store(path.join(dir, 'data'))
  const auth = new LocalAuth(store)
  const content = new LocalContent(store, auth)
  const owner = auth.setupOwner({ username: 'owner', password: 'owner-pass-123' })
  const index = new LocalIndex(store, auth, content, () => 'http://[::1]:17630')
  content.create(owner.id, { kind: 'blog', title: 'AI world', body: 'local search content', visibility: 'PUBLIC' })
  t.after(async () => { store.close(); await rm(dir, { recursive: true, force: true }) })
  return { store, auth, content, index, owner }
}

test('search index rebuilds, searches public content and exports catalog', async (t) => {
  const f = await fixture(t)
  f.index.updateSettings(f.owner.id, { enabled: true, level: 'FULLTEXT' })
  const rebuilt = f.index.rebuild(f.owner.id)
  assert.equal(rebuilt.indexed, 1)
  const result = f.index.search('local')
  assert.equal(result.list.length, 1)
  assert.equal(result.list[0].title, 'AI world')
  const tokenHash = createHash('sha256').update('ai').digest('hex')
  const head = f.index.dhtHead(tokenHash)
  assert.ok(head)
  const shard = f.index.dhtShard(tokenHash, 0)
  assert.ok(shard)
  assert.equal(JSON.parse(shard.postings)[0].docId, result.list[0].docId)
  assert.ok(f.index.dhtDoc(createHash('sha256').update(`${result.list[0].worldId}:${result.list[0].kind}:${result.list[0].docId}`).digest('hex')))
  const dht = f.index.exportDht()
  assert.ok(dht.providers.length >= 1)
  assert.ok(dht.catalog.length >= 1)
  const other = await fixture(t)
  assert.equal(other.index.importDht(dht).imported >= 1, true)
})

test('search disabled returns empty results', async (t) => {
  const f = await fixture(t)
  f.index.rebuild(f.owner.id)
  assert.equal(f.index.search('local').list.length, 0)
})