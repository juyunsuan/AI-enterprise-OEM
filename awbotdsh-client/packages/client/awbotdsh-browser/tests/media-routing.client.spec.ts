import { describe, expect, it } from 'vitest'
import { browserTools, mediaRouting } from '../src/browser-tools.ts'

describe('browser media routing hint', () => {
  it('describes both routing states', () => {
    expect(mediaRouting(true)).toMatchObject({
      available: true,
      platforms: ['xhs', 'dy', 'wx'],
      readFirst: ['xhs', 'dy', 'wx'],
    })
    expect(String(mediaRouting(true).guidance)).toContain('media_*')
    expect(String(mediaRouting(false).guidance)).toContain('fall back to RPA')
  })

  it('adds the hint to capabilities without failing when the media plugin is absent', async () => {
    const service = { capabilities: () => ({ service: 'awbotdsh-browser' }) } as never
    const exec = { signal: new AbortController().signal }
    const available = browserTools(service, undefined, () => ({ call: () => undefined }))
      .find(tool => tool.name === 'awbotdsh_browser_capabilities')
    const absent = browserTools(service)
      .find(tool => tool.name === 'awbotdsh_browser_capabilities')
    const broken = browserTools(service, undefined, () => { throw new Error('not mounted') })
      .find(tool => tool.name === 'awbotdsh_browser_capabilities')
    if (!available || !absent || !broken) throw new Error('capabilities tool missing')
    expect(JSON.parse(await available.execute({}, exec) as string).mediaApi.available).toBe(true)
    expect(JSON.parse(await absent.execute({}, exec) as string).mediaApi.available).toBe(false)
    expect(JSON.parse(await broken.execute({}, exec) as string).mediaApi.available).toBe(false)
  })
})