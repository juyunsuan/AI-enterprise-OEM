import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  createGatewayHandler,
  startGateway,
  GatewayUpstreamError,
  type GatewayRunner,
  type LedgerStore,
  type RoundRequest,
} from '../src/gateway/server.ts'
import { messageKey, type LedgerState } from '../src/gateway/ledger.ts'

const KEY = 'gw-test-key'
const model = { id: 'web-deepseek', name: 'DeepSeek（网页）', contextWindow: 64000 }

/** 内存账本：只验证网关与账本的协作，不碰磁盘。 */
function memoryStore(): LedgerStore & { readonly dump: Map<string, LedgerState> } {
  const dump = new Map<string, LedgerState>()
  return {
    dump,
    load: async key => dump.get(key),
    save: async (key, state) => { dump.set(key, state) },
  }
}

/** 记录每次收到的增量载荷，用于断言"只发新增"与"分叉后全量重发"。 */
function recordingRunner(replies: readonly string[] = ['答案甲', '答案乙']): GatewayRunner & { readonly rounds: RoundRequest[] } {
  const rounds: RoundRequest[] = []
  let index = 0
  return {
    rounds,
    models: [model],
    stream: async function* (request) {
      rounds.push(request)
      const reply = replies[Math.min(index, replies.length - 1)] ?? ''
      index += 1
      for (const piece of [reply.slice(0, 2), reply.slice(2)]) {
        if (request.signal.aborted) return
        yield piece
      }
    },
  }
}

/** 假响应：第一块写出后即视为连接被拆（keep-alive 下 Node 不会及时给出 close）。 */
class FakeResponse extends EventEmitter {
  readonly chunks: string[] = []
  headersSent = false
  destroyed = false
  writableEnded = false
  statusCode = 0
  writeHead(status: number): void { this.statusCode = status; this.headersSent = true }
  write(text: string): boolean {
    this.chunks.push(text)
    if (this.chunks.length === 1) this.destroyed = true
    return true
  }
  end(text?: string): void {
    if (text !== undefined) this.chunks.push(text)
    this.writableEnded = true
  }
}

class FakeRequest extends EventEmitter {
  readonly method = 'POST'
  readonly url = '/v1/chat/completions'
  readonly headers: Record<string, string>
  private readonly body: Buffer
  constructor(payload: unknown) {
    super()
    this.headers = { authorization: 'Bearer ' + KEY, 'content-type': 'application/json' }
    this.body = Buffer.from(JSON.stringify(payload))
  }

  async *[Symbol.asyncIterator](): AsyncIterator<Buffer> {
    yield this.body
  }
}

let base = ''
let close: () => Promise<void>

beforeAll(async () => {
  const gateway = await startGateway({
    apiKeys: [KEY],
    runner: recordingRunner(),
    store: memoryStore(),
    now: () => 1_700_000_000_000,
  })
  base = `http://127.0.0.1:${gateway.port}`
  close = gateway.close
})

afterAll(async () => { await close() })

/** 严格索引下取数组元素：越界直接抛出，而不是让 undefined 溜进断言。 */
function at<T>(items: readonly T[], index: number): T {
  const item = items[index]
  if (item === undefined) throw new Error('缺少第 ' + String(index + 1) + ' 项')
  return item
}

async function chat(body: Record<string, unknown>, key = KEY, stream = false): Promise<Response> {
  return fetch(base + '/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify({ ...body, stream }),
  })
}

describe('网关 OpenAI 面', () => {
  it('/v1/models 需要密钥并列出站点模型', async () => {
    expect((await fetch(base + '/v1/models')).status).toBe(401)
    const listed = await fetch(base + '/v1/models', { headers: { authorization: 'Bearer ' + KEY } })
    expect(listed.status).toBe(200)
    const body = await listed.json() as { data: { id: string }[] }
    expect(body.data.map(item => item.id)).toEqual(['web-deepseek'])
  })

  it('未知路径与未知模型分别给 404，并带 OpenAI 错误结构', async () => {
    const missing = await fetch(base + '/v1/nope', { method: 'POST', headers: { authorization: 'Bearer ' + KEY } })
    expect(missing.status).toBe(404)
    expect(await missing.json()).toMatchObject({ error: { type: 'not_found_error' } })
    const badModel = await chat({ model: 'web-none', messages: [{ role: 'user', content: 'x' }] })
    expect(badModel.status).toBe(404)
  })

  it('非流式返回整段正文并落账', async () => {
    const store = memoryStore()
    const runner = recordingRunner()
    const gateway = await startGateway({ apiKeys: [KEY], runner, store, now: () => 1_700_000_000_000 })
    const response = await fetch(`http://127.0.0.1:${gateway.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ model: model.id, messages: [{ role: 'user', content: '第一句' }] }),
    })
    const body = await response.json() as { choices: { message: { content: string } }[] }
    expect(at(body.choices, 0).message.content).toBe('答案甲')
    expect(store.dump.size).toBe(1)
    await gateway.close()
  })

  it('第二轮只发新增；assistant 回显不重发；改历史则输入侧全量重发', async () => {
    const store = memoryStore()
    const runner = recordingRunner()
    const gateway = await startGateway({ apiKeys: [KEY], runner, store, now: () => 1_700_000_000_000 })
    const url = `http://127.0.0.1:${gateway.port}/v1/chat/completions`
    const headers = { authorization: 'Bearer ' + KEY, 'content-type': 'application/json' }
    const first = [{ role: 'user', content: '甲' }]
    await fetch(url, { method: 'POST', headers, body: JSON.stringify({ model: model.id, messages: first }) })
    const second = [...first, { role: 'assistant', content: '答案甲' }, { role: 'user', content: '乙' }]
    await fetch(url, { method: 'POST', headers, body: JSON.stringify({ model: model.id, messages: second }) })
    expect(at(runner.rounds, 0).pending.map(item => item.content)).toEqual(['甲'])
    // 站点自己已有那条 assistant；再打进去只会污染会话，账本只看输入侧。
    // 本轮 fake runner 没有回报站点会话 id ⇒ 未证实，安全默认是整段重发而不是只发增量。
    expect(at(runner.rounds, 1).pending.map(item => item.content)).toEqual(['甲', '乙'])
    expect(at(runner.rounds, 1).conversationId).toBe(at(runner.rounds, 0).conversationId)

    // 改写第一句 → 前缀断裂 → 输入侧全量重发并换会话
    const edited = [{ role: 'user', content: '改过的甲' }, { role: 'assistant', content: '答案甲' }, { role: 'user', content: '乙' }]
    await fetch(url, { method: 'POST', headers, body: JSON.stringify({ model: model.id, messages: edited }) })
    expect(at(runner.rounds, 2).pending.map(item => item.content)).toEqual(['改过的甲', '乙'])
    await gateway.close()
  })

  it('带工具时输出 tool_calls，且不把协议标记泄漏给调用方', async () => {
    const seenProtocol: string[] = []
    const gateway = await startGateway({
      apiKeys: [KEY],
      runner: {
        models: [model],
        stream: async function* (request) {
          seenProtocol.push(request.toolProtocol)
          // 只带工具名不带参数：必须被模式校验拦下
          yield '我要改文件。'
          yield '<AWBOT_TOOL_CALL>' + JSON.stringify({
            name: 'str_replace_editor',
            arguments: { path: 'a.ts', old_str: 'x', new_str: 'y' },
          }) + '</AWBOT_TOOL_CALL>'
        },
      },
      store: memoryStore(),
      now: () => 1_700_000_000_000,
    })
    const response = await fetch(`http://127.0.0.1:${gateway.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + KEY, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: model.id,
        messages: [{ role: 'user', content: '改一下' }],
        tools: [{
          name: 'str_replace_editor',
          description: '替换',
          parameters: {
            type: 'object',
            properties: { path: { type: 'string' }, old_str: { type: 'string' }, new_str: { type: 'string' } },
            required: ['path', 'old_str', 'new_str'],
          },
        }],
      }),
    })
    const body = await response.json() as {
      choices: { finish_reason: string; message: { content: unknown; tool_calls?: { function: { name: string; arguments: string } }[] } }[]
    }
    expect(body.choices[0]?.finish_reason).toBe('tool_calls')
    expect(body.choices[0]?.message.content).toBeNull()
    expect(body.choices[0]?.message.tool_calls?.[0]?.function.name).toBe('str_replace_editor')
    expect(JSON.parse(String(body.choices[0]?.message.tool_calls?.[0]?.function.arguments))).toEqual({
      path: 'a.ts', old_str: 'x', new_str: 'y',
    })
    expect(seenProtocol[0]).toContain('<AWBOT_TOOL_CALL>')
    await gateway.close()
  })

  it('工具协议不合规：502 并说明原因，不落账也不伪造调用', async () => {
    const store = memoryStore()
    const gateway = await startGateway({
      apiKeys: [KEY],
      runner: {
        models: [model],
        stream: async function* () {
          yield '<AWBOT_TOOL_CALL>{"name":"nope","arguments":{}}</AWBOT_TOOL_CALL>'
        },
      },
      store,
      now: () => 1_700_000_000_000,
    })
    const response = await fetch(`http://127.0.0.1:${gateway.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + KEY, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: model.id,
        messages: [{ role: 'user', content: '改一下' }],
        tools: [{ name: 'shell', description: '', parameters: { type: 'object', properties: { cmd: { type: 'string' } }, required: ['cmd'] } }],
      }),
    })
    expect(response.status).toBe(502)
    const errorBody = await response.json() as { error?: { message?: string } }
    expect(errorBody.error?.message ?? '').toContain('不存在的工具')
    expect(store.dump.size).toBe(0)
    await gateway.close()
  })

  it('执行器回报站点会话后，下一轮才允许只发增量', async () => {
    const store = memoryStore()
    const rounds: RoundRequest[] = []
    const gateway = await startGateway({
      apiKeys: [KEY],
      runner: {
        models: [model],
        stream: async function* (request) {
          rounds.push(request)
          // 只有真的看到站点会话时才回报，网关据此允许后续走增量。
          if (rounds.length === 1) request.reportSiteSession('site-abc')
          yield '答复'
        },
      },
      store,
      now: () => 1_700_000_000_000,
    })
    const url = `http://127.0.0.1:${gateway.port}/v1/chat/completions`
    const headers = { authorization: 'Bearer ' + KEY, 'content-type': 'application/json' }
    await fetch(url, { method: 'POST', headers, body: JSON.stringify({ model: model.id, messages: [{ role: 'user', content: '甲' }] }) })
    await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: model.id, messages: [{ role: 'user', content: '甲' }, { role: 'user', content: '乙' }] }),
    })
    expect(rounds).toHaveLength(2)
    // 严格索引下取轮次记录：越界要显式炸出来，不要让 undefined 混进断言。
    const roundAt = (index: number): { pending: readonly { content: string }[]; full: readonly { content: string }[] } => {
      const entry = rounds[index]
      if (entry === undefined) throw new Error('缺少第 ' + String(index + 1) + ' 轮记录')
      return entry as { pending: readonly { content: string }[]; full: readonly { content: string }[] }
    }
    expect(roundAt(0).pending.map(item => item.content)).toEqual(['甲'])
    expect(roundAt(1).pending.map(item => item.content)).toEqual(['乙'])
    expect(roundAt(1).full.map(item => item.content)).toEqual(['甲', '乙'])
    await gateway.close()
  })

  it('system 变化触发分叉（工具集与身份是上下文的一部分）', async () => {
    const store = memoryStore()
    const runner = recordingRunner()
    const gateway = await startGateway({ apiKeys: [KEY], runner, store, now: () => 1_700_000_000_000 })
    const url = `http://127.0.0.1:${gateway.port}/v1/chat/completions`
    const headers = { authorization: 'Bearer ' + KEY, 'content-type': 'application/json' }
    await fetch(url, { method: 'POST', headers, body: JSON.stringify({ model: model.id, messages: [{ role: 'user', content: '甲' }] }) })
    await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: model.id,
        messages: [{ role: 'system', content: '换身份' }, { role: 'user', content: '甲' }, { role: 'user', content: '乙' }],
      }),
    })
    expect(runner.rounds.length).toBe(2)
    await gateway.close()
  })

  it('流式响应输出增量并以 [DONE] 收尾', async () => {
    const gateway = await startGateway({
      apiKeys: [KEY],
      runner: recordingRunner(['一二三四五六']),
      store: memoryStore(),
      now: () => 1_700_000_000_000,
    })
    const response = await fetch(`http://127.0.0.1:${gateway.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ model: model.id, stream: true, messages: [{ role: 'user', content: '甲' }] }),
    })
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    const text = await response.text()
    // 必须是合法 SSE 帧：少了 `data: ` 前缀，标准 OpenAI 客户端一个字都读不到。
    expect(text).toContain('data: {"id":"chatcmpl-')
    expect(text).toContain('"delta":{"content":"一二"}')
    expect(text.trim().endsWith('data: [DONE]')).toBe(true)
    expect(text).toContain('"finish_reason":"stop"')
    await gateway.close()
  })

  it('上游限流转成 429 并带 Retry-After，且不落账', async () => {
    const store = memoryStore()
    const gateway = await startGateway({
      apiKeys: [KEY],
      runner: {
        models: [model],
        stream: async function* () {
          throw new GatewayUpstreamError(429, '网页侧触发频率限制，稍后重试', 45)
        },
      },
      store,
      now: () => 1_700_000_000_000,
    })
    const response = await fetch(`http://127.0.0.1:${gateway.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ model: model.id, messages: [{ role: 'user', content: '甲' }] }),
    })
    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).toBe('45')
    expect(store.dump.size).toBe(0)
    await gateway.close()
  })

  it('半途失败不提交账本（下一轮必须整段重发）', async () => {
    const store = memoryStore()
    const gateway = await startGateway({
      apiKeys: [KEY],
      runner: {
        models: [model],
        stream: async function* () {
          yield '开头'
          throw new GatewayUpstreamError(502, '站点流中断，本回合未确认完成')
        },
      },
      store,
      now: () => 1_700_000_000_000,
    })
    const response = await fetch(`http://127.0.0.1:${gateway.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ model: model.id, messages: [{ role: 'user', content: '甲' }] }),
    })
    expect(response.status).toBe(502)
    expect(store.dump.size).toBe(0)
    await gateway.close()
  })

  it('客户端断开（写出后连接被拆）：本轮不落账', async () => {
    const store = memoryStore()
    const seen: RoundRequest[] = []
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const handler = createGatewayHandler({
      apiKeys: [KEY],
      runner: {
        models: [model],
        stream: async function* (request) {
          seen.push(request)
          yield '第一句'
          await gate
          yield '第二句'
        },
      },
      store,
      now: () => 1_700_000_000_000,
    })
    const request = new FakeRequest({ model: model.id, stream: true, messages: [{ role: 'user', content: '甲' }] })
    const response = new FakeResponse()
    handler(request as unknown as IncomingMessage, response as unknown as ServerResponse)
    await new Promise((resolve) => { setTimeout(resolve, 40) })
    release()
    await new Promise((resolve) => { setTimeout(resolve, 60) })
    expect(response.chunks.join('')).toContain('第一句')
    expect(response.chunks.join('')).not.toContain('第二句')
    expect(store.dump.size).toBe(0)
  })

  it('站点空正文：回 502 且不落账，不给调用方一个成功的空回答', async () => {
    const store = memoryStore()
    const gateway = await startGateway({
      apiKeys: [KEY],
      runner: { models: [model], stream: async function* () { yield '' } },
      store,
      now: () => 1_700_000_000_000,
    })
    const response = await fetch(`http://127.0.0.1:${gateway.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ model: model.id, messages: [{ role: 'user', content: '甲' }] }),
    })
    expect(response.status).toBe(502)
    expect(store.dump.size).toBe(0)
    await gateway.close()
  })

  it('账本键只看模型与首条消息：内容不同则互不干扰', async () => {
    const store = memoryStore()
    const gateway = await startGateway({ apiKeys: [KEY], runner: recordingRunner(), store, now: () => 1_700_000_000_000 })
    const url = `http://127.0.0.1:${gateway.port}/v1/chat/completions`
    const headers = { authorization: 'Bearer ' + KEY, 'content-type': 'application/json' }
    await fetch(url, { method: 'POST', headers, body: JSON.stringify({ model: model.id, messages: [{ role: 'user', content: '会话一' }] }) })
    await fetch(url, { method: 'POST', headers, body: JSON.stringify({ model: model.id, messages: [{ role: 'user', content: '会话二' }] }) })
    const keys = [...store.dump.keys()]
    expect(keys).toHaveLength(2)
    expect(keys.every(key => key.startsWith(model.id + '|'))).toBe(true)
    expect(new Set(keys.map(key => key.split('|')[1])).size).toBe(2)
    expect(messageKey({ role: 'user', content: '会话一' })).not.toBe(messageKey({ role: 'user', content: '会话二' }))
    await gateway.close()
  })
})
