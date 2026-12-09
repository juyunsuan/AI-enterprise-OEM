import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { BigdataP2PAdapter, KnowledgeCenter } from '../../src/knowledge/center.ts'

function fixture() {
  const imported = []
  const entries = new Map([
    ['e1', { id: 'e1', title: '本地甲', type: 'note', tags: ['t'], project: 'p', body: 'body-1', updatedAt: '2026-01-01T00:00:00.000Z', archived: false }],
    ['e2', { id: 'e2', title: '本地乙', type: 'method', tags: [], project: 'p', body: 'body-2', updatedAt: '2026-01-02T00:00:00.000Z', archived: false }],
  ])
  const service = {
    store: { entries, local: (...parts) => parts.join('/') },
    importExternal: async (inputs, options) => {
      imported.push({ inputs, options })
      return { added: inputs.length, skipped: 0, entryIds: inputs.map((_, index) => 'new-' + index) }
    },
  }
  const pages = [{ id: 9, title: '内部页', status: 'PUBLISHED' }]
  const written = []
  const online = {
    status: (spaces) => ({ connected: true, spaces }),
    listSpaces: async () => [{ id: 1, name: '组织空间', visibility: 'ORG', ownerUserId: 'u1', pageCount: 1, description: '', updatedAt: '' }],
    serviceManifest: async () => ({ topics: [{ id: 1, name: '主题', systems: [{ id: 2, name: '体系', items: [{ id: 3, title: '平台文件', fileName: 'a.md', fileSize: 7, description: '' }] }] }] }),
    platformFile: async () => Buffer.from('# hello'),
    listPages: async () => ({ list: pages }),
    readPage: async (id) => ({ id, title: '内部页', body: 'internal body' }),
    writePage: async (body) => { written.push(body); return { id: 99, title: body.title } },
    me: async () => ({ userId: 'u1', identities: ['ENTERPRISE_USER'], enterprise: { id: 1 } }),
    createSpace: async (body) => ({ id: 7, ...body }),
  }
  const published = []
  const p2p = {
    status: async () => ({ connected: true, peerId: 'peer-1' }),
    catalog: async () => ({ packs: [{ pack_id: 'p1', title: '行业包' }] }),
    publish: async (pack) => { published.push(pack); return { packId: 'p1', entries: pack.entries.length } },
    fetchPack: async () => ({ title: '行业包', entries: [{ id: 'x1', title: '行业知识', body: 'industry body', tags: ['i'] }] }),
  }
  return { center: new KnowledgeCenter(service, online, p2p), imported, written, published }
}

test('知识中心：平台知识同步导入本地', async () => {
  const { center, imported } = fixture()
  const result = await center.syncPlatform()
  assert.equal(result.downloaded, 1)
  assert.equal(result.files, 1)
  assert.equal(imported.length, 1)
  assert.equal(imported[0].inputs[0].sourceRef, 'platform:item:3:a.md')
  assert.match(imported[0].inputs[0].body, /hello/)
})

test('知识中心：内部共享库同步与部分分享', async () => {
  const { center, imported, written } = fixture()
  const spaces = await center.internalSpaces()
  assert.deepEqual(spaces.map((space) => space.id), [1])
  const synced = await center.syncInternal()
  assert.equal(synced.pages, 1)
  assert.equal(imported.length, 1)
  const shared = await center.shareToInternal({ spaceId: 1, entryIds: ['e1'] })
  assert.equal(shared.shared, 1)
  assert.equal(written[0].spaceId, 1)
  assert.equal(written[0].frontmatter.entryId, 'e1')
})

test('知识中心：行业包发布与下载走 bigdata 适配层', async () => {
  const { center, imported, published } = fixture()
  const catalog = await center.industryCatalog()
  assert.equal(catalog.packs[0].pack_id, 'p1')
  const result = await center.publishIndustry({ entryIds: ['e1', 'e2'], title: '我的知识包', industry: 'AI', visibility: 'PUBLIC', legalConfirm: true })
  assert.equal(result.entries, 2)
  assert.equal(published[0].entries.length, 2)
  const downloaded = await center.downloadIndustry({ packId: 'p1' })
  assert.equal(downloaded.packId, 'p1')
  assert.equal(imported.length, 1)
  assert.equal(imported[0].inputs[0].sourceRef, 'p2p:p1:x1')
})

function loggingFixture(fetchPack) {
  const { center: _center, imported: _imported } = fixture()
  const base = fixture()
  const records = []
  const service = {
    store: base.center.service.store,
    importExternal: async (inputs, options) => ({ added: inputs.length, skipped: 0, entryIds: [] }),
  }
  const p2p = { ...base.center.p2p, fetchPack }
  return { center: new KnowledgeCenter(service, base.center.online, p2p, { record: (input) => records.push(input) }), records }
}

test('知识中心：导入交付写入大数据导入记录', async () => {
  const { center, records } = loggingFixture(async () => ({ revision: 3, entries: [{ id: 'x', title: 't', body: 'b' }] }))
  await center.downloadIndustry({ packId: 'p9' })
  assert.equal(records.length, 1)
  assert.equal(records[0].pack_id, 'p9')
  assert.equal(records[0].status, 'done')
  assert.equal(records[0].entries, 1)
})

test('知识中心：导入失败也记录原因且不吞掉错误', async () => {
  const { center, records } = loggingFixture(async () => { throw new Error('p2p down') })
  await assert.rejects(() => center.downloadIndustry({ packId: 'p10' }))
  assert.equal(records[0].status, 'failed')
  assert.match(records[0].error, /p2p down/)
})

test('P2P 适配器：配对头、协议版本与目录解包', async () => {
  const seen = []
  const server = createServer((req, res) => {
    seen.push({ path: req.url, pairing: req.headers['x-pairing-key'], protocol: req.headers['x-p2p-protocol'] })
    res.writeHead(200, { 'content-type': 'application/json' })
    if (req.url === '/status') res.end(JSON.stringify({ status: 'ok', data: { network: { node_id: 'node-1' } } }))
    else if (req.url === '/catalog') res.end(JSON.stringify({ status: 'ok', data: { packs: [{ pack_id: 'p1' }], count: 1 } }))
    else res.end(JSON.stringify({ status: 'error', error_message: 'not found' }))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const previous = process.env.AWBOTDSH_P2P_PAIRING_KEY
  process.env.AWBOTDSH_P2P_PAIRING_KEY = 'pairing-test'
  try {
    const adapter = new BigdataP2PAdapter({ controlUrl: base })
    const status = await adapter.status()
    assert.equal(status.network.node_id, 'node-1')
    const catalog = await adapter.catalog()
    assert.equal(catalog.packs[0].pack_id, 'p1')
    assert.deepEqual(seen.map((row) => row.path), ['/status', '/catalog'])
    assert.ok(seen.every((row) => row.pairing === 'pairing-test' && row.protocol === '2'))
  } finally {
    if (previous === undefined) delete process.env.AWBOTDSH_P2P_PAIRING_KEY
    else process.env.AWBOTDSH_P2P_PAIRING_KEY = previous
    server.close()
  }
})