import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type { MessageId, RequestMessage } from '@deepseek-ai/dsh-llm'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { InsightSettings, TextSelection } from './types.ts'

export interface CompleteInput {
  system: string
  user: string
  maxTokens?: number
  signal?: AbortSignal | undefined
}

export interface ModelOption {
  id: string
  name: string
}

export interface ProviderOption {
  id: string
  name: string
  models: ModelOption[]
}

export interface ModelCatalog {
  providers: ProviderOption[]
  defaultSelection: TextSelection | null
}

export interface LlmRunner {
  catalog(): Promise<ModelCatalog>
  selection(preferred?: TextSelection | null): TextSelection
  complete(input: CompleteInput, preferred?: TextSelection | null): Promise<string>
  json(input: CompleteInput, preferred?: TextSelection | null): Promise<unknown>
}

function message(role: 'system' | 'user', text: string): RequestMessage {
  const id = randomUUID() as MessageId
  return role === 'system'
    ? { id, role, content: [{ type: 'text', text }], source: { kind: 'system-prompt' } }
    : { id, role, content: [{ type: 'text', text }], source: { kind: 'user' } }
}

/** 宿主模型网关封装：插件只做选择与调用，不接触任何密钥，也不自建转发。 */
export function createLlmRunner(ctx: Context, readSettings: () => InsightSettings): LlmRunner {
  function defaultSelection(): TextSelection | null {
    try {
      const picked = ctx.agentDefaultModel.currentSelection()
      return picked.provider && picked.model ? { provider: picked.provider, model: picked.model } : null
    } catch {
      return null
    }
  }

  function selection(preferred?: TextSelection | null): TextSelection {
    const settings = readSettings()
    const picked = preferred?.provider && preferred.model
      ? preferred
      : settings.parserSelection?.provider && settings.parserSelection.model
        ? settings.parserSelection
        : defaultSelection()
    if (!picked) {
      throw new Error('尚未配置文本模型：请到 DSH「设置 → 模型」选择默认模型，或在「智慧分析 → 设置」里绑定模型')
    }
    return picked
  }

  async function catalog(): Promise<ModelCatalog> {
    const providers: ProviderOption[] = []
    for (const provider of ctx.llm.listProviders()) {
      let models: ModelOption[] = []
      try {
        const rows = await ctx.llm.listModels(provider.id)
        models = rows.map(row => ({ id: row.id, name: row.name || row.id }))
      } catch {
        models = []
      }
      providers.push({ id: provider.id, name: provider.name || provider.id, models })
    }
    return { providers, defaultSelection: defaultSelection() }
  }

  async function complete(input: CompleteInput, preferred?: TextSelection | null): Promise<string> {
    const picked = selection(preferred)
    const signal = input.signal ?? new AbortController().signal
    const messages = [message('system', input.system), message('user', input.user)]
    const call = await ctx.llm.prepareCall({ ...picked, maxTokens: input.maxTokens ?? 4000 }, signal)
    let output = ''
    let finish: { kind: string; failure?: { message: string } } | null = null
    for await (const chunk of call.stream({ ...call.config, messages, tools: [], signal })) {
      signal.throwIfAborted()
      if (chunk.type === 'text-delta') output += chunk.text
      if (chunk.type === 'finish') finish = chunk.reason
    }
    if (finish?.kind !== 'stop') {
      const detail = finish?.kind === 'error' || finish?.kind === 'aborted'
        ? finish.failure?.message || finish.kind
        : finish?.kind || '流中断'
      throw new Error(`文本模型未正常完成：${detail}`)
    }
    const text = output.trim()
    if (!text) throw new Error(`文本模型 ${picked.provider}/${picked.model} 返回了空内容`)
    return text
  }

  async function json(input: CompleteInput, preferred?: TextSelection | null): Promise<unknown> {
    return parseJsonReply(await complete(input, preferred))
  }

  return { catalog, selection, complete, json }
}

/** 从模型回复中提取 JSON，容忍代码块与前后解释文字。 */
export function parseJsonReply(text: string): unknown {
  const raw = text.trim()
  if (!raw) throw new Error('模型返回为空，无法解析 JSON')
  const candidates: string[] = []
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced?.[1]) candidates.push(fenced[1].trim())
  candidates.push(raw)
  const start = raw.indexOf('[')
  const end = raw.lastIndexOf(']')
  if (start >= 0 && end > start) candidates.push(raw.slice(start, end + 1))
  const objectStart = raw.indexOf('{')
  const objectEnd = raw.lastIndexOf('}')
  if (objectStart >= 0 && objectEnd > objectStart) candidates.push(raw.slice(objectStart, objectEnd + 1))
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as JsonValue
    } catch {
      continue
    }
  }
  throw new Error('模型返回不是合法 JSON')
}
