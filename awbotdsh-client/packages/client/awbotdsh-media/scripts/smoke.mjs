import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = await mkdtemp(join(tmpdir(), 'drama-smoke-'))
process.env.DSH_HOME = home

const module = await import('../lib/index.js')

function fakeReply(prompt) {
  if (prompt.includes('片段摘要') || prompt.includes('这是第')) {
    return JSON.stringify({
      summary: '少女在雨夜捡到一枚会说话的铜钱。',
      characters: [
        { name: '阿绫', appearance: '十八岁，短发，青色短打', personality: '倔强、心软' },
        { name: '铜钱', appearance: '一枚旧铜钱', personality: '嘴碎、贪吃' },
      ],
      events: ['雨夜相遇', '铜钱开口'],
    })
  }
  if (prompt.includes('请拆成恰好')) {
    return JSON.stringify({
      episodes: [
        { title: '雨夜捡钱', summary: '阿绫在雨夜捡到铜钱，铜钱开口要吃饭。', keyEvents: ['捡钱', '开口'], hook: '铜钱说要找主人' },
        { title: '第一顿饭', summary: '阿绫用最后的钱给铜钱买面，铜钱透露主人是失踪的铸钱匠。', keyEvents: ['买面', '透露身份'], hook: '铸钱匠出现在门口' },
      ],
    })
  }
  if (prompt.includes('首帧文生图') || (prompt.includes('请写') && prompt.includes('beat'))) {
    return JSON.stringify({
      beats: [
        { title: '捡钱', scene: '雨巷', characters: ['阿绫'], action: '阿绫弯腰捡起水洼里的铜钱', dialogue: [{ speaker: '铜钱', text: '姑娘，先请我吃碗面。' }], narration: '', imagePrompt: '', videoPrompt: '雨夜巷口，阿绫捡起铜钱', durationSec: 5 },
        { title: '开口', scene: '雨巷', characters: ['阿绫'], action: '阿绫把铜钱举到眼前，铜钱眨眼', dialogue: [], narration: '铜钱开口说话', imagePrompt: '', videoPrompt: '阿绫举着铜钱，雨滴落下', durationSec: 4 },
      ],
    })
  }
  if (prompt.includes('原故事')) {
    return JSON.stringify({ story: '雨夜。阿绫捡起铜钱，铜钱立刻开口：“先请我吃碗面。”', changes: ['开场更快'] })
  }
  if (prompt.includes('关键事件：') && prompt.includes('本集：')) {
    return JSON.stringify({ story: '雨夜，阿绫在巷口捡到一枚铜钱。铜钱忽然开口：“姑娘，先请我吃碗面。”', hook: '铜钱说要找主人', notes: '' })
  }
  if (prompt.includes('优化要求')) {
    return JSON.stringify({ story: '雨夜。阿绫捡起铜钱，铜钱立刻开口：“先请我吃碗面。”', changes: ['开场更快'] })
  }
  if (prompt.includes('设定集人物') || prompt.includes('人物卡')) {
    return JSON.stringify({ characters: [{ name: '阿绫', aliases: [], role: '主角', age: '18', appearance: '青色短打', personality: '倔强', facePrompt: '短发、圆眼', voiceHint: '清亮少女音' }] })
  }
  if (prompt.includes('各集分镜') || prompt.includes('场景清单')) {
    return JSON.stringify({ scenes: [{ name: '雨巷', description: '旧城雨夜小巷，青石板反光', imagePrompt: '雨夜旧巷，青石板反光，电影感', reversePrompt: '从巷尾回望巷口' }] })
  }
  if (prompt.includes('"props"') || prompt.includes('道具')) {
    return JSON.stringify({ props: [{ name: '旧铜钱', description: '边缘磨损的铜钱，会说话' }] })
  }
  throw new Error('未识别的提示词：' + prompt.slice(0, 80))
}

const ctx = {
  logger: { info() {}, warn() {} },
  effects: [],
  tools: {
    defs: [],
    register(def) { this.defs.push(def); return () => {} },
  },
  webServer: { routes: [], register(route) { this.routes.push(route); return () => {} } },
  skills: { list: [], register(def) { this.list.push(def); return () => {} } },
  effect(fn) { const dispose = fn(); if (typeof dispose === 'function') this.effects.push(dispose) },
  get() { return undefined },
  agentDefaultModel: { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) },
  aipddMedia: {
    api: {
      hasAipddKey: async () => false,
      aipddBaseUrl: () => 'https://aipdd.invalid/v1',
    },
    volc: {
      hasVolcKey: async () => false,
      VOLC_MEDIAKIT_DEFAULT_BASE_URL: 'https://mediakit.invalid',
    },
  },
  llm: {
    listProviders: () => [{ id: 'mock', name: 'Mock' }],
    listModels: () => [{ id: 'mock-text', name: 'Mock Text' }],
    prepareCall: async (config) => ({
      config,
      async *stream(request) {
        const user = request.messages.find(item => item.role === 'user')
        const prompt = user.content[0].text
        yield { type: 'text-delta', text: fakeReply(prompt) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }),
  },
}

await module.apply(ctx)
assert.equal(module.name, 'awbotdsh-media')
assert.ok(ctx.tools.defs.length >= 10, '工具未注册')
assert.equal(ctx.skills.list.length, 1, '技能未注册')
assert.ok(ctx.webServer.routes.length >= 3, '路由未注册')

const tools = new Map(ctx.tools.defs.map(def => [def.name, def]))
const exec = { signal: new AbortController().signal }

async function call(name, args = {}) {
  const def = tools.get(name)
  assert.ok(def, '缺少工具 ' + name)
  return JSON.parse(await def.execute(args, exec))
}

const check = await call('drama_check')
assert.equal(check.text.ok, true)
assert.equal(check.media.available, false)

const backendRow = await call('drama_backend', { action: 'status' })
assert.equal(typeof backendRow.running, 'boolean')
assert.ok(Array.isArray(backendRow.agentTools?.toolNames), '后端状态缺少 Agent 工具信息')
await assert.rejects(() => call('drama_backend', { action: 'refresh-tools' }), /源码目录|注册失败/)

const created = await call('drama_projects', {
  action: 'create',
  title: '雨夜铜钱',
  source: '雨夜，阿绫在巷口捡到一枚会说话的铜钱。铜钱说要找主人。',
  targetEpisodes: 2,
})
assert.equal(created.project.id, '雨夜铜钱')

const empty = await call('drama_projects', { action: 'create', projectId: 'empty-project' })
assert.equal(empty.project.id, 'empty-project')
assert.equal(empty.project.title, '未命名项目')
assert.equal(empty.project.sourceChars, 0)
const emptyIngest = await call('drama_ingest', { projectId: 'empty-project' })
for (let index = 0; index < 50; index += 1) {
  const status = await call('drama_status', { jobId: emptyIngest.job.id })
  if (status.job.status === 'done') throw new Error('空项目解析不应成功')
  if (status.job.status === 'failed') {
    assert.match(status.job.error, /还没有小说正文/)
    break
  }
  await new Promise(resolve => setTimeout(resolve, 20))
}
await call('drama_project', { action: 'delete', projectId: 'empty-project', confirm: true })

async function run(name, args) {
  const row = await call(name, args)
  assert.ok(row.job, name + ' 没有返回 job')
  for (let index = 0; index < 50; index += 1) {
    const status = await call('drama_status', { jobId: row.job.id })
    if (status.job.status === 'done') return status.job
    if (status.job.status === 'failed') throw new Error(name + ' 失败：' + status.job.error)
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error(name + ' 超时')
}

await run('drama_ingest', { projectId: '雨夜铜钱' })
await run('drama_episodes', { projectId: '雨夜铜钱', count: 2 })
await run('drama_story', { projectId: '雨夜铜钱', episode: 1 })
await run('drama_script', { projectId: '雨夜铜钱', episode: 1 })
await run('drama_plan', { projectId: '雨夜铜钱', kind: 'characters' })
await run('drama_plan', { projectId: '雨夜铜钱', kind: 'scenes' })
await run('drama_plan', { projectId: '雨夜铜钱', kind: 'props' })
await run('drama_prompts', { projectId: '雨夜铜钱' })
const exported = await call('drama_project', { action: 'export', projectId: '雨夜铜钱' })

const projectFile = join(home, 'awbotdsh-media', 'projects', '雨夜铜钱', 'project.json')
const project = JSON.parse(await readFile(projectFile, 'utf8'))
assert.equal(project.episodes[0].beats.length, 2)
assert.ok(project.episodes[0].beats[0].imagePrompt)
assert.ok(project.characters.length >= 1)
assert.ok(project.scenes.length >= 1)
assert.ok(exported.files.includes('README.md'))

const { createServer } = await import('node:http')
const server = createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://localhost')
  const route = ctx.webServer.routes.find(row =>
    row.kind === 'exact' ? url.pathname === row.path : url.pathname === row.path.replace(/\/$/, '') || url.pathname.startsWith(row.path))
  if (!route) {
    res.writeHead(404).end('not found')
    return
  }
  Promise.resolve(route.handler(req, res, req.headers['x-smoke-owner'] === '1' ? { principal: { kind: 'owner' } } : undefined)).catch((error) => {
    res.writeHead(500).end(String(error && error.message))
  })
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port
const base = 'http://127.0.0.1:' + port
function ownerFetch(path, init = {}) {
  return fetch(base + path, { ...init, headers: { ...init.headers, 'x-smoke-owner': '1' } })
}
const panelResponse = await ownerFetch('/drama')
assert.equal(panelResponse.status, 200)
const panelHtml = await panelResponse.text()
assert.ok(!panelHtml.includes('drama-token'), '面板不应注入共享 token')
assert.equal((await ownerFetch('/drama/locales.js')).status, 200)
assert.equal((await ownerFetch('/drama/core.js')).status, 200)
assert.equal((await ownerFetch('/drama/canvas.js')).status, 200)
assert.equal((await ownerFetch('/drama/app.js')).status, 200)
assert.equal((await ownerFetch('/drama/events.js')).status, 200)
assert.equal((await fetch(base + '/api/drama/state')).status, 403)
const stateResponse = await ownerFetch('/api/drama/state')
assert.equal(stateResponse.status, 200)
const stateBody = await stateResponse.json()
assert.ok(Array.isArray(stateBody.projects))
const settingsResponse = await ownerFetch('/api/drama/settings', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ aspectRatio: '16:9' }),
})
assert.equal(settingsResponse.status, 200)
const settingsBody = await settingsResponse.json()
assert.equal(settingsBody.settings.aspectRatio, '16:9')
const canvasResponse = await ownerFetch('/api/drama/canvas', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ projectId: '雨夜铜钱', positions: { upload: { x: 10, y: 20 }, script: { x: 300, y: 40 } } }),
})
assert.equal(canvasResponse.status, 200)
const canvasBody = await canvasResponse.json()
assert.deepEqual(canvasBody.positions.upload, { x: 10, y: 20 })
const canvasRead = await (await ownerFetch('/api/drama/canvas?id=' + encodeURIComponent('雨夜铜钱'))).json()
assert.deepEqual(canvasRead.positions.script, { x: 300, y: 40 })
await new Promise(resolve => server.close(resolve))

for (const dispose of ctx.effects.reverse()) await dispose()
await rm(home, { recursive: true, force: true })
console.log('smoke ok: tools=' + ctx.tools.defs.length + ' routes=' + ctx.webServer.routes.length + ' project=' + project.id)
