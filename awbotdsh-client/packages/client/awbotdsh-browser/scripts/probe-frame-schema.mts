/**
 * 取证：把页内中继收到的原始流按帧拆开，**用本轮哨兵在解析后的 JSON 里定位正文字段路径**，
 * 顺带记录事件名顺序与结束标记。网关的每站解析器只按这里的结论写，不猜字段名。
 *
 * 运行：AWBOTDSH_CDP_PORT=<端口> node --experimental-transform-types scripts/probe-frame-schema.mts [站点] [档案名]
 */
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
const require = createRequire(import.meta.url)

const config = require('../src/vendor/config.cjs')
const profiles = require('../src/vendor/profiles.cjs')
const launch = require('../src/vendor/launch.cjs')
const ws = require('../src/vendor/ws-client.cjs')
const { loadRecipes } = await import('../src/webchat/recipes.ts')
const { stepExpression } = await import('../src/webchat/step.ts')
const { relayDrainExpression, relayInjectionScript, readRelayDrain } = await import('../src/gateway/relay.ts')

const site = process.argv[2] || 'deepseek'
const profileName = process.argv[3] || ''
const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
const dataDir = join(dshHome, 'awbotdsh-browser')
config.configure({ dataDir, kernelDir: String(process.env.AWBOTDSH_KERNEL_DIR || ''), extensionsDir: '' })
const recipes = loadRecipes(join(dataDir, 'webchat-recipes.json'))
const recipe = recipes.find((item: any) => item.id === site)
if (!recipe) throw new Error('没有这个站点：' + site)
const profile = (profiles.list() as any[]).find((item: any) => String(item.name) === profileName)
  || (profiles.list() as any[])[0]

const endpoints: Record<string, readonly string[]> = {
  deepseek: ['/api/v0/chat/completion'],
  wenxin: ['/aichat/api/conversation'],
}
const matchers = endpoints[site]
if (!matchers) throw new Error('该站点还没有端点结论')

const sentinel = '帧证' + randomBytes(3).toString('hex')
/** 默认要求一段长答案：正文太短时会被站点其它长字段（推荐词、埋点键）盖住，认不出增量字段。 */
const question = process.argv[4] || ('请用一百字介绍杭州，并在结尾原样写出验证码 ' + sentinel)
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

let cdpPort = Number(process.env.AWBOTDSH_CDP_PORT || 0)
let ownsWindow = false
let createdTarget = ''
if (!cdpPort) {
  const state = await launch.open(profile!.id)
  cdpPort = Number(state && state.cdpPort)
  ownsWindow = true
} else {
  const bootstrap = await ws.browserSession(cdpPort, 8000)
  try {
    const created = await bootstrap.call('Target.createTarget', { url: recipe.startUrl, newWindow: false }, 15000)
    createdTarget = String((created && created.targetId) || '')
  } finally {
    bootstrap.close()
  }
}

let target = ''
for (let waited = 0; waited < 30000; waited += 500) {
  await sleep(500)
  const pages = (await ws.listPages(cdpPort).catch(() => [])) as any[]
  const page = (createdTarget ? pages.find((item) => String(item.id) === createdTarget) : undefined)
    || pages.find((item) => (recipe.hosts || []).some((h: string) => String(item.url || '').includes(h)))
  if (page) {
    target = String(page.id || page.targetId || '')
    break
  }
}
if (!target) throw new Error('没有可用页面')

const session = await ws.browserSession(cdpPort, 15000, target)
async function evaluate(expression: string): Promise<any> {
  const result = await session.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, 20000)
  if (result && result.exceptionDetails) throw new Error(result.exceptionDetails.text || '页面执行异常')
  return result && result.result ? result.result.value : undefined
}
const evalStep = async (step: any) => evaluate(stepExpression(step)) as any

await evaluate(relayInjectionScript(matchers))
await evalStep({ op: 'fill', selectors: recipe.input, value: question })
await sleep(400)
await evalStep({ op: 'press', key: 'Enter' })
if (recipe.send && recipe.send.length) await evalStep({ op: 'click', selectors: recipe.send }).catch(() => undefined)

let raw = ''
const started = Date.now()
while (Date.now() - started < 70000) {
  const drain = readRelayDrain(await evaluate(relayDrainExpression()).catch(() => null))
  if (drain === null) break
  raw += drain.text
  if (drain.done) break
  await sleep(250)
}

/** 一帧 SSE：`event:x` + `data:y`（也兼容只有 data 的帧）。 */
function parseFrames(text: string): { event: string; dataRaw: string; data?: unknown }[] {
  return text.split(/\r?\n\r?\n/).map((block) => {
    let event = ''
    const dataLines: string[] = []
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
    }
    const dataRaw = dataLines.join('\n')
    if (!event && !dataRaw) return null
    try {
      return { event, dataRaw, data: dataRaw ? JSON.parse(dataRaw) : undefined }
    } catch {
      return { event, dataRaw }
    }
  }).filter((frame): frame is { event: string; dataRaw: string; data?: unknown } => frame !== null)
}

function pathsHolding(value: unknown, marker: string, trail = ''): string[] {
  if (typeof value === 'string') return value.includes(marker) ? [trail] : []
  if (Array.isArray(value)) return value.flatMap((item, index) => pathsHolding(item, marker, trail + '[' + index + ']'))
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, item]) => pathsHolding(item, marker, trail ? trail + '.' + key : key))
  }
  return []
}

const frames = parseFrames(raw)
const answerHits: { frame: number; event: string; paths: string[] }[] = []
frames.forEach((frame, index) => {
  const inRawData = frame.data !== undefined ? pathsHolding(frame.data, sentinel) : []
  const inText = frame.dataRaw.includes(sentinel) && inRawData.length === 0 ? ['(非 JSON 正文)'] : []
  const paths = [...inRawData, ...inText]
  if (paths.length) answerHits.push({ frame: index, event: frame.event, paths })
})

/**
 * 按事件统计**字符串字段路径与观测到的最大长度**：答案增量字段的特点是在多个帧里反复出现
 * 且长度递增；哨兵定位不可靠（站点会把问题回显进推荐词、搜索词之类字段）。
 */
function stringPaths(value: unknown, trail: string, out: Map<string, number>): void {
  if (typeof value === 'string') {
    out.set(trail, Math.max(out.get(trail) ?? 0, value.length))
    return
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => stringPaths(item, trail.replace(/\[\d+\]$/, '[]'), out))
    return
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      stringPaths(item, trail ? trail + '.' + key : key, out)
    }
  }
}

const perEvent = new Map<string, Map<string, { max: number; hits: number }>>()
for (const frame of frames) {
  if (frame.data === undefined) continue
  const found = new Map<string, number>()
  stringPaths(frame.data, '', found)
  const bucket = perEvent.get(frame.event || '(无 event)') ?? new Map<string, { max: number; hits: number }>()
  for (const [path, length] of found) {
    const entry = bucket.get(path) ?? { max: 0, hits: 0 }
    entry.max = Math.max(entry.max, length)
    entry.hits += 1
    bucket.set(path, entry)
  }
  perEvent.set(frame.event || '(无 event)', bucket)
}
const fieldTables = [...perEvent.entries()].map(([event, bucket]) => ({
  event,
  前若干字段: [...bucket.entries()]
    .sort((a, b) => b[1].max - a[1].max || b[1].hits - a[1].hits)
    .slice(0, 8)
    .map(([path, entry]) => path + ' len≤' + entry.max + ' ×' + entry.hits),
})).slice(0, 8)

const summary = {
  site,
  totalChars: raw.length,
  frames: frames.length,
  eventNames: [...new Set(frames.map((frame) => frame.event || '(无 event)'))].slice(0, 14),
  首帧键: frames[0] && frames[0].data ? Object.keys(frames[0].data as object).slice(0, 10) : [],
  末帧键: frames.length > 1 && frames[frames.length - 1].data
    ? Object.keys(frames[frames.length - 1].data as object).slice(0, 10)
    : [],
  正文字段命中: answerHits.slice(0, 8),
  命中总帧数: answerHits.length,
  字段表: fieldTables,
}

console.log(JSON.stringify(summary, null, 2))

// 控制台是 GBK，中文键会被搅乱：结果同时写成 UTF-8 文件供阅读。
if (raw.length === 0) {
  console.log('本轮没拿到任何流数据（发送未生效或页面未就绪），不落盘')
} else {
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const frameDir = join(dataDir, 'forensics')
  mkdirSync(frameDir, { recursive: true })
  const frameFile = join(frameDir, 'frames-' + site + '-' + Date.now() + '.json')
  writeFileSync(frameFile, JSON.stringify(summary, null, 2) + '\n', 'utf8')
  console.log('帧结构写入', frameFile)
}

session.close()
if (process.env.PROBE_KEEP !== '1') {
  if (createdTarget) {
    const bootstrap = await ws.browserSession(cdpPort, 5000).catch(() => null)
    if (bootstrap) {
      await bootstrap.call('Target.closeTarget', { targetId: createdTarget }, 5000).catch(() => undefined)
      bootstrap.close()
    }
  } else if (ownsWindow) {
    await launch.close(profile!.id).catch(() => undefined)
  }
}
