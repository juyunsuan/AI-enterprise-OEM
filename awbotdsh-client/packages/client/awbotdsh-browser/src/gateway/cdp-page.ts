/**
 * CDP 页面通道：网关用它驱动**我们自己指纹窗口**里的真实页面。
 *
 * 边界：只连本机 `127.0.0.1` 的调试端口，只操作我们自己新建的标签页；
 * 不碰用户本机 Chrome（那条链路没有取证权限，也不该扩权限）。
 */
import { vendorRequire } from '../vendor-loader.ts'
import { GatewayUpstreamError, type GatewayModel } from './server.ts'
import type { PageChannel, PageFactory } from './web-runner.ts'

// vendor 层是无类型标注的 CJS 内核封装，只能在这一处收口成显式签名；
// 其余模块一律通过本文件使用它，避免 any 扩散到网关各处。
interface WsVendor {
  readonly browserSession: (port: number, timeoutMs?: number, targetId?: string, signal?: AbortSignal) => Promise<CdpSession>
  readonly listPages: (port: number, signal?: AbortSignal) => Promise<unknown>
}

const launch = vendorRequire<{ open: (id: string, signal?: AbortSignal) => Promise<unknown>; close: (id: string) => unknown }>('launch.cjs')
const ws = vendorRequire<WsVendor>('ws-client.cjs')

interface CdpSession {
  readonly call: (method: string, params?: object, timeoutMs?: number, signal?: AbortSignal) => Promise<unknown>
  readonly browserCall: (method: string, params?: object, timeoutMs?: number, signal?: AbortSignal) => Promise<unknown>
  readonly close: () => void
}

interface PageEntry {
  readonly id?: string
  readonly targetId?: string
  readonly url?: string
}

/** 建立工厂所需的外部信息（配方与档案选择由上层给，模块本身不认识站点）。 */
export interface CdpPageOptions {
  /** 指纹档案 id：网页模型必须跑在已登录的那个档案上。 */
  readonly profileId: string
  /** 该模型对应的站点首页。 */
  readonly startUrlFor: (model: GatewayModel) => string
  /** 单次页面求值的超时。 */
  readonly evaluateTimeoutMs?: number
  /** 等待站点页面出现的时限。 */
  readonly pageTimeoutMs?: number
  /** 重开窗口后等待调试端口可用的时限，默认 45 秒。 */
  readonly connectWaitMs?: number
  /**
   * 附加到已在运行的内核调试端口（诊断与"窗口已被别的进程持有"的场景）。
   * 不给时由本进程自己开窗口：同一 profile 已有实例时，新起的内核会移交后退出，
   * 因此这种环境下必须走附加模式。
   */
  readonly cdpPort?: number | undefined
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('浏览器操作已取消')
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal)
  return new Promise((resolve, reject) => {
    const timer = setTimeout(done, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      reject(signal?.reason instanceof Error ? signal.reason : new Error('浏览器操作已取消'))
    }
    function done(): void {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function closeOwnedTarget(port: number, targetId: string): Promise<void> {
  if (!targetId) return
  const closer = await ws.browserSession(port, 5000, '', AbortSignal.timeout(5000)).catch(() => null)
  if (closer === null) return
  try {
    await closer.browserCall('Target.closeTarget', { targetId }, 5000, AbortSignal.timeout(5000)).catch(() => undefined)
  } finally {
    closer.close()
  }
}

function portOf(state: unknown): number {
  return Number((state as { cdpPort?: unknown } | null)?.cdpPort ?? 0)
}

/** 只接受 string|number 的 id 字段：对 unknown 直接 String() 会得到 `[object Object]`。 */
function idText(value: unknown): string {
  return typeof value === 'number' || typeof value === 'string' ? value.toString() : ''
}

function targetIdOf(created: unknown): string {
  return idText((created as { targetId?: unknown } | null)?.targetId)
}

/**
 * 建立 CDP 页面工厂。
 * @param options - 档案与站点解析。
 * @returns 每轮新建一个自有标签页、结束时关闭的通道工厂。
 */
export function createCdpPageFactory(options: CdpPageOptions): PageFactory {
  const evaluateTimeoutMs = options.evaluateTimeoutMs ?? 25_000
  const pageTimeoutMs = options.pageTimeoutMs ?? 90_000
  return {
    open: async (model: GatewayModel, signal?: AbortSignal): Promise<PageChannel> => {
      throwIfAborted(signal)
      let cdpPort = options.cdpPort ?? 0
      if (!cdpPort) {
        // 开窗失败通常缺内核或档案被占：说清去哪儿补，不要把底层异常丢给用户。
        let opened: unknown
        try {
          opened = await launch.open(options.profileId, signal)
        } catch (error: unknown) {
          throwIfAborted(signal)
          const message = error instanceof Error ? error.message : String(error)
          throw new GatewayUpstreamError(502, '打不开指纹窗口：' + message + '（在 设置 → 浏览器设置 → 指纹窗口 里确认档案与内核）')
        }
        cdpPort = portOf(opened)
      }
      if (!cdpPort) throw new GatewayUpstreamError(502, '指纹窗口没能提供调试端口')

      // 连不上调试端口基本只有一个原因：档案里记的那个窗口进程已经不在了。
      // 这不是该让用户去点的事——窗口服务本身就是这套插件提供的，所以先自动重开再试一次。
      const connectWhenReady = async (port: number, waitMs: number): Promise<CdpSession> => {
        const deadline = Date.now() + waitMs
        let lastError = '未知错误'
        for (;;) {
          throwIfAborted(signal)
          try {
            return await ws.browserSession(port, 10000, '', signal)
          } catch (error: unknown) {
            throwIfAborted(signal)
            lastError = error instanceof Error ? error.message : String(error)
            if (Date.now() >= deadline) throw new Error(lastError)
            await sleep(500, signal)
          }
        }
      }

      let bootstrap: CdpSession
      try {
        // 档案里记下的端口只探一次：连不上基本就是旧窗口已经没了，
        // 在这个死端口上等满一轮只会让用户干等，应该立刻重开。
        bootstrap = await connectWhenReady(cdpPort, 0)
      } catch (firstError: unknown) {
        throwIfAborted(signal)
        const firstMessage = firstError instanceof Error ? firstError.message : String(firstError)
        await Promise.resolve(launch.close(options.profileId)).catch(() => undefined)
        let reopened: unknown
        try {
          reopened = await launch.open(options.profileId, signal)
        } catch (error: unknown) {
          throwIfAborted(signal)
          const message = error instanceof Error ? error.message : String(error)
          throw new GatewayUpstreamError(502, '原窗口端口 ' + String(cdpPort) + ' 已失效（' + firstMessage
            + '），自动重开指纹窗口又失败：' + message + '。请确认内核目录与档案可用')
        }
        const fresh = portOf(reopened)
        if (!fresh) throw new GatewayUpstreamError(502, '重开指纹窗口后没拿到调试端口')
        cdpPort = fresh
        try {
          // 刚起来的内核要等调试端口开始监听，试一次就判死是我错怪了安全软件。
          bootstrap = await connectWhenReady(fresh, options.connectWaitMs ?? 45_000)
        } catch (error: unknown) {
          throwIfAborted(signal)
          const message = error instanceof Error ? error.message : String(error)
          throw new GatewayUpstreamError(502, '已重开指纹窗口，但调试端口 ' + String(fresh)
            + ' 在 45 秒内始终连不上：' + message
            + '。可能是安全软件拦了本机回环，或内核没带调试端口启动')
        }
      }
      let targetId = ''
      try {
        targetId = targetIdOf(await bootstrap.call('Target.createTarget', {
          url: options.startUrlFor(model),
          newWindow: false,
        }, 15000, signal))
      } finally {
        bootstrap.close()
      }
      try {
        throwIfAborted(signal)
        if (!targetId) throw new GatewayUpstreamError(502, '没能新建站点标签页')
        const deadline = Date.now() + pageTimeoutMs
        for (;;) {
          const listed = await ws.listPages(cdpPort, signal).catch(() => {
            throwIfAborted(signal)
            return []
          })
          const pages = Array.isArray(listed) ? listed as PageEntry[] : []
          if (pages.some(item => (item.targetId ?? item.id ?? '') === targetId || (item.id ?? '') === targetId)) break
          if (Date.now() >= deadline) {
            throw new GatewayUpstreamError(504, `站点页面在 ${pageTimeoutMs}ms 内没起来，可能被登录或验证拦住`)
          }
          await sleep(Math.min(500, Math.max(1, deadline - Date.now())), signal)
        }

        const session = await ws.browserSession(cdpPort, 15000, targetId, signal)
        return {
          evaluate: async (expression: string, evaluateSignal?: AbortSignal) => {
            throwIfAborted(evaluateSignal)
            const result = await session.call('Runtime.evaluate', {
              expression,
              awaitPromise: true,
              returnByValue: true,
            }, evaluateTimeoutMs, evaluateSignal) as { exceptionDetails?: { text?: string }; result?: { value?: unknown } } | null
            throwIfAborted(evaluateSignal)
            if (result?.exceptionDetails !== undefined) {
              throw new GatewayUpstreamError(502, '页面执行失败：' + (result.exceptionDetails.text ?? ''))
            }
            return result?.result?.value
          },
          release: async () => {
            session.close()
            await closeOwnedTarget(cdpPort, targetId)
          },
          // 站点要人工验证时把标签带到前台：不前置的话，报错说"去窗口里点一下"，
          // 用户根本不知道哪个窗口、要不要点，只能自己翻任务栏。
          focus: async (focusSignal?: AbortSignal) => {
            await session.call('Page.bringToFront', {}, 3000, focusSignal).catch(() => {
              throwIfAborted(focusSignal)
            })
          },
        }
      } catch (error: unknown) {
        await closeOwnedTarget(cdpPort, targetId)
        throw error
      }
    },
  }
}
