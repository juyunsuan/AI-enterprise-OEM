import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { createPanelHost, readJsonBody } from '../src/index.ts'

type Peer = Parameters<WebRoute['handler']>[2]

interface Captured {
  res: ServerResponse
  status (): number
  header (name: string): string | undefined
  body (): string
}

function reply (): Captured {
  let status = 0
  let headers: Record<string, string> = {}
  let text = ''
  const res = {
    writeHead (code: number, init: Record<string, string>) {
      status = code
      headers = init
      return this
    },
    end (chunk?: string | Buffer) {
      if (chunk !== undefined) text += chunk.toString()
      return this
    },
  } as ServerResponse
  return {
    res,
    status: () => status,
    header: name => headers[name],
    body: () => text,
  }
}

function peer (kind = 'owner'): Peer {
  return { principal: { kind } } as Peer
}

function stream (...chunks: Array<string | Buffer>): IncomingMessage {
  return Object.assign(Readable.from(chunks), { method: 'GET', url: '/', headers: {} }) as IncomingMessage
}

const CSP = "default-src 'self'; frame-ancestors 'self'"
const STATIC_FILES = ['app.js', 'panel.css', 'icon.svg']
let packageRoot: URL
let host: ReturnType<typeof createPanelHost>

beforeAll(async () => {
  const root = await mkdtemp(join(tmpdir(), 'awbotdsh-host-kit-'))
  await mkdir(join(root, 'panel'), { recursive: true })
  await writeFile(join(root, 'panel', 'panel.html'), '<html><body>panel</body></html>')
  await writeFile(join(root, 'panel', 'app.js'), 'console.log(1)')
  await writeFile(join(root, 'panel', 'panel.css'), '.a{color:red}')
  await writeFile(join(root, 'icon.svg'), '<svg/>')
  packageRoot = new URL(`file:///${root.replace(/\\/gu, '/')}/`)
  host = createPanelHost({ packageRoot, staticFiles: STATIC_FILES, csp: CSP })
})

afterAll(async () => {
  if (packageRoot === undefined) return
  await rm(packageRoot.pathname.replace(/^\/([A-Za-z]:)/u, '$1'), { recursive: true, force: true })
})

describe('panel host', () => {
  it('admits only the host owner', () => {
    expect(host.isOwner(peer())).toBe(true)
    expect(host.isOwner(peer('guest'))).toBe(false)
    expect(host.isOwner(undefined)).toBe(false)
    expect(host.staticFiles).toEqual(STATIC_FILES)
  })

  it('writes json and file responses without caching or sniffing', () => {
    const json = reply()
    host.sendJson(json.res, 201, { ok: true })
    expect(json.status()).toBe(201)
    expect(json.header('content-type')).toBe('application/json; charset=utf-8')
    expect(json.header('cache-control')).toBe('no-store')
    expect(json.header('x-content-type-options')).toBe('nosniff')
    expect(json.header('content-disposition')).toBeUndefined()
    expect(json.body()).toBe('{"ok":true}')

    const file = reply()
    host.sendFile(file.res, 200, 'text/plain; charset=utf-8', 'plain', 'attachment; filename="a.txt"')
    expect(file.header('content-disposition')).toBe('attachment; filename="a.txt"')
    expect(file.body()).toBe('plain')
  })

  it('serves the panel document with the plugin CSP and headers only for HEAD', async () => {
    const get = reply()
    await host.sendPanel(get.res, false)
    expect(get.status()).toBe(200)
    expect(get.header('content-type')).toBe('text/html; charset=utf-8')
    expect(get.header('referrer-policy')).toBe('same-origin')
    expect(get.header('content-security-policy')).toBe(CSP)
    expect(get.body()).toContain('panel')

    const head = reply()
    await host.sendPanel(head.res, true)
    expect(head.status()).toBe(200)
    expect(head.body()).toBe('')
  })

  it('serves allowlisted static files by type and refuses other names', async () => {
    const script = reply()
    expect(await host.sendStatic(script.res, 'app.js', false)).toBe(true)
    expect(script.header('content-type')).toBe('text/javascript; charset=utf-8')
    expect(script.body()).toContain('console.log')

    const stylesheet = reply()
    expect(await host.sendStatic(stylesheet.res, 'panel.css', false)).toBe(true)
    expect(stylesheet.header('content-type')).toBe('text/css; charset=utf-8')

    const icon = reply()
    expect(await host.sendStatic(icon.res, 'icon.svg', true)).toBe(true)
    expect(icon.header('content-type')).toBe('image/svg+xml')
    expect(icon.body()).toBe('')

    expect(await host.sendStatic(reply().res, 'secret.json', false)).toBe(false)
  })
})

describe('readJsonBody', () => {
  it('parses objects and treats non-object payloads as empty', async () => {
    expect(await readJsonBody(stream('{"a":1}'), 1024)).toEqual({ a: 1 })
    expect(await readJsonBody(stream(), 1024)).toEqual({})
    expect(await readJsonBody(stream('[1,2]'), 1024)).toEqual({})
    expect(await readJsonBody(stream('null'), 1024)).toEqual({})
    expect(await readJsonBody(stream('7'), 1024)).toEqual({})
  })

  it('reports overflow and invalid JSON with the default failures', async () => {
    await expect(readJsonBody(stream('x'.repeat(2 * 1024 * 1024)), 1024 * 1024)).rejects.toThrow('请求内容超过 1MB')
    await expect(readJsonBody(stream('{'), 1024)).rejects.toThrow('请求 JSON 无效')
  })

  it('throws the caller failure for each reason and accepts buffer chunks', async () => {
    const reasons: string[] = []
    const reject = (reason: 'overflow' | 'invalid'): Error => {
      reasons.push(reason)
      return new Error(`mapped:${reason}`)
    }
    await expect(readJsonBody(stream(Buffer.from('{"a":1}'), Buffer.from('{"b":2}')), 8, reject))
      .rejects.toThrow('mapped:overflow')
    await expect(readJsonBody(stream(Buffer.from('nope')), 1024, reject)).rejects.toThrow('mapped:invalid')
    expect(reasons).toEqual(['overflow', 'invalid'])
  })
})
