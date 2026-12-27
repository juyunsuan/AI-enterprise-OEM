// @vitest-environment jsdom
/**
 * 「用 AWBotDSH 打开」创作插件收件箱与读取：宿主路由返回的 base64 还原成 File，
 * 按类别列出、去重、清空；列表引用在内容不变时保持稳定（避免重复导入）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createOpenWithInbox, readLocalMediaFiles } from '../src/client/open-with.ts'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('open-with inbox', () => {
  it('dedupes files, keeps stable list references and clears one kind at a time', async () => {
    const inbox = createOpenWithInbox()
    vi.stubGlobal('fetch', vi.fn(async (_input: string, init?: RequestInit) => {
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { path: string }
      if (body.path.endsWith('.psd')) {
        return jsonResponse({ name: 'Cover.psd', extension: 'psd', kind: 'image', mime: 'image/vnd.adobe.photoshop', bytes: 3, base64: 'AAAA', path: body.path })
      }
      return jsonResponse({ name: 'scene.glb', extension: 'glb', kind: 'model', mime: 'model/gltf-binary', bytes: 3, base64: 'AAAA', path: body.path })
    }))
    const { files, failures } = await readLocalMediaFiles(['C:\\a\\Cover.psd', 'C:\\a\\scene.glb'])
    expect(failures).toEqual([])
    expect(files.map(item => item.name)).toEqual(['Cover.psd', 'scene.glb'])
    inbox.push(files, 'project-1')
    const images = inbox.list('image')
    expect(images.map(item => item.name)).toEqual(['Cover.psd'])
    expect(images[0]?.file).toBeInstanceOf(File)
    expect(images[0]?.file.type).toBe('image/vnd.adobe.photoshop')
    expect(images[0]?.path).toBe('C:\\a\\Cover.psd')
    expect(inbox.list('image')).toBe(images)
    expect(inbox.projectId()).toBe('project-1')
    // 同名同大小的文件重复入队会被忽略，列表引用与内容保持不变。
    inbox.push(files)
    expect(inbox.list('image')).toBe(images)
    inbox.clear('image')
    expect(inbox.list('image')).toEqual([])
    expect(inbox.list('model').map(item => item.name)).toEqual(['scene.glb'])
    inbox.clear('model')
    expect(inbox.list('model')).toEqual([])
  })

  it('collects failures from failed paths without dropping successful ones', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_input: string, init?: RequestInit) => {
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { path: string }
      if (body.path.endsWith('.exe')) return jsonResponse({ error: '暂不支持用 AWBotDSH 打开 .exe' }, 400)
      return jsonResponse({ name: 'pic.png', extension: 'png', kind: 'image', mime: 'image/png', bytes: 3, base64: 'AAAA', path: body.path })
    }))
    const { files, failures } = await readLocalMediaFiles(['C:\\a\\pic.png', 'C:\\a\\bad.exe'])
    expect(files.map(item => item.name)).toEqual(['pic.png'])
    expect(failures).toEqual(['暂不支持用 AWBotDSH 打开 .exe'])
  })
})
