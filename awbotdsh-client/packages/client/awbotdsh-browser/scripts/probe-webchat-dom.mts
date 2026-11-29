/**
 * 真机 DOM 校准：在内置指纹窗口里向文心问一句，dump「答案节点 / 搜索来源块 / 追问推荐区」
 * 的结构（class 名、层级、文本），用来把 recipes.reply 与 step.ts 的噪声剔除对准真实页面。
 *
 * 运行：AWBOTDSH_KERNEL_DIR=<内核目录> node --experimental-transform-types scripts/probe-webchat-dom.mts [站点] [档案名] [问题]
 * 只读：不读 Cookie、不读登录数据；只填一句问题并抓页面文本结构。
 */
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
const require = createRequire(import.meta.url)

const config = require('../src/vendor/config.cjs')
const profiles = require('../src/vendor/profiles.cjs')
const launch = require('../src/vendor/launch.cjs')
const ws = require('../src/vendor/ws-client.cjs')
const { loadRecipes } = await import('../src/webchat/recipes.ts')
const { stepExpression } = await import('../src/webchat/step.ts')

const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
const dataDir = join(dshHome, 'awbotdsh-browser')
config.configure({ dataDir, kernelDir: String(process.env.AWBOTDSH_KERNEL_DIR || ''), extensionsDir: '' })
const recipes = loadRecipes(join(dataDir, 'webchat-recipes.json'))
const site = process.argv[2] || 'wenxin'
const profileName = process.argv[3] || 'baidu'
const question = process.argv[4] || '匿名配对是什么意思'
const recipe = recipes.find((item: any) => item.id === site)
if (!recipe) throw new Error('没有这个站点：' + site)
const profile = (profiles.list() as any[]).find((item: any) => String(item.name) === profileName) || (profiles.list() as any[])[0]
if (!profile) throw new Error('本机没有指纹档案')
console.log('profile:', profile.id, profile.name, '| dataDir:', dataDir)

const DUMP = String.raw`(() => {
  const sig = (el) => el ? (el.tagName + '.' + String(el.className || '').trim().replace(/\s+/g, '.')) : '';
  const chain = (el, depth) => {
    const out = [];
    let cur = el;
    for (let i = 0; i < depth && cur && cur !== document.body; i += 1) { out.push(sig(cur)); cur = cur.parentElement; }
    return out;
  };
  const text = (el) => String(el && el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const all = Array.from(document.querySelectorAll('body *'));
  const searchBlocks = all.filter((el) => /共参考\s*\d+\s*篇资料|搜索\s*\d+\s*个关键词/.test(String(el.innerText || '')) && el.children.length < 12).slice(0, 6);
  const answers = [${JSON.stringify(recipe.reply)}].flatMap((sel) => {
    try { return Array.from(document.querySelectorAll(sel)); } catch (_) { return []; }
  });
  const longest = answers.slice().sort((a, b) => String(b.innerText || '').length - String(a.innerText || '').length)[0];
  const lastQa = document.querySelector('.chat-qa-container.last');
  const lastAnswer = lastQa ? lastQa.querySelector('div[class*="answer-container"]') : null;
  const leaves = lastAnswer ? Array.from(lastAnswer.querySelectorAll('*')).filter((el) => el.children.length === 0) : [];
  const trailing = [];
  if (longest) {
    let cur = longest;
    for (let up = 0; up < 4 && cur && cur.parentElement; up += 1) {
      const next = cur.nextElementSibling;
      if (next) trailing.push({ level: up, sig: sig(next), text: text(next) });
      cur = cur.parentElement;
    }
  }
  return {
    url: location.href,
    title: document.title,
    replyHits: [${JSON.stringify(recipe.reply)}].map((sel) => { try { return sel + ' => ' + document.querySelectorAll(sel).length; } catch (_) { return sel + ' => err'; } }),
    answerCount: answers.length,
    longest: longest ? { sig: sig(longest), len: String(longest.innerText || '').length, chain: chain(longest, 5), text: text(longest) } : null,
    lastAnswer: lastAnswer ? {
      sig: sig(lastAnswer),
      len: String(lastAnswer.innerText || '').length,
      tail: String(lastAnswer.innerText || '').slice(-200).replace(/\s+/g, ' '),
      leaves: leaves.slice(-40).map((el) => ({ sig: sig(el), text: text(el) })),
      searchLeaves: leaves.filter((el) => /搜索\s*\d*\s*个?关键词|共参考|搜索关键词|搜索全球|使用工具|^\s*\d+\.\s*$/.test(String(el.innerText || '').trim())).slice(0, 40).map((el) => ({ sig: sig(el), text: text(el) })),
      html: String(lastAnswer.outerHTML || '').slice(0, 6000)
    } : null,
    searchBlocks: searchBlocks.map((el) => ({ sig: sig(el), len: String(el.innerText || '').length, chain: chain(el, 4), text: text(el) })),
    trailing,
    followUps: all.filter((el) => /^(能否|要不要|如何|怎么|为什么|具体)/.test(String(el.innerText || '').trim()) && el.children.length === 0 && String(el.innerText || '').length < 80).slice(0, 12).map((el) => ({ sig: sig(el), text: text(el), chain: chain(el, 3) }))
  };
})()`

async function call(port: number, targetId: string, method: string, params: any): Promise<any> {
  const session = await ws.browserSession(port, 10000, targetId)
  try {
    return await session.call(method, params, 25000)
  } finally {
    session.close()
  }
}

let state: any
const attachPort = Number(process.env.AWBOTDSH_CDP_PORT || 0)
let cdpPort = attachPort
let ownsWindow = false
let createdTarget = ''
if (attachPort) {
  console.log('attach =>', attachPort, '（复用已在运行的指纹窗口，只开新标签页）')
} else {
  try {
    state = await launch.open(profile.id)
  } catch (error: any) {
    console.log('=== 打开指纹窗口失败 === ' + (error && error.message ? error.message : error))
    console.log('（内核目录：' + String(process.env.AWBOTDSH_KERNEL_DIR || '未设置') + '）')
    process.exit(0)
  }
  console.log('launch =>', JSON.stringify({ cdpPort: state && state.cdpPort }))
  if (!state || !state.cdpPort) throw new Error('启动失败')
  cdpPort = Number(state.cdpPort)
  ownsWindow = true
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

if (attachPort) {
  // 用户正开着的窗口归客户端所有：只建一个自己的标签页，不导航、不关闭原页面。
  const session = await ws.browserSession(cdpPort, 8000)
  try {
    const created = await session.call('Target.createTarget', { url: recipe.startUrl, newWindow: false }, 15000)
    createdTarget = String((created && created.targetId) || '')
  } finally {
    session.close()
  }
  console.log('createdTarget:', createdTarget)
} else {
  await launch.navigateAgent(profile.id, recipe.startUrl)
}

let target = ''
for (let waited = 0; waited < 25000; waited += 500) {
  await sleep(500)
  const list = await ws.listPages(cdpPort)
  const pages = Array.isArray(list) ? list : []
  const page = (createdTarget ? pages.find((item: any) => String(item.id) === createdTarget) : undefined)
    || pages.find((item: any) => (recipe.hosts || []).some((h: string) => String(item.url || '').includes(h)))
    || pages.find((item: any) => /^https?:/i.test(String(item.url || '')))
  if (page) { target = String(page.id || page.targetId || ''); break }
}
if (!target) throw new Error('没有可用页面')
console.log('target:', target)
const pagesNow = await ws.listPages(cdpPort).catch(() => [])
console.log('windows:')
for (const page of Array.isArray(pagesNow) ? pagesNow : []) console.log('  -', page.id === target ? '*' : ' ', String(page.url || '').slice(0, 120))

const dumpInputs = String.raw`(() => Array.from(document.querySelectorAll('input,textarea,[contenteditable]')).slice(0, 20).map((el) => el.tagName + '.' + String(el.className || '').slice(0, 60) + ' placeholder=' + String(el.getAttribute('placeholder') || '').slice(0, 30)))()`

const evalStep = async (step: any) => {
  const result = await call(cdpPort, target, 'Runtime.evaluate', { expression: stepExpression(step), awaitPromise: true, returnByValue: true })
  if (result && result.exceptionDetails) throw new Error(result.exceptionDetails.text || '页面执行异常')
  return (result && result.result ? result.result.value : {}) as any
}

async function cleanup(): Promise<void> {
  if (process.env.PROBE_KEEP === '1') { console.log('kept target:', createdTarget); return }
  if (attachPort && createdTarget) {
    const session = await ws.browserSession(cdpPort, 5000).catch(() => null)
    if (session) {
      await session.call('Target.closeTarget', { targetId: createdTarget }, 5000).catch(() => undefined)
      session.close()
    }
    return
  }
  if (ownsWindow) await launch.close(profile.id).catch(() => undefined)
}

let inputCount = 0
for (let waited = 0; waited < 20000 && !inputCount; waited += 1000) {
  const probeCount = await evalStep({ op: 'count', selectors: recipe.input }).catch(() => ({ count: 0 }))
  inputCount = Number(probeCount.count) || 0
  if (!inputCount) await sleep(1000)
}
console.log('input count:', inputCount)
if (!inputCount) {
  const inputs = await call(cdpPort, target, 'Runtime.evaluate', { expression: dumpInputs, returnByValue: true })
  console.log('=== 输入元素普查 ===')
  console.log(JSON.stringify(inputs?.result?.value, null, 2))
  const dump = await call(cdpPort, target, 'Runtime.evaluate', { expression: DUMP, returnByValue: true })
  console.log('=== 没有输入框（可能登录墙）===')
  console.log(JSON.stringify(dump?.result?.value, null, 2).slice(0, 2000))
  await cleanup()
  process.exit(0)
}

await evalStep({ op: 'fill', selectors: recipe.input, value: question })
await sleep(400)
await evalStep({ op: 'press', key: 'Enter' })
if (recipe.send && recipe.send.length) await evalStep({ op: 'click', selectors: recipe.send }).catch(() => undefined)

let lastLen = -1
let stableAt = 0
for (let waited = 0; waited < 180000; waited += 2000) {
  await sleep(2000)
  const probe = await evalStep({ op: 'read', selectors: recipe.reply, mode: 'longest' })
  const len = String((probe && probe.value) || '').length
  if (len && len === lastLen) {
    if (!stableAt) stableAt = Date.now()
    if (Date.now() - stableAt > 6000) break
  } else {
    lastLen = len
    stableAt = 0
  }
}

const dump = await call(cdpPort, target, 'Runtime.evaluate', { expression: DUMP, returnByValue: true })
console.log('=== DOM ===')
console.log(JSON.stringify(dump?.result?.value, null, 2).slice(0, process.env.PROBE_KEEP === '1' ? 200000 : 8000))
const asProduction = await evalStep({ op: 'read', selectors: recipe.reply, mode: 'longest' })
console.log('=== 生产口径抓回（前 600 字）===')
console.log(String((asProduction && asProduction.value) || '').slice(0, 600))
await cleanup()
process.exit(0)