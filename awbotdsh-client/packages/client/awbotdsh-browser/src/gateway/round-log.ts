/**
 * 轮次日志：把每轮的过程性事实写进插件数据目录，供事后分析。
 *
 * 只有最终报错是不够的——"没有产出正文"可能是没发出去、发了没回、回了但字段取错，
 * 这三种的修法完全不同。这里记下每次排空的阶段事实（收到多少字、听到几个端点、
 * 是否结束、中继报错），再记一条本轮总结，问题就能定位到具体环节。
 * 内容只写度量与端点路径，不写页面正文，也不写任何凭据。
 */
import { appendFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const FILE = 'rounds.log'
const MAX_BYTES = 512 * 1024

export interface RoundLogger {
  readonly event: (line: Record<string, unknown>) => void
}

/**
 * 建立轮次日志器。
 * @param dir - 网关数据目录（账本同层）。
 * @returns 事件写入器；写盘失败只静默跳过，绝不影响本轮问答。
 */
export function createRoundLogger(dir: string): RoundLogger {
  let ready = false
  return {
    event: (line) => {
      try {
        if (!ready) {
          mkdirSync(dir, { recursive: true })
          ready = true
        }
        try {
          if (statSync(join(dir, FILE)).size > MAX_BYTES) {
            writeFileSync(join(dir, FILE), '', 'utf8')
          }
        } catch {
          // 文件还不存在，首次写入时创建
        }
        appendFileSync(join(dir, FILE), JSON.stringify({ at: new Date().toISOString(), ...line }) + String.fromCharCode(10), 'utf8')
      } catch {
        // 日志通道故障不能影响问答
      }
    },
  }
}
