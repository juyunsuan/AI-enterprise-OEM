// @vitest-environment jsdom
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

async function flush (): Promise<void> {
  for (let index = 0; index < 20; index += 1) await new Promise(resolve => setTimeout(resolve, 0))
}

function json (data: unknown): { ok: boolean; json: () => Promise<unknown> } {
  return { ok: true, json: async () => data }
}

const toolTitles = (): Array<string | null | undefined> =>
  [...document.querySelectorAll<HTMLElement>('.feature-card')].map(node => node.querySelector('h3')?.textContent)

const openTool = (name: string): void => {
  const card = [...document.querySelectorAll<HTMLElement>('.feature-card')]
    .find(node => node.querySelector('h3')?.textContent === name)
  if (!card) throw new Error(`tool card missing: ${name}`)
  const action = card.querySelector('button')
  if (!action) throw new Error(`tool card action missing: ${name}`)
  action.click()
}

const openSettings = (): void => {
  const button = [...document.querySelectorAll<HTMLElement>('.topnav button')].find(node => node.textContent === '设置')
  if (!button) throw new Error('settings button missing')
  button.click()
}

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div><div id="modal-root"></div><div id="toast-root"></div>'
  vi.stubGlobal('fetch', vi.fn(async () => json({})))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('insight panel', () => {
  it('starts from tool cards and returns from a tool', async () => {
    vi.spyOn(window, 'setInterval').mockReturnValue(0 as never)
    const panelDir = [resolve(process.cwd(), 'panel'), resolve(process.cwd(), 'packages/client/awbotdsh-insight/panel')]
      .find(candidate => existsSync(join(candidate, 'app.js')))
    if (!panelDir) throw new Error('panel directory not found for the panel suite')
    const locales = await readFile(join(panelDir, 'locales.js'), 'utf8')
    const app = await readFile(join(panelDir, 'app.js'), 'utf8')
    window.eval(locales)
    window.eval(app)
    await flush()

    expect(document.body.textContent).toContain('智慧分析')
    expect(toolTitles()).toEqual(['潜客数据挖掘', '热点分析', '趋势分析', '电商情报', '大数据'])

    openTool('热点分析')
    await flush()
    expect(document.body.textContent).toContain('全域内容热点分析')

    const back = [...document.querySelectorAll('button')].find(button => button.textContent === '← 返回工具')
    if (!back) throw new Error('back button missing')
    back.click()
    await flush()
    expect(toolTitles()).toEqual(['潜客数据挖掘', '热点分析', '趋势分析', '电商情报', '大数据'])

    openSettings()
    await flush()
    expect(document.body.textContent).toContain('智慧分析设置')
  })

  it('opens Ecommerce Intel and renders the local feed', async () => {
    vi.spyOn(window, 'setInterval').mockReturnValue(0 as never)
    const panelDir = [resolve(process.cwd(), 'panel'), resolve(process.cwd(), 'packages/client/awbotdsh-insight/panel')]
      .find(candidate => existsSync(join(candidate, 'app.js')))
    if (!panelDir) throw new Error('panel directory not found for the panel suite')
    const locales = await readFile(join(panelDir, 'locales.js'), 'utf8')
    const app = await readFile(join(panelDir, 'app.js'), 'utf8')
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      // 面板只会用字符串或 URL 调 fetch；显式分支，避免 Request 一类对象走默认 toString。
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : ''
      if (url.includes('/api/insight/intel/status')) {
        return json({ contents: 1, creators: 1, activeSources: 1, lastRunAt: '2026-12-04T03:00:00.000Z', favorites: 0, localContents: 1, sharedContents: 0, sources: [{ name: '本机采集源', count: 1 }] })
      }
      if (url.includes('/api/insight/intel/favorites')) return json([])
      if (url.includes('/api/insight/corpus/status')) {
        return json({ enabled: false, contributeBack: false, local: { contents: 1, products: 0 }, contributed: { contents: 0, products: 0 }, sharedImported: { contents: 0, products: 0 }, lastSyncAt: '', lastContributeAt: '', inbox: null, message: '' })
      }
      if (url.includes('/api/insight/intel/feed')) {
        return json({
          items: [{
            id: 1,
            title: '冬日穿搭测试',
            url: 'https://example.com/v/1',
            platform: '抖音',
            author: '小A',
            tags: ['服饰内衣'],
            keywords: ['穿搭'],
            likes: 100,
            comments: 2,
            shares: 3,
            views: 0,
            publishedAt: '2026-12-03T08:00:00.000Z',
            collectedAt: '2026-12-04T03:00:00.000Z',
            interaction: 22.1,
            score: 20.1,
            favorite: false,
          }],
          total: 1,
          offset: 0,
          limit: 50,
          hasMore: false,
          method: 'smart',
          generatedAt: '2026-12-04T03:20:00.000Z',
        })
      }
      return json({})
    }))
    window.eval(locales)
    window.eval(app)
    await flush()
    openTool('电商情报')
    await flush()
    expect(document.body.textContent).toContain('电商情报（本机 + 共享）')
    expect(document.body.textContent).toContain('冬日穿搭测试')
    expect(document.body.textContent).toContain('本机采集源 · 1')
    expect(document.body.textContent).toContain('本机 1 条')
  })

  it('opens prospect mining and explains the shared-data requirement', async () => {
    vi.spyOn(window, 'setInterval').mockReturnValue(0 as never)
    const panelDir = [resolve(process.cwd(), 'panel'), resolve(process.cwd(), 'packages/client/awbotdsh-insight/panel')]
      .find(candidate => existsSync(join(candidate, 'app.js')))
    if (!panelDir) throw new Error('panel directory not found for the panel suite')
    const locales = await readFile(join(panelDir, 'locales.js'), 'utf8')
    const app = await readFile(join(panelDir, 'app.js'), 'utf8')
    window.eval(locales)
    window.eval(app)
    await flush()
    openTool('潜客数据挖掘')
    await flush()
    expect(document.body.textContent).toContain('潜客数据挖掘（共享大数据）')
    expect(document.body.textContent).toContain('共享大数据模块未启用')
    const poolTab = [...document.querySelectorAll<HTMLElement>('button.tab')].find(node => node.textContent === '潜客池')
    if (!poolTab) throw new Error('prospect pool tab missing')
    poolTab.click()
    await flush()
    expect(document.body.textContent).toContain('潜客池还是空的')
  })
})
