import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { failureMessage, isP2PError } from './errors.ts'
import type { BigDataService } from './service.ts'

const MAX_BODY = 256 * 1024
type Handler = WebRoute['handler']
type Peer = Parameters<Handler>[2]

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  req.setEncoding('utf8')
  let raw = ''
  for await (const chunk of req) {
    raw += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
    if (Buffer.byteLength(raw) > MAX_BODY) throw new Error('请求内容超过 256KB')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw || '{}')
  } catch (error) {
    // 非 JSON 请求体一律按空对象处理，由各动作自行报缺字段
    void error
    return {}
  }
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
}

function ownerOnly(peer: Peer): boolean {
  return peer?.principal.kind === 'owner'
}

function errorBody(error: unknown): { status: 'error', error_code: string, error_message: string, error: string, guidance: string } {
  if (isP2PError(error)) {
    return { status: 'error', error_code: error.code, error_message: error.message, error: error.message, guidance: error.guidance('zh') }
  }
  const message = failureMessage(error)
  return { status: 'error', error_code: 'BIGDATA_ERROR', error_message: message, error: message, guidance: '' }
}

/**
 * owner 面路由：
 * - `/api/insight/bigdata/*`：面板与宿主会话（宿主所有者），沿用既有 insight 鉴权。
 * - `/bigdata/status`、`/bigdata/query`：OEM 后端对接口，要求配对密钥；宿主 webServer 本身只绑 loopback。
 */
export function registerBigdataRoutes(ctx: Context, service: BigDataService): void {
  const api: WebRoute = {
    kind: 'prefix',
    path: '/api/insight/bigdata',
    auth: 'required',
    handler: async (req, res, peer) => {
      if (!ownerOnly(peer)) {
        send(res, 403, { error: '仅宿主所有者可访问大数据' })
        return
      }
      const url = new URL(req.url ?? '/', 'http://local')
      const action = url.pathname.slice('/api/insight/bigdata'.length).replace(/^\/+/, '')
      try {
        if (req.method === 'GET') {
          if (action === '' || action === 'state') return send(res, 200, service.status())
          if (action === 'datasets') return send(res, 200, service.datasets())
          if (action === 'shards') return send(res, 200, service.shardStatus())
          if (action === 'network') return send(res, 200, service.networkStats())
          if (action === 'inbox') return send(res, 200, service.inbox(Number(url.searchParams.get('limit') ?? 50)))
          if (action === 'settings') return send(res, 200, service.settings())
          if (action === 'sync') return send(res, 200, service.syncNow())
          if (action === 'sync/last') return send(res, 200, { report: service.status().last_sync })
          if (action === 'traces') {
            return send(res, 200, {
              traces: await service.traces({
                ...(url.searchParams.get('code') ? { code: url.searchParams.get('code') ?? '' } : {}),
                ...(url.searchParams.get('requester') ? { requester: url.searchParams.get('requester') ?? '' } : {}),
                limit: Number(url.searchParams.get('limit') ?? 20),
              }),
            })
          }
          if (action === 'pairing') return send(res, 200, { pairing_key: await service.pairingKey() })
          send(res, 404, { error: '接口不存在' })
          return
        }
        if (req.method !== 'POST') {
          send(res, 405, { error: '不支持的方法' })
          return
        }
        const body = await readBody(req)
        if (action === 'settings') return send(res, 200, await service.updateSettings(body))
        if (action === 'join') return send(res, 200, await service.join())
        if (action === 'leave') return send(res, 200, await service.leave(body.mode === 'delete' ? 'delete' : 'keep'))
        if (action === 'query') return send(res, 200, await service.query(body, 'owner'))
        if (action === 'report') return send(res, 200, await service.report(body))
        if (action === 'flush') return send(res, 200, await service.flushIngest())
        if (action === 'sync') return send(res, 200, await service.syncNow())
        send(res, 404, { error: '接口不存在' })
      } catch (error) {
        send(res, isP2PError(error) ? 400 : 500, errorBody(error))
      }
    },
  }

  const backend: WebRoute[] = [
    {
      kind: 'exact',
      path: '/bigdata/status',
      auth: 'required',
      handler: async (req, res) => {
        if (req.method !== 'GET') {
          send(res, 405, { error: '不支持的方法' })
          return
        }
        if (!(await service.checkPairing(String(req.headers['x-pairing-key'] ?? '')))) {
          send(res, 401, { status: 'error', error_code: 'P2P_NO_LICENSE', error_message: '配对密钥无效' })
          return
        }
        send(res, 200, service.ownerStatus())
      },
    },
    {
      kind: 'exact',
      path: '/bigdata/query',
      auth: 'required',
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          send(res, 405, { error: '不支持的方法' })
          return
        }
        try {
          const body = await readBody(req)
          const result = await service.ownerQuery(body, String(req.headers['x-pairing-key'] ?? ''))
          send(res, 200, result)
        } catch (error) {
          send(res, isP2PError(error) && error.code === 'P2P_NO_LICENSE' ? 401 : 400, errorBody(error))
        }
      },
    },
  ]

  for (const route of [api, ...backend]) ctx.effect(() => ctx.webServer.register(route))
}
