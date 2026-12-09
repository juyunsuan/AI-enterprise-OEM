/**
 * 网关提供方的行为钉桩：模型服务里自动出现的这批模型，走的是和外部渠道同一个本机接口。
 *
 * 这里最要紧的三件事：流式块必须能被 harness 装配成完整回答与工具调用；网关没在监听时必须
 * 说清下一步做什么（不能只抛"失败"）；启动期失败要能在下一次请求自愈。
 */
import { describe, expect, it } from 'vitest'
import { CONTEXT_WINDOW_EXCEEDED_CODE, LlmError } from '@deepseek-ai/dsh-llm'
import { GATEWAY_PROVIDER, GatewayLlmAdapter, pumpFrame, toOpenAiMessages, type GatewayStatusView } from '../src/gateway/provider.ts'

const ENCODER = new TextEncoder()

function status(overrides: Partial<GatewayStatusView> = {}): GatewayStatusView {
  return {
    running: true,
    baseUrl: 'http://127.0.0.1:35921/v1',
    token: 'local-token',
    catalog: [{ id: 'web-deepseek', name: 'DeepSeek（网页）', contextWindow: 32_000 }],
    ...overrides,
  }
}

/** 用一段段 SSE 文本假造流式响应。 */
function sseResponse(frames: readonly string[], init?: ResponseInit): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) controller.enqueue(ENCODER.encode(frame))
      controller.close()
    },
  })
  return new Response(body, { status: 200, ...init })
}

type DraftState = {
  text: string
  started: boolean
  toolCalls: { index: number; id: string; name: string; args: string }[]
  toolDone: boolean
}

function emptyState(): DraftState {
  return { text: '', started: false, toolCalls: [], toolDone: false }
}

function frame(data: string): { event?: string; data: string } {
  return { data }
}

async function drain(iterable: AsyncIterable<unknown>): Promise<unknown[]> {
  const out: unknown[] = []
  for await (const item of iterable) out.push(item)
  return out
}

describe('请求体映射', () => {
  it('只送有正文的消息，角色原样保留', () => {
    const messages = toOpenAiMessages({
      model: 'web-deepseek',
      messages: [
        { role: 'system', content: [{ type: 'text', text: '身份' }] },
        { role: 'user', content: '提问' },
        { role: 'assistant', content: [] },
        { role: 'tool', content: [{ type: 'text', text: '工具结果' }] },
      ],
    } as never)
    expect(messages).toEqual([
      { role: 'system', content: '身份' },
      { role: 'user', content: '提问' },
      { role: 'tool', content: '工具结果' },
    ])
  })
})

describe('帧到流式块', () => {
  it('正文首帧补 block-start，后续只补增量', () => {
    const state = emptyState()
    const first = pumpFrame(frame('{"choices":[{"delta":{"content":"你好"}}]}') as never, state)
    const second = pumpFrame(frame('{"choices":[{"delta":{"content":"，同学"}}]}') as never, state)
    expect(first.map(chunk => (chunk as { type: string }).type)).toEqual(['block-start', 'text-delta'])
    expect(second.map(chunk => (chunk as { type: string }).type)).toEqual(['text-delta'])
    expect(state.text).toBe('你好，同学')
  })

  it('工具参数分帧到达也要拼成一次完整调用', () => {
    const state = emptyState()
    pumpFrame(frame('{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"write_file","arguments":"{\\"path\\""}}]}}]}') as never, state)
    pumpFrame(frame('{"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":":\\"a.ts\\"}"}}]}}]}') as never, state)
    pumpFrame(frame('{"choices":[{"finish_reason":"tool_calls"}]}') as never, state)
    expect(state.toolCalls).toEqual([{ index: 0, id: 'call_1', name: 'write_file', args: '{"path":"a.ts"}' }])
    expect(state.toolDone).toBe(true)
  })

  it('非 JSON 与不认识的帧忽略，不猜内容', () => {
    const state = emptyState()
    expect(pumpFrame(frame('ping') as never, state as never)).toEqual([])
    expect(pumpFrame(frame('[1,2]') as never, state as never)).toEqual([])
    expect(state.text).toBe('')
  })
})

describe('流式一轮', () => {
  it('正文走完 block-end + usage + finish stop', async () => {
    const adapter = new GatewayLlmAdapter({
      status: () => status(),
      fetchImpl: async (_url, init) => {
        const body = typeof init?.body === 'string' ? init.body : ''
        expect((JSON.parse(body) as { stream?: boolean }).stream).toBe(true)
        return sseResponse([
          'data: {"choices":[{"delta":{"content":"答案"}}]}\n\n',
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":11,"completion_tokens":3}}\n\n',
          'data: [DONE]\n\n',
        ])
      },
    })
    const chunks = await drain(adapter.stream({ model: 'web-deepseek', messages: [{ role: 'user', content: '问' }] } as never))
    const types = chunks.map(chunk => (chunk as { type: string }).type)
    expect(types).toEqual(['block-start', 'text-delta', 'usage', 'block-end', 'finish'])
    const finish = chunks[chunks.length - 1] as { reason: { kind: string } }
    expect(finish.reason.kind).toBe('stop')
    const usage = chunks[2] as { usage: { inputTokens: number; outputTokens: number } }
    expect(usage.usage).toEqual({ inputTokens: 11, outputTokens: 3 })
  })

  it('工具轮产出 tool-call-delta 与闭合块，收尾是 tool-calls', async () => {
    const adapter = new GatewayLlmAdapter({
      status: () => status(),
      fetchImpl: async () => sseResponse([
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_9","function":{"name":"report_word","arguments":"{\\"word\\":\\"青潮\\"}"}}],"finish_reason":"tool_calls"}}],"usage":{"prompt_tokens":5,"completion_tokens":2}}\n\n',
      ]),
    })
    const chunks = await drain(adapter.stream({
      model: 'web-deepseek',
      messages: [{ role: 'user', content: '造个词' }],
      tools: [{ name: 'report_word', description: '', parameters: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'] } }],
    } as never))
    const delta = chunks.find(chunk => (chunk as { type: string }).type === 'tool-call-delta') as { id: string; name: string; argumentsDelta: string }
    expect(delta.name).toBe('report_word')
    expect(delta.argumentsDelta).toBe('{"word":"青潮"}')
    const end = chunks.find(chunk => (chunk as { type: string }).type === 'block-end') as { block: { type: string; name: string } }
    expect(end.block.type).toBe('tool-call')
    expect((chunks[chunks.length - 1] as { reason: { kind: string } }).reason.kind).toBe('tool-calls')
  })

  it('网关未监听：说清去哪儿看原因，并先试一次自愈', async () => {
    let ensured = 0
    const adapter = new GatewayLlmAdapter({
      status: () => status({ running: false, baseUrl: '' }),
      ensureStarted: async () => {
        ensured += 1
        return undefined
      },
      fetchImpl: async () => sseResponse([]),
    })
    await expect(drain(adapter.stream({ model: 'web-deepseek', messages: [{ role: 'user', content: '问' }] } as never)))
      .rejects.toThrow(/没在监听/)
    expect(ensured).toBe(1)
  })

  it('401 归因到密钥，413 报成上下文超限（交给 harness 压缩重试）', async () => {
    const cases: readonly [number, RegExp][] = [[401, /重新复制/], [413, /超出站点预算/]]
    for (const [code, pattern] of cases) {
      const adapter = new GatewayLlmAdapter({
        status: () => status(),
        fetchImpl: async () => new Response(JSON.stringify({ error: { message: '原始说明' } }), { status: code, headers: { 'content-type': 'application/json' } }),
      })
      const error = await drain(adapter.stream({ model: 'web-deepseek', messages: [{ role: 'user', content: '问' }] } as never))
        .catch((thrown: unknown) => thrown)
      expect(error).toBeInstanceOf(LlmError)
      expect((error as Error).message).toMatch(pattern)
    }
    const overflow = await drain(new GatewayLlmAdapter({
      status: () => status(),
      fetchImpl: async () => new Response(JSON.stringify({ error: { message: '本轮载荷 60261 字，超过该站点输入上限 20000' } }), { status: 413, headers: { 'content-type': 'application/json' } }),
    }).stream({ model: 'web-deepseek', messages: [{ role: 'user', content: '问' }] } as never)).catch((thrown: unknown) => thrown)
    expect(overflow).toBeInstanceOf(LlmError)
    expect((overflow as { code?: string }).code).toBe(CONTEXT_WINDOW_EXCEEDED_CODE)
  })

  it('既没正文也没工具调用时如实报错，不交空回答', async () => {
    const adapter = new GatewayLlmAdapter({
      status: () => status(),
      fetchImpl: async () => sseResponse(['data: {"choices":[{"delta":{"content":""}}]}\n\n']),
    })
    await expect(drain(adapter.stream({ model: 'web-deepseek', messages: [{ role: 'user', content: '问' }] } as never)))
      .rejects.toThrow(/没有产出正文/)
  })

  it('取消信号立刻成 ABORTED，不发请求', async () => {
    let called = 0
    const controller = new AbortController()
    controller.abort()
    const adapter = new GatewayLlmAdapter({
      status: () => status(),
      fetchImpl: async () => {
        called += 1
        return sseResponse([])
      },
    })
    const error = await drain(adapter.stream({ model: 'web-deepseek', messages: [], signal: controller.signal } as never))
      .catch((thrown: unknown) => thrown)
    expect(error).toBeInstanceOf(LlmError)
    expect((error as { code?: string }).code).toBe('ABORTED')
    expect(called).toBe(0)
  })
})

describe('模型表与预算', () => {
  it('模型自动进提供方，说明随网关状态变化', async () => {
    const running = new GatewayLlmAdapter({ status: () => status(), fetchImpl: async () => sseResponse([]) })
    const models = await running.listModels(GATEWAY_PROVIDER)
    expect(models[0]?.id).toBe('web-deepseek')
    expect(models[0]?.name).toBe('DeepSeek（网页）')
    expect(models[0]?.description).toContain('工具调用已实测')

    const down = new GatewayLlmAdapter({ status: () => status({ running: false, baseUrl: '' }), fetchImpl: async () => sseResponse([]) })
    expect((await down.listModels(GATEWAY_PROVIDER))[0]?.description).toContain('网关未启动')

    const chatOnly = new GatewayLlmAdapter({
      status: () => status({ catalog: [{ id: 'web-wenxin', name: '文心一言（网页）', contextWindow: 262_144, toolCalls: false }] }),
      fetchImpl: async () => sseResponse([]),
    })
    expect((await chatOnly.listModels(GATEWAY_PROVIDER))[0]?.description).toContain('仅适合问答')
  })

  it('上下文预算取站点真实值，不吹大', async () => {
    const adapter = new GatewayLlmAdapter({ status: () => status(), fetchImpl: async () => sseResponse([]) })
    const resolved = await adapter.resolveModel(GATEWAY_PROVIDER, 'web-deepseek')
    expect(resolved.context?.contextWindow).toBe(32_000)
    await expect(adapter.resolveModel(GATEWAY_PROVIDER, 'web-other')).rejects.toThrow(/不在网关的站点表里/)
  })
})
