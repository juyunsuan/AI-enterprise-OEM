/**
 * 端到端真实链路自检：起本地 OpenAI 网关 → 由 DSH 式请求驱动 DeepSeek 网页 → 看流式与账本行为。
 *
 * 运行：
 *   AWBOTDSH_KERNEL_DIR=<内核目录> node --experimental-transform-types scripts/gateway-live-check.mts [档案名]
 *
 * 只做一件事：证明「页内中继 + 帧解析 + 账本」这条链在真站上成立，并打印第二轮是否只发增量。
 */
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
const require = createRequire(import.meta.url)

const config = require('../src/vendor/config.cjs')
const profiles = require('../src/vendor/profiles.cjs')
const { loadRecipes } = await import('../src/webchat/recipes.ts')
const { deepSeekSite } = await import('../src/gateway/sites.ts')
const { createWebRunner } = await import('../src/gateway/web-runner.ts')
const { createCdpPageFactory } = await import('../src/gateway/cdp-page.ts')
const { createGatewayService } = await import('../src/gateway/gateway-service.ts')
const { createFileLedgerStore } = await import('../src/gateway/ledger-store.ts')

const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
const dataDir = join(dshHome, 'awbotdsh-browser')
config.configure({ dataDir, kernelDir: String(process.env.AWBOTDSH_KERNEL_DIR || ''), extensionsDir: '' })

const profileName = process.argv[2] || ''
const profile = (profiles.list() as any[]).find((item: any) => String(item.name) === profileName)
  || (profiles.list() as any[])[0]
if (!profile) throw new Error('本机没有指纹档案')

const recipe = loadRecipes(join(dataDir, 'webchat-recipes.json')).find((item: any) => item.id === 'deepseek')
if (!recipe) throw new Error('没有 deepseek 配方')
const site = deepSeekSite(recipe)

const attachPort = Number(process.env.AWBOTDSH_CDP_PORT || 0)
/** 走服务路径：固定端口顺延、令牌落盘、账本目录都由真实服务管理。 */
const service = createGatewayService({
  dataDir,
  recipes: [recipe],
  profileId: () => String(profile.id),
  ...(attachPort === 0 ? {} : { cdpPort: () => attachPort }),
})
const record = await service.start()
if (record === undefined) throw new Error('网关服务没能启动，见上方日志')
const status = service.status()
const gateway = {
  port: status.port,
  close: () => service.stop(),
}
console.log('网关:', status.baseUrl, '| key', record.token.slice(0, 4) + '***', '| 模型', JSON.stringify(status.models))
// 账本由服务落在 dataDir/gateway 下；这里另开一个只读视图来断言"是否只发增量"。
const store = createFileLedgerStore(join(dataDir, 'gateway'))
const token = record.token
const url = `http://127.0.0.1:${gateway.port}/v1/chat/completions`

async function round(messages: readonly object[]): Promise<Record<string, unknown>> {
  const started = Date.now()
  let firstAt = -1
  let chunks = 0
  let text = ''
  const response = await fetch(url, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ model: site.model.id, stream: true, messages }),
  })
  if (!response.ok) return { httpStatus: response.status, body: await response.text() }
  const reader = response.body?.getReader()
  if (reader === undefined) return { httpStatus: 200, body: 'no body' }
  const decoder = new TextDecoder()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    const piece = decoder.decode(value, { stream: true })
    for (const line of piece.split('\n')) {
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (payload === '[DONE]') continue
      let parsed: Record<string, unknown> | undefined
      try {
        parsed = JSON.parse(payload)
      } catch {
        continue
      }
      const failure = parsed?.error as { message?: string } | undefined
      if (failure !== undefined) return { httpStatus: 200, upstreamError: String(failure.message ?? '') }
      const choices = parsed?.choices as { delta?: { content?: unknown } }[] | undefined
      const delta = choices?.[0]?.delta?.content
      if (typeof delta === 'string' && delta.length > 0) {
        if (firstAt < 0) firstAt = Date.now() - started
        chunks += 1
        text += delta
      }
    }
  }
  return { ttftMs: firstAt, chunks, chars: text.length, 起头: text.slice(0, 40), 秒表: Date.now() - started }
}

const question = '请用四十字介绍钱塘江'
console.log('第一轮…')
const first = await round([{ role: 'user', content: question }])
const ledgerAfterFirst = await store.load(site.model.id + '|' + (await hash(question)))
console.log(JSON.stringify({ 第一轮: first, 会话一: ledgerAfterFirst?.conversationId, 已发条数: ledgerAfterFirst?.sentKeys.length }, null, 2))

// 拿不到正文就是失败：不允许这条自检在零字数的情况下报绿。
if (typeof first.起头 !== 'string' || first.起头 === '') {
  console.log('自检失败：第一轮没有产出任何正文字数', JSON.stringify(first))
  await gateway.close()
  process.exit(1)
}

if (typeof first.起头 === 'string') {
  console.log('第二轮…')
  const second = await round([
    { role: 'user', content: question },
    { role: 'assistant', content: first.起头 },
    { role: 'user', content: '再补二十字说明它的水文特点' },
  ])
  const ledgerAfterSecond = await store.load(site.model.id + '|' + (await hash(question)))
  console.log(JSON.stringify({
    第二轮: second,
    会话二: ledgerAfterSecond?.conversationId,
    已发条数: ledgerAfterSecond?.sentKeys.length,
    同一会话: ledgerAfterFirst?.conversationId === ledgerAfterSecond?.conversationId,
  }, null, 2))
}

await gateway.close()

/** 与账本内部一致的键：直接读文件更省事，这里复用同样的哈希口径。 */
async function hash(content: string): Promise<string> {
  const { createHash } = await import('node:crypto')
  return createHash('sha256').update('user' + '\u0000' + content).digest('hex').slice(0, 24)
}
