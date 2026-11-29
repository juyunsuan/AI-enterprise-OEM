/**
 * web-chat 提供方：把「网页对话」接成 DSH 的 LlmAdapter。
 *
 * 模型 id：
 *   web-<site>       内置浏览器优先，指纹窗口不可用时回退本机 Chrome；
 *   local-web-<site> 强制走本机 Chrome 的桥接扩展。
 *
 * 翻译原则——一次模型请求由六部分拼装，这一路只送第【4】部分「本轮用户消息」：
 *   【1】系统提示词：不发。网页站点自己的人设由页面决定，我们的 Agent 约束对它没有意义；
 *   【2】历史对话：不发。网页对话自己记得上文，重放只会重复计费、把输入框撑爆；
 *   【3】工具定义：不发。网页模型没有工具通道，装了也执行不了，
 *       所以这一路适合纯问答，不适合重工具的 Agent 任务；
 *   【4】本轮用户消息：只发这个，即用户这一轮真正敲进去的文字（含同轮追加的插话）；
 *       超出输入框预算时按 harness 自己的剪枝口径处理（见 prune.ts）；
 *   【5】工作区上下文：不发。harness 会把时间、时区、目录快照等旁白注入成
 *       user 角色消息（source.kind 不是 'user'）或并进最近一条 user 正文，
 *       那是给模型看的说明，不是提问，发出去就会答非所问；
 *   【6】工具返回结果：不发。往往是整篇文件正文，喂进网页只会带偏答案。
 *
 * 附件不在这里自己拼说明：模型 id 声明 inputModalities=['text'] 之后，harness 在
 * 适配器边界之前就把 file 换成 handle text、image 换成纯文本模型的占位文本
 * （packages/llm/llm/src/index.ts 的 projectFilesToText / projectImagesForTextModel），
 * 这一路拿到的正文和其他大模型 API 拿到的完全同源。
 */

import { LlmAdapter, LlmError } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, GenerateOptions, LlmModelInfo, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { Asker } from './ask.ts'
import { codePointLength, budgetFor, pruneText, resolvePruneConfig } from './prune.ts'
import type { Recipe } from './recipes.ts'

const PROVIDER = 'web-chat'
const AUTO_PREFIX = 'web-'
const LOCAL_PREFIX = 'local-web-'
/** 同一条真人提问之外的插话，共用的整轮上限只能给最新一条留够。 */
const CONTINUATION = '请继续上面的话题。'

function blockText(block: ContentBlock | undefined): string {
  if (!block) return ''
  if (block.type === 'text') return String(block.text || '')
  // reasoning 是模型自己的想法，不发；file/image 到这一路时已被 harness 投影成 text。
  return ''
}

/**
 * 【5】工作区上下文有时不单独成消息，而是并进最近一条 user 正文（harness 的时间、
 * 时区、目录快照就是这么写的）。真人打的话不会以这几句开头，按行剔掉是安全的。
 */
const INJECTED_HEADS = [
  'Time sampled while preparing turn',
  'Browser time zone for this request',
  'Elapsed since the preceding ',
]

function stripInjected(text: string): string {
  return text
    .split('\n')
    .filter(line => !INJECTED_HEADS.some(head => line.trim().startsWith(head)))
    .join('\n')
    .trim()
}

/** 一条真人消息的正文：原话照原样，只剔掉并进来的旁白，不改写、不重组。 */
function questionTextOf(message: any): string {
  const blocks: ContentBlock[] = Array.isArray(message?.content) ? message.content : []
  return stripInjected(blocks.map(blockText).filter(Boolean).join('\n'))
}

/**
 * 【4】本轮用户消息的边界：真人这一轮敲进去的那几句，永远排在上一条 assistant 回复之后
 * （harness 先把上一轮的回答落进 history，再追加本轮提问），所以「最后一条 assistant
 * 之后的真人消息」就是这一轮问的内容。
 *
 * 这里不能靠进程内的「发没发过」游标：中途从别的模型切到网页模型、客户端重启、
 * 会话换了进程，游标都是空的，整段历史会被当成「没发过」一次性拼进输入框——
 * 用户打一句「你是什么大模型」，网页收到的却是前面十几轮的提问。边界只看消息数组本身，
 * 无状态，任何重启和切换都不会让它退化成重放历史。
 */
function turnStart(messages: readonly any[]): number {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === 'assistant') return index + 1
  }
  return 0
}

export class WebChatAdapter extends LlmAdapter {
  constructor(
    private readonly recipes: Recipe[],
    private readonly asker: Asker,
  ) {
    super()
  }

  override providerInfo(provider: string) {
    return { id: provider, name: '网页模型（AWBotDSH）' }
  }

  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    const out: LlmModelInfo[] = []
    for (const recipe of this.recipes) {
      out.push({
        provider,
        id: AUTO_PREFIX + recipe.id,
        name: recipe.name + '（网页）',
        description: '复用已登录的网页对话，只发当前问题；内置浏览器优先，未就绪时回退本机 Chrome',
      })
    }
    for (const recipe of this.recipes) {
      out.push({
        provider,
        id: LOCAL_PREFIX + recipe.id,
        name: recipe.name + '（本机 Chrome）',
        description: '强制走本机 Chrome 的桥接扩展',
      })
    }
    return out
  }

  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    const recipe = this.recipeOf(model)
    return {
      provider,
      id: model,
      name: recipe ? recipe.name : model,
      // 网页对话框只能收文字，如实声明，让 harness 用其他路由同一套投影把附件换成文字。
      inputModalities: ['text'],
      // 网页对话自己带上下文，不需要 harness 再压缩一遍；把容量声明宽一些，
      // 切换模型时就不会被迫调用「切换前那个模型」做上下文压缩（那会消耗该渠道余额，
      // 余额为 0 时直接卡住切换）。实际发出去的内容仍受本站点的剪枝预算约束。
      context: { contextWindow: 262144 },
    }
  }

  private recipeOf(model: string): Recipe | undefined {
    const id = model.startsWith(LOCAL_PREFIX)
      ? model.slice(LOCAL_PREFIX.length)
      : model.startsWith(AUTO_PREFIX)
        ? model.slice(AUTO_PREFIX.length)
        : model
    return this.recipes.find(item => item.id === id)
  }

  /** 组装要送进网页的那段文字：只取【4】本轮用户消息，边界见 turnStart。 */
  private buildPrompt(options: GenerateOptions, recipe: Recipe): string {
    const messages = options.messages || []
    const fresh: string[] = []
    for (const message of messages.slice(turnStart(messages))) {
      if ((message as any).role !== 'user') continue
      const kind = (message as any).source && (message as any).source.kind
      // 【5】注入的旁白角色也是 user，只认 source.kind 是 'user'（或没有 source 的裸提问）。
      if (kind !== undefined && kind !== 'user') continue
      const text = questionTextOf(message)
      if (text) fresh.push(text)
    }
    if (!fresh.length) return CONTINUATION
    return this.packTurn(fresh, recipe)
  }

  /**
   * 一轮里的每条真人提问各自按预算剪枝（和 harness 对每条工具结果单独剪枝一致）；
   * 拼起来仍超整轮预算时，最新的保持不动，较早的再剪一遍，装不下的直接不送并说明数量。
   */
  private packTurn(texts: readonly string[], recipe: Recipe): string {
    const list = texts.filter(Boolean)
    const cfg = budgetFor(recipe)
    if (!cfg.enabled) return list.join('\n\n')
    const items = list.map(text => pruneText(text, cfg))
    if (codePointLength(items.join('\n\n')) <= cfg.thresholdChars) return items.join('\n\n')

    const out: string[] = []
    let rest = cfg.thresholdChars
    let skipped = 0
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const item = items[index] ?? ''
      if (index === items.length - 1) {
        out.unshift(item)
        rest -= codePointLength(item) + 2
        continue
      }
      if (rest < 200) {
        skipped += 1
        continue
      }
      const packed = codePointLength(item) <= rest
        ? item
        : pruneText(list[index] ?? '', resolvePruneConfig({ thresholdChars: rest }))
      out.unshift(packed)
      rest -= codePointLength(packed) + 2
    }
    if (skipped) out.unshift('（更早的 ' + String(skipped) + ' 条提问因长度限制没有同步过来。）')
    return out.join('\n\n')
  }

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    if (options.signal && options.signal.aborted) throw new LlmError('请求已取消', 'ABORTED')
    const recipe = this.recipeOf(options.model)
    if (!recipe) throw new LlmError('未知网页模型：' + options.model, 'UNKNOWN_MODEL')
    const forceLocal = options.model.startsWith(LOCAL_PREFIX)
    const prompt = this.buildPrompt(options, recipe)

    let text = ''
    try {
      const result = await this.asker.ask(recipe, prompt, { forceLocal, signal: options.signal })
      text = String(result.text || '').trim()
    } catch (error) {
      if ((options.signal && options.signal.aborted) || (error as Error).message === 'aborted') {
        throw new LlmError('请求已取消', 'ABORTED', { cause: error as Error })
      }
      throw new LlmError((error as Error).message || '网页问答失败', 'UNKNOWN', { cause: error as Error })
    }
    if (options.signal && options.signal.aborted) throw new LlmError('请求已取消', 'ABORTED')
    if (!text) throw new LlmError('网页没有返回内容：可能未登录、页面改版或被风控', 'UNKNOWN')

    yield { type: 'block-start', index: 0, blockType: 'text' }
    for (let index = 0; index < text.length; index += 240) {
      yield { type: 'text-delta', index: 0, text: text.slice(index, index + 240) }
    }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'usage', usage: { inputTokens: estimateTokens(prompt), outputTokens: estimateTokens(text) } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(String(text || '').length / 3))
}

export const WEB_CHAT_PROVIDER = PROVIDER
