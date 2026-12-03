// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// 面板是浏览器脚本，测试按浏览器方式装载同一份源码；vitest 的模块 URL 不是 file 协议，因此按工作目录定位。
const panelDir = [resolve(process.cwd(), 'panel'), resolve(process.cwd(), 'packages/client/awbotdsh-supply/panel')]
  .find(candidate => existsSync(resolve(candidate, 'app.js')))
if (!panelDir) throw new Error('panel directory not found for the panel suite')
const localesSrc = readFileSync(resolve(panelDir, 'locales.js'), 'utf8')
const appSrc = readFileSync(resolve(panelDir, 'app.js'), 'utf8')

const KEY = `sk-${'d'.repeat(48)}`
const STATUS_UNSET = { configured: false, maskedKey: '', verifiedAt: '', baseUrl: 'https://api.aiworkin.com' }
const STATUS_SET = { configured: true, maskedKey: 'sk-****dddd', verifiedAt: '2026-12-03T00:00:00.000Z', baseUrl: 'https://api.aiworkin.com' }
const MARKET = { list: [{ id: 'listing-1', direction: 'DEMAND', title: '本地探店需求', description: '需要 3 位达人', province: '重庆市', city: '渝中区', status: 'ONLINE' }], total: 1, page: 1, pageSize: 12 }

let requests: Array<{ url: string; method: string; body: unknown }>

function stubPlatform (status: Record<string, unknown>): void {
  requests = []
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = input
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    requests.push({ url, method: init?.method ?? 'GET', body })
    const payload = url.includes('/api/supply/status') ? status
      : url.includes('/api/supply/market') ? MARKET
        : url.includes('/api/supply/categories') ? { items: [] }
          : url.includes('/api/supply/key') ? STATUS_SET
            : {}
    return { ok: true, status: 200, json: async () => payload }
  })
}

async function boot (): Promise<void> {
  document.body.innerHTML = '<div id="app"></div><div id="modal-root"></div><div id="toast-root"></div>'
  Reflect.deleteProperty(window, 'SupplyLocales')
  // 间接 eval 把面板脚本按全局脚本执行，等同浏览器 <script>；分号隔开两个 IIFE。
  ;(0, eval)(`${localesSrc};\n${appSrc}`)
}

const appText = (): string => document.getElementById('app')?.textContent ?? ''
const navButtons = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('.nav-btn')]

beforeEach(() => {
  vi.unstubAllGlobals()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('supply panel', () => {
  it('blocks the workbench until the AIPDD key is filled in', async () => {
    stubPlatform(STATUS_UNSET)
    await boot()
    await vi.waitFor(() => { expect(appText()).toContain('AIPDD') })
    expect(document.querySelector('input[type="password"]')).not.toBeNull()
    expect(requests.filter(item => item.url.includes('/market'))).toHaveLength(0)
    expect(appText()).not.toContain('本地探店需求')
  })

  it('posts the typed key to the host and never to the platform', async () => {
    stubPlatform(STATUS_UNSET)
    await boot()
    await vi.waitFor(() => { expect(document.querySelector('input[type="password"]')).not.toBeNull() })
    const input = document.querySelector('input[type="password"]') as HTMLInputElement
    input.value = KEY
    const save = [...document.querySelectorAll('button')].find(node => node.textContent?.includes('保存'))
    if (!save) throw new Error('save button missing')
    save.click()
    await vi.waitFor(() => { expect(requests.some(item => item.method === 'POST' && item.url.endsWith('/api/supply/key'))).toBe(true) })
    expect(requests.find(item => item.url.endsWith('/api/supply/key'))?.body).toEqual({ key: KEY })
    expect(requests.every(item => !item.url.startsWith('http'))).toBe(true)
  })

  it('renders the market once the key is configured and keeps it masked', async () => {
    stubPlatform(STATUS_SET)
    await boot()
    await vi.waitFor(() => { expect(appText()).toContain('本地探店需求') })
    expect(appText()).not.toContain(KEY)
    expect(requests.find(item => item.url.includes('/api/supply/market'))?.url).toContain('direction=SUPPLY')
    expect(navButtons().map(node => node.textContent)).toEqual(['市场', '我的需求', '我的服务', '会话', '设置'])
    navButtons()[4]?.click()
    await vi.waitFor(() => { expect(appText()).toContain('sk-****dddd') })
    expect(appText()).not.toContain(KEY)
  })
})
