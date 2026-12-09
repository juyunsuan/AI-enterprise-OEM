/* oxlint-disable typescript/no-confusing-void-expression -- 路由处理器以 return 提前结束；send 写响应并返回 void */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { createPanelHost, readJsonBody } from '@aipdd/dsh-awbotdsh-host-kit'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { SupplyError } from './errors.ts'
import type { SupplyService } from './service.ts'

const MAX_BODY = 2 * 1024 * 1024
type Handler = WebRoute['handler']
type Peer = Parameters<Handler>[2]

const host = createPanelHost({
  packageRoot: new URL('../', import.meta.url),
  staticFiles: ['panel.css', 'locales.js', 'app.js', 'icon.svg'],
  csp: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self'",
})
const { staticFiles: STATIC_FILES } = host
// host.sendJson 是宿主对象上的箭头实现，这里包一层闭包转发，避免解构未绑定方法
const send = (res: ServerResponse, status: number, body: unknown): void => host.sendJson(res, status, body)

async function readBody (req: IncomingMessage): Promise<Record<string, unknown>> {
  return readJsonBody(req, MAX_BODY, reason => reason === 'overflow'
    ? new SupplyError('请求内容超过 2MB', 'VALIDATION', 413)
    : new SupplyError('请求 JSON 无效', 'VALIDATION', 400))
}

function queryOf (req: IncomingMessage): URLSearchParams {
  return new URL(req.url ?? '/', 'http://local').searchParams
}

export function registerRoutes (ctx: Context, service: SupplyService): void {
  const guard = (res: ServerResponse, peer: Peer): boolean => {
    if (host.isOwner(peer)) return true
    send(res, 403, { code: 'FORBIDDEN', error: '仅宿主所有者可访问「供需服务」' })
    return false
  }

  const panel: Handler = async (req, res, peer) => {
    if (!guard(res, peer)) return
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(res, 405, { code: 'METHOD_NOT_ALLOWED', error: '不支持的方法' })
      return
    }
    await host.sendPanel(res, req.method === 'HEAD')
  }

  const statics: WebRoute[] = STATIC_FILES.map(name => ({
    kind: 'exact',
    path: `/supply/${name}`,
    auth: 'required',
    handler: async (req, res, peer) => {
      if (!guard(res, peer)) return
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        send(res, 405, { code: 'METHOD_NOT_ALLOWED', error: '不支持的方法' })
        return
      }
      if (!await host.sendStatic(res, name, req.method === 'HEAD')) {
        send(res, 404, { code: 'NOT_FOUND', error: '资源不存在' })
      }
    },
  }))

  const api: WebRoute = {
    kind: 'prefix',
    path: '/api/supply',
    auth: 'required',
    handler: async (req, res, peer) => {
      const reply = (status: number, body: unknown): void => { send(res, status, body) }
      try {
        if (!guard(res, peer)) return
        const url = new URL(req.url ?? '/', 'http://local')
        const action = url.pathname.slice('/api/supply'.length).replace(/^\/+/, '')
        const query = queryOf(req)
        if (req.method === 'GET') {
          if (action === '' || action === 'status') return reply(200, await service.status())
          if (action === 'categories') return reply(200, await service.categories(query.get('direction')))
          if (action === 'market') {
            return reply(200, await service.market({
              direction: query.get('direction'),
              keyword: query.get('keyword'),
              province: query.get('province'),
              city: query.get('city'),
              category: query.get('category'),
              page: query.get('page'),
              pageSize: query.get('pageSize'),
            }))
          }
          if (action === 'market/detail') return reply(200, await service.marketDetail(query.get('id')))
          if (action === 'demand/records') return reply(200, { items: service.records() })
          if (action === 'match/status') return reply(200, await service.matchStatus(query.get('matchRunId')))
          if (action === 'supply/mine') {
            return reply(200, await service.mySupplies({
              status: query.get('status'),
              cursor: query.get('cursor'),
              pageSize: query.get('pageSize'),
            }))
          }
          if (action === 'conversations') {
            return reply(200, await service.conversations({
              matchRunId: query.get('matchRunId'),
              cursor: query.get('cursor'),
              pageSize: query.get('pageSize'),
            }))
          }
          if (action === 'conversation') return reply(200, await service.conversation(query.get('id')))
          if (action === 'communication/preview') {
            return reply(200, await service.preview(query.get('matchRunId'), query.get('previewVersion')))
          }
          if (action === 'talents') {
            return reply(200, await service.talents({
              keyword: query.get('keyword'),
              province: query.get('province'),
              city: query.get('city'),
              cursor: query.get('cursor'),
              pageSize: query.get('pageSize'),
            }))
          }
          return reply(404, { code: 'NOT_FOUND', error: '接口不存在' })
        }
        if (req.method !== 'POST') {
          reply(405, { code: 'METHOD_NOT_ALLOWED', error: '不支持的方法' })
          return
        }
        const body = await readBody(req)
        if (action === 'demand/draft') return reply(200, await service.createDemand(body))
        if (action === 'demand/discover') return reply(200, await service.discover(body.listingId))
        if (action === 'demand/start-match') {
          return reply(200, await service.startMatch(body.listingId, body.selectedServiceListingIds))
        }
        if (action === 'supply/draft') return reply(200, await service.createSupply(body))
        if (action === 'supply/publish') return reply(200, await service.publishSupply(body.listingId))
        if (action === 'conversation/reply') {
          return reply(200, await service.reply(body.conversationId, body.content))
        }
        if (action === 'communication/create') return reply(200, await service.createPreview(body.matchRunId))
        if (action === 'appearance') return reply(200, { appearance: await service.setAppearance(body.value) })
        if (action === 'communication/confirm') {
          return reply(200, await service.confirmPreview(body.matchRunId, body.previewVersion))
        }
        return reply(404, { code: 'NOT_FOUND', error: '接口不存在' })
      } catch (error) {
        const known = error instanceof SupplyError ? error : null
        reply(known?.status ?? 500, {
          code: known?.code ?? 'INTERNAL',
          error: error instanceof Error ? error.message : String(error),
        })
      }
    },
  }

  const routes: WebRoute[] = [
    { kind: 'exact', path: '/supply', auth: 'required', handler: panel },
    { kind: 'exact', path: '/supply/settings', auth: 'required', handler: panel },
    ...statics,
    api,
  ]
  for (const route of routes) ctx.effect(() => ctx.webServer.register(route))
}
