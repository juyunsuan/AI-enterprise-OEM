/**
 * 真机验证：走生产路径（WebChatAdapter → profiles → BuiltinCarrier → STEP_RUNNER → ask）
 * 在已登录的指纹窗口里问一次，打印实际送进网页输入框的文字与实际抓回的正文。
 *
 * 运行：node --experimental-transform-types scripts/probe-webchat-real-ask.mts [站点] [问题]
 * 需要：本机已有登录好的 AWBotDSH 指纹窗口 profile。
 */
import { createRequire } from 'node:module'
import { join } from 'node:path'
const require = createRequire(import.meta.url)

const kernels = require('../src/vendor/kernels.cjs')
const config = require('../src/vendor/config.cjs')
const profiles = require('../src/vendor/profiles.cjs')
const ws = require('../src/vendor/ws-client.cjs')

const { createBridgeServer } = await import('./../src/webchat/bridge-server.ts')
const { BuiltinCarrier, BridgeCarrier } = await import('./../src/webchat/carriers.ts')
const { createAsker } = await import('./../src/webchat/ask.ts')
const { loadRecipes } = await import('./../src/webchat/recipes.ts')
const { WebChatAdapter } = await import('./../src/webchat/adapter.ts')

const dataDir = process.env.DSH_HOME ? join(process.env.DSH_HOME, 'awbotdsh-browser') : join(process.env.HOME || '', '.awbotdsh')
console.log('dataDir:', dataDir)
config.configure({ dataDir, kernelDir: String(process.env.AWBOTDSH_KERNEL_DIR || ''), extensionsDir: '' })

const recipes = loadRecipes(join(dataDir, 'webchat-recipes.json'))
const site = process.argv[2] || 'wenxin'
const question = process.argv[3] || '你是什么大模型'
const recipe = recipes.find((item: any) => item.id === site)
if (!recipe) throw new Error('没有这个站点：' + site)

const launch = {
  isRunning: (port: number) => Boolean(port),
  async open(options: any) {
    const r = await kernels.launchBrowserWindow(options)
    console.log('launch =>', JSON.stringify({ ok: r.ok, cdpPort: r.cdpPort, profileId: r.profileId, error: r.error }))
    if (!r.ok) throw new Error('启动失败：' + r.error)
    return r
  },
  async pages(port: number) {
    const r = await ws.browserSession(port, 5000)
    return { ok: true, items: (r.targets || []).filter((t: any) => t.type === 'page' && String(t.url).startsWith('http')).map((t: any) => ({ targetId: t.id, url: t.url, title: t.title })) }
  },
}

// 复用已运行的指纹窗口（客户端正开着它时不必再启一个，另开标签页即可）。
const attachPort = Number(process.env.AWBOTDSH_CDP_PORT || 0)
const attached = attachPort
  ? {
      isRunning: () => true,
      async open() { return { ok: true, cdpPort: attachPort, profileId: 'attach' } },
      async pages(port: number) {
        const list = await ws.listPages(port)
        return { ok: true, items: (Array.isArray(list) ? list : []).filter((t: any) => String(t.url).startsWith('http')).map((t: any) => ({ targetId: t.id, url: t.url, title: t.title })) }
      },
      async navigateAgent() { throw new Error('attach 模式不导航：请先把目标站点的标签页开着') },
    }
  : launch
if (attachPort) {
  const session = await ws.browserSession(attachPort, 8000)
  try {
    const created = await session.call('Target.createTarget', { url: (recipes.find((item: any) => item.id === site) || {}).startUrl || 'about:blank', newWindow: false }, 15000)
    console.log('attach tab =>', created && created.targetId)
  } finally {
    session.close()
  }
  await new Promise((r) => setTimeout(r, 3000))
}

const bridge = createBridgeServer({ dataDir, bundledExtensionsDir: '', logger: (m: string) => console.log('[bridge]', m) })
await bridge.start()

// 没有指定 Agent 档案时退回本机第一个指纹档案，避免为了验证去改用户设置。
const profileId = () => {
  const agent = profiles.agentProfile()
  return String(agent?.id || profiles.list()[0]?.id || '')
}
const builtin = new BuiltinCarrier({ launch: attached, wsClient: ws, profileId })
const asker = createAsker({
  builtin,
  local: new BridgeCarrier(bridge),
  bridgeInfo: () => bridge.info(),
  logger: (m: string) => console.log('[log]', m),
})

// 记录适配器真正交给网页的那段文字（含 harness 侧会并进来的时间旁白）。
let delivered = ''
const recordingAsker = {
  async ask(item: any, prompt: string, options: any) {
    delivered = prompt
    console.log('=== 送进网页输入框 ===')
    console.log(JSON.stringify(prompt))
    return asker.ask(item, prompt, options)
  },
} as any
const adapter = new WebChatAdapter(recipes as any, recordingAsker)

const TIME = 'Time sampled while preparing turn 1, step 1: 2026-11-23T08:06:32+08:00[Asia/Shanghai]\n'
  + 'Browser time zone for this request: Asia/Shanghai. Interpret otherwise-unqualified dates and times in this zone.\n'
  + 'Elapsed since the preceding model-visible message: 6h 10m 13s.'
const messages = [
  { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: question }] },
  { id: 'x1', role: 'user', source: { kind: 'time-context', form: 'snapshot', sections: [{ name: 'time-context', text: TIME }] }, content: [{ type: 'text', text: TIME }] },
] as any[]

console.log('available:', await builtin.available())
const t = Date.now()
const localOnly = process.argv[4] === 'local'
const model = (localOnly ? 'local-web-' : 'web-') + site
let text = ''
try {
  for await (const chunk of adapter.stream({ provider: 'web-chat', model, sessionId: 'probe', messages } as any)) {
    if ((chunk as any).type === 'text-delta') text += String((chunk as any).text || '')
  }
  console.log('=== 抓回的正文 ===')
  console.log(text)
  console.log('=== 检查 ===')
  console.log('送出的就是那句真人提问：', delivered === question)
  console.log('送出里没有时间旁白：', !delivered.includes('Time sampled'))
  console.log('抓回里没有「使用工具」状态行：', !/使用|调用\s*(工具|服务)/.test(text))
  console.log('抓回里没有联网搜索过程：', !/共参考\s*\d+\s*篇资料|搜索\s*\d*\s*个?关键词/.test(text))
  console.log('抓回里没有追问推荐：', !/如何设置时区|如何获取当前时间|有哪些常见的形式|能否给出/.test(text))
  console.log('=== 耗时 ===', Date.now() - t)
} catch (error: any) {
  console.log('=== 失败 === ' + error.message)
}
await bridge.stop()
process.exit(0)
