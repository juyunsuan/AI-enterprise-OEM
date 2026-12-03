/* oxlint-disable typescript/no-confusing-void-expression -- 路由处理器以 return 提前结束；send 写响应并返回 void */
import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { SupplyError } from './errors.ts'
import type { SupplyService } from './service.ts'

const MAX_BODY = 2 * 1024 * 1024
type Handler = WebRoute['handler']
type Peer = Parameters<Handler>[2]

const STATIC_FILES = ['panel.css', 'locales.js', 'app.js', 'icon.svg'] as const

function send (res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}

function sendFile (res: ServerResponse, status: number, type: string, body: string | Buffer): void {
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(body)
}

async function readBody (req: IncomingMessage): Promise<Record<string, unknown>> {
  req.setEncoding('utf8')
  let raw = ''
  let bytes = 0
  for await (const chunk of req) {
    const piece: string = typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString('utf8')
    bytes += Buffer.byteLength(piece)
    if (bytes > MAX_BODY) throw new SupplyError('请求内容超过 2MB', 'VALIDATION', 413)
    raw += piece
  }
  try {
    const parsed: unknown = JSON.parse(raw || '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, unknown>
  } catch {
    throw new SupplyError('请求 JSON 无效', 'VALIDATION', 400)
  }
}

function ownerOnly (peer: Peer): boolean {
  return peer?.principal.kind === 'owner'
}

async function panelHtml (): Promise<string> {
  return readFile(new URL('../panel/panel.html', import.meta.url), 'utf8')
}

async function staticFile (name: string): Promise<{ body: Buffer; type: string } | null> {
  if (!(STATIC_FILES as readonly string[]).includes(name)) return null
  const target = name === 'icon.svg'
    ? new URL('../icon.svg', import.meta.url)
    : new URL(`../panel/${name}`, import.meta.url)
  const body = await readFile(target)
  const type = name.endsWith('.js')
    ? 'text/javascript; charset=utf-8'
    : name.endsWith('.css')
      ? 'text/css; charset=utf-8'
      : 'image/svg+xml'
  return { body, type }
}

function queryOf (req: IncomingMessage): URLSearchParams {
  return new URL(req.url ?? '/', 'http://local').searchParams
}

export function registerRoutes (ctx: Context, service: SupplyService): void {
  const guard = (res: ServerResponse, peer: Peer): boolean => {
    if (ownerOnly(peer)) return true
    send(res, 403, { code: 'FORBIDDEN', error: '仅宿主所有者可访问「供需服务」' })
    return false
  }

  const panel: Handler = async (req, res, peer) => {
    if (!guard(res, peer)) return
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(res, 405, { code: 'METHOD_NOT_ALLOWED', error: '不支持的方法' })
      return
    }
    const html = await panelHtml()
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'same-origin',
      'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self'",
    })
    res.end(req.method === 'HEAD' ? '' : html)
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
      const file = await staticFile(name)
      if (!file) {
        send(res, 404, { code: 'NOT_FOUND', error: '资源不存在' })
        return
      }
      sendFile(res, 200, file.type, req.method === 'HEAD' ? '' : file.body)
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
        if (action === 'key') return reply(200, await service.saveKey(body.key))
        if (action === 'key/test') return reply(200, await service.testKey())
        if (action === 'key/clear') return reply(200, await service.clearKey())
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
