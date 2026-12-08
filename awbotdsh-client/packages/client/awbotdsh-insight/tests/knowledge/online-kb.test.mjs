import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { OnlineKb } from '../../src/knowledge/online-kb.ts'

function startServer() {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local')
    const send = (body) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
    if (url.pathname === '/api/public/awbotdsh/login') return send({ ok: true, token: 'tok-123' })
    if (url.pathname === '/api/backend/enterprise/kb/spaces') return send({ code: 0, message: '', data: [{ id: 7, name: '团队空间' }] })
    if (url.pathname === '/api/backend/enterprise/kb/search') return send({ code: 0, message: '', data: { hits: [{ pageId: 1, title: '命中' }], modes: ['keyword'], total: 1 } })
    if (url.pathname === '/api/backend/enterprise/kb/ask') return send({ code: 0, message: '', data: { answer: '答案', citations: [], mode: 'extractive', savedPageId: 0 } })
    if (url.pathname === '/api/backend/enterprise/kb-service/manifest') return send({ code: 0, message: '', data: {
      topics: [{ id: 1, name: '产品知识', systems: [{ id: 2, name: '入门体系', items: [{ id: 3, title: '手册', fileName: 'guide.txt' }] }] }],
    } })
    if (url.pathname === '/api/backend/enterprise/kb-service/items/3/file') {
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('platform knowledge')
      return
    }
    res.writeHead(404); res.end('{}')
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })))
}

test('线上知识库：登录、开关、空间与检索问答', async () => {
  const home = await mkdtemp(join(tmpdir(), 'awbotdsh-kb-'))
  const { server, base } = await startServer()
  try {
    const kb = new OnlineKb(home)
    await kb.init()
    assert.equal(kb.status().enabled, false)

    const status = await kb.login({ baseUrl: base, username: 'u1', password: 'p1' })
    assert.equal(status.connected, true)
    assert.equal(status.username, 'u1')
    assert.deepEqual(status.spaces.map((space) => space.id), [7])

    await assert.rejects(() => kb.search('发票'), /未开启/)
    await kb.save({ enabled: true })
    const searched = await kb.search('发票', 5)
    assert.equal(searched.spaceId, 7)
    assert.equal(searched.result.total, 1)
    const asked = await kb.ask('怎么报销？')
    assert.equal(asked.result.answer, '答案')

    const persisted = await readFile(join(home, 'awbotdsh-kb', 'online.json'), 'utf8')
    assert.equal(persisted.includes('p1'), false, '密码不应落盘')

    const downloaded = await kb.downloadServices()
    assert.equal(downloaded.serviceStats.topics, 1)
    assert.equal(downloaded.serviceStats.systems, 1)
    assert.equal(downloaded.serviceStats.items, 1)
    const file = await readFile(join(home, 'awbotdsh-kb', 'services', '产品知识', '入门体系', 'guide.txt'), 'utf8')
    assert.equal(file, 'platform knowledge')
  } finally {
    server.close()
    await rm(home, { recursive: true, force: true })
  }
})
