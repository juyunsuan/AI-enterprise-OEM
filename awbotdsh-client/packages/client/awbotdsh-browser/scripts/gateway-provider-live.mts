/**
 * 真机验证「模型服务里自动出现的那条路」：不经过手工渠道，直接用 GatewayLlmAdapter 走一轮。
 *
 * 运行：AWBOTDSH_CDP_PORT=<已登录指纹窗口的调试端口> node --experimental-transform-types scripts/gateway-provider-live.mts [档案名]
 * 只看三件事：流式块能不能被装配成完整回答；带工具时是否产出 tool-call 块；失败说明是否可行动。
 */
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
const require = createRequire(import.meta.url)

const config = require('../src/vendor/config.cjs')
const profiles = require('../src/vendor/profiles.cjs')
const { loadRecipes } = await import('../src/webchat/recipes.ts')
const { createGatewayService } = await import('../src/gateway/gateway-service.ts')
const { GatewayLlmAdapter, GATEWAY_PROVIDER } = await import('../src/gateway/provider.ts')

const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
const dataDir = join(dshHome, 'awbotdsh-browser')
config.configure({ dataDir, kernelDir: String(process.env.AWBOTDSH_KERNEL_DIR || ''), extensionsDir: '' })

const profileName = process.argv[2] || ''
const profile = (profiles.list() as { name: string; id: string }[]).find(item => item.name === profileName)
  || (profiles.list() as { name: string; id: string }[])[0]
if (profile === undefined) throw new Error('本机没有指纹档案')

const recipe = loadRecipes(join(dataDir, 'webchat-recipes.json')).find(item => item.id === 'deepseek')
if (recipe === undefined) throw new Error('没有 deepseek 配方')
const attachPort = Number(process.env.AWBOTDSH_CDP_PORT || 0)

const service = createGatewayService({
  dataDir,
  recipes: [recipe],
  profileId: () => String(profile.id),
  logger: message => console.log('[服务] ' + message),
  ...(attachPort === 0 ? {} : { cdpPort: () => attachPort }),
})
const record = await service.ensureStarted()
if (record === undefined) throw new Error('网关没能启动：本机没有取证通过的站点，或端口全被占')

const adapter = new GatewayLlmAdapter({ status: () => service.status(), ensureStarted: service.ensureStarted })
console.log('提供方:', GATEWAY_PROVIDER, '| 模型:', JSON.stringify((await adapter.listModels(GATEWAY_PROVIDER)).map(item => item.id)))
console.log('预算:', JSON.stringify(await adapter.resolveModel(GATEWAY_PROVIDER, 'web-deepseek')))

async function show(label: string, options: Record<string, unknown>): Promise<void> {
  const types: string[] = []
  let text = ''
  const calls: { name: string; arguments: string }[] = []
  let finish = ''
  try {
    for await (const chunk of adapter.stream(options as never)) {
      const entry = chunk as { type: string; text?: string; block?: { type: string; name?: string; arguments?: string }; reason?: { kind: string } }
      types.push(entry.type)
      if (entry.type === 'text-delta') text += entry.text ?? ''
      if (entry.block?.type === 'tool-call') calls.push({ name: entry.block.name ?? '', arguments: entry.block.arguments ?? '' })
      if (entry.type === 'finish') finish = entry.reason?.kind ?? ''
    }
  } catch (error: unknown) {
    console.log(label + ' 失败：' + (error instanceof Error ? error.message : String(error)))
    return
  }
  console.log(label + ' 块序:', types.join(' → '))
  console.log(label + ' 正文:', text.slice(0, 60).replace(/\n/g, ' '), '| 收尾:', finish)
  if (calls.length > 0) console.log(label + ' 工具:', JSON.stringify(calls))
}

await show('纯问答', {
  model: 'web-deepseek',
  messages: [{ role: 'user', content: [{ type: 'text', text: '用一句话说明钱塘江流经哪里。' }] }],
})

await show('带工具', {
  model: 'web-deepseek',
  messages: [{ role: 'user', content: [{ type: 'text', text: '给我造一个两字的中文词，用工具 report_word 交回来，不要写解释。' }] }],
  tools: [{
    name: 'report_word',
    description: '提交一个两字中文词',
    parameters: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'] },
  }],
})

await service.stop()
