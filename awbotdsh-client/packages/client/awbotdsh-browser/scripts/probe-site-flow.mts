/**
 * 一次跑完的站点取证：等输入框渲染 → 填入文本 → 枚举可点击控件 → 提交 → 轮询出站请求 → 打字段骨架。
 *
 * 只输出结构信息（标签、类名、aria、禁用态、字段路径与字符串长度），不外泄页面正文与任何凭据。
 * 运行：AWBOTDSH_CDP_PORT=<端口> node --experimental-transform-types scripts/probe-site-flow.mts <站点id> [档案名]
 */
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createSseSplitter, frameJson } from '../src/gateway/frames.ts'
import { readRelayDrain, relayDrainExpression, relayInjectionScript } from '../src/gateway/relay.ts'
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
  pageTimeoutMs: 120_000,
  ...(attach === 0 ? {} : { cdpPort: attach }),
})
const page = await factory.open({ id: 'web-' + siteId, name: siteId, contextWindow: 262144 })

const present = (selectors: readonly string[]): string => {
  return '(() => (' + selectors.map(selector => '!!document.querySelector(' + JSON.stringify(selector) + ')').join(' || ') + '))()'
}
const waitInput = async (ms: number): Promise<boolean> => {
  const until = Date.now() + ms
  while (Date.now() < until) {
    const ready = await page.evaluate(present(recipe.input)).catch(() => false)
    if (ready === true) return true
    await new Promise((resolve) => { setTimeout(resolve, 500) })
  }
  return false
}

const controls = [
  '(() => {',
  '  const pick = (el) => ({',
  '    tag: el.tagName.toLowerCase(),',
  "    id: el.id || '',",
  "    cls: String(el.className && el.className.baseVal !== undefined ? el.className.baseVal : (el.className || '')).slice(0, 90),",
  "    aria: (el.getAttribute && el.getAttribute('aria-label')) || '',",
  "    title: (el.getAttribute && el.getAttribute('title')) || '',",
  "    text: (el.textContent || '').trim().slice(0, 12),",
  "    disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true',",
  "    sel: el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (String(el.className && el.className.baseVal === undefined ? el.className || '' : '').split(' ').filter(Boolean).slice(0,1).map(c => '.' + c).join('')),",
  '  })',
  "  const list = [...document.querySelectorAll('button, [role=button], [class*=send], [class*=submit], [class*=generate], svg')]",
  '    .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 8 && r.height > 8 })',
  '    .slice(0, 24)',
  '  return JSON.stringify({ url: location.href.slice(0, 80), count: list.length, items: list.map(pick) })',
  '})()',
].join(String.fromCharCode(10))

const dump = (label: string, raw: string): void => {
  try {
    const parsed = JSON.parse(raw) as { url: string; count: number; items: { sel: string; aria: string; disabled: boolean; text: string }[] }
    console.log(label, '|', parsed.url, '| 控件数', String(parsed.count))
    for (const item of parsed.items.slice(0, 14)) {
      console.log('   ', item.sel, '| aria=' + item.aria, '| text=' + item.text, item.disabled ? '| 禁用' : '')
    }
  } catch {
    console.log(label, '原始返回:', String(raw).slice(0, 200))
  }
}

const paths = new Map<string, number>()
function record(value: unknown, path: string, depth: number): void {
  if (depth > 9) return
  if (typeof value === 'string') {
    const key = (path === '' ? '(root)' : path) + ':len' + String(value.length)
    paths.set(key, (paths.get(key) ?? 0) + 1)
    return
  }
  if (value === null || typeof value !== 'object') return
  if (Array.isArray(value)) {
    value.forEach((item, index) => record(item, path + '[]', depth + 1))
    return
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) record(child, path === '' ? key : path + '.' + key, depth + 1)
}

const splitter = createSseSplitter()
const consume = (raw: unknown): { seen: string[]; done: boolean } => {
  // 页面返回的是 chunks 数组，必须走 readRelayDrain 归一，直接读 .text 会拿到空串。
  const drain = readRelayDrain(raw)
  if (drain === null) return { seen: [], done: false }
  for (const frame of splitter.push(drain.text)) {
    const { json } = frameJson(frame)
    if (json !== null && typeof json === 'object') record(json, '', 0)
  }
  return { seen: drain.seen, done: drain.done }
}


console.log('等输入框渲染…', await waitInput(60_000) ? '已出现' : '没出现')
dump('填入前', String(await page.evaluate(controls)))
await page.evaluate(relayInjectionScript(['/aichat/api/conversation', '/aichat/api/messages/list', '/aichat/api/impush', '/messages/list', '/impush']))
const fillText = process.env.PROBE_FILL === 'long'
  ? '用一句话说钱塘江流经哪里。' + String.fromCharCode(10)
    + Array.from({ length: 220 }, (_u, i) => '第' + String(i) + '行占位上下文，用来把长度撑到约两千七百字。').join(String.fromCharCode(10))
  : '用一句话说钱塘江流经哪里。'
console.log('填入长度:', String(fillText.length))
await page.evaluate(stepExpression({ op: 'fill', selectors: recipe.input, value: fillText }))
await new Promise((resolve) => { setTimeout(resolve, 1200) })
dump('填入后', String(await page.evaluate(controls)))
await page.evaluate(stepExpression({ op: 'press', key: 'Enter' })).catch(() => undefined)
await new Promise((resolve) => { setTimeout(resolve, 1500) })
consume(await page.evaluate(relayDrainExpression()).catch(() => null))
await page.evaluate(stepExpression({ op: 'click', selectors: recipe.send })).catch(() => undefined)
await new Promise((resolve) => { setTimeout(resolve, 1500) })
consume(await page.evaluate(relayDrainExpression()).catch(() => null))

const seenAll = new Set<string>()
let doneSeen = false
const started = Date.now()
while (Date.now() - started < 150_000) {
  const result = consume(await page.evaluate(relayDrainExpression()).catch(() => null))
  for (const item of result.seen) seenAll.add(item)
  if (result.done) doneSeen = true
  // 不早退：搜索摘要(abstract)也是长文本，提前收工就永远看不到后面的回答帧。
  if (doneSeen && Date.now() - started > 45_000) break
  await new Promise((resolve) => { setTimeout(resolve, 400) })
}
const pathsOnly = [...seenAll].map(item => item.replace(/^\S+?\s/, '').replace(/[?#].*$/, '')).slice(0, 20)
console.log('命中端点(去参数):', JSON.stringify([...new Set(pathsOnly)], null, 0))
console.log('最长字符串字段（答案候选，按长度排序）:')
const scored = [...paths.entries()].map(([key, times]) => {
  const at = key.lastIndexOf(':len')
  return { path: key.slice(0, at), length: Number(key.slice(at + 4)), times }
})
scored.sort((left, right) => right.length - left.length || right.times - left.times)
const prose = scored.filter(entry => /text|answer|showmsg|content|markdown|message/i.test(entry.path)
  && !/abstract|reference|shareId|msgId|pkgId|sessionId|qid|lid|component|dataType|showType|type$/i.test(entry.path))
for (const item of prose.slice(0, 14)) {
  console.log('   [正文候选]', item.path, 'len=' + String(item.length), 'x' + String(item.times))
}
for (const item of scored.slice(0, 14)) {
  console.log('   ', item.path, 'len=' + String(item.length), 'x' + String(item.times))
}
console.log('状态类字段：')
for (const item of scored.filter(entry => /state|status|finish|isLast/i.test(entry.path)).slice(0, 8)) {
  console.log('   ', item.path, 'len=' + String(item.length), 'x' + String(item.times))
}
if (paths.size === 0) console.log('   （没抓到任何帧内容）')

// 页面回读：网络上没正文时，看 DOM 里到底有没有答案（区分"我解析漏了"与"站点没答")
const replyExpr = '(() => { const sels = ' + JSON.stringify(recipe.reply ?? []) + ';'
  + ' for (const sel of sels) { const el = document.querySelector(sel);'
  + ' if (el && (el.innerText || "").trim().length > 4) { const t = el.innerText.trim();'
  + ' return JSON.stringify({ sel, length: t.length, head: t.slice(0, 40) }); } }'
  + ' const body = (document.body.innerText || "");'
  + ' return JSON.stringify({ sel: "(none)", length: 0, head: body.slice(0, 60) }); })()'
const readBack = String(await page.evaluate(replyExpr).catch((error) => 'eval失败: ' + (error && error.message)))
try {
  const parsed = JSON.parse(readBack) as { sel: string; length: number; head: string }
  console.log('页面回读:', parsed.sel, '| 字数', String(parsed.length), '| 开头:', parsed.head.replace(/\s+/g, ' '))
} catch {
  console.log('页面回读原始:', readBack.slice(0, 160))
}

if (typeof page.release === 'function') await page.release()
