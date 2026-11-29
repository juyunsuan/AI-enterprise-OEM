import { randomUUID } from 'node:crypto'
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

function message(role: 'system' | 'user', text: string): Record<string, unknown> {
  return {
    id: randomUUID(),
    role,
    content: [{ type: 'text', text }],
    source: role === 'system' ? { kind: 'system-prompt' } : { kind: 'user' },
  }
}

export function createLlmRunner(ctx: any, readSettings: () => DramaSettings): LlmRunner {
  function selection(): TextSelection {
    const fallback = ctx.agentDefaultModel?.currentSelection?.()
    const picked = selectionOf(readSettings(), fallback)
    if (!picked) {
      throw new Error('尚未配置文本模型：请到 Harness「设置 → 模型」选择一个默认模型，或在「视频/短剧」设置里绑定文本模型')
    }
    return picked
  }

  async function complete(input: CompleteInput): Promise<string> {
    const picked = selection()
    const signal = input.signal ?? new AbortController().signal
    const messages = [message('system', input.system), message('user', input.user)]
    const call = await ctx.llm.prepareCall({ ...picked, maxTokens: input.maxTokens ?? 12000 }, signal)
    let output = ''
    let finish: any = null
    for await (const chunk of call.stream({ ...call.config, messages, tools: [], signal })) {
      signal.throwIfAborted()
      if (chunk.type === 'text-delta') output += chunk.text
      if (chunk.type === 'finish') finish = chunk.reason
    }
    if (finish?.kind !== 'stop') {
      const detail = finish?.error?.message || finish?.message || finish?.kind || '流中断'
      throw new Error(`文本模型未正常完成：${detail}`)
    }
    const text = output.trim()
    if (!text) throw new Error(`文本模型 ${picked.provider}/${picked.model} 返回了空内容`)
    return text
  }

  async function json<T>(input: CompleteInput): Promise<T> {
    const text = await complete(input)
    return parseJsonReply<T>(text)
  }

  return { selection, complete, json }
}

export function parseJsonReply<T>(text: string): T {
  const raw = String(text || '').trim()
  if (!raw) throw new Error('模型返回为空，无法解析 JSON')
  const candidates: string[] = []
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced?.[1]) candidates.push(fenced[1].trim())
  candidates.push(raw)
  const balanced = extractBalanced(raw)
  if (balanced) candidates.push(balanced)
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as T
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
    const char = text[index]!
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
