import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import type { SmallWorldSession } from './bridge.js'

const PATH = '/api/awbotdsh/small-world'
const MAX_BODY = 80 * 1024

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
  res.end(JSON.stringify(body))
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer: Buffer = Buffer.from(chunk as Uint8Array)
    size += buffer.length
    if (size > MAX_BODY) throw new Error('request too large')
    chunks.push(buffer)
  }
  const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid request body')
  return value as Record<string, unknown>
}

export function registerRoutes(ctx: Context, session: SmallWorldSession): void {
  const route: WebRoute = {
    kind: 'exact',
    path: PATH,
    auth: 'required',
    handler: async (req, res, peer) => {
      if (peer?.principal.kind !== 'owner') {
        send(res, 403, { error: '仅宿主所有者可管理小世界' })
        return
      }
      if (!session.available) {
        send(res, 503, { error: '小世界正在关闭' })
        return
      }
      try {
        if (req.method === 'GET') {
          send(res, 200, { status: (await session.initialization).status() })
          return
        }
        if (req.method !== 'POST') {
          send(res, 405, { error: '不支持的方法' })
          return
        }
        const body = await readBody(req)
        if (typeof body.action !== 'string') {
          send(res, 400, { error: '缺少操作名称' })
          return
        }
        send(res, 200, { result: await session.invoke(body.action, body) })
      } catch (error) {
        const shaped = error as { message?: string; code?: string; steps?: unknown } | undefined
        send(res, 400, {
          error: shaped?.message || '小世界操作失败',
          ...(shaped?.code ? { code: shaped.code } : {}),
          ...(Array.isArray(shaped?.steps) ? { steps: shaped.steps } : {}),
        })
      }
    },
  }
  ctx.effect(() => ctx.webServer.register(route))
}
