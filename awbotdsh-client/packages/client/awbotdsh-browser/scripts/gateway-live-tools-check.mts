/**
 * 真机验证：带工具的请求走完整网关链，看网页模型是否按伪协议回工具调用。
 *
 * 运行：AWBOTDSH_CDP_PORT=<端口> node --experimental-transform-types scripts/gateway-live-tools-check.mts [档案名]
 * 只用一个"必须调用工具才能满足"的请求，不读 Cookie、不外发任何凭据。
 */
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
const require = createRequire(import.meta.url)

const config = require('../src/vendor/config.cjs')
const profiles = require('../src/vendor/profiles.cjs')
const { loadRecipes } = await import('../src/webchat/recipes.ts')
const { createGatewayService } = await import('../src/gateway/gateway-service.ts')

const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
const dataDir = join(dshHome, 'awbotdsh-browser')
config.configure({ dataDir, kernelDir: String(process.env.AWBOTDSH_KERNEL_DIR || ''), extensionsDir: '' })

const profile = (profiles.list() as any[])[0]
const recipe = loadRecipes(join(dataDir, 'webchat-recipes.json')).find((item: any) => item.id === 'deepseek')
if (!profile || !recipe) throw new Error('缺少档案或配方')

const attachPort = Number(process.env.AWBOTDSH_CDP_PORT || 0)
const service = createGatewayService({
  dataDir,
  recipes: [recipe],
  profileId: () => String(profile.id),
  ...(attachPort === 0 ? {} : { cdpPort: () => attachPort }),
})
const record = await service.start()
if (record === undefined) throw new Error('网关服务没能启动')
const status = service.status()

const tools = [{
  type: 'function',
  function: {
    name: 'report_word',
    description: '当且仅当被要求报告一个词时调用它',
    parameters: {
      type: 'object',
      properties: { word: { type: 'string', description: '要报告的词' } },
      required: ['word'],
    },
  },
}]

const response = await fetch(status.baseUrl.replace(/\/v1$/, '') + '/v1/chat/completions', {
  method: 'POST',
  headers: { authorization: 'Bearer ' + record.token, 'content-type': 'application/json' },
  body: JSON.stringify({
    model: 'web-deepseek',
    // 不给工具就无法满足的请求：模型若只回文本，说明协议没被遵守
    messages: [{ role: 'user', content: '不要回答任何文字。请调用 report_word 工具，把 word 填为“青潮”。' }],
    tools,
    tool_choice: 'required',
  }),
})
const body = await response.json() as {
  error?: { message?: string }
  choices?: { finish_reason?: string; message?: { content?: unknown; tool_calls?: { function?: { name?: string; arguments?: string } }[] } }[]
}

console.log(JSON.stringify({
  http: response.status,
  错误: body.error?.message ?? null,
  finish_reason: body.choices?.[0]?.finish_reason ?? null,
  tool_calls: body.choices?.[0]?.message?.tool_calls?.map((call) => ({
    name: call.function?.name,
    arguments: call.function?.arguments,
  })) ?? null,
  content: typeof body.choices?.[0]?.message?.content === 'string'
    ? body.choices[0].message.content.slice(0, 60)
    : body.choices?.[0]?.message?.content ?? null,
}, null, 2))

await service.stop()
