/**
 * M1 前置实验：网页答案能不能**只从协议层**拿到（不读渲染后的 DOM），
 * 以及流式响应能不能"边流边取"，还是必须等完成。
 *
 * 运行：
 *   AWBOTDSH_CDP_PORT=<端口> node --experimental-transform-types scripts/probe-response-capture.mts [站点] [档案名]
 *   或 AWBOTDSH_KERNEL_DIR=<内核目录> 自行起窗口。
 *
 * 边界：不落任何响应正文，只记长度、字段名与"是否命中本轮哨兵"的布尔值；
 * URL 去掉查询串（文心的 `?tk=` 里带令牌）。
 */
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
const require = createRequire(import.meta.url)

const config = require('../src/vendor/config.cjs')
const profiles = require('../src/vendor/profiles.cjs')
const launch = require('../src/vendor/launch.cjs')
const ws = require('../src/vendor/ws-client.cjs')
const { loadRecipes } = await import('../src/webchat/recipes.ts')
const { stepExpression } = await import('../src/webchat/step.ts')

const site = process.argv[2] || 'wenxin'
const profileName = process.argv[3] || ''
const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
const dataDir = join(dshHome, 'awbotdsh-browser')
config.configure({ dataDir, kernelDir: String(process.env.AWBOTDSH_KERNEL_DIR || ''), extensionsDir: '' })
const recipes = loadRecipes(join(dataDir, 'webchat-recipes.json'))
const recipe = recipes.find((item: any) => item.id === site)
if (!recipe) throw new Error('没有这个站点：' + site)
const profile = (profiles.list() as any[]).find((item: any) => String(item.name) === profileName)
  || (profiles.list() as any[])[0]
if (!profile) throw new Error('本机没有指纹档案')

const sentinel = '回证' + randomBytes(3).toString('hex')
/** 长答案好定位：六个字的回复太短，会在帧字段里被埋点键、推荐词盖过。 */
const question = process.argv[4] || ('请用一百字介绍杭州，并在结尾原样写出验证码 ' + sentinel)
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function pathOnly(url: string): string {
  try {
    const parsed = new URL(String(url))
    return parsed.host + parsed.pathname
  } catch {
    return String(url).slice(0, 60)
  }
}

/** 解析后的 JSON 里哪些路径含哨兵；数组下标归一成 `[]`，方便直接当字段路径用。 */
function pathsHolding(value: unknown, marker: string, trail = ''): string[] {
  if (typeof value === 'string') return value.includes(marker) ? [trail || '$'] : []
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => pathsHolding(item, marker, trail.replace(/\[\d+\]$/, '') + '[]'))
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, item]) => pathsHolding(item, marker, trail ? trail + '.' + key : key))
  }
  return []
}

let cdpPort = Number(process.env.AWBOTDSH_CDP_PORT || 0)
let ownsWindow = false
let createdTarget = ''
if (!cdpPort) {
  const state = await launch.open(profile.id)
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
  const pages = await ws.listPages(cdpPort).catch(() => [])
  const page = (createdTarget ? (pages as any[]).find((item) => String(item.id) === createdTarget) : undefined)
    || (pages as any[]).find((item) => (recipe.hosts || []).some((h: string) => String(item.url || '').includes(h)))
  if (page) {
    target = String(page.id || page.targetId || '')
    break
  }
}
if (!target) throw new Error('没有可用页面（站点没打开或被登录墙拦走）')

const session = await ws.browserSession(cdpPort, 15000, target)
const primary = new Map<string, string>()
const seen = new Map<string, { url: string; status: number; mimeType: string; finished: boolean }>()
const unsubscribe = session.onEvent((message: any) => {
  if (message.sessionId !== session.sessionId) return
  const params = message.params || {}
  if (message.method === 'Network.requestWillBeSent') {
    const request = params.request || {}
    if (String(request.postData || '').includes(sentinel)) primary.set(params.requestId, String(request.url || ''))
  } else if (message.method === 'Network.responseReceived') {
    const response = params.response || {}
    seen.set(params.requestId, {
      url: pathOnly(response.url || ''),
      status: response.status,
      mimeType: String(response.mimeType || ''),
      finished: false,
    })
  } else if (message.method === 'Network.loadingFinished') {
    const entry = seen.get(params.requestId)
    if (entry) entry.finished = true
  }
})

// 不开事件面就什么都收不到：这是上一版实验跑出 no-protocol-answer 的真实原因。
await session.call('Network.enable', {
  maxTotalBufferSize: 25 * 1024 * 1024,
  maxResourceBufferSize: 8 * 1024 * 1024,
  maxPostDataSize: 65536,
}, 10000)

async function evalStep(step: any): Promise<any> {
  const result = await session.call('Runtime.evaluate', { expression: stepExpression(step), awaitPromise: true, returnByValue: true }, 25000)
  if (result && result.exceptionDetails) throw new Error(result.exceptionDetails.text || '页面执行异常')
  return result && result.result ? result.result.value : undefined
}

const inputReady = await evalStep({ op: 'count', selectors: recipe.input }).catch(() => ({ count: 0 }))
if (!Number(inputReady.count)) {
  console.log('没有输入框：站点未就绪或登录墙，本轮实验无法进行')
  unsubscribe()
  session.close()
  process.exit(0)
}

await evalStep({ op: 'fill', selectors: recipe.input, value: question })
await sleep(400)
await evalStep({ op: 'press', key: 'Enter' })
if (recipe.send && recipe.send.length) await evalStep({ op: 'click', selectors: recipe.send }).catch(() => undefined)

type Probe = { at: number; requestId: string; path: string; len: number; hasSentinel: boolean; finished: boolean; keys: string[]; paths: string[] }
const probes: Probe[] = []
const started = Date.now()
while (Date.now() - started < 60000) {
  await sleep(700)
  for (const [requestId, info] of [...seen.entries()].slice(-14)) {
    if (info.status !== 200 || !/json|event-stream|text/i.test(info.mimeType)) continue
    const body = await session.call('Network.getResponseBody', { requestId }, 4000).catch(() => null)
    const text = body ? String(body.body || '') : ''
    if (!text) continue
    let keys: string[] = []
    let paths: string[] = []
    try {
      const parsed = JSON.parse(text)
      keys = Array.isArray(parsed) ? ['[array:' + parsed.length + ']'] : Object.keys(parsed || {}).slice(0, 8)
      paths = pathsHolding(parsed, sentinel).slice(0, 10)
    } catch {
      keys = []
      paths = []
    }
    probes.push({
      at: Date.now() - started,
      requestId,
      path: info.url,
      len: text.length,
      hasSentinel: text.includes(sentinel),
      finished: info.finished,
      keys,
      paths,
    })
  }
  if (probes.some((item) => item.hasSentinel) && Date.now() - started > 12000) break
}

/**
 * 硬断言：本轮没有携带哨兵的 POST 就是没发出去，此时抓到的任何响应都与本轮无关，
 * 绝不能落盘成"证据"——上一版就是靠帧数量骗过了自己。
 */
if (primary.size === 0) {
  console.log(JSON.stringify({ site, verdict: 'send-failed', 说明: '没有抓到携带本轮哨兵的 POST，这一轮并未发出；不落盘' }, null, 2))
  unsubscribe()
  session.close()
  if (createdTarget) {
    const bootstrap = await ws.browserSession(cdpPort, 5000).catch(() => null)
    if (bootstrap) {
      await bootstrap.call('Target.closeTarget', { targetId: createdTarget }, 5000).catch(() => undefined)
      bootstrap.close()
    }
  } else if (ownsWindow) {
    await launch.close(profile.id).catch(() => undefined)
  }
  process.exit(0)
}

const primaryId = [...primary.keys()][0]
const primaryInfo = primaryId ? seen.get(primaryId) : undefined
const primaryGrowth: Probe[] = []
if (primaryId) {
  for (let round = 0; round < 6; round += 1) {
    const body = await session.call('Network.getResponseBody', { requestId: primaryId }, 4000).catch((error: any) => ({ error: String(error.message || error) }))
    const text = String((body as any).body || '')
    primaryGrowth.push({
      at: Date.now() - started,
      requestId: primaryId,
      path: primaryInfo ? primaryInfo.url : pathOnly([...primary.values()][0]),
      len: text.length,
      hasSentinel: text.includes(sentinel),
      finished: Boolean(primaryInfo && primaryInfo.finished),
      keys: [],
      paths: [],
    })
    await sleep(1200)
  }
}

const hitPaths = [...new Set(probes.filter((item) => item.hasSentinel).map((item) => item.path))]
const verdict = hitPaths.includes(primaryGrowth[0]?.path || '')
  ? 'read-from-conversation-endpoint'
  : hitPaths.length ? 'read-from-poll-endpoint' : 'no-protocol-answer'

const evidence = {
  site,
  capturedAt: new Date().toISOString(),
  verdict,
  conversationEndpoint: primaryId ? pathOnly([...primary.values()][0]) : '',
  answerPaths: hitPaths,
  /** 端点 → 该端点响应 JSON 里含哨兵的具体字段路径：网关的每站解析器照这一栏写。 */
  answerFieldPaths: Object.fromEntries(
    hitPaths.map((path) => [
      path,
      [...new Set(probes.filter((item) => item.hasSentinel && item.path === path).flatMap((item) => item.paths))].slice(0, 10),
    ]),
  ),
  firstHitAtMs: (probes.find((item) => item.hasSentinel) || { at: -1 }).at,
  distinctBodyPaths: [...new Set(probes.map((item) => item.path))].slice(0, 12),
  bodyKeySamples: probes.filter((item) => item.keys.length).slice(-4),
  primaryReread: primaryGrowth.map((item) => ({ len: item.len, hasSentinel: item.hasSentinel, finished: item.finished })),
  totalProbes: probes.length,
}

unsubscribe()
session.close()
if (process.env.PROBE_KEEP !== '1') {
  if (createdTarget) {
    const bootstrap = await ws.browserSession(cdpPort, 5000).catch(() => null)
    if (bootstrap) {
      await bootstrap.call('Target.closeTarget', { targetId: createdTarget }, 5000).catch(() => undefined)
      bootstrap.close()
    }
  } else if (ownsWindow) {
    await launch.close(profile.id).catch(() => undefined)
  }
}

const dir = join(dataDir, 'forensics')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'capture-' + site + '-' + Date.now() + '.json')
writeFileSync(file, JSON.stringify(evidence, null, 2) + '\n', 'utf8')
console.log('=== 响应可读性实验 ===')
console.log(JSON.stringify({ verdict: evidence.verdict, 会话端点: evidence.conversationEndpoint, 命中路径: evidence.answerPaths, 首次命中毫秒: evidence.firstHitAtMs, 复读会话端点: evidence.primaryReread }, null, 2))
console.log('证据写入', file)
