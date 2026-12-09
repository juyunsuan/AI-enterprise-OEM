import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { DramaSettings, TextSelection } from './types.js'
import { selectionOf } from './types.js'

export interface CompleteInput {
  system: string
  user: string
  maxTokens?: number
  signal?: AbortSignal
}

export interface LlmRunner {
  selection(): TextSelection
  complete(input: CompleteInput): Promise<string>
  json<T>(input: CompleteInput): Promise<T>
}

/**
 * 宿主 prepareCall 的入参类型。本包不依赖 @deepseek-ai/dsh-llm，
 * 因此从注入的 Context 上推导，而不是直接引入 brand 类型。
 */
type CallConfig = Parameters<Context['llm']['prepareCall']>[0]
/** prepareCall 解析后的一次性调用句柄。 */
type PreparedCall = Awaited<ReturnType<Context['llm']['prepareCall']>>
/** call.stream 接受的单条消息类型。 */
type StreamMessage = Parameters<PreparedCall['stream']>[0]['messages'][number]
/** 宿主侧消息 id 是 brand string（MessageId），本包不引 brand 依赖，只在构造处收敛。 */
type StreamMessageId = Extract<StreamMessage, { role: 'system' }>['id']

function message(role: 'system' | 'user', text: string): StreamMessage {
  const content = [{ type: 'text' as const, text }]
  // 宿主按 role 区分消息来源，两个分支各自满足对应的消息成员。
  return role === 'system'
    ? { id: randomUUID() as StreamMessageId, role, content, source: { kind: 'system-prompt' as const } }
    : { id: randomUUID() as StreamMessageId, role, content, source: { kind: 'user' as const } }
}

export function createLlmRunner(ctx: Context, readSettings: () => DramaSettings): LlmRunner {
  function selection(): TextSelection {
    const fallback = ctx.agentDefaultModel.currentSelection()
    const picked = selectionOf(readSettings(), fallback)
    if (!picked) {
      throw new Error('尚未配置文本模型：请到 Harness「设置 → 模型」选择一个默认模型，或在「创作」设置里绑定文本模型')
    }
    return picked
  }

  async function complete(input: CompleteInput): Promise<string> {
    const picked = selection()
    const signal = input.signal ?? new AbortController().signal
    const messages = [message('system', input.system), message('user', input.user)]
    const config: CallConfig = {
      provider: picked.provider,
      model: picked.model,
      maxTokens: input.maxTokens ?? 12000,
    }
    // TextSelection.reasoningEffort 在本包是无类型的 unknown；宿主入参要求 brand string
    // （ReasoningEffortId）。保持“是字符串就透传”的原行为，只在宿主 API 入参处收敛。
    if (typeof picked.reasoningEffort === 'string') {
      config.reasoningEffort = picked.reasoningEffort as NonNullable<CallConfig['reasoningEffort']>
    }
    const call = await ctx.llm.prepareCall(config, signal)
    let output = ''
    // 完成原因只有 kind 是契约字段；message 仅作运行时兼容读取。
    let finish: { readonly kind: string; readonly message?: unknown } | null = null
    for await (const chunk of call.stream({ ...call.config, messages, tools: [], signal })) {
      signal.throwIfAborted()
      if (chunk.type === 'text-delta') output += chunk.text
      if (chunk.type === 'finish') finish = chunk.reason
    }
    if (finish?.kind !== 'stop') {
      const detail = finish === null
        ? '流中断'
        : typeof finish.message === 'string' && finish.message ? finish.message : finish.kind
      throw new Error(`文本模型未正常完成：${detail}`)
    }
    const text = output.trim()
    if (!text) throw new Error(`文本模型 ${picked.provider}/${picked.model} 返回了空内容`)
    return text
  }

  async function json<T>(input: CompleteInput): Promise<T> {
    const text = await complete(input)
    return parseJsonReply(text) as T
  }

  return { selection, complete, json }
}

/**
 * Parse the first JSON value found in a model reply.
 * @param text - raw model output, optionally fenced or surrounded by prose.
 * @returns the parsed value, validated by the caller.
 */
export function parseJsonReply(text: string): unknown {
  const raw = text.trim()
  if (!raw) throw new Error('模型返回为空，无法解析 JSON')
  const candidates: string[] = []
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced?.[1]) candidates.push(fenced[1].trim())
  candidates.push(raw)
  const balanced = extractBalanced(raw)
  if (balanced) candidates.push(balanced)
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate)
      return parsed
    } catch {
      // 尝试下一个候选片段
    }
  }
  throw new Error(`模型没有返回合法 JSON。原始内容前 400 字：${raw.slice(0, 400)}`)
}

function extractBalanced(text: string): string | null {
  const objectStart = text.indexOf('{')
  const arrayStart = text.indexOf('[')
  const starts = [objectStart, arrayStart].filter(value => value >= 0)
  if (starts.length === 0) return null
  const start = Math.min(...starts)
  const opener = text.charAt(start)
  const closer = opener === '{' ? '}' : ']'
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < text.length; index += 1) {
    const char = text.charAt(index)
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
      continue
    }
    if (char === opener) depth += 1
    else if (char === closer) {
      depth -= 1
      if (depth === 0) return text.slice(start, index + 1)
    }
  }
  return null
}
