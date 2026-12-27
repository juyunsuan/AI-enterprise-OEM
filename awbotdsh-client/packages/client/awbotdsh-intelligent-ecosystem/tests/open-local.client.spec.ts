// @vitest-environment jsdom
/**
 * 「用 AWBotDSH 打开」智慧生态处理器：把本机路径提交给宿主导入路由，返回导入结果；
 * 单个文件失败不阻断其余文件，失败原因集中抛出。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  ECOSYSTEM_OPEN_EXTENSIONS, importLocalDocument, importLocalDocuments,
} from '../src/client/open-local.ts'

function jsonResponse (status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

describe('ecosystem open extensions', () => {
  it('covers office / pdf / mindmap / prototype but leaves images and 3D to the media plugin', () => {
    expect(ECOSYSTEM_OPEN_EXTENSIONS).toEqual(expect.arrayContaining([
      'md', 'markdown', 'txt', 'html', 'htm', 'docx', 'doc',
      'xlsx', 'xls', 'csv', 'tsv', 'pptx', 'ppt', 'json', 'pdf', 'xmind', 'zip',
    ]))
    expect(ECOSYSTEM_OPEN_EXTENSIONS).not.toContain('psd')
    expect(ECOSYSTEM_OPEN_EXTENSIONS).not.toContain('glb')
    expect(ECOSYSTEM_OPEN_EXTENSIONS).not.toContain('png')
  })

  it('sends the absolute path to the host import route and returns the new document', async () => {
    const fetcher = vi.fn(async () => jsonResponse(200, {
      kind: 'word', id: 7, summary: { title: '周报' },
    })) as unknown as typeof fetch
    const result = await importLocalDocument('C:\\docs\\周报.md', fetcher)
    expect(result).toEqual({ kind: 'word', id: 7, summary: { title: '周报' } })
    const calls = (fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls as unknown[][]
    expect(calls[0]?.[0]).toBe('/api/intelligent-work/daily/import-local')
    expect(calls[0]?.[1]).toMatchObject({ method: 'POST', body: JSON.stringify({ path: 'C:\\docs\\周报.md' }) })
  })

  it('throws the host error message when the import is rejected', async () => {
    const fetcher = vi.fn(async () => jsonResponse(400, { error: '暂不支持用 AWBotDSH 打开 .exe' })) as unknown as typeof fetch
    await expect(importLocalDocument('C:\\bad.exe', fetcher)).rejects.toThrow('暂不支持用 AWBotDSH 打开 .exe')
  })

  it('rejects malformed success payloads', async () => {
    const fetcher = vi.fn(async () => jsonResponse(200, { kind: '', id: 0 })) as unknown as typeof fetch
    await expect(importLocalDocument('C:\\a.md', fetcher)).rejects.toThrow('导入结果无效')
    const noSummary = vi.fn(async () => jsonResponse(200, { kind: 'mindmap', id: 'map-1' })) as unknown as typeof fetch
    expect(await importLocalDocument('C:\\a.xmind', noSummary)).toEqual({ kind: 'mindmap', id: 'map-1' })
    const stringId = vi.fn(async () => jsonResponse(200, { kind: 'image', id: 'img-1', summary: { title: 'a.png' } })) as unknown as typeof fetch
    expect(await importLocalDocument('C:\\a.png', stringId)).toEqual({ kind: 'image', id: 'img-1', summary: { title: 'a.png' } })
  })

  it('imports every path and reports failures after the successes', async () => {
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const raw = typeof init?.body === 'string' ? init.body : '{}'
      const path = JSON.parse(raw) as { path: string }
      if (path.path.endsWith('.exe')) return jsonResponse(400, { error: `不支持 ${path.path}` })
      return jsonResponse(200, { kind: 'word', id: path.path, summary: { title: path.path } })
    }) as unknown as typeof fetch
    const imported = await importLocalDocuments(['C:\\a.md', 'C:\\c.md'], fetcher)
    expect(imported.map(item => item.id)).toEqual(['C:\\a.md', 'C:\\c.md'])
    await expect(importLocalDocuments(['C:\\a.md', 'C:\\b.exe'], fetcher)).rejects.toThrow('不支持 C:\\b.exe')
  })
})
