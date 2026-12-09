/* oxlint-disable typescript/no-confusing-void-expression -- 路由处理器以 return 提前结束；send 写响应并返回 void */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { createPanelHost, readJsonBody } from '@aipdd/dsh-awbotdsh-host-kit'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { isP2PError } from './bigdata/errors.ts'
import type { InsightScope } from './types.ts'
import type { InsightService } from './service.ts'
import type { CorpusScope } from './corpus/constants.ts'
import type { CorpusService } from './corpus/service.ts'
import type { IntelService } from './intel/service.ts'
import type { ProspectService } from './prospect/service.ts'

const MAX_BODY = 4 * 1024 * 1024
type Handler = WebRoute['handler']
type Peer = Parameters<Handler>[2]

const host = createPanelHost({
  packageRoot: new URL('../', import.meta.url),
  staticFiles: ['panel.css', 'locales.js', 'app.js', 'icon.svg'],
  csp: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self'",
})
const { staticFiles: STATIC_FILES } = host
// 面板宿主方法按对象成员声明，解构会丢失 this 归属；包一层箭头函数保持原调用行为。
const send = (res: ServerResponse, status: number, body: unknown): void => host.sendJson(res, status, body)
const sendFile = (res: ServerResponse, status: number, type: string, body: string | Buffer, disposition?: string): void =>
  host.sendFile(res, status, type, body, disposition)

function readBody (req: IncomingMessage): Promise<Record<string, unknown>> {
  return readJsonBody(req, MAX_BODY)
}

function scopeParam (value: string | null): InsightScope {
  return value === 'trend' ? 'trend' : 'hotspot'
}

function num (value: string | null): number {
  const parsed = Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

function numeric (value: unknown): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : 0
  return Number.isFinite(parsed) ? parsed : 0
}

export function registerRoutes (
  ctx: Context,
  service: InsightService,
  intel?: IntelService,
  corpus?: CorpusService,
  prospect?: ProspectService,
): void {
  const guard = (res: ServerResponse, peer: Peer): boolean => {
    if (host.isOwner(peer)) return true
    send(res, 403, { error: '仅宿主所有者可访问「智慧分析」' })
    return false
  }

  const panel: Handler = async (req, res, peer) => {
    if (!guard(res, peer)) return
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(res, 405, { error: '不支持的方法' })
      return
    }
    await host.sendPanel(res, req.method === 'HEAD')
  }

  const statics: WebRoute[] = STATIC_FILES.map(name => ({
    kind: 'exact',
    path: `/insight/${name}`,
    auth: 'required',
    handler: async (req, res, peer) => {
      if (!guard(res, peer)) return
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        send(res, 405, { error: '不支持的方法' })
        return
      }
      if (!await host.sendStatic(res, name, req.method === 'HEAD')) {
        send(res, 404, { error: '资源不存在' })
      }
    },
  }))

  const api: WebRoute = {
    kind: 'prefix',
    path: '/api/insight',
    auth: 'required',
    handler: async (req, res, peer) => {
      const reply = (status: number, body: unknown): void => { send(res, status, body) }
      try {
        if (!guard(res, peer)) return
        const url = new URL(req.url ?? '/', 'http://local')
        const action = url.pathname.slice('/api/insight'.length).replace(/^\/+/, '')
        if (req.method === 'GET') {
          if (action === '' || action === 'state') return reply(200, await service.state(scopeParam(url.searchParams.get('scope')), num(url.searchParams.get('days'))))
          if (action === 'models') return reply(200, await service.models())
          if (action === 'analysis') return reply(200, await service.analysis(scopeParam(url.searchParams.get('scope')), num(url.searchParams.get('days'))))
          if (action === 'hotspot') {
            return reply(200, await service.hotspotDetail('hotspot', url.searchParams.get('name') ?? '', num(url.searchParams.get('days'))))
          }
          if (action === 'items') {
            return reply(200, await service.listItems(scopeParam(url.searchParams.get('scope')), {
              limit: url.searchParams.get('limit'),
              offset: url.searchParams.get('offset'),
              search: url.searchParams.get('search'),
              sourceId: url.searchParams.get('sourceId'),
              runId: url.searchParams.get('runId'),
            }))
          }
          if (action === 'reports') return reply(200, service.listReports(scopeParam(url.searchParams.get('scope'))))
          if (action === 'report') {
            const report = service.getReport(num(url.searchParams.get('id')))
            return reply(200, report)
          }
          if (action === 'export') {
            const exported = service.exportData(scopeParam(url.searchParams.get('scope')), url.searchParams.get('format') ?? 'csv')
            return sendFile(res, 200, exported.type, exported.body, `attachment; filename="${exported.filename}"`)
          }
          if (intel) {
            if (action === 'intel/status') return reply(200, intel.status())
            if (action === 'intel/digest') return reply(200, intel.digest())
            if (action === 'intel/favorites') return reply(200, intel.favorites())
            if (action === 'intel/feed') {
              return reply(200, intel.feed({
                q: url.searchParams.get('q') ?? undefined,
                platform: url.searchParams.get('platform') ?? undefined,
                tag: url.searchParams.get('tag') ?? undefined,
                days: url.searchParams.get('days') ?? undefined,
                minLikes: url.searchParams.get('minLikes') ?? undefined,
                sort: url.searchParams.get('sort') ?? undefined,
                favoritesOnly: url.searchParams.get('favoritesOnly') ?? undefined,
                offset: url.searchParams.get('offset') ?? undefined,
                limit: url.searchParams.get('limit') ?? undefined,
              }))
            }
            if (action === 'intel/creators') {
              return reply(200, intel.creators({
                q: url.searchParams.get('q') ?? undefined,
                platform: url.searchParams.get('platform') ?? undefined,
                sort: url.searchParams.get('sort') ?? undefined,
                favoritesOnly: url.searchParams.get('favoritesOnly') ?? undefined,
                page: url.searchParams.get('page') ?? undefined,
                pageSize: url.searchParams.get('pageSize') ?? undefined,
              }))
            }
          }
          if (corpus && action === 'corpus/status') return reply(200, corpus.status())
          if (prospect && action === 'prospect/state') return reply(200, prospect.state())
          return reply(404, { error: '接口不存在' })
        }
        if (req.method !== 'POST') {
          reply(405, { error: '不支持的方法' })
          return
        }
        const body = await readBody(req)
        const scope = scopeParam(typeof body.scope === 'string' ? body.scope : url.searchParams.get('scope'))
        if (action === 'settings') return reply(200, await service.updateSettings(body))
        if (action === 'source/save') return reply(200, await service.saveSource(body))
        if (action === 'source/remove') return reply(200, await service.removeSource(scope, numeric(body.id)))
        if (action === 'subscription/save') return reply(200, await service.saveSubscription(body))
        if (action === 'subscription/toggle') {
          return reply(200, await service.toggleSubscription(scope, numeric(body.id), body.enabled === true))
        }
        if (action === 'subscription/remove') return reply(200, await service.removeSubscription(scope, numeric(body.id)))
        if (action === 'collect') {
          const result = await service.collectNow(scope, numeric(body.sourceId) || undefined, numeric(body.subscriptionId) || undefined)
          // 采集即入共享队列（只入本机收件箱；是否上传由回流开关决定）
          if (corpus) void corpus.contribute(scope).catch(() => undefined)
          return reply(200, result)
        }
        if (action === 'import') {
          const result = await service.importText(scope, body)
          if (corpus) void corpus.contribute(scope).catch(() => undefined)
          return reply(200, result)
        }
        if (action === 'import-url') {
          const result = await service.importUrl(scope, body)
          if (corpus) void corpus.contribute(scope).catch(() => undefined)
          return reply(200, result)
        }
        if (action === 'report/generate') return reply(200, await service.generateReport(scope, body))
        if (intel && action === 'intel/favorite') {
          const kind = body.kind === 'creator' ? 'creator' : 'content'
          const id = typeof body.id === 'string' || typeof body.id === 'number' ? String(body.id) : ''
          return reply(200, await intel.toggleFavorite(kind, id, body.favorite === true))
        }
        if (corpus && (action === 'corpus/contribute' || action === 'corpus/sync')) {
          const raw = typeof body.scope === 'string' ? body.scope : url.searchParams.get('scope')
          const target: CorpusScope = raw === 'trend' ? 'trend' : 'hotspot'
          return reply(200, action === 'corpus/contribute' ? await corpus.contribute(target) : await corpus.sync(target))
        }
        if (prospect && action === 'prospect/mine') return reply(200, await prospect.mine(body))
        if (prospect && action === 'prospect/save') return reply(200, await prospect.save(body))
        if (prospect && action === 'prospect/score') return reply(200, await prospect.score(body))
        if (prospect && action === 'prospect/outreach') return reply(200, await prospect.outreach(body))
        if (prospect && action === 'prospect/update') return reply(200, await prospect.update(body))
        if (prospect && action === 'prospect/remove') return reply(200, await prospect.remove(body))
        return reply(404, { error: '接口不存在' })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        reply(400, isP2PError(error)
          ? { error: `${message} ${error.guidance('zh')}`, code: error.code }
          : { error: message })
      }
    },
  }

  const routes: WebRoute[] = [
    { kind: 'exact', path: '/insight', auth: 'required', handler: panel },
    { kind: 'exact', path: '/insight/settings', auth: 'required', handler: panel },
    ...statics,
    api,
  ]
  for (const route of routes) ctx.effect(() => ctx.webServer.register(route))
}
