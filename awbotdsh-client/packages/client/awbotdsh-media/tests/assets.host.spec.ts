import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createProject } from '../src/store.ts'
import { createAssetToken, localAssetUrl, verifyAssetToken } from '../src/assets/link.ts'
import { createFolder, deleteFolder, listLibrary, syncMainline, upsertEntry } from '../src/assets/library.ts'
import { mediaParamsOf } from '../src/service.ts'

let workspace = ''
let previousHome: string | undefined

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'drama-assets-'))
  previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = workspace
})
afterEach(async () => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(workspace, { recursive: true, force: true })
})

async function project() {
  const created = await createProject(workspace, { title: '资产测试', source: '', aspectRatio: '16:9', targetEpisodes: 1, targetBeats: 4 })
  created.characters.push({ name: '阿青', portraitFile: 'characters/aqing.png' } as never)
  created.scenes.push({ name: '雨巷', imageFile: 'scenes/alley.png' } as never)
  created.episodes.push({
    index: 1,
    title: '第一集',
    beats: [{ title: '开场', scene: '雨巷', frameFile: 'ep001/frames/beat_001.png' }],
  } as never)
  return created
}

describe('本地资产库', () => {
  it('同步主线素材并按相对路径幂等', async () => {
    const state = await project()
    const first = await syncMainline(workspace, state)
    expect(first.entries.map(entry => entry.kind)).toEqual(expect.arrayContaining(['portraits', 'scenes', 'frames']))
    const second = await syncMainline(workspace, state)
    expect(second.entries).toHaveLength(first.entries.length)
    expect(new Set(second.entries.map(entry => entry.relative)).size).toBe(second.entries.length)
  })

  it('新建与删除文件夹，素材保留但不归属文件夹', async () => {
    const folder = await createFolder(workspace, 'p1', '参考')
    await upsertEntry(workspace, 'p1', { name: 'x.png', relative: 'assets/uploads/x.png', kind: 'uploads', folderId: folder.id })
    expect((await listLibrary(workspace, 'p1')).entries[0]?.folderId).toBe(folder.id)
    await deleteFolder(workspace, 'p1', folder.id)
    const library = await listLibrary(workspace, 'p1')
    expect(library.folders).toEqual([])
    expect(library.entries[0]?.folderId).toBeNull()
  })

  it('本地外链令牌可校验、篡改失败，并带公开基址', async () => {
    const link = await createAssetToken('p1', 'references/a.png')
    expect((await verifyAssetToken(link.token)).relative).toBe('references/a.png')
    await expect(verifyAssetToken(`${link.token}x`)).rejects.toThrow()
    expect(localAssetUrl('http://[::1]:3080', link.token)).toMatch(/^http:\/\/\[::1\]:3080\/drama-asset\//)
    expect(localAssetUrl('', link.token)).toMatch(/^\/drama-asset\//)
  })

  it('参考图 URL 进入生成参数白名单，非法值被丢弃', () => {
    const params = mediaParamsOf({
      references: ['https://cdn.example.com/a.png', '/drama-asset/xyz', { url: 'https://cdn.example.com/b.png', name: 'b' }, 'file:///etc/passwd', 42],
    })
    expect(params.references).toEqual(['https://cdn.example.com/a.png', '/drama-asset/xyz', 'https://cdn.example.com/b.png'])
  })
})
