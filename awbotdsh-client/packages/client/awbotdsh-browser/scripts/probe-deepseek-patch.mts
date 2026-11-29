/**
 * 取证：DeepSeek 会话流的 **JSON-Patch 结构**——每条帧的 `p` 指针、`v` 的形状与类型。
 *
 * 只打印结构（指针路径、字段名、值类型、长度），不打印正文值：网关的解析器按这里的指针写。
 * 运行：AWBOTDSH_CDP_PORT=<端口> node --experimental-transform-types scripts/probe-deepseek-patch.mts [档案名]
 */
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
const require = createRequire(import.meta.url)

const config = require('../src/vendor/config.cjs')
const profiles = require('../src/vendor/profiles.cjs')
const ws = require('../src/vendor/ws-client.cjs')
const { loadRecipes } = await import('../src/webchat/recipes.ts')
const { stepExpression } = await import('../src/webchat/step.ts')
const { relayDrainExpression, relayInjectionScript, readRelayDrain } = await import('../src/gateway/relay.ts')

const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
const dataDir = join(dshHome, 'awbotdsh-browser')
config.configure({ dataDir, kernelDir: '', extensionsDir: '' })
const recipe = loadRecipes(join(dataDir, 'webchat-recipes.json')).find((item: any) => item.id === 'deepseek')
if (!recipe) throw new Error('没有 deepseek 配方')
const cdpPort = Number(process.env.AWBOTDSH_CDP_PORT || 0)
if (!cdpPort) throw new Error('需要 AWBOTDSH_CDP_PORT')

const sentinel = '结构' + randomBytes(3).toString('hex')
const question = '请用四十个字介绍黄河，结尾写上 ' + sentinel
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const bootstrap = await ws.browserSession(cdpPort, 8000)
let createdTarget = ''
try {
  const created = await bootstrap.call('Target.createTarget', { url: recipe.startUrl, newWindow: false }, 15000)
  createdTarget = String((created && created.targetId) || '')
} finally {
  bootstrap.close()
}
let target = ''
for (let waited = 0; waited < 30000; waited += 500) {
  await sleep(500)
  const pages = (await ws.listPages(cdpPort).catch(() => [])) as any[]
  const page = pages.find((item) => String(item.id) === createdTarget)
  if (page) {
    target = String(page.id)
    break
  }
}
if (!target) throw new Error('标签页没起来')

const session = await ws.browserSession(cdpPort, 15000, target)
async function evaluate(expression: string): Promise<any> {
  const result = await session.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, 20000)
  if (result && result.exceptionDetails) throw new Error(result.exceptionDetails.text || '页面执行异常')
  return result && result.result ? result.result.value : undefined
}
const evalStep = async (step: any) => evaluate(stepExpression(step)) as any

await evaluate(relayInjectionScript(['/api/v0/chat/completion']))
const ready = await evalStep({ op: 'count', selectors: recipe.input }).catch(() => ({ count: 0 }))
if (!Number(ready.count)) {
  console.log('没有输入框：登录态或页面未就绪')
  session.close()
  process.exit(0)
}
await evalStep({ op: 'fill', selectors: recipe.input, value: question })
await sleep(500)
await evalStep({ op: 'press', key: 'Enter' })

let raw = ''
const started = Date.now()
let sawEndpoint = false
while (Date.now() - started < 75000) {
  const drain = readRelayDrain(await evaluate(relayDrainExpression()).catch(() => null))
  if (drain === null) break
  if (drain.seen.length) sawEndpoint = true
  raw += drain.text
  if (drain.done) break
  await sleep(200)
}

if (!sawEndpoint) {
  console.log(JSON.stringify({ verdict: 'send-failed', 说明: '中继没看到 /api/v0/chat/completion，本轮没发出去，不落盘' }))
  session.close()
  process.exit(0)
}

/** 一帧可能是 `{p,v}` 补丁数组，也可能是 `{event,data}` 之类控制帧。 */
function opsOf(data: unknown): { path: string; op: string; valueKind: string; valueKeys: string[]; valueLen: number }[] {
  const list = Array.isArray(data) ? data : [data]
  return list.flatMap((entry: any) => {
    if (!entry || typeof entry !== 'object') return []
    const items = Array.isArray(entry.v) ? entry.v : [entry.v]
    return items.map((value: any) => ({
      path: String(entry.p ?? ''),
      op: String(entry.op ?? (entry.p !== undefined ? 'patch' : '')),
      valueKind: Array.isArray(value) ? 'array' : typeof value,
      valueKeys: value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value).slice(0, 8) : [],
      valueLen: typeof value === 'string' ? value.length : 0,
    }))
  })
}

const frames = raw.split(/\r?\n\r?\n/).map((block) => {
  let event = ''
  const dataLines: string[] = []
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith('event:')) event = line.slice(6).trim()
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
  }
  if (!event && !dataLines.length) return null
  let parsed: unknown
  try {
    parsed = dataLines.length ? JSON.parse(dataLines.join('\n')) : undefined
  } catch {
    parsed = undefined
  }
  return { event, data: parsed, ops: parsed === undefined ? [] : opsOf(parsed) }
}).filter((frame): frame is { event: string; data: unknown; ops: any[] } => frame !== null)

const pathTally = new Map<string, { events: Set<string>; kinds: Set<string>; keys: Set<string>; samples: number }>()
for (const frame of frames) {
  for (const op of frame.ops) {
    const key = op.path.replace(/\d+/g, 'N') || '(无 p)'
    const entry = pathTally.get(key) ?? { events: new Set<string>(), kinds: new Set<string>(), keys: new Set<string>(), samples: 0 }
    entry.events.add(frame.event || '(无 event)')
    entry.kinds.add(op.valueKind)
    op.valueKeys.forEach((name) => entry.keys.add(name))
    entry.samples += 1
    pathTally.set(key, entry)
  }
}

/** 帧骨架：结构字段（p/op/path/type/status/role/event）保留原值，其余字符串一律换成 `<s长度>`。 */
/** 片段结构：只取 id/type/status 与长度，正文只留前 12 字用于区分搜索与回答。 */
function fragmentsOf(value: unknown, trail = ''): unknown[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => fragmentsOf(item, trail + '[' + String(index) + ']'))
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const self = typeof record.type === 'string' && (typeof record.content === 'string' || record.status !== undefined)
      ? [{
          at: trail,
          id: record.id ?? null,
          type: record.type,
          status: record.status ?? null,
          contentLen: typeof record.content === 'string' ? record.content.length : 0,
          head: typeof record.content === 'string' ? record.content.slice(0, 12) : '',
        }]
      : []
    return self.concat(Object.entries(record).flatMap(([name, item]) => fragmentsOf(item, trail ? trail + '.' + name : name)))
  }
  return []
}

function skeleton(value: unknown, key = ''): unknown {
  if (value === null || value === undefined) return value
  if (typeof value === 'string') {
    return /^(p|op|path|type|status|role|event|finishReason|message_id)$|_id$/i.test(key) || value.length <= 48
      ? value
      : '<s' + value.length + '>'
  }
  if (typeof value !== 'object') return value
  if (Array.isArray(value)) {
    return value.slice(0, 4).map((item, index) => skeleton(item, index === value.length - 1 ? key : ''))
  }
  const out: Record<string, unknown> = {}
  for (const [name, item] of Object.entries(value).slice(0, 12)) out[name] = skeleton(item, name)
  return out
}

const evidence = {
  capturedAt: new Date().toISOString(),
  frames: frames.length,
  events: [...new Set(frames.map((frame) => frame.event || '(无 event)'))],
  帧骨架: frames.slice(0, 14).map((frame, index) => ({ i: index, event: frame.event || '', data: skeleton(frame.data) })),
  片段结构: frames.flatMap((frame, index) => fragmentsOf(frame.data).map((item) => ({ i: index, ...(item as object) }))),
  补丁声明: frames.flatMap((frame, index) => {
    const data = frame.data as { p?: unknown; o?: unknown } | undefined
    if (data === undefined || typeof data.p !== 'string') return []
    return [{ i: index, p: data.p, o: String(data.o ?? '') }]
  }),
  指针路径: [...pathTally.entries()].map(([path, entry]) => ({
    path,
    次数: entry.samples,
    事件: [...entry.events],
    值类型: [...entry.kinds],
    值字段: [...entry.keys].slice(0, 12),
  })),
}

const { mkdirSync, writeFileSync } = await import('node:fs')
const dir = join(dataDir, 'forensics')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'deepseek-patch-' + Date.now() + '.json')
writeFileSync(file, JSON.stringify(evidence, null, 2) + '\n', 'utf8')
console.log('帧数', evidence.frames, '| 事件', JSON.stringify(evidence.events))
console.log('结构写入', file)

session.close()
const closer = await ws.browserSession(cdpPort, 5000).catch(() => null)
if (closer) {
  await closer.call('Target.closeTarget', { targetId: createdTarget }, 5000).catch(() => undefined)
  closer.close()
}
