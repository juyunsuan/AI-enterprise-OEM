/**
 * 取证探针（重构方案 M0）：在我们自己的指纹窗口里跑一轮网页对话，用 CDP 网络事件
 * 抓到该站的**真实协议证据**，产出脱敏后的站点证据表，供网关实现使用。
 *
 * 运行：
 *   AWBOTDSH_KERNEL_DIR=<内核目录> node --experimental-transform-types scripts/probe-web-protocol.mts [站点] [档案名]
 *   可选：AWBOTDSH_CDP_PORT=<端口> 复用已运行的窗口；PROBE_WAIT_MS 覆盖等待时长。
 *
 * 边界：不发任何请求到外部；不读 Cookie 值、不读登录数据——事件里的凭据类头与
 * 会话标识一律**当场脱敏**，落盘文件只含端点、头名、字段名、长度与指纹前缀。
 */
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
const require = createRequire(import.meta.url)

const config = require('../src/vendor/config.cjs')
const profiles = require('../src/vendor/profiles.cjs')
const launch = require('../src/vendor/launch.cjs')
const ws = require('../src/vendor/ws-client.cjs')
const { loadRecipes } = await import('../src/webchat/recipes.ts')
const { stepExpression } = await import('../src/webchat/step.ts')

const site = process.argv[2] || 'deepseek'
const profileName = process.argv[3] || ''
const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
const dataDir = join(dshHome, 'awbotdsh-browser')
config.configure({ dataDir, kernelDir: String(process.env.AWBOTDSH_KERNEL_DIR || ''), extensionsDir: '' })
const recipes = loadRecipes(join(dataDir, 'webchat-recipes.json'))
const recipe = recipes.find((item: any) => item.id === site)
if (!recipe) throw new Error('没有这个站点：' + site + '（可用：' + recipes.map((r: any) => r.id).join(', ') + '）')
const profile = (profiles.list() as any[]).find((item: any) => String(item.name) === profileName)
  || (profiles.list() as any[])[0]
if (!profile) throw new Error('本机没有指纹档案，请先在 AWBotDSH 里建一个')

/** 本轮唯一哨兵串：出现在哪个 POST/WS 帧里，那个就是会话端点。 */
const sentinel = '取证' + randomBytes(3).toString('hex')
const question = '请只回复四个字：' + sentinel
const waitMs = Number(process.env.PROBE_WAIT_MS || 40000)
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** 凭据类头名与字段名：只记名字与长度，绝不落值。 */
const SECRET_HEADER = /^(cookie|authorization|proxy-authorization|x-.*-token|.*api-key|sec-websocket-key|x-chat-message)$/i
/** 字段名里出现这些词的，值一律摘要化（站点私有签名如 chat_token 就藏在这里）。 */
const SECRET_FIELD = /(token|sign|signature|secret|auth|cookie|ticket|key|stamp|nonce|sess[-_]?cnt|password)/i
/** 值像令牌/签名/JWT/base64 长串的，替换成摘要（长度 + 前 8 位哈希）。 */
const SECRET_VALUE = new RegExp(
  [
    '^[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}$',
    '^eyJ[A-Za-z0-9_+/=-]{10,}$',
    '^[A-Fa-f0-9]{20,}$',
    '^[A-Za-z0-9+/=]{40,}$',
  ].join('|'),
)

/**
 * URL 只保留 origin + 路径，并单列**查询参数名**：文心的会话令牌出现在 `?tk=<base64>` 里，
 * 落整条 URL 等于把凭据写进证据表，而参数名才是网关实现需要的信息。
 */
function safeUrl(value: unknown): Record<string, unknown> {
  const text = String(value || '')
  let parsed: URL | undefined
  try {
    parsed = new URL(text)
  } catch {
    return { url: text.slice(0, 80) }
  }
  return {
    url: parsed.origin + parsed.pathname,
    queryParamNames: [...new Set([...parsed.searchParams.keys()])].slice(0, 12),
  }
}

/**
 * 值里夹带的长 base64/hex 串与 cookie 式 `k=v` 令牌段（脱敏只看字段名兜不住这种）
 * 一律就地替换成摘要；探针自己写的哨兵问题不含这类串，不会误伤。
 */
function maskEmbedded(value: string): string {
  return value
    .replace(/[A-Za-z0-9+\/]{24,}={0,2}/g, (run) => digest(run))
    .replace(/(^|[;&?\s])([A-Za-z0-9_]*(?:tk|token|auth|sess|sid)[A-Za-z0-9_]*)=([^;&\s]+)/gi,
      (_all, lead, name) => lead + name + '=' + digest('redacted'))
}

function digest(value: unknown): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '')
  return 'len=' + text.length + ' sha256:' + createHash('sha256').update(text).digest('hex').slice(0, 8)
}

function scrub(value: unknown, depth = 0): unknown {
  if (depth > 4) return '…'
  if (Array.isArray(value)) return value.slice(0, 6).map((item) => scrub(item, depth + 1))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) {
      out[key] = SECRET_HEADER.test(key) || SECRET_FIELD.test(key) || SECRET_VALUE.test(String(item ?? ''))
        ? digest(item)
        : scrub(item, depth + 1)
    }
    return out
  }
  if (typeof value === 'string') {
    if (SECRET_VALUE.test(value)) return digest(value)
    const masked = maskEmbedded(value)
    return masked.length > 160 ? masked.slice(0, 160) + '…' : masked
  }
  return value
}

/** 哨兵出现在请求体的哪些路径上：网关装载消息时必须知道正文写进哪个字段。 */
function sentinelPaths(value: unknown, marker: string, trail = ''): string[] {
  if (typeof value === 'string') return value.includes(marker) ? [trail || '$'] : []
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => sentinelPaths(item, marker, `${trail}[${index}]`))
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, item]) => sentinelPaths(item, marker, trail ? trail + '.' + key : key))
  }
  return []
}

function bodyShape(postData: string, marker: string): unknown {
  const trimmed = String(postData || '')
  if (!trimmed) return undefined
  const containsSentinel = trimmed.includes(marker)
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return { contentType: 'raw', containsSentinel, size: trimmed.length }
  }
  return { contentType: 'json', containsSentinel, paths: sentinelPaths(parsed, marker), shape: scrub(parsed) }
}

/**
 * 内核进程起来与 CDP 端口可连之间有空档（`browserWs` 只试一次），
 * 这里轮询到真的能列出页面为止，否则取证会在 ECONNREFUSED 上白跑一趟。
 */
async function waitForCdp(port: number, budgetMs = 30000): Promise<void> {
  for (let waited = 0; waited < budgetMs; waited += 500) {
    const list = await ws.listPages(port).catch(() => null)
    if (Array.isArray(list)) return
    await sleep(500)
  }
  throw new Error('指纹内核 CDP 端口 ' + port + ' 在 ' + budgetMs + 'ms 内不可用')
}

console.log('=== 取证探针 ===')
console.log('站点:', recipe.id, '| 档案:', profile.name, '| 哨兵:', sentinel)
if (!(recipe.hosts || []).length) console.log('提示：该站点没有 hosts 线索，页面归属只能靠新建标签页')

let cdpPort = Number(process.env.AWBOTDSH_CDP_PORT || 0)
let ownsWindow = false
let createdTarget = ''
if (cdpPort) {
  console.log('attach =>', cdpPort, '（复用运行中的窗口，只开自己的标签页）')
  await waitForCdp(cdpPort)
  const bootstrap = await ws.browserSession(cdpPort, 8000)
  try {
    const created = await bootstrap.call('Target.createTarget', { url: recipe.startUrl, newWindow: false }, 15000)
    createdTarget = String((created && created.targetId) || '')
  } finally {
    bootstrap.close()
  }
} else {
  const state = await launch.open(profile.id).catch((error: any) => {
    console.log('=== 打开指纹窗口失败 === ' + (error && error.message ? error.message : error))
    console.log('（内核目录：' + String(process.env.AWBOTDSH_KERNEL_DIR || '未设置') + '）')
    process.exit(0)
  })
  cdpPort = Number(state && state.cdpPort)
  ownsWindow = true
  if (!cdpPort) throw new Error('内核未起来，没有 CDP 端口')
  console.log('launch => cdpPort', cdpPort)
  await waitForCdp(cdpPort)
}

let target = ''
for (let waited = 0; waited < 30000; waited += 500) {
  await sleep(500)
  const list = await ws.listPages(cdpPort)
  const pages = Array.isArray(list) ? list : []
  const page = (createdTarget ? pages.find((item: any) => String(item.id) === createdTarget) : undefined)
    || pages.find((item: any) => (recipe.hosts || []).some((h: string) => String(item.url || '').includes(h)))
  if (page) {
    target = String(page.id || page.targetId || '')
    break
  }
}
if (!target) throw new Error('没找到站点页面（可能被登录墙拦在别处）')
console.log('target:', target)

// 一个长连接会话同时承担命令与事件：取证期间不能像旧脚本那样每次调用重开连接。
const session = await ws.browserSession(cdpPort, 15000, target)
const requests = new Map<string, any>()
const sseFrames: any[] = []
const wsFrames: any[] = []
const wsSends: any[] = []
const responses: any[] = []

const unsubscribe = session.onEvent((message: any) => {
  if (message.sessionId !== session.sessionId) return
  const params = message.params || {}
  if (message.method === 'Network.requestWillBeSent') {
    const request = params.request || {}
    requests.set(params.requestId, {
      url: String(request.url || ''),
      method: String(request.method || ''),
      resourceType: String(params.type || ''),
      headerNames: Object.keys(request.headers || {}),
      secretHeaderNames: Object.keys(request.headers || {}).filter((name) => SECRET_HEADER.test(name)),
      body: bodyShape(request.postData || '', sentinel),
      wall: Date.now(),
    })
  } else if (message.method === 'Network.requestWillBeSentExtraInfo') {
    // 真实出网头（含 Cookie）只在这条事件里；`requestWillBeSent` 看不到它们。这里也只取头名。
    const entry = requests.get(params.requestId)
    const names = Object.keys(params.headers || {})
    if (entry) {
      entry.realHeaderNames = names
      entry.secretHeaderNames = [...new Set(entry.secretHeaderNames.concat(names.filter((name) => SECRET_HEADER.test(name))))]
    }
  } else if (message.method === 'Network.responseReceived') {
    const response = params.response || {}
    responses.push({
      ...safeUrl(response.url || ''),
      status: response.status,
      mimeType: String(response.mimeType || ''),
      headerNames: Object.keys(response.headers || {}),
    })
  } else if (message.method === 'Network.eventSourceMessageReceived') {
    if (sseFrames.length < 40) sseFrames.push({ name: String(params.eventName || ''), data: scrub(params.data) })
  } else if (message.method === 'Network.webSocketFrameReceived') {
    if (wsFrames.length < 20) wsFrames.push(scrub((params.response || {}).payload))
  } else if (message.method === 'Network.webSocketFrameSent') {
    // 走 WS 的站点（豆包、元宝一类）没有承载哨兵的 POST，只在这条帧里出现。
    const payload = String((params.request || {}).payload || '')
    if (payload.includes(sentinel)) wsSends.push(scrub(payload.slice(0, 4000)))
  }
})

async function evaluate(expression: string): Promise<any> {
  const result = await session.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, 25000)
  if (result && result.exceptionDetails) throw new Error(result.exceptionDetails.text || '页面执行异常')
  return result && result.result ? result.result.value : undefined
}

const evalStep = async (step: any) => evaluate(stepExpression(step)) as any

await session.call('Network.enable', {
  maxTotalBufferSize: 25 * 1024 * 1024,
  maxResourceBufferSize: 8 * 1024 * 1024,
  maxPostDataSize: 65536,
}, 10000)
await session.call('Page.enable', {}, 10000)

// 页面是否可输入：登录墙在这里就能看出来。
let inputCount = 0
for (let waited = 0; waited < 20000 && !inputCount; waited += 1000) {
  inputCount = Number((await evalStep({ op: 'count', selectors: recipe.input }).catch(() => ({ count: 0 }))).count) || 0
  if (!inputCount) await sleep(1000)
}

const CAPS = String.raw`(() => {
  const ta = document.querySelector('textarea,[contenteditable]');
  const text = String(document.body.innerText || '');
  const stop = Array.from(document.querySelectorAll('button,[role="button"],svg,i'))
    .filter((el) => /停止|终止|Stop|中断/.test(String(el.getAttribute('aria-label') || '') + ' ' + String(el.title || '') + ' ' + String(el.innerText || '').slice(0, 12)))
    .slice(0, 6)
    .map((el) => el.tagName + '.' + String(el.className || '').trim().replace(/\s+/g, '.').slice(0, 70));
  const limitHit = text.match(/最多\s*([0-9,]+)\s*字|上限\s*([0-9,]+)\s*字|(\d[\d,]*)\s*\/\s*\d[\d,]*\s*字/);
  return {
    href: location.href,
    title: document.title,
    maxLength: ta ? Number(ta.getAttribute('maxlength') || 0) : 0,
    limitText: limitHit ? String(limitHit[0]).slice(0, 40) : '',
    loginWall: /登录|Sign in|手机号|扫码/.test(text.slice(0, 1200)) && !document.querySelector('textarea,[contenteditable]'),
    stopCandidates: stop,
  };
})()`

const caps = await evaluate(CAPS).catch(() => ({ error: 'caps 读取失败' }))
console.log('页面能力:', JSON.stringify(caps))

if (!inputCount) {
  console.log('=== 没有输入框：登录墙或未就绪，本轮无法取证 ===')
  await finish({ verdict: 'blocked', reason: caps?.loginWall ? 'login-wall' : 'no-input', caps })
}

console.log('触发一轮：', question)
await evalStep({ op: 'fill', selectors: recipe.input, value: question })
await sleep(400)
await evalStep({ op: 'press', key: 'Enter' })
if (recipe.send && recipe.send.length) await evalStep({ op: 'click', selectors: recipe.send }).catch(() => undefined)
await sleep(waitMs)

const hits = [...requests.values()].filter((item: any) => item.method === 'POST'
  && item.body && item.body.containsSentinel === true)
const streamTransport = sseFrames.length ? 'sse' : wsFrames.length ? 'websocket' : 'unknown'
const matrix = {
  site: recipe.id,
  startUrl: recipe.startUrl,
  capturedAt: new Date().toISOString(),
  caps,
  conversationEndpoints: hits.map((item: any) => ({
    path: String(item.url).split('?')[0].replace(/^https?:\/\/[^/]+/, ''),
    method: item.method,
    headerNames: item.headerNames,
    realHeaderNames: item.realHeaderNames || [],
    secretHeaderNames: item.secretHeaderNames,
    body: item.body,
  })),
  otherPosts: [...requests.values()].filter((item: any) => item.method === 'POST' && !hits.includes(item))
    .slice(0, 12)
    .map((item: any) => ({ ...safeUrl(item.url), body: item.body })),
  responses: responses.slice(-25),
  webSocketSends: wsSends,
  stream: {
    transport: wsSends.length ? 'websocket' : streamTransport,
    sseEventNames: [...new Set(sseFrames.map((frame) => frame.name))].slice(0, 12),
    framesSample: sseFrames.slice(0, 6).concat(wsFrames.slice(0, 3)),
  },
  verdict: hits.length || wsSends.length
    ? (streamTransport === 'unknown' && !wsSends.length ? 'endpoint-only' : 'protocol-ready')
    : 'no-endpoint',
}

await finish(matrix)

async function finish(matrix: any): Promise<void> {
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
  const file = join(dir, matrix.site + '-' + Date.now() + '.json')
  writeFileSync(file, JSON.stringify(matrix, null, 2) + '\n', 'utf8')
  console.log('=== 证据表（脱敏）已写入 ===', file)
  console.log(JSON.stringify({ verdict: matrix.verdict, transport: matrix.stream?.transport, endpoints: (matrix.conversationEndpoints || []).length }, null, 2))
}
