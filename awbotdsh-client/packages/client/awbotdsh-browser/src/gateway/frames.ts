/**
 * SSE 帧切分：中继回传的是任意边界的中文字节片段，帧可能在任何位置被截断，
 * 所以必须跨片段缓冲，只吐出已经完整的帧。
 */

/** 一帧 SSE：事件名（可空）与 data 原文。 */
export interface SseFrame {
  readonly event: string
  readonly data: string
}

/** 切分器状态：未完成的残段留在缓冲里等下一个片段。 */
export interface SseSplitter {
  /** 喂入一段文本，返回本次凑齐的完整帧。 */
  readonly push: (chunk: string) => SseFrame[]
  /** 流结束后强制吐出缓冲里剩下的最后一帧。 */
  readonly flush: () => SseFrame[]
  /** 缓冲里还没成帧的残段长度，用于观测（不暴露正文）。 */
  readonly pendingLength: number
}

/**
 * 建立 SSE 切分器。
 * @param maxPendingChars - 残段上限：超量说明对方不是 SSE 或我们漏了分隔，按错误处理而不是无限攒。
 * @returns 切分器。
 */
export function createSseSplitter(maxPendingChars = 200_000): SseSplitter {
  let buffer = ''
  const take = (): SseFrame[] => {
    const frames: SseFrame[] = []
    let index = buffer.search(/\r?\n\r?\n/)
    while (index >= 0) {
      const block = buffer.slice(0, index)
      buffer = buffer.slice(index).replace(/^\r?\n\r?\n/, '')
      const frame = toFrame(block)
      if (frame) frames.push(frame)
      index = buffer.search(/\r?\n\r?\n/)
    }
    return frames
  }
  return {
    push: (chunk) => {
      if (chunk) buffer += chunk
      if (buffer.length > maxPendingChars) {
        // 没有成帧的超大残段说明流格式与预期不符；丢掉并让上层看门狗判定，不把它当正文。
        buffer = ''
        return []
      }
      return take()
    },
    flush: () => {
      const rest = buffer.trim()
      buffer = ''
      const frame = rest ? toFrame(rest) : undefined
      return frame ? [frame] : []
    },
    get pendingLength() {
      return buffer.length
    },
  }
}

function toFrame(block: string): SseFrame | undefined {
  let event = ''
  const data: string[] = []
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith('event:')) event = line.slice(6).trim()
    else if (line.startsWith('data:')) data.push(line.slice(5).trim())
  }
  if (!event && !data.length) return undefined
  return { event, data: data.join('\n') }
}

/**
 * 尽力解析帧的 data 为 JSON；失败返回 `undefined` 由调用方决定是心跳、注释还是漂移。
 * @param frame - 待解析帧。
 * @returns 解析结果与原始文本。
 */
export function frameJson(frame: SseFrame): { readonly json: unknown; readonly raw: string } {
  if (!frame.data) return { json: undefined, raw: '' }
  try {
    return { json: JSON.parse(frame.data), raw: frame.data }
  } catch {
    return { json: undefined, raw: frame.data }
  }
}
