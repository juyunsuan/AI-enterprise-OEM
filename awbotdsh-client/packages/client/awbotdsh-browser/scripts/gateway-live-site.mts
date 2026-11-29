/**
 * 任意站点的真机自检：不经界面，直接用网关服务跑一轮问答，验证"接入层能不能自己跑通"。
 *
 * 运行：AWBOTDSH_CDP_PORT=<指纹窗口调试端口> node --experimental-transform-types scripts/gateway-live-site.mts <站点id> [档案名]
 * 例：AWBOTDSH_CDP_PORT=61528 tsx scripts/gateway-live-site.mts wenxin baidu
 */
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
const require = createRequire(import.meta.url)

const config = require('../src/vendor/config.cjs')
const profiles = require('../src/vendor/profiles.cjs')
const { loadRecipes } = await import('../src/webchat/recipes.ts')
const { createGatewayService } = await import('../src/gateway/gateway-service.ts')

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
const attachPort = Number(process.env.AWBOTDSH_CDP_PORT || 0)

const service = createGatewayService({
  dataDir,
  recipes: [recipe],
  profileId: () => String(profile.id),
  // 装机客户端自己占着 35921，这里另起一个端口，避免互相抢监听。
  defaultPort: 35931,
  logger: message => console.log('[服务] ' + message),
  ...(attachPort === 0 ? {} : { cdpPort: () => attachPort }),
})
const record = await service.ensureStarted()
if (record === undefined) throw new Error('网关没能启动：见上面的服务日志')

const token = service.status().token
async function ask(text: string): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${String(service.status().port)}/v1/chat/completions`, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'web-' + siteId, messages: [{ role: 'user', content: text }], stream: false }),
  })
  const body = await res.json() as { error?: { message?: string }; choices?: { message?: { content?: string } }[] }
  if (body.error !== undefined) return 'HTTP ' + String(res.status) + ' 报错：' + String(body.error.message)
  const content = body.choices?.[0]?.message?.content
  return typeof content === 'string' && content !== '' ? content : 'HTTP ' + String(res.status) + ' 但没有正文'
}

console.log('站点 web-' + siteId, '| 端点', String(recipe.startUrl), '| 端口', String(service.status().port))
// 传 long 就模拟 harness 压缩后仍超上限的大报文，验证分段发送在真站上能不能被接住
const big = process.argv[4] === 'long'
  ? '上下文分段自检，请用一句话回答：钱塘江流经哪里。' + String.fromCharCode(10)
    + Array.from({ length: 700 }, (_u, i) => '第' + String(i) + '行：这是随任务带过来的工作区上下文占位内容，用于把载荷推到站点输入上限之上。').join(String.fromCharCode(10))
  : '用一句话说明钱塘江流经哪里。'
console.log('本轮载荷字数:', String(big.length))
const first = await ask(big)
console.log('第一轮回答:', first.slice(0, 160))
await service.stop()
