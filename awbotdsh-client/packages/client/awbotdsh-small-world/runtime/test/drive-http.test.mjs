import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Store } from '../lib/storage.js'
import { FileStore } from '../lib/files.js'
import { DriveStore } from '../lib/drive.js'
import { handleLocalPublic } from '../lib/local-http.js'
import * as p2pCore from '../../../../util/p2p-core/lib/index.js'

test('drive share routes expose page, manifest, piece and download', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'small-world-drive-http-'))
  const store = new Store(path.join(dir, 'data'))
  const files = await new FileStore(path.join(dir, 'data', 'files'), store).init()
  const source = path.join(dir, 'asset.bin')
  const content = Buffer.from('abcdefghij')
  await writeFile(source, content)
  const drive = new DriveStore({
    store,
    files,
    p2pCore,
    manifestOf: (filePath, version) => p2pCore.buildFileManifest(filePath, { version: String(version), pieceSize: 4 }),
  })
  drive.init()
  const item = await drive.importFile({ sourcePath: source, name: 'asset.bin', mime: 'application/octet-stream' })
  const share = drive.createShare({ itemId: item.id, maxDownloads: 1 })

  const runtime = {
    store,
    files,
    driveStore: drive,
    localAuth: { session: () => null },
    localContent: {},
    localRss: null,
    localDht: null,
    localPet: null,
  }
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
  const base = `http://127.0.0.1:${address.port}`
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    store.close()
    await rm(dir, { recursive: true, force: true })
  })

  const page = await fetch(`${base}/s/${encodeURIComponent(share.token)}`)
  assert.equal(page.status, 200)
  assert.match(await page.text(), /asset\.bin/)

  const manifestResponse = await fetch(`${base}/api/drive/share/${encodeURIComponent(share.token)}`)
  assert.equal(manifestResponse.status, 200)
  const manifest = await manifestResponse.json()
  assert.equal(manifest.manifest.pieces.length, 3)
  assert.equal(manifest.item.name, 'asset.bin')
  assert.equal(manifest.version.version, 1)

  const pieceResponse = await fetch(`${base}/api/drive/piece/${encodeURIComponent(share.token)}/1/0`)
  assert.equal(pieceResponse.status, 200)
  assert.equal(pieceResponse.headers.get('x-piece-sha256'), manifest.manifest.pieces[0])
  assert.equal(Buffer.from(await pieceResponse.arrayBuffer()).toString(), 'abcd')

  const downloadResponse = await fetch(`${base}/api/drive/download/${encodeURIComponent(share.token)}`)
  assert.equal(downloadResponse.status, 200)
  assert.equal(Buffer.from(await downloadResponse.arrayBuffer()).toString(), content.toString())
  assert.throws(() => drive.resolveShare(share.token), /limit/)
  assert.equal(await readFile(await files.pathFor(item.file_id), 'utf8'), content.toString())
})
