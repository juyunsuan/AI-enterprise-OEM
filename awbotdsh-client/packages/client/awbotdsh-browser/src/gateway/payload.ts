/**
 * 载荷组装：决定"哪些消息需要发给网页站点"以及"发出去的那一段长什么样"。
 *
 * 站点会话里已经有它自己生成的 assistant 回答；DSH 下一次请求又会把 assistant 回显带回来。
 * 若把这些也算进账本，每一轮都会被判定为"历史分叉"而全量重发——这正是必须避免的错误记账。
 * 所以账本只看**输入侧**（user 与 tool 结果），assistant 一律不发。
 */
import type { LedgerMessage } from './ledger.ts'

/** 需要发给站点的角色：用户指令与工具结果；assistant 由站点自己产生，不参与对账。 */
const VISIBLE_ROLES = new Set(['user', 'tool'])

/**
 * 取出站点对本轮上下文真正缺少的部分。
 * @param turns - OpenAI 请求里的完整消息序列（已去掉 system）。
 * @returns 只看输入侧的消息序列，作为账本与增量计算的依据。
 */
export function visibleTurns(turns: readonly LedgerMessage[]): LedgerMessage[] {
  return turns.filter(message => VISIBLE_ROLES.has(message.role))
}

/**
 * 把待发内容折成站点能吃的单段文本：多条消息带角色标头，单条用户消息直接发出。
 * @param pending - 账本算出的待发增量。
 * @returns 送进网页输入框的文本。
 */
export function composePayload(pending: readonly LedgerMessage[]): string {
  if (pending.length === 0) return ''
  if (pending.length === 1 && pending[0]?.role === 'user') return pending[0].content
  return pending.map(message => `【${message.role === 'tool' ? '工具结果' : message.role}】\n${message.content}`).join('\n\n')
}

/**
 * 输入长度守卫：站点对输入框有硬上限（取证：文心 `maxlength=20000`），
 * 超限必须**明确报错**，不能截断后假装发全了——截断会让模型答非所问，比失败更难诊断。
 * @param payload - 折好的待发文本。
 * @param maxChars - 站点输入上限；`0` 表示尚未取证，不拦截。
 * @returns 可发送文本；超限时抛错。
 */
export function guardPayload(payload: string, maxChars: number): string {
  if (maxChars > 0 && payload.length > maxChars) {
    throw new Error(`本轮载荷 ${payload.length} 字，超过该站点输入上限 ${maxChars}（站点输入框硬上限）。上下文该不该压由 harness 的 compaction 决定：请在会话里触发压缩或新建会话后重试——网关不自行截断，否则模型收到的不是你让 harness 组装的内容。`)
  }
  return payload
}

/** 分段标记：让站点知道这不是新问题，而是同一段上下文的一部分。 */
export function chunkMarker(index: number, total: number): string {
  return String.fromCharCode(10) + '（上下文分段 ' + String(index + 1) + '/' + String(total) + '，先只回复"收到"，不要展开分析）' + String.fromCharCode(10)
}

/**
 * 把载荷切成若干段，顺序拼接后与原文完全一致（标记不算内容，最后一段不带标记）。
 *
 * 这是传输映射：站点的输入框装不下 DSH 组装的一整个报文时，分段送比截断诚实——
 * 截断会让模型看到一半内容，分段看到的就是全部内容。
 * @param text - 待发文本。
 * @param maxChars - 单段上限。
 * @returns 分段列表；切不开（单段上限太小）时返回一段原文，交给上层继续处理。
 */
export function splitPayload(text: string, maxChars: number): string[] {
  if (maxChars <= chunkMarker(0, 2).length + 100 || text.length <= maxChars) return [text]
  const limit = maxChars - chunkMarker(0, 2).length
  const parts: string[] = []
  let rest = text
  while (rest.length > limit) {
    // 优先在换行处断开，退而求其次在空格/句号处断，最后硬切：保住可读性也保住顺序。
    let cut = rest.lastIndexOf(String.fromCharCode(10), limit)
    if (cut < limit * 0.5) cut = rest.lastIndexOf(' ', limit)
    if (cut < limit * 0.5) cut = rest.lastIndexOf('。', limit)
    if (cut < limit * 0.5) cut = limit
    parts.push(rest.slice(0, cut + 1))
    rest = rest.slice(cut + 1)
  }
  if (rest !== '') parts.push(rest)
  return parts
}
