/**
 * 网关模型提供器：插件开着，模型服务里就自动出现这些网页模型，用户不用手填渠道。
 *
 * 这一路走的是**和外部渠道完全同一个入口**——本机 127.0.0.1 的 OpenAI 兼容接口，
 * 所以"在选择器里选"和"在渠道里填"行为一致、故障也一致，不存在两套语义要各自维护。
 * 上下文预算直接取站点真实值，不吹大：DSH 按它算压缩，报大了会在真机上溢出。
 */
import { CONTEXT_WINDOW_EXCEEDED_CODE, LlmAdapter, LlmError, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmModelInfo, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import { createSseSplitter, frameJson, type SseFrame } from './frames.ts'
import type { GatewayModel } from './server.ts'

export const GATEWAY_PROVIDER = 'awbotdsh-web'

/** 提供器只看这些状态字段。 */
export interface GatewayStatusView {
  readonly running: boolean
  readonly baseUrl: string
  readonly token: string
  readonly catalog: readonly GatewayModel[]
  /** 已列在目录里但取证未补齐的站点：选中能看见，调用时给下一步动作。 */
  readonly pending?: readonly { id: string; reason: string }[]
}

/** 依赖注入：真实装配由插件给，单测替换掉 fetch 就能钉住行为。 */
export interface GatewayProviderDeps {
  readonly status: () => GatewayStatusView
  readonly ensureStarted?: (() => Promise<unknown>) | undefined
  readonly fetchImpl?: ((input: string, init: RequestInit) => Promise<Response>) | undefined
  readonly logger?: ((message: string) => void) | undefined
}

/** 外部 JSON 不可信：只按用到的字段判形状。 */
interface MessageLike {
  readonly role?: unknown
  readonly content?: unknown
}

interface ToolCallDraft {
  index: number
  id: string
  name: string
  args: string
}

function textOfBlock(block: unknown): string {
  if (typeof block === 'string') return block
  if (block === null || typeof block !== 'object') return ''
  const entry = block as Record<string, unknown>
  // reasoning 是模型自己的想法，不该回灌成用户可见正文。
  if (entry.type === 'text' && typeof entry.text === 'string') return entry.text
  if (entry.type === 'tool-result' && typeof entry.output === 'string') return entry.output
  return ''
}

function textOfContent(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map(textOfBlock).filter(Boolean).join('\n')
  if (content === null || content === undefined) return ''
  return JSON.stringify(content)
}

/**
 * harness 消息 → OpenAI 消息：**原样透传，不做任何内容判断**。
 *
 * 这一路是传输层，不是上下文治理层。DSH 已经根据工作区算好了该发给模型什么
 * （系统提示、历史、工具定义、工作区快照、附件投影、上一轮工具结果），
 * 适配器再按"哪些算用户真话、哪些算注入旁白"去筛一遍，就是在替代 harness 决策——
 * 结果会是模型收到的内容既不是 harness 组装的，也不是用户写的。
 *
 * 只做两件纯格式的事：把内容块折成文本（站点输入框只吃字符串），以及丢弃空正文。
 * @param options - 本轮生成参数。
 * @returns 可直接进请求体的消息序列。
 */
export function toOpenAiMessages(options: GenerateOptions): { readonly role: string; readonly content: string }[] {
  const messages = Array.isArray(options.messages) ? options.messages as readonly MessageLike[] : []
  const out: { role: string; content: string }[] = []
  for (const message of messages) {
    const role = typeof message.role === 'string' ? message.role : 'user'
    const content = textOfContent(message.content)
    if (content === '') continue
    out.push({ role, content })
  }
  return out
}

/** 一次流式响应的累积状态；单独抽出来才好在单测里逐帧钉住。 */
interface PumpState {
  text: string
  started: boolean
  toolCalls: ToolCallDraft[]
  toolDone: boolean
  usage?: { inputTokens: number; outputTokens: number }
}

function numberOf(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/**
 * 把一帧 SSE 翻成 DSH 的流式块。
 * @param frame - 已切好的帧。
 * @param state - 本轮累积状态（就地更新）。
 * @returns 该帧产生的块；与形状不符的帧被忽略，不猜内容。
 */
export function pumpFrame(frame: SseFrame, state: PumpState): StreamChunk[] {
  const { json } = frameJson(frame)
  if (json === null || typeof json !== 'object' || Array.isArray(json)) return []
  const entry = json as Record<string, unknown>
  const out: StreamChunk[] = []

  const usage = entry.usage
  if (usage !== null && typeof usage === 'object') {
    const value = usage as Record<string, unknown>
    state.usage = { inputTokens: numberOf(value.prompt_tokens), outputTokens: numberOf(value.completion_tokens) }
  }

  const choices = entry.choices
  if (!Array.isArray(choices) || choices.length === 0) return out
  const first: unknown = choices[0]
  if (first === null || typeof first !== 'object') return out
  const choice = first as Record<string, unknown>

  const delta = choice.delta
  if (delta !== null && typeof delta === 'object') {
    const part = delta as Record<string, unknown>
    if (typeof part.content === 'string' && part.content !== '') {
      const chunks: StreamChunk[] = []
      if (!state.started) {
        state.started = true
        chunks.push({ type: 'block-start', index: 0, blockType: 'text' })
      }
      state.text += part.content
      chunks.push({ type: 'text-delta', index: 0, text: part.content })
      out.push(...chunks)
    }
    if (Array.isArray(part.tool_calls)) {
      for (const item of part.tool_calls) {
        if (item === null || typeof item !== 'object') continue
        const call = item as Record<string, unknown>
        const fn = call.function
        const detail = fn !== null && typeof fn === 'object' ? fn as Record<string, unknown> : {}
        const index = numberOf(call.index)
        const found = state.toolCalls.find(entry2 => entry2.index === index)
        const id = typeof call.id === 'string' ? call.id : ''
        const name = typeof detail.name === 'string' ? detail.name : ''
        const args = typeof detail.arguments === 'string' ? detail.arguments : ''
        if (found === undefined) state.toolCalls.push({ index, id, name, args })
        else {
          if (id !== '') found.id = id
          if (name !== '') found.name = name
          found.args += args
        }
      }
    }
  }

  if (choice.finish_reason === 'tool_calls') state.toolDone = true
  return out
}

/** 非 2xx 的说明文本：只取网关给的 message，绝不把响应正文整段带进日志。 */
async function failureText(response: Response): Promise<string> {
  try {
    const value = await response.json() as { error?: { message?: unknown } }
    const message = value.error?.message
    return typeof message === 'string' && message !== '' ? message : '网关返回了错误状态'
  } catch {
    return '网关返回了错误状态'
  }
}

function statusHint(status: number, message: string): string {
  if (status === 401) return '缺少或错误的网关密钥：请重新复制设置 → 浏览器设置 → 网页模型 里的 Key'
  if (status === 404) return '模型不在网关的站点表里：' + message
  if (status === 413) return '上下文超出站点预算：' + message
  if (status === 429) return '站点在限流，稍后再试：' + message
  return message
}

function abortish(signal: AbortSignal | undefined, error: unknown): boolean {
  if (signal !== undefined && signal.aborted) return true
  return error instanceof Error && (error.name === 'AbortError' || error.message === 'aborted')
}

/**
 * 把本地网关接成 DSH 的模型提供方。
 */
export class GatewayLlmAdapter extends LlmAdapter {
  private readonly fetchImpl: (input: string, init: RequestInit) => Promise<Response>

  constructor(private readonly deps: GatewayProviderDeps) {
    super()
    const injected = deps.fetchImpl
    // 绑定 this 交给全局 fetch：直接当回调传会让实现要求合法的 this。
    this.fetchImpl = injected ?? ((input: string, init: RequestInit) => fetch(input, init))
  }

  /** 目录注册要用当前网关地址；未监听时返回空串，由调用方省掉 defaultBaseURL。 */
  statusForDirectory(): GatewayStatusView {
    return this.deps.status()
  }

  override providerInfo(provider: string) {
    return { id: provider, name: '网页模型网关（AWBotDSH）' }
  }

  override listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    const status = this.deps.status()
    const pending = new Map((status.pending ?? []).map(item => [item.id, item.reason]))
    return Promise.resolve(status.catalog.map((model) => {
      const blocked = pending.get(model.id)
      return {
        provider,
        id: model.id,
        name: model.name,
        description: blocked !== undefined
          ? blocked
          : model.toolCalls === false
            ? '仅适合问答：该站的工具调用未实测通过（实测会被站点自己的任务模式接管），'
              + '文件编辑类任务请改用已实测通过的站点（如 DeepSeek 网页）'
            : status.running
              ? '走本机 ' + status.baseUrl.replace('http://', '') + ' 的协议网关，复用已登录的网页对话，工具调用已实测'
              : '网关未启动：请在 设置 → 浏览器设置 → 指纹窗口 打开并登录该站点，再看设置面板的原因说明',
        inputModalities: ['text'],
      }
    }))
  }

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    const found = this.deps.status().catalog.find(item => item.id === model)
    if (found === undefined) throw new LlmError('模型不在网关的站点表里：' + model, 'UNKNOWN_MODEL')
    return Promise.resolve({
      provider,
      id: found.id,
      name: found.name,
      inputModalities: ['text'],
      // 站点真实预算，不许吹大：DSH 按它决定压缩时机。
      context: { contextWindow: found.contextWindow },
    })
  }

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const signal = options.signal
    if (signal !== undefined && signal.aborted) throw new LlmError('请求已取消', 'ABORTED')
    // 启动期端口被占不算死症：每次请求前再试一次，用户不需要重启客户端。
    const ensure = this.deps.ensureStarted
    if (ensure !== undefined) await ensure().catch(() => undefined)

    const status = this.deps.status()
    if (!status.running || status.baseUrl === '') {
      throw new LlmError('本地模型网关没在监听：多数是本机还没有已登录的指纹窗口，原因见设置 → 浏览器设置 → 网页模型', 'UNKNOWN')
    }

    let response: Response
    try {
      response = await this.fetchImpl(status.baseUrl + '/chat/completions', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + status.token, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: options.model,
          messages: toOpenAiMessages(options),
          ...(options.tools === undefined || options.tools.length === 0 ? {} : { tools: options.tools }),
          stream: true,
        }),
        ...(signal === undefined ? {} : { signal }),
      })
    } catch (error: unknown) {
      if (abortish(signal, error)) throw new LlmError('请求已取消', 'ABORTED')
      const message = error instanceof Error ? error.message : String(error)
      throw new LlmError('本地模型网关不可达：' + message, 'UNKNOWN')
    }

    if (!response.ok) {
      const message = statusHint(response.status, await failureText(response))
      // 站点输入装不下 = 上下文超限：按这个码交回去，harness 的 compaction 会自动压缩并重试
      // （compaction-basic 监听 agent/request-error 上的 CONTEXT_WINDOW_EXCEEDED）。
      // 我们依旧不截断内容——压不压、压多少由 DSH 决定。
      if (response.status === 413) throw new LlmError(message, CONTEXT_WINDOW_EXCEEDED_CODE)
      throw new LlmError(message, 'UNKNOWN')
    }
    const body = response.body
    if (body === null) throw new LlmError('本地模型网关没有返回流', 'UNKNOWN')

    const state: PumpState = { text: '', started: false, toolCalls: [], toolDone: false }
    const splitter = createSseSplitter()
    const decoder = new TextDecoder()
    const reader = body.getReader()
    let aborted = false
    try {
      for (;;) {
        const read = await reader.read()
        if (read.done) break
        const rawValue: unknown = read.value
        if (rawValue === undefined) continue
        for (const frame of splitter.push(decoder.decode(rawValue as Uint8Array, { stream: true }))) {
          for (const chunk of pumpFrame(frame, state)) yield chunk
        }
      }
      for (const frame of splitter.flush()) {
        for (const chunk of pumpFrame(frame, state)) yield chunk
      }
    } catch (error: unknown) {
      if (abortish(signal, error)) {
        aborted = true
        throw new LlmError('请求已取消', 'ABORTED')
      }
      const message = error instanceof Error ? error.message : String(error)
      throw new LlmError('读取网关流式响应失败：' + message, 'UNKNOWN')
    } finally {
      if (!aborted) await reader.cancel().catch(() => undefined)
    }

    if (state.toolDone || state.toolCalls.length > 0) {
      for (const call of state.toolCalls) {
        yield { type: 'tool-call-delta', index: call.index, id: ToolCallId(call.id), name: call.name, argumentsDelta: call.args }
        yield {
          type: 'block-end',
          index: call.index,
          block: { type: 'tool-call', id: ToolCallId(call.id), name: call.name, arguments: call.args },
        }
      }
      if (state.toolCalls.length === 0) throw new LlmError('网关说要用工具，但没给出工具参数', 'UNKNOWN')
      if (state.usage !== undefined) yield { type: 'usage', usage: { inputTokens: state.usage.inputTokens, outputTokens: state.usage.outputTokens } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }

    if (state.text === '') {
      throw new LlmError('这一轮没有产出正文：可能未登录、站点排队超时或页面改版', 'UNKNOWN')
    }
    if (state.usage !== undefined) yield { type: 'usage', usage: { inputTokens: state.usage.inputTokens, outputTokens: state.usage.outputTokens } }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: state.text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
