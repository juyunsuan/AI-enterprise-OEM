import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Store } from '../lib/storage.js'
import { LocalAuth } from '../lib/local-auth.js'
import { LocalContent } from '../lib/local-content.js'
import { LocalPoints } from '../lib/local-points.js'
import { LocalSocial } from '../lib/local-social.js'
import { LocalIndex } from '../lib/local-index.js'
import { LocalDht } from '../lib/local-dht.js'
import { createLocalServer } from '../lib/http.js'

async function node(t, title) {
  const dir = await mkdtemp(path.join(tmpdir(), 'small-dht-'))
  const store = new Store(path.join(dir, 'data'))
  const auth = new LocalAuth(store)
  const content = new LocalContent(store, auth)
  const points = new LocalPoints(store, auth)
  const social = new LocalSocial(store, auth, content, points)
  const owner = auth.setupOwner({ username: `owner${title}`, password: 'owner-pass-123' })
  let base = ''
  const index = new LocalIndex(store, auth, content, () => base)
  const dht = new LocalDht({ store, auth, content, social, index, dataDir: path.join(dir, 'data'), baseUrl: () => base, allowPrivate: true, worldCard: () => ({ name: title, openStatus: 'OPEN', features: {}, onlineUserCount: 0, seq: 1 }) })
  index.dht = dht
  const runtime = { open: true, store, localAuth: auth, localContent: content, localPoints: points, localSocial: social, localIndex: index, localDht: dht, files: { descriptor: () => ({}), pathFor: async () => '' }, address: () => '::1', room: { status: { active: false, supported: false } }, sourceDir: dir }
  const server = await createLocalServer(runtime, { host: '::1', port: 0 })
  const port = server.address().port
  store.setSetting('port', String(port))
  base = `http://[::1]:${port}`
  t.after(() => { server.closeAllConnections?.(); server.close() })
  t.after(async () => { store.close(); await rm(dir, { recursive: true, force: true }) })
  return { dir, store, auth, content, social, index, dht, owner, base, runtime }
}

test('quota is split between directory and search records', async (t) => {
  const n = await node(t, 'Quota')
  const status = n.dht.quotaStatus()
  assert.equal(status.total.limit, 300 * 1024 * 1024)
  assert.equal(status.directory.limit, 150 * 1024 * 1024)
  assert.equal(status.search.limit, 130 * 1024 * 1024)
  assert.equal(status.total.used, 0)
})

test('two nodes gossip signed world indexes, lists and search', async (t) => {
  const a = await node(t, 'Alpha')
  const b = await node(t, 'Beta')
  a.store.setSetting('dht_bootstrap', JSON.stringify([b.base]))
  b.store.setSetting('dht_bootstrap', JSON.stringify([a.base]))
  await a.dht.refreshPeers()
  await b.dht.refreshPeers()

  a.content.create(a.owner.id, { kind: 'blog', title: 'Alpha post', body: 'alpha body', visibility: 'PUBLIC' })
  a.index.updateSettings(a.owner.id, { enabled: true, level: 'FULLTEXT' })
  await a.dht.publishWorld()
  a.index.rebuild(a.owner.id)
  await a.dht.publishSearch()

  const worldA = a.store.get('world_id')
  const catalog = await b.dht.catalog()
  assert.equal(catalog.some((item) => item.worldId === worldA), true)
  const blogs = await b.dht.list('blog', 200, { peers: false })
  assert.equal(blogs.some((item) => item.title === 'Alpha post'), true)

  b.dht.updateDisplay({ showBlog: true, allowBlog: [worldA] })
  const visible = b.dht.filterByDisplay(await b.dht.list('blog'), 'blog')
  assert.equal(visible.some((item) => item.worldId === worldA), true)

  const search = await b.dht.search('alpha')
  assert.equal(search.list.some((item) => item.title === 'Alpha post'), true)

  const root = await a.dht.catalogRoot()
  assert.ok(root.shards.length >= 1)
  assert.ok(a.dht.catalogShard(root.shards[0].key).entries.length >= 1)
  const repaired = await b.dht.repair()
  assert.equal(Array.isArray(repaired.peers), true)
})

test('tampered gossip is rejected and exports import cleanly', async (t) => {
  const a = await node(t, 'Gamma')
  const b = await node(t, 'Delta')
  a.content.create(a.owner.id, { kind: 'blog', title: 'Gamma post', body: 'gamma', visibility: 'PUBLIC' })
  await a.dht.publishWorld()
  const exported = await a.dht.exportData({})
  const record = exported.records.find((item) => item.kind === 'world')
  assert.ok(record)
  const tampered = { ...record, payload: { ...record.payload, name: 'Evil' } }
  assert.equal((await b.dht.put(tampered)).accepted, false)
  const imported = await b.dht.importData(exported)
  assert.ok(imported.imported >= 1)
  assert.ok((await b.dht.catalog()).some((item) => item.worldId === a.store.get('world_id')))

  const file = path.join(a.dir, 'dht.ndjson')
  const dumped = await a.dht.exportData({ destination: file })
  assert.ok(dumped.bytes > 0)
  const parsed = b.dht.parseExport(await readFile(file, 'utf8'))
  assert.equal(parsed.worldId, a.store.get('world_id'))
  const restored = await b.dht.importData(parsed)
  assert.ok(restored.imported >= 1)
})

test('peer heartbeat accepts a fresh signed envelope only', async (t) => {
  const a = await node(t, 'Epsilon')
  const b = await node(t, 'Zeta')
  const payload = { worldId: a.store.get('world_id'), seq: 1, expiresAt: Date.now() + 5000 }
  const signature = await a.dht.sign(payload)
  const publicKey = (await a.dht.identity()).publicKey
  let response = await fetch(`${b.base}/api/peer/heartbeat`, { method: 'POST', headers: { host: new URL(b.base).host, 'content-type': 'application/json' }, body: JSON.stringify({ publicKey, payload, signature }) })
  assert.equal(response.status, 200)
  response = await fetch(`${b.base}/api/peer/heartbeat`, { method: 'POST', headers: { host: new URL(b.base).host, 'content-type': 'application/json' }, body: JSON.stringify({ publicKey, payload: { ...payload, expiresAt: Date.now() - 1000 }, signature }) })
  assert.equal(response.status, 400)
})