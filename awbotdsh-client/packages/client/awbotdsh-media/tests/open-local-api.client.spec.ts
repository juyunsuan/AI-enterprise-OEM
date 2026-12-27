// @vitest-environment jsdom
/**
 * 创作插件浏览器侧「用 AWBotDSH 打开」接口：读本地文件并还原 File；
 * 3D 打开时选第一个已有项目，没有就新建一个。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readMediaLocalFile, toFileOfMediaRead } from '../src/client/api/open-local.ts'
import { ensureCreationProject } from '../src/client/api/project.ts'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('readMediaLocalFile', () => {
  it('posts the path to the host route and restores a File with name and type', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({
      name: 'Cover.PSD', extension: 'psd', kind: 'image', mime: 'image/vnd.adobe.photoshop',
      bytes: 4, base64: Buffer.from([1, 2, 3, 4]).toString('base64'), path: 'C:\\docs\\Cover.PSD',
    }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await readMediaLocalFile('C:\\docs\\Cover.PSD')
    expect(result).toMatchObject({ name: 'Cover.PSD', kind: 'image', mime: 'image/vnd.adobe.photoshop', path: 'C:\\docs\\Cover.PSD' })
    const file = toFileOfMediaRead(result)
    expect(file).toBeInstanceOf(File)
    expect(file.name).toBe('Cover.PSD')
    expect(file.type).toBe('image/vnd.adobe.photoshop')
    expect(Array.from(new Uint8Array(await file.arrayBuffer()))).toEqual([1, 2, 3, 4])
    const calls = fetchMock.mock.calls as unknown as unknown[][]
    expect(calls[0]?.[0]).toBe('/api/drama/open-local-read')
  })

  it('rejects malformed payloads and host errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ name: 'a.png' })))
    await expect(readMediaLocalFile('C:\\a.png')).rejects.toThrow('读取本机文件失败')
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: '不支持 .txt' }, 400)))
    await expect(readMediaLocalFile('C:\\a.txt')).rejects.toThrow('不支持 .txt')
  })
})

describe('ensureCreationProject', () => {
  it('uses the first existing project when any exists', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ projects: [{ id: 'p1', title: '项目一' }, { id: 'p2' }] }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await ensureCreationProject()).toBe('p1')
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('creates a project when none exists and returns its id', async () => {
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input === '/api/drama/state') return jsonResponse({ projects: [] })
      expect(input).toBe('/api/drama/create')
      expect(init?.method).toBe('POST')
      return jsonResponse({ project: { id: 'new-p1', title: 'AWBotDSH 打开的文件' } })
    })
    vi.stubGlobal('fetch', fetchMock)
    expect(await ensureCreationProject()).toBe('new-p1')
  })

  it('reports an actionable error when create returns no project id', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string) => (input === '/api/drama/state' ? jsonResponse({ projects: [] }) : jsonResponse({}))))
    await expect(ensureCreationProject()).rejects.toThrow('新建创作项目失败')
  })
})
