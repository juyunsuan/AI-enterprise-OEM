/**
 * 本机 Chrome 兜底通道：与 chrome-bridge-extension 的长轮询协议。
 * 只监听 127.0.0.1；令牌落 $DSH_HOME/awbotdsh-browser/webchat-bridge.json。
 * 内置浏览器不走这里（直接 CDP），本文件只服务「本机 Chrome 里装同一份扩展」的情况。
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { dirname, join } from 'node:path'
import { URL } from 'node:url'
import { record, strOf } from '../narrow.ts'

const DEFAULT_PORT = 35911
const LONG_POLL_MS = 20000
const ACTION_TIMEOUT_MS = 30000
const MAX_QUEUE = 40
const KNOWN_IDS = new Set(['hadiefimeiaaaheoffhkalggnkmlnlbg'])

export interface BridgeServerOptions {
  dataDir: string
  bundledExtensionsDir: string
  port?: number | undefined
  logger?: ((message: string) => void) | undefined
}

export interface BridgeServer {
  start(): Promise<{ ok: boolean; port?: number; error?: string }>
  stop(): void
  status(): {
    running: boolean
    port: number
    token: string
    connected: boolean
    extension: { name: string; version: string }
    pending: number
  }
  info(): { url: string; token: string }
  call(action: string, params: Record<string, unknown>): Promise<unknown>
}

function extensionIdOf(publicKeyBase64: string): string {
  const der = Buffer.from(publicKeyBase64 || '', 'base64')
  if (!der.length) return ''
  const hash = createHash('sha256').update(der).digest()
  let id = ''
  for (const byte of hash.subarray(0, 16)) {
    id += String.fromCharCode(97 + (byte >> 4))
    id += String.fromCharCode(97 + (byte & 0x0f))
  }
  return id
}

function writeJson(res: http.ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body == null ? {} : body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
  })
  res.end(text)
}

function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let raw = ''
    req.on('data', (chunk: Buffer) => {
      raw += chunk.toString()
      if (raw.length > 1024 * 1024) req.destroy()
    })
    req.on('end', () => {
      try {
        const value: unknown = JSON.parse(raw || '{}')
        resolve(record(value))
      } catch {
        resolve({})
      }
    })
    req.on('error', () =>{  resolve({}) })
  })
}

export function createBridgeServer(options: BridgeServerOptions): BridgeServer {
  const stateFile = join(options.dataDir, 'webchat-bridge.json')
  let token = ''
  let port = Number(options.port) > 0 ? Number(options.port) : DEFAULT_PORT
  try {
    if (existsSync(stateFile)) {
      const stored = record(JSON.parse(readFileSync(stateFile, 'utf8')))
      if (typeof stored.token === 'string' && stored.token) token = stored.token
      if (Number(stored.port) > 0 && !options.port) port = Number(stored.port)
    }
  } catch {
    /* 损坏的旧文件按未配置处理 */
  }
  if (!token) {
    token = randomBytes(18).toString('hex')
    try {
      mkdirSync(dirname(stateFile), { recursive: true })
      writeFileSync(stateFile, JSON.stringify({ token, port }, null, 2), { mode: 0o600 })
    } catch (error) {
      options.logger?.('webchat bridge: 令牌落盘失败 ' + (error as Error).message)
    }
  }

  const allowedIds = new Set(KNOWN_IDS)
  try {
    const manifest = record(JSON.parse(
      readFileSync(join(options.bundledExtensionsDir, 'chrome-bridge-extension', 'manifest.json'), 'utf8'),
    ))
    const computed = extensionIdOf(strOf(manifest.key))
    if (computed) allowedIds.add(computed)
  } catch {
    /* 没有随包扩展时只认常量 */
  }

  let server: http.Server | null = null
  let connected = false
  let lastSeenAt: string | null = null
  let extension = { name: '', version: '' }
  let seq = 0
  const waiters: Array<{ res: http.ServerResponse; timer: NodeJS.Timeout }> = []
  const queue: Array<{ id: string; action: string; params: Record<string, unknown> }> = []
  const pending = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }
  >()

  function authorized(req: http.IncomingMessage): boolean {
    const header = String(req.headers['x-bridge-token'] || '').trim()
    if (!token || !header) return false
    const provided = createHash('sha256').update(header).digest()
    const expected = createHash('sha256').update(token).digest()
    return timingSafeEqual(provided, expected)
  }

  /** 只给白名单扩展来源发放 CORS，其它页面即便探到端口也读不到响应体。 */
  function corsFor(req: http.IncomingMessage, res: http.ServerResponse): void {
    const origin = req.headers.origin || ''
    res.setHeader('vary', 'origin')
    if (!origin.startsWith('chrome-extension://')) return
    if (!allowedIds.has(origin.slice('chrome-extension://'.length))) return
    res.setHeader('access-control-allow-origin', origin)
    res.setHeader('access-control-allow-headers', 'x-bridge-token, content-type')
    res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS')
  }

  function status() {
    return {
      running: Boolean(server),
      port,
      token,
      connected,
      extension,
      pending: queue.length,
    }
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    corsFor(req, res)
    if (req.method === 'OPTIONS') {  writeJson(res, 204, {}); return }

    if (req.method === 'GET' && url.pathname === '/bootstrap') {
      const origin = req.headers.origin || ''
      const id = origin.startsWith('chrome-extension://') ? origin.slice('chrome-extension://'.length) : ''
      if (!id || !allowedIds.has(id)) {  writeJson(res, 403, { ok: false, error: '来源不受信任' }); return }
      writeJson(res, 200, { ok: true, bridgeUrl: `http://127.0.0.1:${port}`, token }); return
    }

    if (!authorized(req)) {  writeJson(res, 401, { ok: false, error: '桥接令牌无效' }); return }

    if (req.method === 'GET' && url.pathname === '/pair') {
      writeJson(res, 200, { ok: true, bridgeUrl: `http://127.0.0.1:${port}`, token }); return
    }

    if (req.method === 'POST' && url.pathname === '/hello') {
      const body = await readBody(req)
      connected = true
      lastSeenAt = new Date().toISOString()
      extension = {
        name: (strOf(body.name) || extension.name || '').slice(0, 60),
        version: (strOf(body.version) || extension.version || '').slice(0, 20),
      }
      writeJson(res, 200, { ok: true, port }); return
    }

    if (req.method === 'GET' && url.pathname === '/poll') {
      connected = true
      lastSeenAt = new Date().toISOString()
      if (queue.length) {  writeJson(res, 200, { ok: true, job: queue.shift() }); return }
      const wait = Math.min(LONG_POLL_MS, Math.max(1000, Number(url.searchParams.get('wait')) || LONG_POLL_MS))
      const waiter = {
        res,
        timer: setTimeout(() => {
          const index = waiters.indexOf(waiter)
          if (index >= 0) waiters.splice(index, 1)
          try {
            writeJson(res, 204, {})
          } catch {
            /* 已断开 */
          }
        }, wait),
      }
      waiters.push(waiter)
      return
    }

    if (req.method === 'POST' && url.pathname === '/result') {
      const body = await readBody(req)
      connected = true
      lastSeenAt = new Date().toISOString()
      const jobId = strOf(body.id)
      const job = pending.get(jobId)
      if (job) {
        pending.delete(jobId)
        if (body.ok === false) job.reject(new Error((strOf(body.error) || '浏览器插件执行失败').slice(0, 500)))
        else job.resolve(body.data === undefined ? null : body.data)
      }
      writeJson(res, 200, { ok: true }); return
    }

    if (req.method === 'GET' && url.pathname === '/status') {
      writeJson(res, 200, { ok: true, status: status(), lastSeenAt }); return
    }

    writeJson(res, 404, { ok: false, error: '未知桥接路由' })
  }

  function start(): Promise<{ ok: boolean; port?: number; error?: string }> {
    if (server) return Promise.resolve({ ok: true, port })
    const attempt = (candidate: number, left: number): Promise<{ ok: boolean; port?: number; error?: string }> =>
      new Promise((resolve) => {
        const instance = http.createServer((req, res) => void handle(req, res).catch((error: unknown) => {
          const message = error instanceof Error ? error.message : ''
          try {
            writeJson(res, 500, { ok: false, error: message })
          } catch {
            /* 已断开 */
          }
        }))
        instance.on('error', (error: NodeJS.ErrnoException) => {
          server = null
          // 旧客户端可能已经占着 35911：自动顺延，设置页会把实际端口显示出来。
          if (error.code === 'EADDRINUSE' && left > 0) {
            void attempt(candidate + 1, left - 1).then(resolve)
            return
          }
          resolve({ ok: false, error: `本机 Chrome 桥端口 ${candidate} 起不来：${error.message}` })
        })
        instance.listen(candidate, '127.0.0.1', () => {
          server = instance
          const bound = instance.address()
          port = typeof bound === 'object' && bound ? bound.port : candidate
          resolve({ ok: true, port })
        })
      })
    return attempt(port, 3)
  }

  function stop(): void {
    for (const waiter of waiters.splice(0)) {
      clearTimeout(waiter.timer)
      try {
        writeJson(waiter.res, 204, {})
      } catch {
        /* 已断开 */
      }
    }
    for (const job of pending.values()) {
      clearTimeout(job.timer)
      job.reject(new Error('桥接已停止'))
    }
    pending.clear()
    queue.length = 0
    connected = false
    if (server) {
      server.close()
      server = null
    }
  }

  function call(action: string, params: Record<string, unknown>): Promise<unknown> {
    if (!server) return Promise.reject(new Error('本机 Chrome 桥未启动'))
    if (!connected) {
      return Promise.reject(
        new Error(
          '本机 Chrome 桥还没有扩展连上来：在 Chrome 里加载 chrome-bridge-extension，' +
            `并填入 http://127.0.0.1:${port} 与令牌 ${token}`,
        ),
      )
    }
    if (queue.length >= MAX_QUEUE) return Promise.reject(new Error('浏览器动作排队过多，请稍后再试'))
    seq += 1
    const id = `w${Date.now().toString(36)}-${seq}`
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        const index = queue.findIndex(item => item.id === id)
        if (index >= 0) queue.splice(index, 1)
        reject(new Error('浏览器插件 30 秒内没有回结果'))
      }, ACTION_TIMEOUT_MS)
      pending.set(id, {
        timer,
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
      })
      const waiter = waiters.shift()
      queue.push({ id, action, params })
      if (waiter) {
        clearTimeout(waiter.timer)
        const job = queue.shift()
        try {
          writeJson(waiter.res, 200, { ok: true, job })
        } catch {
          /* 已断开 */
        }
      }
    })
  }

  return {
    start,
    stop,
    status,
    info: () => ({ url: `http://127.0.0.1:${port}`, token }),
    call,
  }
}
