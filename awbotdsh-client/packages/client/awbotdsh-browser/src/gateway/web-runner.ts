/**
 * 真实执行器：把一轮待发内容送进网页，并从中继流里取正文增量。
 *
 * 页面执行面通过 `PageChannel` 注入：生产用 CDP，单测用替身。
 * 只旁听站点自己发出的请求（PoW 与签名头由页面算），我们不实现上游私有算法。
 */
import { stepExpression } from '../webchat/step.ts'
import { liveFlag } from '../narrow.ts'
import { createSseSplitter, type SseFrame } from './frames.ts'
import { chunkMarker, composePayload, guardPayload, splitPayload } from './payload.ts'
import { relayDrainExpression, relayInjectionScript, readRelayDrain } from './relay.ts'
import { GatewayUpstreamError, type GatewayModel, type GatewayRunner, type RoundRequest } from './server.ts'
import { balancedObjectAfter } from './tools.ts'

/** 站点解析器允许对外产生的事件：正文增量、作废已攒正文（换了出处）、结束信号。 */
export type SiteEvent = { kind: 'text'; delta: string } | { kind: 'reset' } | { kind: 'done' }

/**
 * 把解析事件并入待发缓冲。
 * @param events - 一帧（或收尾）产出的事件。
 * @param out - 缓冲：正文增量按序写入。
 * @returns 是否出现结束信号。
 */
/**
 * 把解析事件并入待发缓冲。空串增量不计入：否则一轮全是空字的失败会被当成"有产出"，
 * 网关会回 200 空正文并把这一轮错误地记进账本。
 * @param events - 一帧（或收尾）产出的事件。
 * @param out - 正文缓冲，只收非空增量。
 * @returns 是否看到结束信号。
 */
/**
 * 页面步骤的返回值可能是对象（命中了哪个选择器等）：序列化成人能读的一小段，
 * 直接 String() 会得到 `[object Object]`，报错就等于没写。
 */

/** 输入框是否已经渲染出来（站点是 SPA，URL 命中不等于能输入）。 */
function inputPresentExpression(selectors: readonly string[]): string {
  // 选择器可能带引号或反斜杠，交给 JSON.stringify 转义，不自己拼转义序列。
  const tests = selectors.map(selector => '!!document.querySelector(' + JSON.stringify(selector) + ')')
  return '(() => (' + tests.join(' || ') + '))()'
}

/** 分段后最后一段只需提醒调用格式，完整清单已随前一段送出。 */
const PROTOCOL_TAIL = String.fromCharCode(10)
  + '以上工具清单即本轮可用工具。需要调用时只输出标记内的 JSON，一次一个工具。'

/** 回读输入框里真正留下的字符数。 */
function readInputLengthExpression(selectors: readonly string[]): string {
  const tests = selectors.map(selector => 'document.querySelector(' + JSON.stringify(selector) + ')').join(' || ')
  return '(() => { const el = (' + tests + '); if (!el) return -1;' +
    " return typeof el.value === 'string' ? el.value.length : (el.textContent || '').length })()"
}

/** 站点自己的进度话术：出现这些就说明这一轮还没写完。 */
// 实测 2026-11-24 20:34：文心答案区先写"搜索1个关键词 共参考25篇资料"，
// 这些检索状态行完全符合"比发送前更长、内容已稳定"，不列进进度就得靠长度门槛兜住。
const PROGRESS_PATTERN = new RegExp(['正在搜索', '正在编写', '正在思考', '正在执行', '任务执行中', '生成过程中', '请稍候', '生成中', '结束任务', '大概需要', '0%', '[1-9][0-9]%', '参考资料', '个关键词', '篇资料', '共参考', '联网搜索', '条结果'].join('|'), 'u')

/** 页面回读新增内容的最小字数：低于这个数多半是状态行，不是能交回 harness 的回答。 */
const MIN_REPLY_FRESH_CHARS = 8

function isProgressChatter(text: string): boolean {
  return PROGRESS_PATTERN.test(text)
}

/**
 * 站点自己回的错误信封 → 一句能照着做的话。
 *
 * 取证 2026-11-24：DeepSeek 网页在连续多轮自动化请求后回
 * `{"code":40303,"msg":"CHALLENGE_REQUIRED","data":{"provider":"shumei","expected_mode":"spatial_select"}}`
 * ——HTTP 层正常、流也正常结束，但里面没有正文。只报"协议可能改版"会让人去改解析器，
 * 而真正要做的动作是去指纹窗口把验证点掉。所以这里把错误码翻成动作，认不出的原样带出。
 * @param raw - 本轮中继到的接口原文。
 * @returns 可行动的说明；没有错误信封时为空串。
 */
export function siteErrorDigest(raw: string): string {
  if (raw === '' || raw.indexOf('"msg"') < 0) return ''
  // 错误信封里带嵌套对象（`data.extras.expected_mode`），按"到第一个右花括号为止"截会截出半截 JSON。
  const source = balancedObjectAfter(raw, '"msg"') ?? ''
  if (source === '') return ''
  let parsed: unknown
  try {
    parsed = JSON.parse(source)
  } catch {
    return ''
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return ''
  const entry = parsed as Record<string, unknown>
  const code = typeof entry.code === 'number' ? entry.code : Number(entry.code ?? NaN)
  const msg = typeof entry.msg === 'string' ? entry.msg : ''
  if (!Number.isFinite(code) || code === 0 || msg === '') return ''
  const data = (entry.data !== null && typeof entry.data === 'object' ? entry.data : {}) as Record<string, unknown>
  const extras = (data.extras !== null && typeof data.extras === 'object' ? data.extras : {}) as Record<string, unknown>
  const mode = typeof extras.expected_mode === 'string' ? extras.expected_mode : ''
  const provider = typeof data.provider === 'string' ? data.provider : ''
  if (msg === 'CHALLENGE_REQUIRED' || msg.includes('CAPTCHA') || msg.includes('VERIFY')) {
    return '站点要求人工验证（code=' + String(code) + ' msg=' + msg
      + (provider === '' ? '' : ' 风控=' + provider)
      + (mode === '' ? '' : ' 方式=' + mode) + '）。已把指纹窗口带到前台，请在那里手动完成一次验证再重发本轮——'
      + '这不是解析器的问题，也不是载荷太长。'
  }
  return '站点这一轮返回了错误（code=' + String(code) + ' msg=' + msg + '），没有正文可交回 harness'
}

function throwIfCancelled(signal: AbortSignal): void {
  if (signal.aborted) {
    throw signal.reason instanceof Error ? signal.reason : new Error('网页操作已取消')
  }
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  throwIfCancelled(signal)
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      reject(signal.reason instanceof Error ? signal.reason : new Error('网页操作已取消'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** 点站点自己的"改用对话直接回答"开关（按钮文字精确匹配才点，不猜坐标）。 */
async function clickSwitchToChat(page: PageChannel, signal: AbortSignal): Promise<boolean> {
  const NL = String.fromCharCode(10)
  const expression = [
    '(() => {',
    "  const keys = ['改用对话直接回答', '改用对话回答', '直接对话回答'];",
    "  const nodes = [...document.querySelectorAll('button, [role=button], a, span, div')];",
    '  for (const key of keys) {',
    '    const hit = nodes.find((el) => {',
    '      const t = (el.textContent || "").trim();',
    '      return t === key || (t.length < 24 && t.includes(key));',
    '    });',
    '    if (hit) { hit.click(); return true; }',
    '  }',
    '  return false',
    '})()',
  ].join(NL)
  const clicked = await page.evaluate(expression, signal).catch(() => false)
  return clicked === true
}

function describeStep(value: unknown): string {
  if (typeof value === 'string') return value === '' ? '空' : value.slice(0, 120)
  if (value === null || value === undefined) return '无返回'
  try {
    return JSON.stringify(value).slice(0, 120)
  } catch {
    return typeof value
  }
}

function absorb(events: readonly SiteEvent[], out: string[]): boolean {
  let ended = false
  for (const event of events) {
    if (event.kind === 'done') { ended = true; continue }
    // 解析器换了正文出处：这一段已经攒的不能留——两条流的片段拼起来是一句假话
    // （真机把点赞提示和提问回显连成过"收到你的喜欢啦请用一句话回答……"）。
    // 已经 yield 出去的部分收不回来，所以这一路只在同一次排空内作废。
    if (event.kind === 'reset') { out.length = 0; continue }
    if (event.delta !== '') out.push(event.delta)
  }
  return ended
}

/**
 * 一个站点模型的接入定义。
 *
 * 所有配方站点都会进目录（用户默认就能选到），`ready: false` 的表示取证还没补齐：
 * 选中能用，但真正发起时会返回"该做什么"的说明，而不是让模型凭空猜字段路径。
 */
export interface WebSite {
  readonly model: GatewayModel
  /** 是否已有可用的应答解析器。 */
  readonly ready?: boolean | undefined
  /** 未接入原因与下一步动作，面向用户。 */
  readonly blockedReason?: string | undefined
  /** 命中即旁听的 URL 子串。 */
  readonly matchers: readonly string[]
  readonly inputSelectors: readonly string[]
  readonly sendSelectors: readonly string[]
  /** 输入上限；`0` 表示未取证，不拦截。 */
  readonly maxInputChars: number
  /** 该站点是否支持"同一会话内分多段送上下文"；未经真机证实一律不分段。 */
  readonly chunkedSend?: boolean
  /** 整轮看门狗：从发出到拿到结束的总时限。 */
  readonly roundTimeoutMs: number
  /**
   * 每轮新建一个帧解析器：解析器带跨帧状态（DeepSeek 的补丁沿用上一条 `p`），
   * 共享实例会把上一轮的路径漏进下一轮。
   */
  /**
   * 读取站点自己的会话 id（发送前调用）。
   * 读不到就返回空串：账本据此判定"未证实"，本轮与后续都整段重发，绝不臆造增量。
   */
  readonly readSiteSession?: (page: PageChannel, signal: AbortSignal) => Promise<string>
  /**
   * 回读页面答案区。有些站点的正文不经我们监听的接口送达（文心实测：三个端点的帧里
   * 一个长文本都没有，而 .answer-box 里有 1039 字），此时读 DOM 是唯一诚实的取法。
   */
  readonly readReplyText?: (page: PageChannel, signal: AbortSignal) => Promise<string>
  readonly createParser: (sent?: string) => {
    readonly parse: (frame: SseFrame) => readonly SiteEvent[]
    readonly finish: () => readonly SiteEvent[]
  }
}

/** 页面执行面。 */
export interface PageChannel {
  readonly evaluate: (expression: string, signal?: AbortSignal) => Promise<unknown>
  readonly release: () => Promise<void>
  /** 把该标签带到前台（可选能力）：需要人工验证时，报错得让人看得见那个窗口。 */
  readonly focus?: (signal?: AbortSignal) => Promise<void>
}

/** 打开站点页面的工厂。 */
export interface PageFactory {
  readonly open: (model: GatewayModel, signal?: AbortSignal) => Promise<PageChannel>
}

/** 执行器可选项。 */
/** 每轮排空的观测点：只给规模与状态，不含正文。 */
export interface DrainObservation {
  readonly atMs: number
  /** 本次排空拿到的字符数（中继已把片段拼好）。 */
  readonly chars: number
  readonly done: boolean
  readonly seen: number
  readonly error: string
  readonly pendingFrames: number
  /** 仅诊断用：本段原始流的开头片段（默认不带，避免把正文写进日志）。 */
  readonly preview?: string
}

export interface WebRunnerOptions {
  /** 排空中隔多久取一次页面队列。 */
  readonly pollMs?: number
  /** 等输入框渲染出现的时限，默认 45 秒。 */
  readonly inputWaitMs?: number
  /** 提交动作之间的停顿，让页面框架接住受控输入，默认 600 毫秒。 */
  readonly submitSettleMs?: number
  /** 分段之间等待站点接住的时限，默认 90 秒。 */
  readonly chunkSettleMs?: number
  /** 单次排空评估的失败判定：连续多少次拿不到结构。 */
  readonly maxBadDrains?: number
  readonly now?: () => number
  /** 本轮结束（成功或失败）时回调，用于写轮次日志。 */
  readonly onRoundEnd?: (info: { model: string; chars: number; sawRound: boolean; error: string }) => void
  /** 帧里取不到正文时，等页面答案区出现新内容的时间上限，默认 60 秒。 */
  readonly replyWaitMs?: number
  /** 排空观测回调；诊断用，生产可省略。 */
  readonly observe?: (observation: DrainObservation) => void
  /** 诊断用：观测里附带多少字的原始流开头。省略则不带正文。 */
  readonly previewChars?: number
}

function siteOf(sites: readonly WebSite[], id: string): WebSite {
  const site = sites.find(item => item.model.id === id)
  if (site === undefined) throw new GatewayUpstreamError(404, '该网页站点没有接入定义：' + id)
  return site
}

/**
 * 建立执行器。
 * @param sites - 已取证的站点表。
 * @param factory - 页面工厂。
 * @param options - 轮询与时限。
 * @returns 网关可用的 `GatewayRunner`。
 */
export function createWebRunner(sites: readonly WebSite[], factory: PageFactory,
  options: WebRunnerOptions = {}): GatewayRunner {
  const pollMs = options.pollMs ?? 220
  const chunkSettleMs = options.chunkSettleMs ?? 90_000
  // 受控输入要时间消化 input 事件；测试里注入 0，真机默认 600 毫秒。
  const submitSettleMs = options.submitSettleMs ?? 600
  const maxBadDrains = options.maxBadDrains ?? 3
  const now = options.now ?? (() => Date.now())
  const observe = options.observe

  const stream = async function* (request: RoundRequest): AsyncIterable<string> {
    const site = siteOf(sites, request.model.id)
    const page = await factory.open(site.model, request.signal)
    throwIfCancelled(request.signal)
    const splitter = createSseSplitter()
    let badDrains = 0
    let chars = 0
    let sawRound = false
    let roundError = ''
    let lastReply = ''
    let aborted = false
    let abortReason = ''
    // 帧到了但解析不出正文时，这段原文是唯一的现场：没有它，报错只能说"协议可能改版"，
    // 分不清是站点回了错误文案（次数用尽/需验证）还是字段真换了。
    let rawPeek = ''
    try {
      // 发送前核对站点会话：站点自己起了新对话（或我们从未证实过它的会话）时，
      // 按账本增量发就等于丢上下文，这里直接改发全量——一轮就要正确，不做重试补救。
      const observedBefore = site.readSiteSession === undefined ? '' : await site.readSiteSession(page, request.signal)
      if (observedBefore !== '') request.reportSiteSession(observedBefore)
      const sessionVerified = observedBefore !== '' && observedBefore === request.expectedSiteSession
      const sending = sessionVerified ? request.pending : request.full
      if (sending.length === 0) throw new GatewayUpstreamError(400, '本轮没有可发送的输入')
      // 工具协议文本属于本轮载荷的一部分：长度治理必须把它一起算进去，否则到站点才失败。
      // 超限时明确报错而不是就地截断：上下文该压由 harness 的 compaction 决定，传输层不替它做主。
      // 报错要给出构成，用户才知道是该压缩历史还是该少带附件。
      const body = composePayload(sending)
      // 站点输入框装不下 DSH 组装的一整个报文时：分段送，而不是截断。
      // 分段是纯传输映射——按顺序拼回去就是原文，一个字都不丢。
      // 分段必须把工具清单一起算进去：实测消息 13242 字本身装得下，
      // 但工具清单 9459 字压在最后一段，整段就顶到 22701 > 上限了。
      // 默认不自动分段：实测把上下文切成两轮发送时，站点会把第一段当成独立提问来答
      // （"分段 1/2 未被站点接住"就是这么来的），等于我们替 harness 改了说话方式。
      // 超限时如实报 413，让 DSH 的 compaction 去压缩；只有站点显式声明支持分段才切。
      const overLimit = site.maxInputChars > 0
        && body.length + request.toolProtocol.length > site.maxInputChars
        && site.chunkedSend === true
      // 只有真的超过站点上限才分段；段宽就用站点上限，不自作主张压到几千字——
      // 实测 10778 字的整份载荷本可一次送进 20000 的输入框，却被我切成 4 段引入了新问题。
      const chunks = overLimit ? splitPayload(body + request.toolProtocol, site.maxInputChars) : [body]
      // 填进去之后必须真的提交：回车在某些站点不生效（文心要按发送按钮），
      // 只按回车就会出现"分段没人接"的假超时。中间段与最后一段共用同一套提交动作。
      // 页面是单页应用：URL 到位不代表输入框已渲染。等它出现再填，
      // 否则会把"还没画出来"误判成"选择器对不上"（真机就这么误判过一次）。
      const inputDeadline = now() + (options.inputWaitMs ?? 45_000)
      let inputReady = false
      while (!inputReady && now() < inputDeadline) {
        inputReady = await page.evaluate(inputPresentExpression(site.inputSelectors), request.signal)
          .then(value => value === true).catch(() => {
            throwIfCancelled(request.signal)
            return false
          })
        if (!inputReady) await wait(pollMs, request.signal)
      }
      if (!inputReady) {
        const where = (String(await page.evaluate('location.href', request.signal).catch(() => '')).split('?')[0] ?? '')
        const wall = /sign_in|login|verify|captcha/i.test(where)
        throw new GatewayUpstreamError(502, '页面已打开但输入框没出现（等 '
          + String(Math.round((options.inputWaitMs ?? 45_000) / 1000)) + ' 秒）：当前页面 ' + where
          + (wall ? '，这是登录/验证页——请在 设置 → 浏览器设置 → 指纹窗口 重新登录该站点后重试'
            : '，若已是对话页则可能是站点改版，需要重新取证输入框选择器')
          + '；候选 ' + site.inputSelectors.join(' | '))
      }

      // 填入的文本要被页面框架（React 受控输入）真正接住之后，回车与点击才有意义：
      // 毫秒级连着做完会按下"还被认为是空的"发送键，实测就是填成功却没发出请求。
      const waitUntilKept = async (length: number): Promise<number> => {
        const until = now() + 4_000
        let kept = -1
        for (;;) {
          const read = await page.evaluate(readInputLengthExpression(site.inputSelectors), request.signal).catch(() => {
            throwIfCancelled(request.signal)
            return -1
          })
          kept = typeof read === 'number' ? read : -1
          // 页面读不回可比的字数（不支持或被拦）：继续等也没有信息，直接返回未知。
          if (kept < 0 || kept >= length || now() >= until) return kept
          await wait(200, request.signal)
        }
      }

      const submit = async (value: string): Promise<string> => {
        const filled = await page.evaluate(stepExpression({ op: 'fill', selectors: site.inputSelectors, value }), request.signal)
        const kept = await waitUntilKept(value.length)
        if (kept >= 0 && kept < value.length) {
          throw new GatewayUpstreamError(502, '站点把输入截断了：送入 ' + String(value.length)
            + ' 字，页面实际只剩 ' + String(kept) + ' 字。该站输入框承受不了这么大的分段，'
            + '请把单段调小（当前上限 ' + String(site.maxInputChars) + '）或改用输入预算更高的站点')
        }
        await wait(submitSettleMs, request.signal)
        await page.evaluate(stepExpression({ op: 'press', key: 'Enter' }), request.signal).catch(() => {
          throwIfCancelled(request.signal)
        })
        await wait(submitSettleMs, request.signal)
        if (site.sendSelectors.length > 0) {
          await page.evaluate(stepExpression({ op: 'click', selectors: site.sendSelectors }), request.signal).catch(() => {
            throwIfCancelled(request.signal)
          })
        }
        return describeStep(filled)
      }

      for (let index = 0; index < chunks.length - 1; index += 1) {
        const chunk = chunks[index] ?? ''
        const filled = await submit(chunk + chunkMarker(index, chunks.length))
        // 中间段只要站点接住就行：等这一轮结束，回答内容丢弃，不进本轮正文。
        const chunkDeadline = now() + chunkSettleMs
        let settled = false
        let heard = false
        let retried = false
        while (!settled && now() < chunkDeadline) {
          await wait(pollMs, request.signal)
          const drained = readRelayDrain(await page.evaluate(relayDrainExpression(), request.signal).catch(() => {
            throwIfCancelled(request.signal)
            return null
          }))
          if (drained === null) continue
          if (drained.seen.length > 0) heard = true
          if (drained.done) settled = true
          // 20 秒还没听到请求：再补一次提交动作（页面偶尔要第二次事件才认）
          if (!heard && !retried && now() > chunkDeadline - chunkSettleMs + 20_000) {
            retried = true
            await page.evaluate(stepExpression({ op: 'press', key: 'Enter' }), request.signal).catch(() => {
              throwIfCancelled(request.signal)
            })
            await wait(500, request.signal)
            if (site.sendSelectors.length > 0) {
              await page.evaluate(stepExpression({ op: 'click', selectors: site.sendSelectors }), request.signal).catch(() => {
                throwIfCancelled(request.signal)
              })
            }
          }
        }
        if (!settled) {
          throw new GatewayUpstreamError(504, '上下文分段 ' + String(index + 1) + '/' + String(chunks.length)
            + ' 未被站点接住（输入框阶段=' + filled
            + '，是否听到出站请求=' + (heard ? '是' : '否')
            + '，等待 ' + String(Math.round(chunkSettleMs / 1000)) + ' 秒）。'
            + '本轮共需 ' + String(chunks.length) + ' 段、载荷 ' + String(body.length) + ' 字、站点上限 ' + String(site.maxInputChars) + ' 字。'
            + (heard ? '已听到请求但这一轮没结束：站点排队或回答过长' : '没听到请求：发送按钮/输入框选择器对不上该站点新版页面'))
        }
      }
      const tail = chunks[chunks.length - 1] ?? ''
      let payload: string
      try {
        // 不分段时保持原样（消息 + 完整工具协议）；分段后最后一段就是切好的尾部，
        // 工具清单已随前面的上下文段一起送出去了。
        payload = guardPayload(overLimit ? tail + PROTOCOL_TAIL : tail + request.toolProtocol, site.maxInputChars)
      } catch {
        throw new GatewayUpstreamError(413, '本轮载荷切分后最后一段仍有 ' + String(tail.length + request.toolProtocol.length)
          + ' 字，超过该站点输入上限 ' + String(site.maxInputChars)
          + '（' + String(chunks.length) + ' 段、消息共 ' + String(body.length)
          + ' 字，工具清单 ' + String(request.toolProtocol.length) + ' 字）。'
          + '单条内容本身超限（多半是附件正文太长），分段也救不了：请在 DSH 里压缩或改用输入上限更高的站点。')
      }
      if (payload === '') throw new GatewayUpstreamError(400, '本轮载荷为空')
      // 解析器要知道我们发了什么：响应里会回显这段文本，不排掉就会被当成回答返回。
      const parser = site.createParser(payload)
      const readReply = site.readReplyText === undefined ? undefined : () => site.readReplyText?.(page, request.signal) ?? Promise.resolve('')
      const replyBefore = readReply === undefined ? '' : await readReply().catch(() => '')

      const installed = await page.evaluate(relayInjectionScript(site.matchers), request.signal)
      if (installed === 'no-fetch') throw new GatewayUpstreamError(502, '页面没有可包住的取流入口')
      // 记录发送阶段的真实结果：超时时报"哪一步没成"，而不是笼统一句"可能在排队"。
      // 单次发送与分段发送共用同一个 submit()，避免两条路径行为不一致（截断回读此前只在一边有）。
      let fillState = '未知'
      try {
        fillState = await submit(payload)
      } catch (error: unknown) {
        if (error instanceof GatewayUpstreamError) throw error
        const message = error instanceof Error ? error.message : String(error)
        throw new GatewayUpstreamError(502, '没能把这一轮送进站点：输入框阶段=' + fillState
          + '，错误=' + message + '。通常是页面改版（选择器对不上）或该页还停在登录/引导态')
      }
      const deadline = now() + site.roundTimeoutMs
      while (now() < deadline) {
        throwIfCancelled(request.signal)
        await wait(pollMs, request.signal)
        const drain = readRelayDrain(await page.evaluate(relayDrainExpression(), request.signal).catch(() => {
          throwIfCancelled(request.signal)
          return null
        }))
        if (drain === null) {
          badDrains += 1
          if (badDrains >= maxBadDrains) throw new GatewayUpstreamError(502, '页面中继结构不可信，已停止本轮')
          continue
        }
        badDrains = 0
        if (drain.seen.length > 0) sawRound = true
        if (drain.text !== '') rawPeek = drain.text.slice(0, 600)
        observe?.({
          atMs: now(),
          chars: drain.text.length,
          done: drain.done,
          seen: drain.seen.length,
          error: drain.error,
          pendingFrames: splitter.pendingLength,
          ...(options.previewChars === undefined
            ? {}
            : { preview: drain.text.slice(0, options.previewChars) }),
        })
        if (drain.error !== '' && chars === 0 && !liveFlag(aborted)) {
          // 站点中断了这条流（实测 BodyStreamBuffer was aborted）不代表没答案：
          // 它可能已经把内容写进页面。先记下，继续走后面的页面回读，两处都空才算失败。
          aborted = true
          abortReason = drain.error
        } else if (drain.error !== '' && chars > 0) {
          throw new GatewayUpstreamError(502, '页面取流中断：' + drain.error)
        }
        const out: string[] = []
        let ended = false
        for (const frame of splitter.push(drain.text)) {
          ended = absorb(parser.parse(frame), out) || ended
        }
        // 解析不出东西时先问一句"站点是不是直接报了错"：错误信封该立刻结束本轮并说清动作，
        // 不该再等满 90 秒然后回一句"协议可能改版"。
        if (out.length === 0) {
          const refused = siteErrorDigest(drain.text)
          if (refused !== '') {
            await (page.focus?.(request.signal) ?? Promise.resolve()).catch(() => {
              throwIfCancelled(request.signal)
            })
            throw new GatewayUpstreamError(502, refused)
          }
        }
        if (!ended && !drain.done && !aborted) {
          for (const piece of out) { chars += piece.length; yield piece }
          continue
        }
        for (const frame of splitter.flush()) {
          ended = absorb(parser.parse(frame), out) || ended
        }
        absorb(parser.finish(), out)
        for (const piece of out) { chars += piece.length; yield piece }
        // 发送后站点可能才生成会话 id：再读一次并回报，下一轮才允许增量。
        if (site.readSiteSession !== undefined) {
          const observedAfter = await site.readSiteSession(page, request.signal).catch(() => {
            throwIfCancelled(request.signal)
            return ''
          })
          if (observedAfter !== '') request.reportSiteSession(observedAfter)
        }
        if (chars === 0 && readReply !== undefined) {
          // 帧里没有正文不代表站点没答：轮询页面答案区，出现比本轮开始时更长/不同的内容就取它。
          const replyDeadline = now() + (options.replyWaitMs ?? 60_000)
          lastReply = replyBefore
          while (now() < replyDeadline) {
            await wait(pollMs * 4, request.signal)
            const text = await readReply().catch(() => {
              throwIfCancelled(request.signal)
              return ''
            })
            // 站点会先写进度话术（"正在搜索 …"、"正在编写 …0%"、"请稍候"），
            // 这些不是答案：内容还在变、或带进度特征时继续等，别把它交回 DSH。
            if (text !== lastReply) {
              lastReply = text
              continue
            }
            if (isProgressChatter(text)) continue
            if (text.length > replyBefore.length && text.slice(replyBefore.length).length >= MIN_REPLY_FRESH_CHARS) {
              const fresh = text.slice(replyBefore.length)
              chars += fresh.length
              yield fresh
              break
            }
          }
        }
        if (chars === 0) {
          // 站点把请求接进了自己的"任务模式"（实测文心会自己开文件任务并输出进度语）。
          // 页面上有它自己的"改用对话直接回答"开关——能点就点一次再等结果，而不是把这个动作丢给用户。
          if (lastReply !== '' && isProgressChatter(lastReply)) {
            const switched = await clickSwitchToChat(page, request.signal)
            if (switched) {
              const switchDeadline = now() + (options.replyWaitMs ?? 60_000)
              let switchedText = ''
              while (now() < switchDeadline) {
                await wait(pollMs * 4, request.signal)
                const next = await (readReply?.() ?? Promise.resolve('')).catch(() => {
                  throwIfCancelled(request.signal)
                  return ''
                })
                if (next !== switchedText && next.slice(replyBefore.length).length >= MIN_REPLY_FRESH_CHARS && !isProgressChatter(next)) {
                  const fresh = next.slice(replyBefore.length)
                  chars += fresh.length
                  yield fresh
                  break
                }
                if (next === switchedText && switchedText !== '' && !isProgressChatter(switchedText)) break
                switchedText = next
              }
            }
            if (chars === 0) {
              throw new GatewayUpstreamError(502, '站点把这一轮接进了它自己的任务模式，页面只有进度语（'
                + lastReply.slice(0, 40) + '…），已尝试点击"改用对话直接回答"仍未拿到可交回 harness 的内容。'
                + '文件编辑类任务请改用「DeepSeek（网页）」，那条链路已实测工具调用闭环')
            }
          }
          if (!sawRound) await (page.focus?.() ?? Promise.resolve()).catch(() => undefined)
          throw new GatewayUpstreamError(502, sawRound
            ? '站点这轮没有给出可解析正文（接口帧与页面答案区都没有），协议可能已改版'
              + (aborted ? '；本轮接口流被站点中断：' + abortReason : '')
              + (rawPeek === '' ? '' : '；本轮接口原文（前 300 字）：' + rawPeek.slice(0, 300))
            : '没有观察到本轮出站请求，站点可能仍在登录或验证状态')
        }
        return
      }
      throw new GatewayUpstreamError(504, chars > 0
        ? '站点这轮超时未结束，已保留已收内容并停止'
        : '站点这轮超时没有任何响应，可能在排队或需要人工验证')
    } catch (error: unknown) {
      roundError = error instanceof Error ? error.message : String(error)
      throw error
    } finally {
      // 轮次日志：成功失败都留一行事实，事后能区分"没发出去/发了没回/回了取不到"
      options.onRoundEnd?.({ model: site.model.id, chars, sawRound, error: roundError })
      await page.release().catch(() => undefined)
    }
  }

  return {
    models: sites.map(site => site.model),
    stream,
  }
}
