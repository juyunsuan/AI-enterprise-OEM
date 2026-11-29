/**
 * 帧结构取证：把站点应答里出现过的 JSON 字段路径与长度打出来，值一律不打。
 *
 * 用途：文心这类站没有先验的"正文字段路径"，探测式解析器选错了字段时，
 * 光看"没有产出正文"定位不到原因。这里给出骨架，据此收紧规则。
 * 运行：AWBOTDSH_CDP_PORT=<端口> node --experimental-transform-types scripts/probe-site-frames.mts <站点id> [档案名]
 */
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createSseSplitter, frameJson } from '../src/gateway/frames.ts'
import { relayDrainExpression, relayInjectionScript } from '../src/gateway/relay.ts'
import { stepExpression } from '../src/webchat/step.ts'
const require = createRequire(import.meta.url)

const config = require('../src/vendor/config.cjs')
const profiles = require('../src/vendor/profiles.cjs')
const { loadRecipes } = await import('../src/webchat/recipes.ts')
const { createCdpPageFactory } = await import('../src/gateway/cdp-page.ts')

const siteId = process.argv[2] || 'wenxin'
const profileName = process.argv[3] || ''
const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
const dataDir = join(dshHome, 'awbotdsh-browser')
config.configure({ dataDir, kernelDir: String(process.env.AWBOTDSH_KERNEL_DIR || ''), extensionsDir: '' })

const profile = (profiles.list() as { name: string; id: string }[]).find(item => item.name === profileName)
  || (profiles.list() as { name: string; id: string }[])[0]
if (profile === undefined) throw new Error('本机没有指纹档案')
const recipe = loadRecipes(join(dataDir, 'webchat-recipes.json')).find(item => item.id === siteId)
if (recipe === undefined) throw new Error('没有这个站点的配方：' + siteId)
const attach = Number(process.env.AWBOTDSH_CDP_PORT || 0)

const factory = createCdpPageFactory({
  profileId: () => String(profile.id),
  startUrlFor: () => String(recipe.startUrl),
  ...(attach === 0 ? {} : { cdpPort: attach }),
})
const page = await factory.open({ id: 'web-' + siteId, name: siteId, contextWindow: 262144 })

const matchers = siteId === 'wenxin'
  ? ['/aichat/api/conversation', '/conversation', '/aigc/', '/api/chat', '/chat/completions']
  : recipe.hosts.slice(0, 1)
await page.evaluate(relayInjectionScript(matchers))
await page.evaluate(stepExpression({ op: 'fill', selectors: recipe.input, value: '用一句话说钱塘江流经哪里。' }))
await page.evaluate(stepExpression({ op: 'press', key: 'Enter' })).catch(() => undefined)
await page.evaluate(stepExpression({ op: 'click', selectors: recipe.send })).catch(() => undefined)

const paths = new Map<string, number>()
function record(value: unknown, path: string, depth: number): void {
  if (depth > 5) return
  if (typeof value === 'string') {
    const key = path + ':str' + String(value.length)
    paths.set(key, (paths.get(key) ?? 0) + 1)
    return
  }
  if (value === null || typeof value !== 'object') return
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    record(child, path === '' ? key : path + '.' + key, depth + 1)
  }
}

const splitter = createSseSplitter()
const started = Date.now()
while (Date.now() - started < 90_000) {
  await new Promise((resolve) => { setTimeout(resolve, 400) })
  const raw = await page.evaluate(relayDrainExpression()).catch(() => null)
  if (raw === null || typeof raw !== 'object') continue
  const drain = raw as { text?: string; done?: boolean; seen?: string[] }
  for (const frame of splitter.push(String(drain.text ?? ''))) {
    const { json } = frameJson(frame)
    if (json !== null && typeof json === 'object') record(json, '', 0)
  }
  if (drain.done === true || (drain.seen?.length ?? 0) > 0) break
}

console.log('命中端点:', JSON.stringify((await page.evaluate(relayDrainExpression()) as { seen?: string[] }).seen ?? []))
console.log('字段骨架（路径:字符串长度，值不外泄）：')
for (const [path, times] of [...paths.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 40)) {
  console.log('  ', path, times > 1 ? '×' + String(times) : '')
}
if (typeof page.release === 'function') await page.release()
