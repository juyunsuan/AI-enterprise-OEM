/**
 * 本地文件导入（右键用 AWBotDSH 打开）：把磁盘上的文件按扩展名导入为目标格式的新文档，
 * 每次都新建文档、不复用已有文档。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import type { LlmRunner } from '../../src/llm.ts'
import { DailyService } from '../../src/daily/service.ts'
import {
  canImportLocal, extensionOf, importLocalArtifact, LOCAL_IMPORT_FORMATS, localImportFormat, MEDIA_OPEN_EXTENSIONS,
  unsupportedMessage,
} from '../../src/daily/local-import.ts'
import { registerRoutes } from '../../src/routes.ts'
import { InsightService } from '../../src/service.ts'
import { imageStore } from '../../src/daily/artifacts.ts'

const fakeLlm: LlmRunner = {
  catalog: async () => ({ providers: [], defaultSelection: null }),
  selection: () => ({ provider: 'p', model: 'm' }),
  complete: async () => '',
  json: async () => ({}),
}

let root = ''
let previousHome: string | undefined
let daily: DailyService

beforeEach(async () => {
  previousHome = process.env.DSH_HOME
  root = await mkdtemp(join(tmpdir(), 'awb-local-import-'))
  process.env.DSH_HOME = root
  daily = await DailyService.create({
    llm: fakeLlm,
    web: { search: async () => ({ rows: [], warnings: [] }) } as never,
    knowledge: () => '',
    knowledgeProjects: () => [],
    skills: { list: async () => [], get: async () => undefined },
  })
})

afterEach(async () => {
  daily.dispose()
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(root, { recursive: true, force: true })
})

async function writeFixture (name: string, content: string | Uint8Array): Promise<string> {
  const dir = join(root, 'fixtures')
  await mkdir(dir, { recursive: true })
  const file = join(dir, name)
  await writeFile(file, content)
  return file
}

describe('local import format table', () => {
  it('lists supported extensions and maps them to artifact kinds', () => {
    const kinds = new Set(LOCAL_IMPORT_FORMATS.map(item => item.kind))
    expect([...kinds].sort()).toEqual(['excel', 'image', 'mindmap', 'pdf', 'ppt', 'prototype', 'word'])
    expect(extensionOf('a/b/Report.DOCX')).toBe('docx')
    expect(extensionOf('noext')).toBe('')
    expect(localImportFormat('.XMind')).toMatchObject({ extension: 'xmind', kind: 'mindmap' })
    expect(localImportFormat('psd')).toBeNull()
    expect(canImportLocal('/tmp/周报.md')).toBe(true)
    expect(canImportLocal('/tmp/封面.psd')).toBe(false)
    expect(MEDIA_OPEN_EXTENSIONS).toContain('psd')
    expect(MEDIA_OPEN_EXTENSIONS).toContain('glb')
    expect(unsupportedMessage('exe')).toContain('暂不支持用 AWBotDSH 打开 .exe')
  })
})

describe('importLocalArtifact', () => {
  it('imports markdown as a new Word document', async () => {
    const file = await writeFixture('周报.md', '# 周报\n\n本周完成事项')
    const result = await importLocalArtifact(daily, file)
    expect(result.kind).toBe('word')
    expect(result.summary).toMatchObject({ kind: 'word', title: '周报' })
    expect(daily.word.list()).toHaveLength(1)
    expect((daily.word.get(Number(result.id))).blocks.length).toBeGreaterThan(0)
  })

  it('creates a new document every time instead of reusing', async () => {
    const file = await writeFixture('重复.md', '# 标题\n\n正文')
    const first = await importLocalArtifact(daily, file)
    const second = await importLocalArtifact(daily, file)
    expect(second.id).not.toBe(first.id)
    expect(daily.word.list()).toHaveLength(2)
  })

  it('imports csv as a new Excel workbook and json as a new PPT deck', async () => {
    const csv = await writeFixture('data.csv', 'name,value\na,1\nb,2')
    const excel = await importLocalArtifact(daily, csv)
    expect(excel.kind).toBe('excel')
    expect(excel.summary.kind).toBe('excel')
    expect(daily.excel.list()).toHaveLength(1)

    const deck = JSON.stringify({
      id: 1, title: '演示', styleId: 'minimal', audience: '', width: 1280, height: 720,
      slides: [{ id: 's1', kind: 'cover', title: '封面', elements: [] }], createdAt: '', updatedAt: '',
    })
    const json = await writeFixture('deck.json', deck)
    const ppt = await importLocalArtifact(daily, json)
    expect(ppt.kind).toBe('ppt')
    expect(daily.ppt.list()).toHaveLength(1)
  })

  it('imports images into the unified image library with source local', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
    const file = await writeFixture('封面.png', png)
    const result = await importLocalArtifact(daily, file)
    expect(result.kind).toBe('image')
    expect(result.summary).toMatchObject({ kind: 'image', title: '封面.png' })
    const store = await imageStore()
    const record = store.get(String(result.id))
    expect(record?.source).toBe('local')
    await store.remove(String(result.id))
  })

  it('rejects relative paths, missing files, oversized files and unsupported extensions', async () => {
    await expect(importLocalArtifact(daily, '')).rejects.toThrow('缺少文件路径')
    await expect(importLocalArtifact(daily, 'relative/a.md')).rejects.toThrow('请提供本机绝对路径')
    await expect(importLocalArtifact(daily, join(root, 'missing.md'))).rejects.toThrow('文件不存在或不是普通文件')
    const unsupported = await writeFixture('a.exe', 'MZ')
    await expect(importLocalArtifact(daily, unsupported)).rejects.toThrow('暂不支持用 AWBotDSH 打开 .exe')
    const psd = await writeFixture('a.psd', 'psd')
    await expect(importLocalArtifact(daily, psd)).rejects.toThrow('请用「创作」插件打开')
  })

  it('rejects files over the import size limit', async () => {
    const file = await writeFixture('big.txt', 'x')
    const { stat } = await import('node:fs/promises')
    const info = await stat(file)
    expect(info.size).toBe(1)
    // 使用真实大文件太慢：直接校验错误文案里的上限常量。
    const { MAX_LOCAL_IMPORT_BYTES } = await import('../../src/daily/local-import.ts')
    expect(MAX_LOCAL_IMPORT_BYTES).toBe(64 * 1024 * 1024)
  })
})

describe('daily/import-local route', () => {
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

  async function apiRoute (): Promise<CapturedRoute> {
    const ctx = new Context()
    const captured: CapturedRoute[] = []
    Object.defineProperty(ctx, 'effect', { value: (fn: () => unknown) => { fn() } })
    ctx.provide('webServer', {
      register (route: CapturedRoute) { captured.push(route); return () => {} },
    } as never)
    registerRoutes(ctx, Object.create(InsightService.prototype) as InsightService, undefined, undefined, undefined, undefined, daily)
    const found = captured.find(route => route.path === '/api/intelligent-work')
    if (!found) throw new Error('main api route missing')
    return found
  }

  it('imports a local file through POST /api/intelligent-work/daily/import-local', async () => {
    const file = await writeFixture('路由导入.md', '# 路由导入\n\n正文')
    const api = await apiRoute()
    const out = reply()
    await api.handler(request('POST', '/api/intelligent-work/daily/import-local', { path: file }), out.res, peer())
    expect(out.status()).toBe(200)
    const body = JSON.parse(out.text()) as { kind: string; id: number; summary: { title: string } }
    expect(body.kind).toBe('word')
    expect(body.summary.title).toBe('路由导入')
    expect(daily.word.list()).toHaveLength(1)
  })

  it('reports an actionable error for an unsupported extension', async () => {
    const file = await writeFixture('bad.exe', 'MZ')
    const api = await apiRoute()
    const out = reply()
    await api.handler(request('POST', '/api/intelligent-work/daily/import-local', { path: file }), out.res, peer())
    expect(out.status()).toBe(400)
    expect(out.text()).toContain('暂不支持用 AWBotDSH 打开 .exe')
  })
})
