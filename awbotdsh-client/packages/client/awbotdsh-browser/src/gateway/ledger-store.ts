/**
 * 账本落盘：一个 JSON 文件 + 原子替换。
 *
 * 写临时文件再 `rename`：进程被杀或磁盘满时不会留下半截 JSON，最坏情况是回到上一次的账本，
 * 而不是让下一轮读到损坏文件后无法判断"哪些历史已经发过"。
 */
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { LedgerState } from './ledger.ts'
import type { LedgerStore } from './server.ts'

/** 文件名放在插件数据目录下，与网页桥令牌、配方覆盖同层。 */
export const LEDGER_FILE_NAME = 'web-model-ledger.json'

function isState(value: unknown): value is LedgerState {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return typeof record.conversationId === 'string'
    && typeof record.contextKey === 'string'
    && Array.isArray(record.sentKeys)
    && record.sentKeys.every(key => typeof key === 'string')
    && typeof record.updatedAt === 'number'
}

/**
 * 建立文件账本。
 * @param directory - 存放账本文件的目录。
 * @param file - 文件名；测试可注入。
 * @returns 网关用的账本存储。
 */
export function createFileLedgerStore(directory: string, file: string = LEDGER_FILE_NAME): LedgerStore {
  const path = join(directory, file)
  let cache: Record<string, LedgerState> | undefined
  let loading: Promise<Record<string, LedgerState>> | undefined
  let signature = ''
  let pending: Promise<void> = Promise.resolve()

  async function readDisk(): Promise<Record<string, LedgerState>> {
    try {
      const parsed: unknown = JSON.parse(await readFile(path, 'utf8'))
      if (typeof parsed !== 'object' || parsed === null) return {}
      const out: Record<string, LedgerState> = {}
      for (const [key, value] of Object.entries(parsed)) {
        // 单条损坏只丢这一条，不拖垮整个账本，也不静默改写其它键。
        if (isState(value)) out[key] = value
      }
      return out
    } catch {
      return {}
    }
  }

  async function stamp(): Promise<string> {
    try {
      const info = await stat(path)
      return String(Math.round(info.mtimeMs)) + ':' + String(info.size)
    } catch {
      return ''
    }
  }

  async function loadCache(): Promise<Record<string, LedgerState>> {
    // 文件被别的实例改过就必须重读：设置面板、诊断脚本这类"第二个视图"读到陈旧缓存会误判。
    const current = await stamp()
    if (cache === undefined || current !== signature) {
      // 共享同一个读盘 Promise：各自发起读盘时，后到的赋值会把前面已写入的对象整块丢掉。
      loading ??= readDisk()
      cache = await loading
      loading = undefined
      signature = current
    }
    return cache
  }

  function persist(): Promise<void> {
    // 串行化写出，并在真正落盘时才取快照：并发保存因此收敛到同一份最终状态。
    pending = pending.then(async () => {
      await mkdir(directory, { recursive: true })
      const temporary = path + '.' + String(process.pid) + '.tmp'
      await writeFile(temporary, JSON.stringify(cache ?? {}, null, 2) + '\n', 'utf8')
      await rename(temporary, path)
      signature = await stamp()
    }).catch((error: unknown) => {
      // 落盘失败只影响下次启动的连续性，不能把正在进行的轮次带崩。
      console.warn('网关账本落盘失败', error instanceof Error ? error.message : error)
    })
    return pending
  }

  return {
    load: async (key) => {
      const state = (await loadCache())[key]
      // 返回浅拷贝：调用方拿到快照，改不到内部缓存。
      return state === undefined ? undefined : { ...state, sentKeys: [...state.sentKeys] }
    },
    save: async (key, state) => {
      const current = await loadCache()
      current[key] = state
      await persist()
    },
  }
}
