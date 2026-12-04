import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Store } from '../lib/storage.js'
import { FileStore } from '../lib/files.js'
import { DriveStore } from '../lib/drive.js'
import { LocalAuth } from '../lib/local-auth.js'
import { LocalDht } from '../lib/local-dht.js'
import { handleLocalPublic } from '../lib/local-http.js'
import * as p2pCore from '../../../../util/p2p-core/lib/index.js'

async function serve(runtime) {
  const server = createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://local')
    void handleLocalPublic(runtime, req, res, url).then(handled => {
      if (!handled) {
        res.writeHead(404)
        res.end()
      }
    }).catch(error => {
      res.writeHead(500)
      res.end(error instanceof Error ? error.message : String(error))
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('server did not bind a port')
  return { server, base: `http://127.0.0.1:${address.port}` }
}

async function worldNode(t, dir, label) {
  const store = new Store(path.join(dir, `data-${label}`))
  const files = await new FileStore(path.join(dir, `files-${label}`), store).init()
  const auth = new LocalAuth(store)
  auth.setupOwner({ username: `seed-owner-${label}`, password: 'seed-pass-123' })
  store.set('world_id', `world-${label}`)
  const dht = new LocalDht({
    store,
    auth,
    content: {},
    dataDir: path.join(dir, `data-${label}`),
    baseUrl: () => base,
    allowPrivate: true,
    seedAssets: () => drive.seedableShares(),
  })
  const drive = new DriveStore({
    store,
    files,
    p2pCore,
    baseUrl: () => base,
    manifestOf: (filePath, version) => p2pCore.buildFileManifest(filePath, { version: String(version), pieceSize: 4 }),
    findPeers: async ({ fileSha256, version }) => dht.findAssets({ fileSha256, version }),
    onSeeded: async () => dht.publishAssets(),
  })
  drive.init()
  const { server, base } = await serve({
    store,
    files,
    driveStore: drive,
    localAuth: { session: () => null },
    localContent: {},
    localRss: null,
    localDht: dht,
    localPet: null,
  })
  t.after(async () => {
    server.closeAllConnections?.()
    await new Promise(resolve => server.close(resolve))
    store.close()
  })
  return { store, files, auth, dht, drive, base }
}

const grantOf = record => Buffer.from(JSON.stringify(record)).toString('base64url')

test('drive assets are announced, granted and served across nodes', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'small-world-seed-'))
  const owner = await worldNode(t, dir, 'owner')
  const peer = await worldNode(t, dir, 'peer')
  t.after(async () => {
    await new Promise(resolve => setTimeout(resolve, 50))
    await rm(dir, { recursive: true, force: true })
  })

  const source = path.join(dir, 'film.bin')
  const content = Buffer.from('0123456789ab')
  await writeFile(source, content)
  const item = await owner.drive.importFile({ sourcePath: source, name: 'film.bin', mime: 'application/octet-stream' })
  const share = owner.drive.createShare({ itemId: item.id, allowP2P: true })
  const fileSha = owner.store.db.prepare('SELECT sha256 FROM files WHERE id=?').get(item.file_id).sha256

  const published = await owner.dht.publishAssets()
  assert.equal(published.published, 1)
  const records = owner.dht.assetRecords({ fileSha256: fileSha })
  assert.equal(records.length, 1)
  assert.equal(records[0].payload.pieces, 3)
  assert.equal(records[0].payload.version, 1)
  assert.equal(records[0].payload.endpoint, owner.base)

  const accepted = await peer.dht.gossip(records)
  assert.equal(accepted.accepted, 1)
  const peers = await peer.dht.findAssets({ fileSha256: fileSha, version: 1 })
  assert.equal(peers.length, 1)
  assert.equal(peers[0].endpoint, owner.base)

  const granted = await fetch(`${owner.base}/api/drive/seed/${fileSha}/1/0?grant=${encodeURIComponent(grantOf(records[0]))}`)
  assert.equal(granted.status, 200)
  assert.equal(granted.headers.get('x-piece-sha256'), (await owner.drive.ensureManifest(item.id, 1)).pieces[0])
  assert.equal(Buffer.from(await granted.arrayBuffer()).toString(), '0123')

  const anonymous = await fetch(`${owner.base}/api/drive/seed/${fileSha}/1/0`)
  assert.equal(anonymous.status, 403)
  const tampered = { ...records[0], payload: { ...records[0].payload, fileSha256: 'f'.repeat(64) } }
  const rejected = await fetch(`${owner.base}/api/drive/seed/${fileSha}/1/0?grant=${encodeURIComponent(grantOf(tampered))}`)
  assert.equal(rejected.status, 403)

  const destination = path.join(dir, 'copy.bin')
  const result = await peer.drive.downloadRemote({ shareUrl: `${owner.base}/s/${share.token}`, seed: true, destination })
  assert.equal(result.ok, true, result.error)
  assert.equal(result.peers, 1)
  assert.equal(result.fileSha256, fileSha)
  assert.equal(await readFile(destination, 'utf8'), content.toString())

  assert.ok(result.seeded.itemId)
  assert.equal(peer.drive.seedableShares().length, 1)
  const announced = peer.dht.assetRecords({ fileSha256: fileSha }).filter(record => record.payload.worldId === 'world-peer')
  assert.equal(announced.length, 1)
  assert.equal(announced[0].payload.endpoint, peer.base)

  await owner.dht.gossip(announced)
  const seeders = await owner.dht.findAssets({ fileSha256: fileSha })
  assert.equal(seeders.length, 1)
  assert.equal(seeders[0].endpoint, peer.base)

  peer.drive.revokeShare(result.seeded.shareId)
  const retired = await peer.dht.publishAssets()
  assert.equal(retired.published, 0)
  assert.equal(retired.retired, 1)
  assert.deepEqual((await peer.dht.findAssets({ fileSha256: fileSha })).map(entry => entry.worldId), ['world-owner'])
  assert.equal(peer.drive.seedableShares().length, 0)
  await assert.rejects(() => peer.drive.seedManifest(fileSha, 1), /not seedable/)
})
