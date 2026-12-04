import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Store } from '../lib/storage.js'
import { FileStore } from '../lib/files.js'
import { DriveStore } from '../lib/drive.js'
import * as p2pCore from '../../../../util/p2p-core/lib/index.js'

test('drive share downloads through the piece scheduler', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'small-world-drive-p2p-'))
  const store = new Store(path.join(dir, 'data'))
  const files = await new FileStore(path.join(dir, 'data', 'files'), store).init()
  const source = path.join(dir, 'asset.bin')
  const content = Buffer.from('abcdefghij')
  await writeFile(source, content)
  const fileManifest = p2pCore.buildPieceManifest(new Uint8Array(content), { pieceSize: 4 })

  let base = ''
  const server = createServer((req, res) => {
    const match = /^\/api\/drive\/piece\/[^/]+\/\d+\/(\d+)$/.exec(req.url || '')
    if (!match) {
      res.writeHead(404)
      res.end()
      return
    }
    const index = Number(match[1])
    const piece = content.subarray(index * 4, Math.min((index + 1) * 4, content.length))
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'x-piece-sha256': fileManifest.pieces[index],
      'content-length': piece.length,
    })
    res.end(piece)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('server did not bind a port')
  base = `http://127.0.0.1:${address.port}`

  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    store.close()
    await rm(dir, { recursive: true, force: true })
  })

  const drive = new DriveStore({
    store,
    files,
    p2pCore,
    baseUrl: () => base,
    manifestOf: (filePath, version) => p2pCore.buildFileManifest(filePath, { version: String(version), pieceSize: 4 }),
  })
  drive.init()
  const item = await drive.importFile({ sourcePath: source, name: 'asset.bin', mime: 'application/octet-stream' })
  const share = drive.createShare({ itemId: item.id, maxDownloads: 1 })
  const destination = path.join(dir, 'downloads', 'asset.bin')
  const result = await drive.downloadShare({ token: share.token, destination })

  assert.equal(result.ok, true)
  assert.equal(result.completed, 3)
  assert.equal(result.total, 3)
  assert.equal(result.path, destination)
  assert.equal(await readFile(destination, 'utf8'), content.toString())
  assert.throws(() => drive.resolveShare(share.token), /limit/)
})
