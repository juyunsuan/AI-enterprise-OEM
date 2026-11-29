/**
 * 真机验证：页内 fetch 中继能不能拿到**多个增量分块**。
 *
 * 运行：AWBOTDSH_CDP_PORT=<端口> node --experimental-transform-types scripts/probe-relay.mts [站点] [档案名]
 * 只记分块数量、到达时间、累计长度与"是否出现本轮哨兵"，正文最多打印前 90 字（是探针自己发的问题）。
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
if (!profile) throw new Error('本机没有指纹档案')

/** 每站的会话端点子串：来自取证表，不靠猜。 */
const matchers: Record<string, readonly string[]> = {
  deepseek: ['/api/v0/chat/completion'],
  wenxin: ['/aichat/api/conversation'],
}
const endpoints = matchers[site]
if (!endpoints) throw new Error('该站点还没有取证端点结论，请先跑 probe-web-protocol')

const sentinel = '中继' + randomBytes(3).toString('hex')
const question = '请只回复六个字：' + sentinel
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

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
if (!target) throw new Error('没有可用页面')

const session = await ws.browserSession(cdpPort, 15000, target)

async function evaluate(expression: string): Promise<any> {
  const result = await session.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, 20000)
  if (result && result.exceptionDetails) throw new Error(result.exceptionDetails.text || '页面执行异常')
  return result && result.result ? result.result.value : undefined
}

const evalStep = async (step: any) => evaluate(stepExpression(step)) as any

const installed = await evaluate(relayInjectionScript(endpoints))
console.log('中继注入:', installed)

const inputReady = await evalStep({ op: 'count', selectors: recipe.input }).catch(() => ({ count: 0 }))
if (!Number(inputReady.count)) {
  console.log('没有输入框：站点未就绪或登录墙')
  session.close()
  process.exit(0)
}

await evalStep({ op: 'fill', selectors: recipe.input, value: question })
await sleep(400)
await evalStep({ op: 'press', key: 'Enter' })
if (recipe.send && recipe.send.length) await evalStep({ op: 'click', selectors: recipe.send }).catch(() => undefined)

type Arrival = { at: number; pieces: number; total: number; done: boolean; error: string }
const arrivals: Arrival[] = []
const seen = new Set<string>()
let full = ''
const started = Date.now()
while (Date.now() - started < 60000) {
  const drain = readRelayDrain(await evaluate(relayDrainExpression()).catch(() => null))
  if (drain === null) {
    arrivals.push({ at: Date.now() - started, pieces: -1, total: full.length, done: false, error: 'bad-shape' })
    break
  }
  drain.seen.forEach((entry) => seen.add(entry))
  if (drain.text || drain.done || drain.error) {
    full += drain.text
    arrivals.push({ at: Date.now() - started, pieces: drain.text.length ? 1 : 0, total: full.length, done: drain.done, error: drain.error })
  }
  if (drain.done) break
  await sleep(200)
}

const grown = arrivals.filter((item) => item.pieces > 0).length
const verdict = arrivals.some((item) => item.error === 'relay-missing' || item.error === 'no-fetch')
  ? 'no-hook'
  : seen.size === 0
    ? 'endpoint-never-seen'
    : full.includes(sentinel) || full.length > 40
      ? grown >= 3 ? 'streamed' : 'single-shot'
      : 'silent'

console.log(JSON.stringify({
  site,
  verdict,
  命中哨兵: full.includes(sentinel),
  到达批次: grown,
  总长度: full.length,
  首末到达: [arrivals[0]?.at, arrivals[arrivals.length - 1]?.at],
  旁听到: [...seen].slice(0, 4),
  错误: arrivals.map((item) => item.error).filter(Boolean).slice(0, 3),
  正文起头: full.slice(0, 90),
}, null, 2))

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
