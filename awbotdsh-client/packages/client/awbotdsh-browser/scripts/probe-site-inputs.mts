/**
 * 站点输入区取证：把页面里"能输入的"和"像发送按钮的"元素结构打出来（只打标签、类名、
 * aria-label 与可编辑性，不打页面正文与任何凭据），用来校准配方里的选择器。
 *
 * 运行：AWBOTDSH_KERNEL_DIR=<内核目录> node --experimental-transform-types scripts/probe-site-inputs.mts <站点id> [档案名]
 */
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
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
const page = await factory.open({ id: 'web-' + siteId, name: recipe.name ?? siteId, contextWindow: 1 })

const survey = [
  '(() => {',
  '  const pick = (el) => ({',
  "    tag: el.tagName.toLowerCase(),",
  "    id: el.id || '',",
  "    cls: String(el.className || '').slice(0, 120),",
  "    aria: el.getAttribute && (el.getAttribute('aria-label') || ''),",
  "    role: el.getAttribute && (el.getAttribute('role') || ''),",
  "    editable: el.isContentEditable === true,",
  '  })',
  "  const inputs = [...document.querySelectorAll('textarea, [contenteditable], input[type=text]')].slice(0, 8).map(pick)",
  "  const buttons = [...document.querySelectorAll('button, [role=button]')]",
  "    .filter((b) => /发送|send|submit/i.test((b.getAttribute('aria-label') || '') + ' ' + (b.className || '') + ' ' + (b.textContent || '')))",
  '    .slice(0, 8).map(pick)',
  "  return JSON.stringify({ url: location.href.replace(/[?#].*$/, ''), inputs, buttons })",
  '})()',
].join(String.fromCharCode(10))

const result = String(await page.evaluate(survey))
console.log('页面结构（只含标签与类名）：')
try {
  const parsed = JSON.parse(result) as { url: string; inputs: unknown[]; buttons: unknown[] }
  console.log(' URL:', parsed.url)
  console.log(' 可输入元素:', parsed.inputs.length)
  for (const item of parsed.inputs) console.log('   ', JSON.stringify(item))
  console.log(' 疑似发送按钮:', parsed.buttons.length)
  for (const item of parsed.buttons) console.log('   ', JSON.stringify(item))
} catch {
  console.log(' 原始返回:', result.slice(0, 400))
}
if (typeof page.release === 'function') page.release()
