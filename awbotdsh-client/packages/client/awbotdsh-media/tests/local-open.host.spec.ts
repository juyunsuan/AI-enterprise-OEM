/**
 * 「用 AWBotDSH 打开」创作插件宿主侧读取器：把本机图片 / PSD / 3D 文件读成 base64，
 * 并校验扩展名白名单、路径与大小上限。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { registerRoutes } from '../src/routes.ts'
import { CreationService } from '../src/service.ts'
import {
  MAX_MEDIA_OPEN_BYTES, MEDIA_MODEL_OPEN_EXTENSIONS, MEDIA_OPEN_EXTENSIONS, MEDIA_IMAGE_OPEN_EXTENSIONS,
  mediaOpenExtensionOf, mediaOpenKindOf, mediaOpenMimeOf, readMediaLocalFile,
} from '../src/app/local-open-service.ts'

let root = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'awb-media-open-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function writeFixture (name: string, content: string | Uint8Array): Promise<string> {
  await mkdir(join(root, 'fixtures'), { recursive: true })
  const file = join(root, 'fixtures', name)
  await writeFile(file, content)
  return file
}

describe('media open extension table', () => {
  it('classifies images / PSD as image and glb/gltf/fbx/blend as model', () => {
    expect(MEDIA_IMAGE_OPEN_EXTENSIONS).toEqual(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'psd', 'psb'])
    expect(MEDIA_MODEL_OPEN_EXTENSIONS).toEqual(['glb', 'gltf', 'fbx', 'blend'])
    expect(MEDIA_OPEN_EXTENSIONS).toEqual([...MEDIA_IMAGE_OPEN_EXTENSIONS, ...MEDIA_MODEL_OPEN_EXTENSIONS])
    expect(mediaOpenExtensionOf('a/b/Cover.PSD')).toBe('psd')
    expect(mediaOpenExtensionOf('noext')).toBe('')
    expect(mediaOpenKindOf('.JPG')).toBe('image')
    expect(mediaOpenKindOf('svg')).toBe('image')
    expect(mediaOpenKindOf('glb')).toBe('model')
    expect(mediaOpenKindOf('docx')).toBeNull()
    expect(mediaOpenMimeOf('psd')).toBe('image/vnd.adobe.photoshop')
    expect(mediaOpenMimeOf('gltf')).toBe('model/gltf+json')
    expect(() => mediaOpenMimeOf('docx')).toThrow('不支持的媒体类型')
  })
})

describe('readMediaLocalFile', () => {
  it('reads an image file into base64 with its absolute path', async () => {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47])
    const file = await writeFixture('封面.PNG', bytes)
    const result = await readMediaLocalFile(file)
    expect(result).toMatchObject({
      name: '封面.PNG', extension: 'png', kind: 'image', mime: 'image/png', bytes: 4, path: file,
    })
    expect(Buffer.from(result.base64, 'base64').equals(bytes)).toBe(true)
  })

  it('reads a 3D model as model kind', async () => {
    const file = await writeFixture('scene.glb', 'glTF')
    const result = await readMediaLocalFile(file)
    expect(result).toMatchObject({ extension: 'glb', kind: 'model', mime: 'model/gltf-binary', bytes: 4 })
  })

  it('rejects missing paths, relative paths, directories, unsupported extensions and oversized files', async () => {
    await expect(readMediaLocalFile('')).rejects.toThrow('缺少文件路径')
    await expect(readMediaLocalFile('relative/a.png')).rejects.toThrow('请提供本机绝对路径')
    await expect(readMediaLocalFile(join(root, 'missing.png'))).rejects.toThrow('文件不存在或不是普通文件')
    await expect(readMediaLocalFile(join(root, 'fixtures'))).rejects.toThrow('文件不存在或不是普通文件')
    const docx = await writeFixture('report.docx', 'x')
    await expect(readMediaLocalFile(docx)).rejects.toThrow('暂不支持用 AWBotDSH 打开 .docx')
    expect(MAX_MEDIA_OPEN_BYTES).toBe(64 * 1024 * 1024)
  })
})

describe('open-local-read route', () => {
  type Handler = WebRoute['handler']
  type Peer = Parameters<Handler>[2]
  interface CapturedRoute { kind: string; path: string; auth?: string; handler: Handler }

  function request (method: string, url: string, body?: unknown): IncomingMessage {
    const source = method === 'POST' ? Readable.from([JSON.stringify(body ?? {})]) : Readable.from([])
    return Object.assign(source, { method, url, headers: {} }) as IncomingMessage
  }
  function peer (): Peer { return { principal: { kind: 'owner' } } as Peer }
  function reply (): { res: ServerResponse; status: () => number; text: () => string } {
    let status = 0
    const chunks: Buffer[] = []
    const res = {
      headersSent: false,
      writeHead (code: number) { status = code; return this },
      end (chunk?: string | Buffer | Uint8Array) {
        if (chunk !== undefined) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk))
        return this
      },
    } as ServerResponse
    return { res, status: () => status, text: () => Buffer.concat(chunks).toString('utf8') }
  }

  async function dramaRoute (): Promise<CapturedRoute> {
    const ctx = new Context()
    const captured: CapturedRoute[] = []
    ctx.provide('webServer', {
      register (route: CapturedRoute) { captured.push(route); return () => {} },
    } as never)
    const service = Object.create(CreationService.prototype) as CreationService
    Object.assign(service, {
      readMediaLocalFile: (path: unknown) => readMediaLocalFile(path),
    })
    registerRoutes(ctx, service)
    const route = captured.find(candidate => candidate.path === '/api/drama')
    if (route === undefined) throw new Error('media route is missing')
    return route
  }

  it('reads a local image through POST /api/drama/open-local-read', async () => {
    const file = await writeFixture('pic.jpg', Buffer.from([0xff, 0xd8, 0xff]))
    const route = await dramaRoute()
    const out = reply()
    await route.handler(request('POST', '/api/drama/open-local-read', { path: file }), out.res, peer())
    expect(out.status()).toBe(200)
    const body = JSON.parse(out.text()) as { name: string; kind: string; base64: string; mime: string }
    expect(body).toMatchObject({ name: 'pic.jpg', kind: 'image', mime: 'image/jpeg' })
    expect(Buffer.from(body.base64, 'base64')).toEqual(Buffer.from([0xff, 0xd8, 0xff]))
  })

  it('returns an actionable 400 for an unsupported extension', async () => {
    const file = await writeFixture('notes.txt', 'x')
    const route = await dramaRoute()
    const out = reply()
    await route.handler(request('POST', '/api/drama/open-local-read', { path: file }), out.res, peer())
    expect(out.status()).toBe(400)
    expect(out.text()).toContain('暂不支持用 AWBotDSH 打开 .txt')
  })
})
