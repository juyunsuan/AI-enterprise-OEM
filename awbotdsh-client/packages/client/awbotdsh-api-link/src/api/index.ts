/**
 * 新媒体接口能力（Host 半）：平台 API 广场积分通道 + 上游 AWcoin 直连通道的 12 个查询接口。
 *
 * 设置项存 DSH `settings` 命名空间 `media-api`（`billing` / `enabled` / `showCost`，均为 volatile，
 * 改完即时生效，不需要重启）；凭据只进本机凭据库，配置文件与设置里只留引用与掩码。
 * 浏览器半通过本插件自己的 `/api/media-api/*` 路由读状态、写设置（仅宿主所有者）。
 */
import type { Context, Volatile } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-settings'
import z from '@deepseek-ai/schemastery'
import { createTransport } from './transport.ts'
import { MediaApiService } from './service.ts'
import { MEDIA_ROUTES } from './matrix.ts'
import { mediaTools } from './tools.ts'
import type { MediaChannel } from './types.ts'

export const name = 'media-api'
export const inject = ['tools', 'credentials', 'settings']

/** 与 Host Config 同形的接口类型：volatile 字段在 Host 侧是引用。 */
export interface Config {
  /** 默认付费通道。 */
  billing: Volatile<MediaChannel>
  /** 接口能力总开关。 */
  enabled: Volatile<boolean>
  /** 是否在每次调用末尾附成本说明。 */
  showCost: Volatile<boolean>
}

/** 用户在「设置 → 接口能力」里决定的三项；volatile 让它改完即生效。 */
export const Config = z.object({
  billing: z.union([z.const('points'), z.const('awcoin')]).default('points').volatile(),
  enabled: z.boolean().default(true).volatile(),
  showCost: z.boolean().default(true).volatile(),
})

function readBody(req: unknown): Promise<Record<string, unknown>> {
  return new Promise((resolveBody) => {
    const request = req as { on(event: string, listener: (chunk: unknown) => void): void }
    let raw = ''
    request.on('data', (chunk) => {
      raw += String(chunk)
      if (raw.length > 256 * 1024) raw = raw.slice(0, 256 * 1024)
    })
    request.on('end', () => {
      try {
        const value: unknown = JSON.parse(raw || '{}')
        resolveBody(value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {})
      } catch {
        resolveBody({})
      }
    })
  })
}

function sendJson(res: unknown, status: number, body: unknown): void {
  const response = res as { writeHead(code: number, headers: Record<string, string>): void; end(data: string): void }
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  response.end(JSON.stringify(body))
}

/**
 * 注册接口能力的 Host 侧：工具、设置路由与状态路由。
 * @param ctx - Host context。
 * @param config - 已解析的 Config，volatile 字段是实时引用。
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const service = new MediaApiService(ctx, {
    enabled: () => config.enabled.get(),
    billing: () => config.billing.get(),
    showCost: () => config.showCost.get(),
  }, createTransport(ctx))
  await service.init()
  ctx.effect(() => () => { void service.dispose() })
  // 配对就绪后异步催一次广场配置同步，避免用户第一次调工具时才知道通道状态。
  ctx.effect(() => ctx.provide('awbotdshMediaApi', {
    status: (refresh = false) => service.status(refresh),
    call: (tool: string, platform: unknown, operation: unknown, args: Record<string, unknown>, billing: unknown, signal: AbortSignal) =>
      service.call(tool, platform, operation, args, billing, signal),
    matrix: () => MEDIA_ROUTES.map(route => ({ platform: route.platform, operation: route.operation, path: route.path })),
  }))
  void service.plaza.sync(true).catch(() => undefined)
  for (const definition of mediaTools(service)) {
    ctx.effect(() => ctx.tools.register(definition))
  }

  // `webServer` 上没有 Context 类型面（与 awbotdsh-link 同一情况），按注入面的实际形状收口。
  ctx.inject(['webServer'], (child: any) => {
    // 统一前缀是主路径，旧路径继续挂着：客户端与外部脚本已经在用，改名只会变成故障。
    for (const routePath of ['/api/platform/media-api', '/api/media-api']) child.webServer.register({
      kind: 'prefix',
      path: routePath,
      auth: 'required',
      handler: async (req: unknown, res: unknown, peer?: { principal?: { kind?: string } }) => {
        const url = new URL(String((req as { url?: string }).url || '/'), 'http://local')
        const action = url.pathname.slice(routePath.length + 1)
        // 设置写入与平台读取只允许宿主所有者，避免同机访客借道代持凭据。
        if (peer?.principal?.kind !== 'owner') return sendJson(res, 403, { error: '仅宿主所有者可访问该接口' })
        try {
          const data = (req as { method?: string }).method === 'POST' ? await readBody(req) : {}
          if (action === 'status') sendJson(res, 200, await service.status(url.searchParams.get('fresh') === '1'))
          else if (action === 'calls') sendJson(res, 200, { calls: service.recentCalls() })
          else if (action === 'settings') sendJson(res, 200, await service.setSetting(data.key, data.value))
          else return sendJson(res, 404, { error: '接口不存在' })
        } catch (error) {
          return sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
        }
      },
    })
  })
  ctx.logger.info('新媒体接口能力已启用：media_* 工具（默认通道＝平台积分，可在「设置 → 接口能力」改为 AWcoin 直连）')
}
