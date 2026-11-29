/**
 * 本地 OpenAI 兼容网关：DSH 用现成的 `openai-completions` 渠道填 baseURL + key 就能接，不改 DSH 代码。
 *
 * 只监听 127.0.0.1；每个客户端连接一个随机令牌（沿用网页桥的发牌方式）。
 * 上游"网页站点"通过注入的 runner 提供，本文件不碰浏览器，便于单测与替换。
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createHash, randomUUID } from 'node:crypto'
import {
  commitTurn,
  messageKey,
  newConversationId,
  planTurn,
  type LedgerContext,
  type LedgerMessage,
  type LedgerState,
} from './ledger.ts'
import { visibleTurns } from './payload.ts'
import {
  parseToolOutcome,
  renderToolProtocol,
  stripMarkers,
  toDescriptors,
  type ToolDescriptor,
} from './tools.ts'

/** 一个可被选择的网页模型。 */
export interface GatewayModel {
  readonly id: string
  readonly name: string
  /** 该站的工具调用是否在真机实测通过；未证实的站点会在模型列表里说明，避免选中后才发现。 */
  readonly toolCalls?: boolean
  /** 站点真实上下文预算；不许吹大，DSH 按它算压缩（见方案 §5.6）。 */
  readonly contextWindow: number
}

/** 上游 runner 需要的本轮信息；`pending` 是账本算出的增量载荷。 */
export interface RoundRequest {
  readonly model: GatewayModel
  /** 账本算出的增量载荷；站点会话未被证实或被站点自己换掉时，执行器改用 `full`。 */
  readonly pending: readonly LedgerMessage[]
  /**
   * 本轮输入侧的完整序列。只有执行器能看见站点会话状态，所以"发多少"由它决定，
   * 服务端不靠重试来补救——一轮就要正确。
   */
  readonly full: readonly LedgerMessage[]
  /**
   * 本轮可用工具（DSH 中立形态或 OpenAI 形态均可）。带工具时网关缓冲整段再判协议，
   * 不把标记或半截 JSON 流式漏给调用方——与参考实现一致，也是 DSH 能执行的前提。
   */
  readonly tools: readonly ToolDescriptor[]
  /** 工具协议提示文本：由网关生成，执行器把它拼进本轮载荷。 */
  readonly toolProtocol: string
  readonly conversationId: string
  readonly signal: AbortSignal
  /**
   * 账本上一轮记下的站点会话 id；空串表示未证实，runner 应预见到本轮会整段重发。
   */
  readonly expectedSiteSession: string
  /**
   * 回报本轮**实际观察到**的站点会话 id；不回报或回报空串，下一轮继续整段重发。
   * 这是"只发增量"的唯一凭据来源，绝不允许由内部计数器臆造。
   */
  readonly reportSiteSession: (sessionId: string) => void
}

/** 站点侧失败：带 HTTP 语义，网关据此回标准 OpenAI 错误。 */
export class GatewayUpstreamError extends Error {
  readonly status: number
  readonly retryAfterSeconds: number | undefined

  /**
   * @param status - 要回给客户端的 HTTP 状态（429 限流、401 需重新登录、502 协议漂移等）。
   * @param message - 面向用户的说明，不含凭据与响应正文。
   * @param retryAfterSeconds - 限流时的建议等待秒数。
   */
  constructor(status: number, message: string, retryAfterSeconds?: number) {
    super(message)
    this.name = 'GatewayUpstreamError'
    this.status = status
    this.retryAfterSeconds = retryAfterSeconds
  }
}

/** 上游站点执行器：产出一段段正文增量。 */
export interface GatewayRunner {
  readonly models: readonly GatewayModel[]
  readonly stream: (request: RoundRequest) => AsyncIterable<string>
}

/** 账本存储：每站一个键位，真实实现落在插件 dataDir，单测用内存版。 */
export interface LedgerStore {
  readonly load: (key: string) => Promise<LedgerState | undefined>
  readonly save: (key: string, state: LedgerState) => Promise<void>
}

/** 网关配置。 */
export interface GatewayOptions {
  readonly apiKeys: readonly string[]
  /** 监听端口；省略或 0 由系统分配。固定端口便于 DSH 渠道长期填写，占用时由上层顺延重试。 */
  readonly port?: number
  readonly runner: GatewayRunner
  readonly store: LedgerStore
  readonly now?: () => number
  readonly onError?: (message: string, error: unknown) => void
}

function toolsKeyOf(tools: unknown): string {
  if (!Array.isArray(tools) || tools.length === 0) return 'no-tools'
  return createHash('sha256').update(JSON.stringify(tools)).digest('hex').slice(0, 16)
}

function errorBody(message: string, type: string, code?: string): string {
  return JSON.stringify({ error: { message, type, code: code ?? null, param: null } })
}

function reply(res: ServerResponse, status: number, body: string, type = 'application/json'): void {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' })
  res.end(body)
}

/** 把 OpenAI 消息拆成 system 文本与非 system 序列；外部 JSON 不可信，逐字段判类型。 */
function splitMessages(messages: readonly unknown[]): { system: string; turns: LedgerMessage[] } {
  const systemParts: string[] = []
  const turns: LedgerMessage[] = []
  for (const raw of messages) {
    const entry = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {}
    const role = typeof entry.role === 'string' ? entry.role : 'user'
    const content = typeof entry.content === 'string'
      ? entry.content
      : JSON.stringify(entry.content ?? '')
    if (role === 'system' || role === 'developer') systemParts.push(content)
    else turns.push({ role, content })
  }
  return { system: systemParts.join('\n'), turns }
}

async function readJson(body: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of body) {
    size += (chunk as Buffer).length
    if (size > 8 * 1024 * 1024) throw new GatewayUpstreamError(413, '请求体过大，请压缩上下文后重试')
    chunks.push(chunk as Buffer)
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {}
  } catch {
    throw new GatewayUpstreamError(400, '请求体不是合法 JSON')
  }
}

/**
 * usage 是**本地估算**（约 4 字符/词元），不是站点回传：网页端不给真实用量。
 * DSH 侧有同样的启发式兜底（`llm/token-meter`），所以估算值只降精度、不会算错预算。
 * @param rawMessages - 原始消息序列。
 * @param text - 本轮产出的正文。
 * @returns OpenAI usage 结构。
 */
function usageOf(rawMessages: readonly unknown[], text: string): Record<string, number> {
  const prompt = Math.ceil(JSON.stringify(rawMessages).length / 4)
  const completion = Math.ceil(text.length / 4)
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion }
}

/**
 * 建立请求处理器。
 * @param options - 网关配置。
 * @returns `(req, res)` 处理器，可直接交给 `node:http`。
 */
export function createGatewayHandler(options: GatewayOptions): (req: IncomingMessage, res: ServerResponse) => void {
  const now = options.now ?? (() => Date.now())
  const authorized = (req: IncomingMessage): boolean => {
    const header = req.headers.authorization ?? ''
    const token = header.replace(/^Bearer\s+/i, '').trim()
    return options.apiKeys.length > 0 && options.apiKeys.includes(token)
  }

  return (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname === '/v1/models' && req.method === 'GET') {
      if (!authorized(req)) {  reply(res, 401, errorBody('缺少或错误的 API Key', 'authentication_error')); return }
      reply(res, 200, JSON.stringify({
        object: 'list',
        data: options.runner.models.map(model => ({
          id: model.id, object: 'model', created: Math.floor(now() / 1000), owned_by: 'awbotdsh-web',
        })),
      })); return
    }
    if (url.pathname !== '/v1/chat/completions' || req.method !== 'POST') {
      reply(res, 404, errorBody('接口不存在', 'not_found_error')); return
    }
    if (!authorized(req)) {  reply(res, 401, errorBody('缺少或错误的 API Key', 'authentication_error')); return }

    const controller = new AbortController()
    // 客户端断开即取消：停止取流、不提交账本（半途轮次不能算已发）。
    res.on('close', () => {
      if (!res.writableEnded) controller.abort()
    })

    void (async () => {
      let body: Record<string, unknown>
      try {
        body = await readJson(req)
      } catch (error) {
        const failure = error instanceof GatewayUpstreamError ? error : new GatewayUpstreamError(400, '请求无法解析')
        reply(res, failure.status, errorBody(failure.message, 'invalid_request_error')); return
      }
      /** `model` 来自外部 JSON，可能是对象：只做字符串判定，不 String() 兜底。 */
      const requested = typeof body.model === 'string' ? body.model : ''
      const model = options.runner.models.find(item => item.id === requested)
      if (model === undefined) {
        reply(res, 404, errorBody('模型不可用：' + requested, 'invalid_request_error')); return
      }
      const rawMessages = Array.isArray(body.messages) ? body.messages as readonly unknown[] : []
      const { system, turns } = splitMessages(rawMessages)

      const tools = toDescriptors(Array.isArray(body.tools) ? body.tools as readonly unknown[] : [])
      const toolProtocol = renderToolProtocol(tools)
      const context: LedgerContext = { system, toolsKey: toolsKeyOf(body.tools) }
      /** 账本只看输入侧：把站点自己生成的 assistant 也算进去会让每一轮都"分叉"并全量重发。 */
      const tracked = visibleTurns(turns)
      if (tracked.length === 0) {
        reply(res, 400, errorBody('没有可发送的用户输入', 'invalid_request_error')); return
      }
      const firstTracked = tracked[0]
      if (firstTracked === undefined) {
        reply(res, 400, errorBody('没有可发送的用户输入', 'invalid_request_error')); return
      }
      const ledgerKey = model.id + '|' + messageKey(firstTracked)
      const stream = body.stream === true
      try {
        const previous = await options.store.load(ledgerKey)
        let observedSiteSession = ''
        const plan = planTurn(previous, tracked, context, now(), newConversationId(ledgerKey + ':' + String(now())))
        const deltas: string[] = []
        const usesTools = tools.length > 0
        for await (const delta of options.runner.stream({
          model,
          // 协议文本随本轮载荷发出，但不进消息序列：账本只认请求里的真实消息。
          pending: plan.pending,
          full: tracked,
          tools,
          toolProtocol,
          conversationId: plan.conversationId,
          signal: controller.signal,
          expectedSiteSession: previous?.siteSession ?? '',
          reportSiteSession: (sessionId: string) => { observedSiteSession = sessionId },
        })) {
          deltas.push(delta)
          // 带工具时先收全再判协议：半截标记流出去会让工具永远解析不出来。
          if (usesTools) continue
          if (!stream) continue
          if (!res.headersSent) {
            res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
          }
          // keep-alive 连接上客户端取消不一定触发 res 的 close，写出前再判一次，
          // 否则会把已经没人要的回答继续攒完并落账。
          if (res.destroyed || res.socket?.destroyed === true) {
            controller.abort()
            break
          }
          res.write('data: ' + JSON.stringify({
            id: 'chatcmpl-' + randomUUID().slice(0, 8),
            object: 'chat.completion.chunk',
            created: Math.floor(now() / 1000),
            model: model.id,
            choices: [{ index: 0, delta: { content: delta }, finish_reason: null }],
          }) + '\n\n')
        }
        const raw = deltas.join('')
        if (raw === '') throw new GatewayUpstreamError(502, '站点这轮没有返回正文')
        // 带工具时：协议不合规就明确失败（DSH 对坏 arguments 不报错，会把原文当参数用）。
        const outcome = usesTools ? parseToolOutcome(raw, tools) : undefined
        if (outcome !== undefined && outcome.kind === 'invalid') {
          throw new GatewayUpstreamError(502, '工具调用协议不合规：' + outcome.reason)
        }
        const toolCall = outcome !== undefined && outcome.kind === 'tool-call' ? outcome : undefined
        const text = toolCall === undefined ? stripMarkers(raw) : ''
        // 客户端中途断开：本轮不可信，既不落账也不补齐上下文（下一轮必须整段重发）。
        // keep-alive 下 close 可能不及时，因此同时看断开信号与响应是否已销毁。
        if (!controller.signal.aborted && !res.destroyed) {
          await options.store.save(ledgerKey, commitTurn(previous, plan, tracked, context, now(), observedSiteSession))
        }
        if (stream) {
          if (!res.headersSent) res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
          if (toolCall !== undefined) {
            res.write('data: ' + JSON.stringify({
              id: 'chatcmpl-tool',
              object: 'chat.completion.chunk',
              created: Math.floor(now() / 1000),
              model: model.id,
              choices: [{
                index: 0,
                delta: {
                  tool_calls: [{
                    index: 0,
                    id: 'call_' + createHash('sha256').update(toolCall.name + toolCall.argumentsJson).digest('hex').slice(0, 12),
                    function: { name: toolCall.name, arguments: toolCall.argumentsJson },
                  }],
                },
                finish_reason: 'tool_calls',
              }],
              usage: usageOf(rawMessages, text),
            }) + '\n\n')
            res.end('data: [DONE]\n\n')
            return
          }
          res.write('data: ' + JSON.stringify({
            id: 'chatcmpl-final',
            object: 'chat.completion.chunk',
            created: Math.floor(now() / 1000),
            model: model.id,
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            usage: usageOf(rawMessages, text),
          }) + '\n\n')
          res.end('data: [DONE]\n\n')
          return
        }
        const message = toolCall === undefined
          ? { role: 'assistant', content: text }
          : {
            role: 'assistant',
            content: null,
            tool_calls: [{
              id: 'call_' + createHash('sha256').update(toolCall.name + toolCall.argumentsJson).digest('hex').slice(0, 12),
              type: 'function',
              function: { name: toolCall.name, arguments: toolCall.argumentsJson },
            }],
          }
        reply(res, 200, JSON.stringify({
          id: 'chatcmpl-final', object: 'chat.completion', created: Math.floor(now() / 1000), model: model.id,
          choices: [{
            index: 0,
            message,
            finish_reason: toolCall === undefined ? 'stop' : 'tool_calls',
          }],
          usage: usageOf(rawMessages, text),
        }))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        options.onError?.('网关轮次失败', error)
        if (controller.signal.aborted) {
          // 客户端已断开：无需回写，半途轮次不提交账本。
          if (!res.writableEnded) res.end()
          return
        }
        const failure = error instanceof GatewayUpstreamError ? error : undefined
        const status = failure?.status ?? 502
        if (res.headersSent) {
          res.write('data: ' + JSON.stringify({ error: { message, type: 'upstream_error' } }) + '\n\n')
          res.end('data: [DONE]\n\n')
          return
        }
        res.writeHead(status, {
          'content-type': 'application/json',
          ...(failure?.retryAfterSeconds === undefined ? {} : { 'retry-after': String(failure.retryAfterSeconds) }),
        })
        res.end(errorBody(message, failure === undefined ? 'upstream_error' : 'server_error'))
      }
    })()
  }
}

/**
 * 启动网关监听（仅 127.0.0.1，端口由系统分配）。
 * @param options - 网关配置。
 * @returns 实际端口与关闭函数；监听失败会 reject，不会假装起来了。
 */
export async function startGateway(options: GatewayOptions): Promise<{ readonly port: number; readonly close: () => Promise<void> }> {
  const server = createServer(createGatewayHandler(options))
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 0, '127.0.0.1', () => { resolve() })
  })
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  if (port === 0) throw new Error('网关没能拿到监听端口')
  return {
    port,
    close: () => new Promise<void>((resolve) => { server.close(() =>{  resolve() }) }),
  }
}
