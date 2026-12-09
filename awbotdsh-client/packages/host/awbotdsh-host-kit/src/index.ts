import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'

type Peer = Parameters<WebRoute['handler']>[2]

export { field, flag, items, jsonOf, jsonRecord, list, member, num, record, records, text } from './narrow.ts'
export type { JsonObject, JsonValue } from './narrow.ts'

export interface PanelHostOptions {
  /** Plugin package root, normally `new URL('../', import.meta.url)`; `panel/` and `icon.svg` resolve below it. */
  packageRoot: URL
  /** File names the panel static routes may serve. */
  staticFiles: readonly string[]
  /** Content-Security-Policy for the panel document; each plugin owns its embeddable origins. */
  csp: string
}

/** Response helpers every AWBotDSH panel route needs, bound to one package. */
export interface PanelHost {
  /** The allowlist, so the caller can build one route per file. */
  readonly staticFiles: readonly string[]
  /** Panel and static routes admit only the host owner. */
  isOwner (peer: Peer): boolean
  sendJson (res: ServerResponse, status: number, body: unknown): void
  sendFile (res: ServerResponse, status: number, type: string, body: string | Buffer, disposition?: string): void
  /** Reads `panel/panel.html` and writes it with the panel headers; HEAD writes headers only. */
  sendPanel (res: ServerResponse, head: boolean): Promise<void>
  /** Serves one allowlisted static file; HEAD writes headers only. Returns false when the name is not allowlisted. */
  sendStatic (res: ServerResponse, name: string, head: boolean): Promise<boolean>
}

/** Media type for an allowlisted panel static file. */
function staticType (name: string): string {
  if (name.endsWith('.js')) return 'text/javascript; charset=utf-8'
  if (name.endsWith('.css')) return 'text/css; charset=utf-8'
  return 'image/svg+xml'
}

/**
 * Bind panel hosting to one plugin package: owner check, no-store/nosniff response headers,
 * the panel document's CSP, and the static-file allowlist.
 * @param options - package root, static-file allowlist, and panel CSP.
 * @returns the response helpers a panel route can call directly.
 */
export function createPanelHost (options: PanelHostOptions): PanelHost {
  const { packageRoot, staticFiles, csp } = options
  const allowed = new Set(staticFiles)

  const sendFile = (
    res: ServerResponse,
    status: number,
    type: string,
    body: string | Buffer,
    disposition?: string,
  ): void => {
    res.writeHead(status, {
      'content-type': type,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...(disposition ? { 'content-disposition': disposition } : {}),
    })
    res.end(body)
  }

  return {
    staticFiles,
    isOwner: peer => peer?.principal.kind === 'owner',
    sendJson: (res, status, body) =>{  sendFile(res, status, 'application/json; charset=utf-8', JSON.stringify(body)) },
    sendFile,
    sendPanel: async (res, head) => {
      const html = await readFile(new URL('panel/panel.html', packageRoot), 'utf8')
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'same-origin',
        'content-security-policy': csp,
      })
      res.end(head ? '' : html)
    },
    sendStatic: async (res, name, head) => {
      if (!allowed.has(name)) return false
      const target = name === 'icon.svg' ? new URL('icon.svg', packageRoot) : new URL(`panel/${name}`, packageRoot)
      const body = await readFile(target)
      sendFile(res, 200, staticType(name), head ? '' : body)
      return true
    },
  }
}

/**
 * Read and parse a JSON request body under a byte ceiling.
 * @param req - the incoming request.
 * @param maxBytes - rejection ceiling for the accumulated body.
 * @param reject - builds the thrown failure for `overflow` or `invalid`, defaulting to a plain
 *   `Error` whose overflow text names the ceiling in MB.
 * @returns the parsed object, or an empty object when the body holds a non-object JSON value.
 * @throws {unknown} whatever {@link reject} produces once the ceiling or the JSON parse fails.
 */
export async function readJsonBody (
  req: IncomingMessage,
  maxBytes: number,
  reject: (reason: 'overflow' | 'invalid') => unknown = reason =>
    new Error(reason === 'overflow' ? `请求内容超过 ${String(Math.round(maxBytes / 1024 / 1024))}MB` : '请求 JSON 无效'),
): Promise<Record<string, unknown>> {
  req.setEncoding('utf8')
  let raw = ''
  let bytes = 0
  for await (const chunk of req) {
    const piece: string = typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString('utf8')
    bytes += Buffer.byteLength(piece)
    if (bytes > maxBytes) throw reject('overflow')
    raw += piece
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw || '{}')
  } catch {
    throw reject('invalid')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  return parsed as Record<string, unknown>
}
