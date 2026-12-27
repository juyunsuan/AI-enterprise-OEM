/**
 * 外部文件打开：系统右键「用 AWBotDSH 打开」、文件关联双击与命令行参数。
 *
 * 主进程把来自启动参数、macOS `open-file` 事件、二次启动 `commandLine` 的本机文件路径
 * 放入待处理队列；渲染端经 preload 的 `dshDesktop.openFiles` 取出（take）并订阅新文件信号。
 * 队列有上限，超出的旧路径会被丢弃，避免一次异常启动积压大量路径。
 */
import { existsSync, statSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'

/** 待打开路径队列的上限。 */
export const MAX_PENDING_OPEN_FILES = 50

/** 判断一个路径是否是存在的普通文件。 */
export type FileExistsCheck = (path: string) => boolean

const isFile: FileExistsCheck = (path) => {
  try {
    return existsSync(path) && statSync(path).isFile()
  } catch {
    return false
  }
}

/**
 * 从 Electron 命令行参数里筛出要打开的本机文件路径。
 *
 * 跳过第 0 项（可执行文件）、以 `-` 开头的开关、以及不存在的路径；
 * 相对路径按 `cwd` 解析后判断。
 * @param commandLine - `process.argv` 或 `second-instance` 事件的 `commandLine`。
 * @param cwd - 解析相对路径的基准目录。
 * @param fileExists - 可注入的文件存在判断，测试用。
 * @returns 绝对路径列表，保持命令行顺序。
 */
export function filePathsFromCommandLine (
  commandLine: readonly string[],
  cwd: string = process.cwd(),
  fileExists: FileExistsCheck = isFile,
): string[] {
  const paths: string[] = []
  for (const raw of commandLine.slice(1)) {
    if (typeof raw !== 'string') continue
    const value = raw.trim()
    if (!value || value.startsWith('-')) continue
    // 协议地址与 URL 不是本机文件。
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) continue
    const candidate = isAbsolute(value) ? value : resolve(cwd, value)
    if (!fileExists(candidate)) continue
    if (!paths.includes(candidate)) paths.push(candidate)
  }
  return paths
}

/**
 * 待打开文件队列：主进程写入，渲染端一次性取出。
 */
export class OpenFileQueue {
  private paths: string[] = []

  /**
   * 追加待打开路径；同一路径不重复入队，超过上限时丢弃最旧的。
   * @param inputs - 文件路径（相对路径不会被接受，由调用方先规整为绝对路径）。
   * @returns 实际新增的路径数。
   */
  push (inputs: readonly string[]): number {
    let added = 0
    for (const input of inputs) {
      if (typeof input !== 'string' || !input.trim()) continue
      const path = input.trim()
      if (!isAbsolute(path)) continue
      if (this.paths.includes(path)) continue
      this.paths.push(path)
      added += 1
    }
    while (this.paths.length > MAX_PENDING_OPEN_FILES) this.paths.shift()
    return added
  }

  /** 取出全部待打开路径并清空队列。 */
  take (): string[] {
    const taken = this.paths
    this.paths = []
    return taken
  }

  /** 当前待打开路径数量。 */
  size (): number {
    return this.paths.length
  }
}
