/**
 * DeepSeek 网页流解析（结构来自 2026-11-23/24 取证：`forensics/deepseek-patch-*.json`）。
 *
 * 站点用的是"紧凑 JSON-Patch"，`o` 有三种实测取值：
 * - `APPEND` 配 `p = response/fragments/<下标>/content`：正文逐字追加，后续**只带 `v`** 的帧沿用该路径；
 * - `BATCH`：结构快照（搜索片段、回答片段元数据），**不参与正文续写路径**——
 *   早期实现让 BATCH 的 `p`（值为 `response`）覆盖了续写路径，导致整段正文被判到无效路径而丢弃；
 * - `SET` 配 `p = response/status`：状态变化，DONE 即结束。
 * `event: ready` 给回合锚点 id，`event: close` 收尾；`title/update_session` 不进正文。
 */
import { frameJson, type SseFrame } from '../frames.ts'

/** 解析产物：回合锚点、正文增量、状态与结束。 */
export type DeepSeekEvent =
  | { readonly kind: 'anchor'; readonly requestId: string; readonly responseId: string }
  | { readonly kind: 'text'; readonly delta: string }
  | { readonly kind: 'status'; readonly status: string }
  | { readonly kind: 'done'; readonly reason: 'status' | 'close' | 'stream-end' }

/** 正文补丁路径：`response/fragments/<任意下标>/content`，站点用 `-N` 形式表示追加位置。 */
const CONTENT_PATH = /^response\/fragments\/-?\d+\/content$/
const STATUS_PATH = /^response\/status$/

/** 补丁帧的原始形态：除 `p/o/v` 外还可能有 `request_message_id` 等控制字段，故带索引签名。 */
interface PatchShape {
  readonly p?: unknown
  readonly o?: unknown
  readonly v?: unknown
  readonly [key: string]: unknown
}

/** 只接受 string|number 的 id 字段：对对象做 String() 会得到 `[object Object]`。 */
function idText(value: unknown): string {
  return typeof value === 'number' || typeof value === 'string' ? value.toString() : ''
}

function statusOf(value: Record<string, unknown>): string | undefined {
  const response = value.response
  if (response !== undefined && typeof response === 'object' && response !== null) {
    const nested = (response as Record<string, unknown>).status
    if (typeof nested === 'string') return nested
  }
  return typeof value.status === 'string' ? value.status : undefined
}

/**
 * 建立解析器。逐帧喂入，返回该帧产生的事件；每轮都要新建实例（跨帧状态只在本轮有效）。
 * @returns 解析器：`push` 喂帧、`finish` 收尾、`stats` 给出被忽略的帧数（协议漂移观测点）。
 */
export function createDeepSeekParser(): {
  readonly push: (frame: SseFrame) => DeepSeekEvent[]
  readonly finish: () => DeepSeekEvent[]
  readonly stats: () => { readonly ignoredFrames: number }
} {
  /** 当前正文续写路径；只有 `APPEND` 到 `/content` 才设置，BATCH 不改它。 */
  let contentPath = ''
  let ignored = 0
  let finished = false

  function patch(entry: PatchShape): DeepSeekEvent[] {
    const events: DeepSeekEvent[] = []
    const path = typeof entry.p === 'string' ? entry.p : undefined
    const op = typeof entry.o === 'string' ? entry.o : undefined

    if (typeof entry.v === 'string') {
      if (path !== undefined) {
        if (CONTENT_PATH.test(path) && op === 'APPEND') {
          contentPath = path
          events.push({ kind: 'text', delta: entry.v })
          return events
        }
        if (STATUS_PATH.test(path)) {
          events.push({ kind: 'status', status: entry.v })
          return events
        }
        ignored += 1
        return events
      }
      // 续写帧：沿用本轮最近一次正文路径声明。
      if (contentPath !== '') events.push({ kind: 'text', delta: entry.v })
      else ignored += 1
      return events
    }

    if (entry.v !== undefined && entry.v !== null && typeof entry.v === 'object') {
      // BATCH / 对象快照：可能内含子操作数组，也可能直接是 response 状态对象。
      if (Array.isArray(entry.v)) {
        // BATCH 的 `p` 不参与正文续写路径；其状态变化由子操作 `{p:'status',v:'DONE'}` 给出。
        for (const item of entry.v) {
          if (item !== null && typeof item === 'object') events.push(...childPatches(path ?? '', item as PatchShape))
        }
        if (events.length === 0) ignored += 1
        return events
      }
      events.push(...objectEvents(entry.v as Record<string, unknown>))
      if (events.length === 0) ignored += 1
      return events
    }

    // 没有 `v` 的帧：顶层控制信息（回合 id、状态等）。
    events.push(...objectEvents(entry))
    if (events.length === 0) ignored += 1
    return events
  }

  /** 子操作路径：站点的子项 `p` 是相对父路径的（`fragments/-1/content` 之于 `response`）。 */
  function childPatches(parent: string, child: PatchShape): DeepSeekEvent[] {
    const joined = typeof child.p === 'string'
      ? (parent === '' ? child.p : parent.replace(/\/$/, '') + '/' + child.p)
      : parent
    return patch({ p: joined === '' ? undefined : joined, o: child.o, v: child.v })
  }

  function objectEvents(value: Record<string, unknown>): DeepSeekEvent[] {
    const events: DeepSeekEvent[] = []
    const requestId = idText(value.request_message_id)
    const responseId = idText(value.response_message_id)
    if (requestId !== '' || responseId !== '') events.push({ kind: 'anchor', requestId, responseId })
    const status = statusOf(value)
    if (status !== undefined) events.push({ kind: 'status', status })
    return events
  }

  return {
    push: (frame) => {
      if (finished) return []
      if (frame.event === 'close') {
        finished = true
        return [{ kind: 'done', reason: 'close' }]
      }
      const { json } = frameJson(frame)
      if (json === undefined) return []
      const entries = Array.isArray(json) ? json : [json]
      const events: DeepSeekEvent[] = []
      for (const entry of entries) {
        if (entry !== null && typeof entry === 'object') events.push(...patch(entry as PatchShape))
        else ignored += 1
      }
      for (const event of events) {
        if (event.kind === 'status' && /DONE|FINISH|COMPLETE/i.test(event.status)) {
          finished = true
          events.push({ kind: 'done', reason: 'status' })
          break
        }
      }
      return events
    },
    finish: () => {
      if (finished) return []
      finished = true
      return [{ kind: 'done', reason: 'stream-end' }]
    },
    stats: () => ({ ignoredFrames: ignored }),
  }
}
