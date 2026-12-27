/**
 * 系统「用 AWBotDSH 打开」的文件分发基座（Client 半）。
 *
 * 系统（Windows 右键菜单 / 文件关联、macOS Finder、命令行参数）把本机文件路径交给
 * 桌面主进程，主进程排队后经 `window.dshDesktop.openFiles` 暴露给渲染端。
 * 页面里可能有多个功能插件（智慧生态、创作……），队列只能被消费一次，
 * 因此由本基座独占消费，再按扩展名把路径分发给登记的功能插件：
 * - `ctx.openWithAwbotdsh.register({ id, extensions, handler })` 登记支持的扩展名；
 * - 同一路径交给第一个登记的、支持该扩展名的处理器；
 * - 没有处理器认领时，经 `ctx.contextMenus.notify` 或文案通道给出可行动提示。
 *
 * 没有桌面桥（纯 Web 打开）时仍可登记与调用 `openPaths`，系统入口只是不存在。
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { NS, type LinkKey } from '../locales.ts'

/** 一个功能插件登记的文件打开处理器。 */
export interface OpenWithHandler {
  /** 处理器标识（用于提示与调试）。 */
  readonly id: string
  /** 支持的扩展名（小写、无点，如 `docx`、`psd`）。 */
  readonly extensions: readonly string[]
  /**
   * 打开这些本机文件。
   * @param paths - 绝对路径，全部属于本处理器登记的扩展名。
   * @returns 处理完成或拒绝；拒绝原因会作为可行动提示展示。
   */
  readonly handler: (paths: readonly string[]) => void | Promise<void>
}

/** 登记入口（ctx.openWithAwbotdsh）。 */
export interface OpenWithFacade {
  /**
   * 登记一个处理器。
   * @returns 注销函数。
   */
  readonly register: (input: OpenWithHandler) => () => void
  /** 直接打开一批本机路径（应用内右键菜单等入口用同一分发）。 */
  readonly openPaths: (paths: readonly string[]) => Promise<void>
  /** 当前所有已登记处理器支持的扩展名（小写、无点），用于应用内右键菜单判断是否显示入口。 */
  readonly supportedExtensions: () => readonly string[]
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** 「用 AWBotDSH 打开」文件分发基座。 */
    openWithAwbotdsh: OpenWithFacade
  }
}

/** 桌面主进程暴露的最小桥（仅桌面端存在）。 */
interface DesktopOpenFilesBridge {
  take(): Promise<string[]>
  subscribe(listener: () => void): () => void
}

/** 读取桌面桥的 openFiles 面；纯 Web 或旧桌面壳返回 undefined。 */
export function desktopOpenFilesBridge(): DesktopOpenFilesBridge | undefined {
  const scope = globalThis as { dshDesktop?: { openFiles?: Partial<DesktopOpenFilesBridge> } }
  const bridge = scope.dshDesktop?.openFiles
  if (bridge === undefined || typeof bridge.take !== 'function' || typeof bridge.subscribe !== 'function') return undefined
  return bridge as DesktopOpenFilesBridge
}

/** 取路径的小写无点扩展名。 */
export function extensionOfPath(path: string): string {
  const base = path.split(/[\\/]/u).pop() ?? ''
  const dot = base.lastIndexOf('.')
  return dot <= 0 ? '' : base.slice(dot + 1).toLowerCase()
}

/** 把路径按登记的处理器分组；返回未认领的路径。 */
export function dispatchPaths(
  handlers: ReadonlyMap<string, OpenWithHandler>,
  paths: readonly string[],
): { tasks: Array<{ handler: OpenWithHandler; paths: string[] }>; unhandled: string[] } {
  const grouped = new Map<OpenWithHandler, string[]>()
  const unhandled: string[] = []
  for (const path of paths) {
    const extension = extensionOfPath(path)
    let owner: OpenWithHandler | undefined
    for (const candidate of handlers.values()) {
      if (candidate.extensions.includes(extension)) { owner = candidate; break }
    }
    if (owner === undefined) {
      unhandled.push(path)
      continue
    }
    const list = grouped.get(owner)
    if (list === undefined) grouped.set(owner, [path])
    else list.push(path)
  }
  return {
    tasks: Array.from(grouped.entries()).map(([handler, list]) => ({ handler, paths: list })),
    unhandled,
  }
}

/** 没有处理器认领时的可行动提示（跟随界面语言）。 */
function unsupportedText(t: (key: LinkKey, vars?: Record<string, unknown>) => string, path: string): string {
  const extension = extensionOfPath(path)
  return t('openFiles.unsupported', { extension: extension === '' ? path : `.${extension}` })
}

/**
 * 没有处理器认领的路径在通知前的等待时长：插件按异步顺序加载，
 * 启动参数里的文件可能在处理器登记之前到达。
 */
export const UNHANDLED_NOTICE_DELAY_MS = 300

/**
 * 安装文件分发基座：提供 ctx.openWithAwbotdsh，并在桌面端订阅系统打开请求。
 * @param ctx - 客户端上下文根。
 */
export function apply(ctx: Context): void {
  const handlers = new Map<string, OpenWithHandler>()
  /** 等待认领的路径：处理器登记前先留着，登记后再分发。 */
  const pending: string[] = []
  let noticeTimer: ReturnType<typeof setTimeout> | undefined
  const t = ctx.locale.bind(NS)
  const notify = (text: string, success = false): void => {
    const menus = ctx.get('contextMenus') as { notify?: (text: string, success?: boolean) => void } | undefined
    if (typeof menus?.notify === 'function') menus.notify(text, success)
    else console.warn(text)
  }
  const run = async (tasks: Array<{ handler: OpenWithHandler; paths: string[] }>): Promise<void> => {
    for (const task of tasks) {
      try {
        await task.handler.handler(task.paths)
      } catch (error) {
        notify(error instanceof Error ? error.message : String(error))
      }
    }
  }
  const flush = (notifyUnhandled: boolean): void => {
    if (pending.length === 0) return
    const { tasks, unhandled } = dispatchPaths(handlers, pending)
    pending.length = 0
    pending.push(...unhandled)
    if (notifyUnhandled) {
      for (const path of pending.splice(0, pending.length)) notify(unsupportedText(t, path))
    }
    void run(tasks)
  }
  const scheduleNotice = (): void => {
    if (noticeTimer !== undefined) clearTimeout(noticeTimer)
    if (pending.length === 0) return
    noticeTimer = setTimeout(() => {
      noticeTimer = undefined
      flush(true)
    }, UNHANDLED_NOTICE_DELAY_MS)
  }
  const receive = (paths: readonly string[]): void => {
    let added = 0
    for (const raw of paths) {
      const path = typeof raw === 'string' ? raw.trim() : ''
      if (path === '' || pending.includes(path)) continue
      pending.push(path)
      added += 1
    }
    if (added === 0) return
    flush(false)
    scheduleNotice()
  }
  const openPaths = async (paths: readonly string[]): Promise<void> => {
    const list = paths.filter(path => typeof path === 'string' && path.trim() !== '')
    if (list.length === 0) return
    const { tasks, unhandled } = dispatchPaths(handlers, list)
    for (const path of unhandled) notify(unsupportedText(t, path))
    await run(tasks)
  }
  const facade: OpenWithFacade = {
    register: (input) => {
      if (handlers.has(input.id)) throw new Error(`openWithAwbotdsh: handler id "${input.id}" is already registered`)
      const entry: OpenWithHandler = {
        id: input.id,
        extensions: input.extensions.map(item => item.replace(/^\./u, '').toLowerCase()),
        handler: input.handler,
      }
      handlers.set(entry.id, entry)
      // 处理器登记后立刻尝试认领积压的路径。
      flush(false)
      scheduleNotice()
      return () => { handlers.delete(entry.id) }
    },
    openPaths: paths => openPaths(paths),
    supportedExtensions: () => Array.from(new Set(Array.from(handlers.values()).flatMap(handler => handler.extensions))).sort(),
  }
  ctx.effect(() => ctx.provide('openWithAwbotdsh', facade), 'awbotdsh-api-link: open with dispatcher')
  ctx.effect(() => () => { if (noticeTimer !== undefined) clearTimeout(noticeTimer) }, 'awbotdsh-api-link: open with timers')
  const bridge = desktopOpenFilesBridge()
  if (bridge === undefined) return
  let draining = false
  let drainAgain = false
  const drain = (): void => {
    if (draining) {
      // 正在读取时又来了新文件：读完后再取一次，避免丢失这次信号。
      drainAgain = true
      return
    }
    draining = true
    void bridge.take()
      .then((paths) => { receive(paths) })
      .catch((error: unknown) => { console.warn('desktop open-files failed', error) })
      .finally(() => {
        draining = false
        if (drainAgain) {
          drainAgain = false
          drain()
        }
      })
  }
  ctx.effect(() => {
    const dispose = bridge.subscribe(drain)
    // 启动时队列里可能已有启动参数里的文件。
    drain()
    return dispose
  }, 'awbotdsh-api-link: desktop open-files subscription')
}
