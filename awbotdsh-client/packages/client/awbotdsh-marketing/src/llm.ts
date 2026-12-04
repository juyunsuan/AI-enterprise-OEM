import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type { MessageId, RequestMessage } from '@deepseek-ai/dsh-llm'
import type { MarketingSettings, TextSelection } from './types.ts'

export interface CompleteInput {
  system: string
  user: string
  maxTokens?: number
  signal?: AbortSignal
}

export interface ModelOption {
  id: string
  name: string
}

export interface ProviderOption {
  id: string
  name: string
  models: ModelOption[]
  /** platform＝AWBotDSH 连接平台后同步的「模型设置」渠道；local＝本机自己加的非平台供应商。 */
  source: 'platform' | 'local'
}

/** 平台同步的供应商 id：awbotdsh-platform（授权默认模型）与 awbotdsh-platform-<渠道>。 */
export function isPlatformProviderId(id: string): boolean {
  return id === 'awbotdsh-platform' || id.startsWith('awbotdsh-platform-')
}

export interface ModelCatalog {
  providers: ProviderOption[]
  defaultSelection: TextSelection | null
}

export interface LlmRunner {
  catalog(): Promise<ModelCatalog>
  /** 显式选择优先；否则用设置里的解析模型；再回退宿主默认模型。 */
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

/** 宿主模型网关封装：插件只做选择与调用，不接触任何密钥。 */
export function createLlmRunner(ctx: Context, readSettings: () => MarketingSettings): LlmRunner {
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
      throw new Error('尚未配置文本模型：请先在平台「模型服务 → 模型设置」配置渠道，连接 AWBotDSH 后到「营销工具 → GEO → 模型绑定」同步平台模型并绑定')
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
      providers.push({
        id: provider.id,
        name: provider.name || provider.id,
        models,
        source: isPlatformProviderId(provider.id) ? 'platform' : 'local',
      })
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
  const opener = text[start]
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
