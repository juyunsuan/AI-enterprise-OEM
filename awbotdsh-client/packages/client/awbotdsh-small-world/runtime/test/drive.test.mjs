import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Store } from '../lib/storage.js'
import { FileStore } from '../lib/files.js'
import { DriveStore } from '../lib/drive.js'

async function fixture(t, options = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'small-world-drive-'))
  const store = new Store(path.join(dir, 'data'))
  const files = await new FileStore(path.join(dir, 'data', 'files'), store).init()
  const drive = new DriveStore({ store, files, ...options })
  drive.init()
  t.after(async () => {
    store.close()
    await rm(dir, { recursive: true, force: true })
  })
  return { dir, store, files, drive }
}

async function sourceFile(dir, name, content) {
  const file = path.join(dir, name)
  await writeFile(file, content)
  return file
}

test('drive folders, items and versions', async (t) => {
  const { dir, drive, store } = await fixture(t)
  const root = drive.root()
  assert.equal(root.name, '我的云盘')
  assert.throws(() => drive.deleteFolder({ id: root.id }), /root/)

  const docs = drive.createFolder({ name: '文档' })
  const child = drive.createFolder({ parentId: docs.id, name: '子目录' })
  assert.equal(drive.folders(root.id).length, 1)
  assert.equal(drive.folders(docs.id).length, 1)
  assert.equal(drive.renameFolder({ id: child.id, name: '归档' }).name, '归档')
  assert.throws(() => drive.deleteFolder({ id: docs.id }), /not empty/)
  assert.equal(drive.deleteFolder({ id: child.id }).deleted, true)

  const source = await sourceFile(dir, 'notes.txt', 'hello cloud drive')
  const item = await drive.importFile({ sourcePath: source, folderId: docs.id, mime: 'text/plain' })
  assert.equal(item.name, 'notes.txt')
  assert.equal(item.version, 1)
  assert.equal(drive.list(docs.id).length, 1)
  assert.equal(drive.list(docs.id)[0].share_count, 0)
  assert.equal(drive.versions(item.id).length, 1)

  const next = await sourceFile(dir, 'notes-v2.txt', 'hello cloud drive v2')
  const updated = await drive.addVersion({ itemId: item.id, sourcePath: next })
  assert.equal(updated.version, 2)
  assert.equal(drive.versions(item.id).length, 2)
  const manifest = { version: '2', size: 19, pieceSize: 16, pieces: [], root: '' }
  assert.equal(JSON.parse(drive.setManifest(item.id, 2, manifest).manifest_json).version, '2')
  assert.ok(drive.quota().bytes > 0)
  assert.equal(drive.stats().items, 1)

  await drive.deleteItem(item.id)
  assert.equal(store.db.prepare('SELECT COUNT(*) AS count FROM drive_items').get().count, 0)
  assert.equal(drive.quota().files, 0)
})

test('drive shares enforce expiry, revocation and download limits', async (t) => {
  const { dir, drive, store } = await fixture(t)
  const source = await sourceFile(dir, 'share.txt', 'shared bytes')
  const item = await drive.importFile({ sourcePath: source })

  const created = drive.createShare({ itemId: item.id, maxDownloads: 1, allowP2P: true, encrypted: true })
  assert.equal(created.allow_p2p, 1)
  assert.equal(created.encrypted, 1)
  assert.equal(drive.resolveShare(created.token).item.id, item.id)
  drive.consumeShare(created.token)
  assert.throws(() => drive.resolveShare(created.token), /limit/)
  assert.equal(drive.revokeShare(created.id).revoked, true)
  assert.throws(() => drive.resolveShare(created.token), /revoked|limit/)

  const expiring = drive.createShare({ itemId: item.id, expiresAt: Date.now() + 60_000 })
  store.db.prepare('UPDATE drive_shares SET expires_at=1 WHERE id=?').run(expiring.id)
  assert.throws(() => drive.resolveShare(expiring.token), /expired/)
  assert.throws(() => drive.resolveShare('missing-token'), /not found/)
  assert.equal(drive.shares(item.id).length, 2)
})

test('drive stores injected piece manifests for every version', async (t) => {
  const manifestOf = async (_filePath, version) => ({
    version: String(version), size: 3, pieceSize: 3, pieces: ['a'.repeat(64)], root: 'b'.repeat(64),
  })
  const { dir, drive } = await fixture(t, { manifestOf })
  const source = await sourceFile(dir, 'manifest.bin', 'abc')
  const item = await drive.importFile({ sourcePath: source })
  assert.equal(JSON.parse(drive.versions(item.id)[0].manifest_json).version, '1')
  const next = await sourceFile(dir, 'manifest-v2.bin', 'abcd')
  const updated = await drive.addVersion({ itemId: item.id, sourcePath: next })
  assert.equal(updated.version, 2)
  const second = drive.versions(item.id).find(version => version.version === 2)
  assert.equal(JSON.parse(second.manifest_json).version, '2')
})

test('drive metadata, search and facets', async (t) => {
  const { dir, drive } = await fixture(t)
  const music = await drive.importFile({
    sourcePath: await sourceFile(dir, 'song.mp3', 'music'), name: '夜曲.mp3', mime: 'audio/mpeg',
    metadata: {
      mediaKind: 'audio', title: '夜曲', creator: '周杰伦', album: '十一月的萧邦',
      category: '音乐', year: 2005, durationMs: 227000, genres: ['流行', '华语'], tags: ['经典'],
    },
  })
  const movie = await drive.importFile({
    sourcePath: await sourceFile(dir, 'movie.mkv', 'movie'), name: '长安十二时辰.mkv', mime: 'video/x-matroska',
    metadata: {
      mediaKind: 'video', title: '长安十二时辰', category: '电视剧', year: 2019,
      season: 1, episode: 1, genres: ['古装', '剧情'], tags: ['高分'],
    },
  })
  const book = await drive.importFile({
    sourcePath: await sourceFile(dir, 'book.epub', 'book'), name: '三体.epub', mime: 'application/epub+zip',
    metadata: { mediaKind: 'document', title: '三体', creator: '刘慈欣', category: '小说', genres: ['科幻'] },
  })

  assert.equal(drive.metadata(music.id).metadata.title, '夜曲')
  assert.deepEqual(drive.metadata(music.id).genres.sort(), ['华语', '流行'].sort())
  assert.equal(drive.metadata(book.id).metadata.media_kind, 'document')

  assert.equal(drive.search({ query: '周杰伦' }).total, 1)
  assert.equal(drive.search({ query: '古装' }).total, 1)
  assert.equal(drive.search({ genre: '科幻' }).total, 1)
  assert.equal(drive.search({ mediaKind: 'video' }).total, 1)
  assert.equal(drive.search({ year: 2019 }).total, 1)
  assert.equal(drive.search({ category: '音乐' }).total, 1)
  assert.equal(drive.search({ tag: '经典' }).total, 1)
  assert.equal(drive.search({ query: '不存在' }).total, 0)
  assert.equal(drive.search({ limit: 1, offset: 1 }).items.length, 1)
  assert.equal(drive.search({ sort: 'year', direction: 'desc' }).items[0].year, 2019)

  drive.updateMetadata({ itemId: music.id, description: '经典单曲' })
  assert.equal(drive.metadata(music.id).metadata.description, '经典单曲')
  assert.equal(drive.metadata(music.id).metadata.creator, '周杰伦')

  const facets = drive.facets()
  assert.equal(facets.media.find(entry => entry.value === 'audio').count, 1)
  assert.equal(facets.genres.find(entry => entry.value === '古装').count, 1)
  assert.equal(facets.categories.find(entry => entry.value === '电视剧').count, 1)
  assert.equal(facets.years.find(entry => entry.value === 2019).count, 1)

  await drive.deleteItem(movie.id)
  assert.equal(drive.search({ genre: '古装' }).total, 0)
})

test('drive trash, restore and P2P declarations', async (t) => {
  const { dir, drive, store } = await fixture(t)
  const source = await sourceFile(dir, 'trash.txt', 'trash me')
  const item = await drive.importFile({ sourcePath: source })
  const fileId = item.file_id

  drive.trashItem(item.id)
  assert.equal(drive.list(undefined).length, 0)
  assert.equal(drive.list(undefined, { trash: true }).length, 1)
  assert.equal(drive.restoreItem(item.id).trashed, false)

  assert.equal(drive.declareAsset({ itemId: item.id }).declared, 1)
  assert.equal(drive.assets().length, 1)
  assert.equal(drive.declareAsset({ itemId: item.id, declared: false }).declared, 0)
  assert.equal(drive.assets().length, 0)

  await drive.deleteItem(item.id)
  assert.equal(store.db.prepare('SELECT * FROM files WHERE id=?').get(fileId), undefined)
  assert.equal(store.db.prepare('SELECT COUNT(*) AS count FROM drive_versions').get().count, 0)
})

test('drive assets join the distributed search index through a share token', async (t) => {
  const { dir, drive, store } = await fixture(t)
  const source = await sourceFile(dir, 'whitepaper.txt', '小世界分布式搜索白皮书正文')
  const item = await drive.importFile({
    sourcePath: source,
    mime: 'text/plain',
    metadata: { title: '分布式搜索白皮书', description: '签名倒排索引设计', mediaKind: 'document', category: '技术文档', creator: '演示节点', tags: ['搜索'] },
  })
  assert.equal(drive.assetEntries().length, 0)

  const indexed = drive.setIndexable({ itemId: item.id, indexable: true })
  assert.ok(indexed.index_token)
  const entries = drive.assetEntries()
  assert.equal(entries.length, 1)
  assert.equal(entries[0].kind, 'asset')
  assert.equal(entries[0].title, '分布式搜索白皮书')
  assert.equal(entries[0].entry, `/s/${indexed.index_token}`)
  assert.match(entries[0].summary, /技术文档/)
  assert.equal(drive.resolveShare(indexed.index_token).item.id, item.id)

  const second = await sourceFile(dir, 'roadmap.md', '三千世界路线图正文')
  const next = await drive.addVersion({ itemId: item.id, sourcePath: second, mime: 'text/markdown' })
  assert.notEqual(next.index_token, indexed.index_token)
  assert.throws(() => drive.resolveShare(indexed.index_token), /revoked/)
  assert.equal(drive.resolveShare(next.index_token).item.id, item.id)
  assert.equal(drive.assetEntries().length, 1)

  const off = drive.setIndexable({ itemId: item.id, indexable: false })
  assert.equal(off.indexable, 0)
  assert.equal(off.index_token, null)
  assert.equal(drive.assetEntries().length, 0)
  assert.throws(() => drive.resolveShare(next.index_token), /revoked/)

  await drive.deleteItem(item.id)
  assert.equal(store.db.prepare('SELECT COUNT(*) AS count FROM drive_shares').get().count, 0)
})

test('local piece manifest matches every byte of the stored blob', async (t) => {
  const { dir, drive, files } = await fixture(t)
  const payload = Buffer.concat([Buffer.from('a'.repeat(9000)), Buffer.from('b'.repeat(1234))])
  const source = path.join(dir, 'big.bin')
  await writeFile(source, payload)
  const item = await drive.importFile({ sourcePath: source, mime: 'application/octet-stream' })
  const manifest = await drive.ensureManifest(item.id, item.version)
  assert.equal(manifest.size, payload.length)
  assert.equal(manifest.pieceSize, 4 * 1024 * 1024)
  assert.equal(manifest.pieces.length, 1)
  assert.equal(manifest.root, createHash('sha256').update(manifest.pieces.join(':')).digest('hex'))
  const stored = await readFile(await files.pathFor(item.file_id))
  assert.equal(stored.length, payload.length)
})
