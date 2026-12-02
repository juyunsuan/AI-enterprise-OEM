/* oxlint-disable typescript/no-confusing-void-expression -- 路由处理器以 return 提前结束；send 写响应并返回 void */
import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import type { InsightScope } from './types.ts'
import type { InsightService } from './service.ts'

const MAX_BODY = 4 * 1024 * 1024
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

function sendFile (res: ServerResponse, status: number, type: string, body: string | Buffer, disposition?: string): void {
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...(disposition ? { 'content-disposition': disposition } : {}),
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
    if (bytes > MAX_BODY) throw new Error('请求内容超过 4MB')
    raw += piece
  }
  try {
    const parsed: unknown = JSON.parse(raw || '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, unknown>
  } catch {
    throw new Error('请求 JSON 无效')
  }
}

function ownerOnly (peer: Peer): boolean {
  return peer?.principal.kind === 'owner'
}

function scopeParam (value: string | null): InsightScope {
  return value === 'trend' ? 'trend' : 'hotspot'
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

function num (value: string | null): number {
  const parsed = Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

function numeric (value: unknown): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : 0
  return Number.isFinite(parsed) ? parsed : 0
}

export function registerRoutes (ctx: Context, service: InsightService): void {
  const guard = (res: ServerResponse, peer: Peer): boolean => {
    if (ownerOnly(peer)) return true
    send(res, 403, { error: '仅宿主所有者可访问「智慧分析」' })
    return false
  }

  const panel: Handler = async (req, res, peer) => {
    if (!guard(res, peer)) return
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(res, 405, { error: '不支持的方法' })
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
    path: `/insight/${name}`,
    auth: 'required',
    handler: async (req, res, peer) => {
      if (!guard(res, peer)) return
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        send(res, 405, { error: '不支持的方法' })
        return
      }
      const file = await staticFile(name)
      if (!file) {
        send(res, 404, { error: '资源不存在' })
        return
      }
      sendFile(res, 200, file.type, req.method === 'HEAD' ? '' : file.body)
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
          return reply(200, await service.collectNow(scope, numeric(body.sourceId) || undefined, numeric(body.subscriptionId) || undefined))
        }
        if (action === 'import') return reply(200, await service.importText(scope, body))
        if (action === 'import-url') return reply(200, await service.importUrl(scope, body))
        if (action === 'report/generate') return reply(200, await service.generateReport(scope, body))
        return reply(404, { error: '接口不存在' })
      } catch (error) {
        reply(400, { error: error instanceof Error ? error.message : String(error) })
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
