import { describe, expect, it } from 'vitest'
import type { SseFrame } from '../src/gateway/frames.ts'
import { GatewayUpstreamError, type RoundRequest } from '../src/gateway/server.ts'
import { createWebRunner, siteErrorDigest, type PageChannel, type WebSite } from '../src/gateway/web-runner.ts'

/** 假页面：按表达式特征分流，并记录每一次调用。 */
function fakePage(drains: readonly unknown[]): {
  readonly channel: PageChannel
  readonly calls: string[]
  readonly released: boolean
} {
  const calls: string[] = []
  const state = { index: 0, released: false }
  const channel: PageChannel = {
    evaluate: async (expression) => {
      calls.push(expression)
      if (expression.includes('window.fetch')) return 'installed'
      // 输入框存在性探测：默认当已渲染，专门测"渲染不出来"的用例另有覆盖。
      if (expression.includes('!!document.querySelector')) return true
      if (expression.includes('state.chunks = []')) {
        const next = drains[Math.min(state.index, drains.length - 1)]
        state.index += 1
        return next
      }
      return {}
    },
    release: async () => { state.released = true },
  }
  return { channel, calls, get released() { return state.released } }
}

const model = { id: 'test-web', name: '测试站点', contextWindow: 8000 }

function site(overrides: Partial<WebSite> = {}): WebSite {
  return {
    model,
    matchers: ['/api/test/conversation'],
    inputSelectors: ['textarea'],
    sendSelectors: [],
    maxInputChars: 0,
    roundTimeoutMs: 4000,
    createParser: () => {
      let done = false
      return {
        parse: (frame: SseFrame) => {
          if (frame.data === 'END') { done = true; return [{ kind: 'done' as const }] }
          if (frame.data.startsWith('T:')) return [{ kind: 'text' as const, delta: frame.data.slice(2) }]
          return []
        },
        finish: () => (done ? [] : [{ kind: 'done' as const }]),
      }
    },
    ...overrides,
  }
}

function round(signal = new AbortController().signal, expectedSiteSession = ''): RoundRequest & { readonly reports: string[] } {
  const reports: string[] = []
  return {
    model,
    pending: [{ role: 'user', content: '把这轮发出去' }],
    full: [{ role: 'user', content: '第一句' }, { role: 'user', content: '把这轮发出去' }],
    conversationId: 'c1',
    signal,
    tools: [],
    toolProtocol: '',
    expectedSiteSession,
    reportSiteSession: (id: string) => { reports.push(id) },
    reports,
  }
}

/** 中继排空载荷：`chunks` 必须是片段数组，写成字符串会被判结构不可信。 */
function drain(chunks: readonly string[], done = false, seen: readonly string[] = [], error = ''): unknown {
  return { chunks: chunks.map(text => 'data: ' + text + '\n\n'), done, error, seen }
}

async function collect(runner: ReturnType<typeof createWebRunner>, request: RoundRequest): Promise<string[]> {
  const out: string[] = []
  for await (const delta of runner.stream(request)) out.push(delta)
  return out
}

const fast = { pollMs: 1, now: () => Date.now(), submitSettleMs: 0, chunkSettleMs: 4_000 }

describe('站点错误信封', () => {
  it('嵌套 data.extras 的验证要求能完整解析出模式', () => {
    const raw = 'data: {"code":40303,"msg":"CHALLENGE_REQUIRED","data":{"provider":"shumei","challenge_id":"97d6f813","extras":{"expected_mode":"spatial_select"}}}\n\n'
    expect(siteErrorDigest(raw)).toMatch(/spatial_select/u)
    expect(siteErrorDigest(raw)).toMatch(/指纹窗口/u)
  })

  it('没有错误信封时不编造原因', () => {
    expect(siteErrorDigest('data: {"choices":[{"delta":{"content":"你好"}}]}\n\n')).toBe('')
    expect(siteErrorDigest('')).toBe('')
  })

  it('code 为 0 的普通回包不算错误', () => {
    expect(siteErrorDigest('{"code":0,"msg":"ok","data":{"content":"第一段"}}')).toBe('')
  })
})

describe('页内执行器', () => {
  it('按帧产出正文并释放页面', async () => {
    const page = fakePage([
      drain(['T:第一段']),
      drain(['T:第二段'], false, ['fetch https://x/api/test/conversation']),
      drain(['END'], true),
    ])
    const runner = createWebRunner([site()], { open: async () => page.channel }, fast)
    expect(await collect(runner, round())).toEqual(['第一段', '第二段'])
    expect(page.released).toBe(true)
    expect(page.calls.some(text => text.includes('把这轮发出去'))).toBe(true)
  })

  it('看到出站请求却没解析出正文：报协议改版，不静默返回空', async () => {
    const page = fakePage([drain(['IGNORED'], true, ['fetch https://x/api/test/conversation'])])
    const runner = createWebRunner([site()], { open: async () => page.channel }, fast)
    await expect(collect(runner, round())).rejects.toThrow(/协议可能已改版/u)
    expect(page.released).toBe(true)
  })

  it('站点回风控错误信封：报"要人工验证"并立刻结束，不再等满一轮', async () => {
    const frame = '{"code":40303,"msg":"CHALLENGE_REQUIRED","data":{"provider":"shumei","challenge_id":"97d6f813","extras":{"expected_mode":"spatial_select"}}}'
    const page = fakePage([drain([frame], true, ['fetch https://x/api/test/conversation'])])
    const runner = createWebRunner([site()], { open: async () => page.channel }, fast)
    await expect(collect(runner, round())).rejects.toThrow(/站点要求人工验证[\s\S]*spatial_select[\s\S]*指纹窗口/u)
    expect(page.calls.filter(text => text.includes('state.chunks = []')).length).toBeLessThan(4)
  })

  it('认不出的错误码也如实带出 code/msg，不伪装成协议改版', async () => {
    const page = fakePage([drain(['{"code":1001,"msg":"QUOTA_EXCEEDED"}'], true, ['fetch https://x/api/test/conversation'])])
    const runner = createWebRunner([site()], { open: async () => page.channel }, fast)
    await expect(collect(runner, round())).rejects.toThrow(/code=1001 msg=QUOTA_EXCEEDED/u)
  })

  it('正常回答里带 msg 字段时不误判成错误信封', async () => {
    const page = fakePage([drain(['IGNORED {"code":0,"msg":"ok","content":"第一段"}', 'T:真正文'], true, ['fetch https://x/api/test/conversation'])])
    const runner = createWebRunner([site()], { open: async () => page.channel }, fast)
    expect(await collect(runner, round())).toContain('真正文')
  })

  it('解析器换正文出处时，作废同一次排空里已攒的片段', async () => {
    // 没有 reset，两条无关的流会拼成一句假话（真机拼出过"收到你的喜欢啦请用一句话回答……"）。
    const page = fakePage([drain(['T:误认的一段', 'R:', 'T:真正的回答'], true, ['fetch https://x/api/test/conversation'])])
    const runner = createWebRunner([site({
      createParser: () => ({
        parse: (frame: SseFrame) => (frame.data === 'R:'
          ? [{ kind: 'reset' as const }]
          : frame.data.startsWith('T:') ? [{ kind: 'text' as const, delta: frame.data.slice(2) }] : []),
        finish: () => [{ kind: 'done' as const }],
      }),
    })], { open: async () => page.channel }, fast)
    expect(await collect(runner, round())).toEqual(['真正的回答'])
  })

  it('要求人工验证时把指纹窗口带到前台', async () => {
    const page = fakePage([drain(['{"code":40303,"msg":"CHALLENGE_REQUIRED","data":{"extras":{"expected_mode":"spatial_select"}}}'], true, ['fetch https://x/api/test/conversation'])])
    let focused = 0
    const channel: PageChannel = {
      ...page.channel,
      focus: async () => { focused += 1 },
    }
    const runner = createWebRunner([site()], { open: async () => channel }, fast)
    await expect(collect(runner, round())).rejects.toThrow(/站点要求人工验证/u)
    expect(focused).toBe(1)
  })

  it('没看到出站请求：提示登录或验证状态', async () => {
    const page = fakePage([drain(['END'], true)])
    const runner = createWebRunner([site()], { open: async () => page.channel }, fast)
    await expect(collect(runner, round())).rejects.toThrow(/登录或验证状态/u)
  })

  it('中继连续给出不可信结构即停止本轮', async () => {
    const page = fakePage(['nonsense', 'nonsense', 'nonsense'])
    const runner = createWebRunner([site()], { open: async () => page.channel }, fast)
    await expect(collect(runner, round())).rejects.toBeInstanceOf(GatewayUpstreamError)
  })

  it('取消后立即停止并释放页面，不产出残余正文', async () => {
    const controller = new AbortController()
    const page = fakePage([drain(['T:半句']), drain(['T:不该出现'])])
    const runner = createWebRunner([site()], { open: async () => page.channel }, fast)
    const request = round(controller.signal)
    const deltas: string[] = []
    await expect((async () => {
      for await (const delta of runner.stream(request)) {
        deltas.push(delta)
        controller.abort(new Error('cancel round'))
      }
    })()).rejects.toThrow('cancel round')
    expect(deltas).toEqual(['半句'])
    expect(page.released).toBe(true)
  })

  it('forwards the round signal to the factory and every page wait/evaluation', async () => {
    const controller = new AbortController()
    const page = fakePage([drain(['T:好', 'END'], true, ['fetch https://x/api/test/conversation'])])
    const signals: Array<AbortSignal | undefined> = []
    const channel: PageChannel = {
      evaluate: async (expression, signal) => {
        signals.push(signal)
        return page.channel.evaluate(expression)
      },
      release: page.channel.release,
    }
    let openSignal: AbortSignal | undefined
    const runner = createWebRunner([site()], { open: async (_model, signal) => { openSignal = signal; return channel } }, fast)
    await collect(runner, round(controller.signal))
    expect(openSignal).toBe(controller.signal)
    expect(signals.length).toBeGreaterThan(3)
    expect(signals.every(signal => signal === controller.signal)).toBe(true)
  })

  it('rejects promptly when cancellation interrupts a page wait', async () => {
    const controller = new AbortController()
    const page = fakePage([drain(['T:好'], false, ['fetch https://x/api/test/conversation'])])
    let notify!: () => void
    const draining = new Promise<void>(resolve => { notify = resolve })
    const channel: PageChannel = {
      evaluate: async (expression, _signal) => {
        const value = await page.channel.evaluate(expression)
        if (expression.includes('state.chunks = []')) notify()
        return value
      },
      release: page.channel.release,
    }
    const runner = createWebRunner([site()], { open: async () => channel }, { ...fast, pollMs: 10_000 })
    const collecting = collect(runner, round(controller.signal))
    await draining
    controller.abort(new Error('cancel wait'))
    await expect(collecting).rejects.toThrow('cancel wait')
    expect(page.released).toBe(true)
  })

  it('超时未结束报 504，让调用方重开一轮', async () => {
    const page = fakePage([drain(['T:开头'])])
    const runner = createWebRunner([site({ roundTimeoutMs: 120 })], { open: async () => page.channel }, { pollMs: 20 })
    await expect(collect(runner, round())).rejects.toThrow(/超时/u)
  })

  it('超过站点输入上限时明确失败，绝不截断假装发全', async () => {
    const page = fakePage([drain(['T:好', 'END'], true, ['fetch https://x/api/test/conversation'])])
    const runner = createWebRunner([site({ maxInputChars: 5 })], { open: async () => page.channel }, fast)
    await expect(collect(runner, round())).rejects.toThrow(/输入上限/u)
  })

  it('站点只发空增量：按协议漂移失败，不当成成功空回答', async () => {
    const page = fakePage([drain(['T:'], true, ['fetch https://x/api/test/conversation'])])
    const runner = createWebRunner([site()], { open: async () => page.channel }, fast)
    await expect(collect(runner, round())).rejects.toThrow(/协议可能已改版/u)
    expect(page.released).toBe(true)
  })

  it('站点会话未证实：发全量而不是增量', async () => {
    const page = fakePage([drain(['T:好', 'END'], true, ['fetch https://x/api/test/conversation'])])
    const runner = createWebRunner([site({ readSiteSession: async () => '' })], { open: async () => page.channel }, fast)
    await collect(runner, round())
    expect(page.calls.some(text => text.includes('第一句'))).toBe(true)
  })

  it('站点会话已证实且一致：只发增量', async () => {
    const page = fakePage([drain(['T:好', 'END'], true, ['fetch https://x/api/test/conversation'])])
    const runner = createWebRunner([site({ readSiteSession: async () => 'site-7' })], { open: async () => page.channel }, fast)
    const request = round(new AbortController().signal, 'site-7')
    await collect(runner, request)
    expect(page.calls.some(text => text.includes('第一句'))).toBe(false)
    expect(page.calls.some(text => text.includes('把这轮发出去'))).toBe(true)
  })

  it('站点自己起了新对话：改发全量，并把新会话 id 回报给网关', async () => {
    const page = fakePage([drain(['T:好', 'END'], true, ['fetch https://x/api/test/conversation'])])
    const runner = createWebRunner([site({ readSiteSession: async () => 'site-新' })], { open: async () => page.channel }, fast)
    const request = round(new AbortController().signal, 'site-旧')
    await collect(runner, request)
    expect(page.calls.some(text => text.includes('第一句'))).toBe(true)
    expect(request.reports).toContain('site-新')
  })

  it('未知模型没有接入定义时报站点未接入', async () => {
    const page = fakePage([drain(['T:好', 'END'], true, ['fetch https://x/api/test/conversation'])])
    const runner = createWebRunner([site()], { open: async () => page.channel }, fast)
    await expect(collect(runner, { ...round(), model: { id: 'other', name: '', contextWindow: 1 } }))
      .rejects.toBeInstanceOf(GatewayUpstreamError)
  })
})

describe('超限时的分段发送', () => {
  it('先送上下文分段，再送最后一段并拿到回答', async () => {
    const big = Array.from({ length: 200 }, (_u, i) => '行' + String(i) + '：这是要送进站点的一段中文上下文。').join(String.fromCharCode(10))
    const page = fakePage([
      // 第一段：站点回"收到"
      drain(['T:收到', 'END'], true, ['fetch https://x/api/test/conversation']),
      // 最后一段：真正的回答
      drain(['T:答案在此', 'END'], true, ['fetch https://x/api/test/conversation']),
    ])
    const runner = createWebRunner([site({ maxInputChars: 900, chunkedSend: true })], { open: async () => page.channel }, fast)
    const request = {
      ...round(),
      pending: [{ role: 'user', content: big }],
      full: [{ role: 'user', content: big }],
    }
    const text = (await collect(runner, request)).join('')
    const fills = page.calls.filter(call => call.includes('上下文分段'))
    expect(fills.length).toBeGreaterThanOrEqual(1)
    expect(text).toContain('答案在此')
  })

  it('单条本身就超上限、分段救不了时报 413 并说明原因', async () => {
    const huge = '无空格无换行的一整段内容'.repeat(400)
    const page = fakePage([drain(['T:不该走到这里', 'END'], true, ['fetch https://x/api/test/conversation'])])
    const runner = createWebRunner([site({ maxInputChars: 60 })], { open: async () => page.channel }, fast)
    await expect(collect(runner, {
      ...round(),
      pending: [{ role: 'user', content: huge }],
      full: [{ role: 'user', content: huge }],
    })).rejects.toThrow(/分段也救不了|未被站点接住/u)
  })
})

describe('输入框渲染等待', () => {
  it('输入框始终没出现时报可行动说明，不再误称选择器不匹配', async () => {
    const calls: string[] = []
    const channel = {
      evaluate: async (expression: string) => {
        calls.push(expression)
        if (expression.includes('window.fetch')) return 'installed'
        if (expression.includes('!!document.querySelector')) return false
        return {}
      },
      release: async () => undefined,
    }
    const runner = createWebRunner([site()], { open: async () => channel as never }, { pollMs: 1, inputWaitMs: 40 })
    await expect(collect(runner, round())).rejects.toThrow(/输入框没出现/u)
  })
})

describe('工具清单计入分段', () => {
  it('消息很短但工具清单超限时要分多段，不能整份压在最后一段', async () => {
    const protocol = Array.from({ length: 60 }, (_u, i) => 'tool_' + String(i) + '(path:string, text:string) // 说明文字占位').join(String.fromCharCode(10))
    const page = fakePage([
      drain(['T:收到', 'END'], true, ['fetch https://x/api/test/conversation']),
      drain(['T:完成', 'END'], true, ['fetch https://x/api/test/conversation']),
    ])
    const runner = createWebRunner([site({ maxInputChars: 900, chunkedSend: true })], { open: async () => page.channel }, fast)
    const request = {
      ...round(),
      pending: [{ role: 'user', content: '短问题' }],
      full: [{ role: 'user', content: '短问题' }],
      toolProtocol: protocol,
    }
    const text = (await collect(runner, request)).join('')
    const chunked = page.calls.filter(call => call.includes('上下文分段'))
    expect(chunked.length).toBeGreaterThanOrEqual(1)
    expect(text).toContain('完成')
  })
})

describe('站点截断输入', () => {
  it('页面只留下一小部分时直说被截断，不再报成"选择器对不上"', async () => {
    const calls: string[] = []
    const channel = {
      evaluate: async (expression: string) => {
        calls.push(expression)
        if (expression.includes('window.fetch')) return 'installed'
        if (expression.includes('!!document.querySelector')) return true
        // 回读输入框：页面只留下 12 个字
        if (expression.includes('.value.length')) return 12
        return {}
      },
      release: async () => undefined,
    }
    const runner = createWebRunner([site({ maxInputChars: 60_000 })], { open: async () => channel as never }, fast)
    const big = Array.from({ length: 900 }, (_u, i) => '第' + String(i) + '行上下文内容，用于把单段撑到超过分段上限。').join(String.fromCharCode(10))
    await expect(collect(runner, { ...round(), pending: [{ role: 'user', content: big }], full: [{ role: 'user', content: big }] }))
      .rejects.toThrow(/截断/u)
  })
})

describe('帧里没有正文时回读页面', () => {
  it('接口帧无正文但页面答案区出现新内容时，取页面内容收尾', async () => {
    const replies = ['', '钱塘江流经浙江，注入东海。']
    const state = { reads: 0, drains: 0 }
    const channel = {
      evaluate: async (expression: string) => {
        if (expression.includes('innerText')) {
          const value = replies[Math.min(state.reads, replies.length - 1)] ?? ''
          state.reads += 1
          return value
        }
        if (expression.includes('window.fetch')) return 'installed'
        if (expression.includes('!!document.querySelector')) return true
        if (expression.includes('state.chunks = []')) {
          state.drains += 1
          return state.drains === 1
            ? { chunks: [], done: true, error: '', seen: ['fetch https://x/api/test/conversation'] }
            : { chunks: [], done: true, error: '', seen: [] }
        }
        return {}
      },
      release: async () => undefined,
    }
    const runner = createWebRunner(
      [site({ readReplyText: async page => String(await page.evaluate('(() => innerText)()')) })],
      { open: async () => channel as never },
      fast,
    )
    const text = (await collect(runner, round())).join('')
    expect(text).toContain('钱塘江流经浙江')
  })

  it('页面只回读到检索状态行时不当答案交回', async () => {
    // 实测 2026-11-24 20:34：文心答案区先写"搜索1个关键词 共参考25篇资料"，
    // 这句话既稳定又比发送前长，早前的门槛会把它当成回答交回 DSH。
    const page = fakePage([drain(['END'], true, ['fetch https://x/api/test/conversation'])])
    const runner = createWebRunner(
      [site({ readReplyText: async () => '搜索1个关键词 共参考25篇资料' })],
      { open: async () => page.channel },
      { ...fast, replyWaitMs: 200 },
    )
    // 状态行算进度语：本轮以"没有可交回的内容"失败，而不是把这句话当回答交回。
    await expect(collect(runner, round())).rejects.toThrow(/仍未拿到可交回 harness 的内容/u)
  })

  it('接口帧与页面都没有内容时如实说明两处都空', async () => {
    const page = fakePage([drain(['END'], true, ['fetch https://x/api/test/conversation'])])
    const runner = createWebRunner(
      [site({ readReplyText: async () => '' })],
      { open: async () => page.channel },
      { ...fast, replyWaitMs: 40 },
    )
    await expect(collect(runner, round())).rejects.toThrow(/接口帧与页面答案区都没有/u)
  })
})
