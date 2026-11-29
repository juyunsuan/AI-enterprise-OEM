/**
 * 会话账本：把 OpenAI 的「每次全量消息」映射到网页站点的「有状态增量会话」。
 *
 * 站点只接受一句增量输入（DeepSeek 的 `prompt`、文心的 `message.query[0].data.text.query`），
 * 而 DSH 每步都重发完整历史；不对账就会重复灌历史、把上下文搅乱——这正是上一版翻车的地方。
 * 判定口径：已发序列是当前序列的严格前缀才发增量，任何分叉（改历史、换 system、换工具集）
 * 一律新建会话全量重发；条目数或存活时长超上限同样新建，避免远端会话无限膨胀。
 */

import { createHash } from 'node:crypto'

/** OpenAI 消息里影响上下文的两个字段；其余字段（如 name）不参与对账。 */
export interface LedgerMessage {
  readonly role: string
  readonly content: string
}

/** 一个站点对一轮对话的上下文指纹来源：system 与工具集变了就必须新会话。 */
export interface LedgerContext {
  readonly system: string
  readonly toolsKey: string
}

/** 账本里已发到远端会话的部分。 */
export interface LedgerState {
  readonly conversationId: string
  readonly contextKey: string
  /** 已发送消息的指纹序列，从第一条起连续。 */
  readonly sentKeys: readonly string[]
  readonly updatedAt: number
  /**
   * 站点自己的会话标识，**只有执行器真的读到才写**。
   * 读不到就无从知道站点是否还带着上一轮上下文，因此只允许整段重发：
   * 少发会让模型答非所问（真机已复现），多发只是慢一点。
   */
  readonly siteSession?: string | undefined
}

/** 本轮该怎么发：`delta` 只发新增、`first` 首轮全量、`fork` 因分叉或超限另起会话。 */
export type TurnPlan =
  | { readonly mode: 'delta'; readonly pending: readonly LedgerMessage[]; readonly conversationId: string }
  | { readonly mode: 'first'; readonly pending: readonly LedgerMessage[]; readonly conversationId: string }
  | {
    readonly mode: 'fork'
    readonly pending: readonly LedgerMessage[]
    readonly conversationId: string
    readonly reason: 'context-changed' | 'history-diverged' | 'entry-limit' | 'age-limit' | 'site-session-unknown'
  }

/** 远端会话的规模上限：超了就不再续用，改新会话（沿用参考实现的 rollover 口径）。 */
export const LEDGER_MAX_ENTRIES = 100
export const LEDGER_MAX_AGE_MS = 2 * 60 * 60 * 1000

/** 会话 id 由账本给出，站点各自的字段名由调用方映射。 */
export function newConversationId(seed: string): string {
  return 'c' + createHash('sha256').update(seed).digest('hex').slice(0, 16)
}

export function contextKeyOf(context: LedgerContext): string {
  return createHash('sha256').update(context.system + '\u0000' + context.toolsKey).digest('hex').slice(0, 16)
}

/** 单条消息指纹：只取角色与正文，避免 id/时间戳之类的传输字段扰动前缀匹配。 */
export function messageKey(message: LedgerMessage): string {
  return createHash('sha256').update(message.role + '\u0000' + message.content).digest('hex').slice(0, 24)
}

function isPrefix(shorter: readonly string[], longer: readonly string[]): boolean {
  if (shorter.length > longer.length) return false
  return shorter.every((key, index) => key === longer[index])
}

/**
 * 规划本轮该往站点发什么。
 * @param state - 该会话当前的账本；`undefined` 表示首轮。
 * @param messages - OpenAI 请求里的完整消息序列（不含 system）。
 * @param context - 本轮 system 与工具集指纹。
 * @param now - 毫秒时间戳，用于存活时长上限。
 * @param conversationId - 本轮拟用的新会话 id（`fork`/首轮时写入结果）。
 * @returns 发送模式与待发增量。
 */
export function planTurn(state: LedgerState | undefined, messages: readonly LedgerMessage[],
  context: LedgerContext, now: number, conversationId: string): TurnPlan {
  const keys = messages.map(message => messageKey(message))
  const contextKey = contextKeyOf(context)
  if (state === undefined) {
    return { mode: 'first', pending: messages.slice(), conversationId }
  }
  if (state.contextKey !== contextKey) {
    return { mode: 'fork', pending: messages.slice(), conversationId, reason: 'context-changed' }
  }
  // 站点会话未证实：整段重发，并沿用内部会话 id（站点侧可能本来就是新对话）。
  if (state.siteSession === undefined || state.siteSession === '') {
    return { mode: 'fork', pending: messages.slice(), conversationId: state.conversationId, reason: 'site-session-unknown' }
  }
  if (state.sentKeys.length >= LEDGER_MAX_ENTRIES) {
    return { mode: 'fork', pending: messages.slice(), conversationId, reason: 'entry-limit' }
  }
  if (now - state.updatedAt > LEDGER_MAX_AGE_MS) {
    return { mode: 'fork', pending: messages.slice(), conversationId, reason: 'age-limit' }
  }
  // 只有「已发序列是新序列的严格前缀」才允许增量；长度相等或中途改写过都算分叉。
  if (!isPrefix(state.sentKeys, keys) || state.sentKeys.length === keys.length) {
    return { mode: 'fork', pending: messages.slice(), conversationId, reason: 'history-diverged' }
  }
  return { mode: 'delta', pending: messages.slice(state.sentKeys.length), conversationId: state.conversationId }
}

/**
 * 一轮发送成功后落账：把本轮发出的消息并入已发序列。
 * @param state - 本轮规划前的账本；`undefined` 表示首轮。
 * @param plan - {@link planTurn} 的结果。
 * @param messages - 本轮请求里的完整消息序列。
 * @param context - 本轮上下文指纹。
 * @param now - 落账时间。
 * @returns 新账本。
 */
export function commitTurn(state: LedgerState | undefined, plan: TurnPlan,
  messages: readonly LedgerMessage[], context: LedgerContext, now: number,
  /** 本轮执行器实际读到的站点会话 id；读不到传空串，下一轮继续整段重发。 */
  siteSession = ''): LedgerState {
  const sentKeys = plan.mode === 'delta' && state !== undefined
    ? [...state.sentKeys, ...plan.pending.map(message => messageKey(message))]
    : messages.map(message => messageKey(message))
  return {
    conversationId: plan.conversationId,
    contextKey: contextKeyOf(context),
    sentKeys,
    updatedAt: now,
    siteSession,
  }
}
