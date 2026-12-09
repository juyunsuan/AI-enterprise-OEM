// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { beforeAll, describe, expect, it } from 'vitest'

const panelDir = resolve(import.meta.dirname, '../panel')
const localesSource = readFileSync(resolve(panelDir, 'locales.js'), 'utf8')
const coreSource = readFileSync(resolve(panelDir, 'core.js'), 'utf8')

type Dictionary = Record<string, string>
interface PanelApi {
  app: HTMLElement
  locale: string
  render(): void
  runtimeText(value: unknown): string
  setLocale(locale: string): void
  t(key: string, params?: Record<string, string>): string
}
interface PanelWindow {
  DramaLocales: { zh: Dictionary; en: Dictionary }
  DramaPanel: PanelApi
  addEventListener(type: string, listener: (event: MessageEvent) => void): void
  parent: { postMessage(data: unknown, origin: string): void }
}

let runtimeWindow: PanelWindow

function panelWindow(): PanelWindow {
  return runtimeWindow
}

describe('drama panel locale runtime', () => {
  it('keeps Chinese and English keys and placeholders aligned', () => {
    const { zh, en } = panelWindow().DramaLocales
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
    const placeholders = (text: string): string[] => [...text.matchAll(/\{([^{}]+)\}/gu)].map(match => match[1]!).sort()
    for (const key of Object.keys(zh)) {
      expect(zh[key]!.trim(), key).not.toBe('')
      expect(en[key]!.trim(), key).not.toBe('')
      expect(placeholders(en[key]!), key).toEqual(placeholders(zh[key]!))
    }
  })

  beforeAll(() => {
    document.body.innerHTML = '<div id="app"></div>'
    runtimeWindow = {
      addEventListener() {},
      parent: { postMessage() {} },
    } as unknown as PanelWindow
    runInNewContext(localesSource + '\n;\n' + coreSource, {
      window: runtimeWindow,
      document,
      location: window.location,
      setTimeout,
      clearTimeout,
    })
  })

  it('uses project-neutral creation copy in Chinese and English', () => {
    const { zh, en } = panelWindow().DramaLocales
    expect(zh['create.heading']).toBe('新建项目')
    expect(zh['projects.new']).toBe('新建项目')
    expect(zh['projects.empty']).toContain('还没有项目')
    expect(zh['projects.empty']).not.toContain('短剧项目')
    expect(en['create.heading']).toBe('New project')
    expect(en['projects.new']).toBe('New project')
    expect(en['projects.empty']).toContain('No projects yet')
    expect(en['projects.empty']).not.toContain('drama projects')
  })

  it('translates known backend diagnostics and preserves unknown diagnostics verbatim', () => {
    const panel = panelWindow().DramaPanel
    panel.setLocale('en')
    expect(panel.t('app.name')).toBe(panelWindow().DramaLocales.en['app.name'])
    expect(panel.runtimeText('小说解析')).toBe('Parse novel')
    expect(panel.runtimeText('进行中')).toBe('In progress')
    expect(panel.runtimeText('provider returned diagnostic 42')).toBe('provider returned diagnostic 42')
    panel.setLocale('zh')
    expect(panel.runtimeText('Novel parsed')).toBe('小说解析完成')
  })

  it('preserves drafts, focus, and text selection when the locale changes', () => {
    const panel = panelWindow().DramaPanel
    panel.app.innerHTML = '<textarea id="draft">server copy</textarea><input id="title" value="server title">'
    const draft = document.getElementById('draft') as HTMLTextAreaElement
    draft.value = '用户未保存的故事草稿'
    draft.focus()
    draft.setSelectionRange(2, 7, 'backward')
    const title = document.getElementById('title') as HTMLInputElement
    title.value = '用户未保存的标题'
    panel.render = () => {
      panel.app.innerHTML = '<textarea id="draft">server copy</textarea><input id="title" value="server title">'
    }

    panel.setLocale('en')

    expect(panel.locale).toBe('en')
    expect(document.documentElement.lang).toBe('en')
    expect(document.title).toBe(panelWindow().DramaLocales.en['document.title'])
    expect((document.getElementById('draft') as HTMLTextAreaElement).value).toBe('用户未保存的故事草稿')
    expect((document.getElementById('title') as HTMLInputElement).value).toBe('用户未保存的标题')
    expect(document.activeElement?.id).toBe('draft')
    expect(draft.selectionStart).toBe(2)
    expect(draft.selectionEnd).toBe(7)
    expect(draft.selectionDirection).toBe('backward')
  })
})
