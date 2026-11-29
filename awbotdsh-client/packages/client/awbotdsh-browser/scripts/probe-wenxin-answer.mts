/**
 * 取证：文心这一轮的"正文"到底命中了哪个字段。
 *
 * 起因（实测 2026-11-24 20:07）：问"1+1 等于几"，网关回 200 且正文是
 * `感谢反馈，我将努力提供更好的回答！`——那是站点提交反馈后的 toast，不是回答。
 * 探测式解析器只看"哪段文本像正文且在变长"，字段名带 msg 的提示语完全符合条件。
 * 没有这一份现场，改 ANSWER_HINTS 就等于猜。
 *
 * 运行：AWBOTDSH_KERNEL_DIR=<内核目录> node --experimental-transform-types scripts/probe-wenxin-answer.mts [问题]
 * 窗口已被别的进程持有时加 AWBOTDSH_CDP_PORT=<调试端口> 走附加模式（`/json/version` 能通即端口有效）。
 * 前置：客户端正在运行（指纹窗口由窗口服务持有，脚本只是复用它并另开一个标签页）。
 */
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
const require = createRequire(import.meta.url)

const config = require('../src/vendor/config.cjs')
const profiles = require('../src/vendor/profiles.cjs')
const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
const dataDir = join(dshHome, 'awbotdsh-browser')
config.configure({ dataDir, kernelDir: String(process.env.AWBOTDSH_KERNEL_DIR || ''), extensionsDir: '' })

const { loadRecipes } = await import('../src/webchat/recipes.ts')
const { wenXinSite } = await import('../src/gateway/sites.ts')
const { createWenxinParser } = await import('../src/gateway/extract/wenxin.ts')
const { createCdpPageFactory } = await import('../src/gateway/cdp-page.ts')
const { createWebRunner } = await import('../src/gateway/web-runner.ts')

const recipe = (loadRecipes(join(dataDir, 'webchat-recipes.json')) as any[]).find(item => item.id === 'wenxin')
const profile = (profiles.list() as any[])[0]
if (!recipe || !profile) throw new Error('缺少文心配方或指纹档案')

const site = wenXinSite(recipe)
let inner: { stats: () => unknown } | undefined
// sites.ts 把解析器包成 {parse,finish} 后 stats 就摸不到了，这里自己包一层留下原对象。
const mapEvents = (events: readonly { kind: string; delta?: string }[]) => events
  .filter(event => event.kind === 'text' || event.kind === 'reset' || event.kind === 'done')
  .map(event => (event.kind === 'text' ? { kind: 'text' as const, delta: event.delta ?? '' } : event.kind === 'reset' ? { kind: 'reset' as const } : { kind: 'done' as const }))
const instrumented = {
  ...site,
  createParser: (sent?: string) => {
    const parser = createWenxinParser(sent)
    inner = parser
    return {
      parse: (frame: any) => mapEvents(parser.push(frame)),
      finish: () => mapEvents(parser.finish()),
    }
  },
}

const factory = createCdpPageFactory({
  profileId: () => String(profile.id),
  startUrlFor: () => recipe.startUrl,
  // 窗口已被客户端/上一次自检持有时必须走附加模式，否则内核移交后就"窗口不存在"。
  ...(Number(process.env.AWBOTDSH_CDP_PORT || 0) === 0
    ? {}
    : { cdpPort: Number(process.env.AWBOTDSH_CDP_PORT) }),
})

const question = String(process.argv[2] || '用一句话回答：1+1 等于几？')
const runner = createWebRunner([instrumented], factory, {
  pollMs: 250,
  previewChars: 300,
  observe: (o: any) => console.log('[drain]', JSON.stringify({
    chars: o.chars,
    done: o.done,
    seen: o.seen,
    error: o.error,
    preview: String(o.preview ?? '').slice(0, 260).replace(/\s+/gu, ' '),
  })),
})

const out: string[] = []
for await (const delta of runner.stream({
  model: site.model,
  pending: [{ role: 'user', content: question }],
  full: [{ role: 'user', content: question }],
  conversationId: 'probe-wenxin',
  tools: [],
  toolProtocol: '',
  expectedSiteSession: '',
  reportSiteSession: () => undefined,
  signal: new AbortController().signal,
} as any)) out.push(delta)

console.log('[交回的正文]', out.join('').slice(0, 300))
console.log('[解析器统计]', JSON.stringify(inner?.stats?.() ?? null))
