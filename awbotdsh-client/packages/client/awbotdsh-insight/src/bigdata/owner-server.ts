import { createHash, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { failureMessage, isP2PError } from './errors.ts'
import type { QueryResult } from './types.ts'

const MAX_BODY = 256 * 1024

/** owner 面只需要这三个能力；用结构化接口避免与 service 形成循环依赖。 */
export interface OwnerSurface {
  checkPairing(provided: string): Promise<boolean>
  ownerQuery(body: unknown, pairing: string): Promise<QueryResult>
  ownerStatus(): Record<string, unknown>
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest()
}

/** 恒定时间比较：先摘要再比较，长度差异不泄漏。 */
function safeEqual(provided: string, expected: string): boolean {
  const left = digest(provided)
  const right = digest(expected)
  return timingSafeEqual(left, right)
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
    // 非 JSON 请求体按空对象处理，由查询层报缺字段
    void error
    return {}
  }
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}

/**
 * OEM 后端对接专用的 owner 面：只绑 127.0.0.1，只认配对密钥。
 * 宿主会话面（/api/insight/bigdata）不能替代它——后端进程没有宿主会话。
 */
export class OwnerServer {
  private server: Server | null = null
  private port = 0
  private expected = ''

  constructor(private readonly surface: OwnerSurface) {}

  get listening(): boolean {
    return !!this.server?.listening
  }

  get listeningPort(): number {
    return this.port
  }

  /** 配对密钥由 service 提供；启动时取一次，变更后由 service 重启本服务。 */
  async start(port: number, pairingKey: string): Promise<boolean> {
    if (this.server) return true
    this.expected = pairingKey
    const server = createServer((req, res) => { void this.handle(req, res) })
    server.keepAliveTimeout = 10_000
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen({ host: '127.0.0.1', port }, () => {
          server.off('error', reject)
          resolve()
        })
      })
    } catch (error) {
      // 端口被占用不阻断插件：面板显示 owner_api 不可用，宿主会话面仍可查询
      void error
      server.close()
      return false
    }
    this.server = server
    this.port = (server.address() as AddressInfo | null)?.port ?? port
    return true
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    this.port = 0
    if (!server) return
    await new Promise<void>(resolve => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }

  private authorized(req: IncomingMessage): boolean {
    const provided = String(req.headers['x-pairing-key'] ?? '')
    return !!provided && !!this.expected && safeEqual(provided, this.expected)
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://owner.local')
    try {
      if (url.pathname === '/bigdata/status') {
        if (req.method !== 'GET') {
          send(res, 405, { error: '不支持的方法' })
          return
        }
        if (!this.authorized(req)) {
          send(res, 401, { status: 'error', error_code: 'P2P_NO_LICENSE', error_message: '配对密钥无效' })
          return
        }
        send(res, 200, this.surface.ownerStatus())
        return
      }
      if (url.pathname === '/bigdata/query') {
        if (req.method !== 'POST') {
          send(res, 405, { error: '不支持的方法' })
          return
        }
        // 两个出口统一先过配对密钥；service 层还会再校验一次（纵深防御）
        if (!this.authorized(req)) {
          send(res, 401, { status: 'error', error_code: 'P2P_NO_LICENSE', error_message: '配对密钥无效' })
          return
        }
        const pairing = String(req.headers['x-pairing-key'] ?? '')
        const body = await readBody(req)
        const result = await this.surface.ownerQuery(body, pairing)
        send(res, 200, result)
        return
      }
      send(res, 404, { status: 'error', error_code: 'P2P_UPSTREAM_UNAVAILABLE', error_message: '接口不存在' })
    } catch (error) {
      const status = isP2PError(error) && error.code === 'P2P_NO_LICENSE' ? 401 : 400
      send(res, status, {
        status: 'error',
        error_code: isP2PError(error) ? error.code : 'BIGDATA_ERROR',
        error_message: failureMessage(error),
      })
    }
  }
}

export { safeEqual as ownerKeyMatches }
