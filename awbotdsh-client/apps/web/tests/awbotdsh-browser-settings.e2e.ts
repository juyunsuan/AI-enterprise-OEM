import { fileURLToPath } from 'node:url'
import { FiberState } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-tools'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchWebScaffold, watchConsole, type WebScaffold } from './scaffold.ts'
import { openSettings, ZH_BROWSER_LOCALE } from './support.ts'

const STATE = {
  profiles: [{
    id: 'profile-long-name', name: 'A very long fingerprint window name for constrained layouts', seed: 424242,
    platform: 'windows', proxyEnabled: true, proxy: { host: '127.0.0.1', port: 7890, username: 'local' },
  }],
  open: [], defaultProfileId: 'profile-long-name', platform: 'windows',
  extensions: [
    { id: 'aipdd', name: 'AIPDD Browser Extension', version: '1.0.0', builtin: true },
    { id: 'automa', name: 'Automa', version: '2.0.0', builtin: true, disabled: true },
  ],
  kernels: [], currentKernel: '', kernelRoot: '', kernelError: '', dataDir: '/tmp/browser',
  webchat: {
    gateway: { running: false, port: 0, baseUrl: '', models: [], catalog: [], unwired: [] },
    bridge: { running: false, url: '', connected: false },
    init: { summary: '', reports: [] }, sessions: {},
  },
  rpa: { auto: false, tasks: [{ id: '42', title: 'A long RPA task title for constrained layouts', done: false }] },
}

async function mockState(page: Page): Promise<void> {
  await page.route('**/api/awbotdsh-browser/state', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(STATE),
  }))
}

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.locator('[data-awbotdsh-settings]').evaluate(element => ({
    root: element.scrollWidth - element.clientWidth,
    children: [...element.querySelectorAll<HTMLElement>('[data-browser-layout]')]
      .filter(child => child.scrollWidth - child.clientWidth > 1)
      .map(child => child.className),
  }))
  expect(overflow.root).toBeLessThanOrEqual(1)
  expect(overflow.children).toEqual([])
}

describe('web e2e: AWBotDSH browser settings', () => {
  let scaffold: WebScaffold
  let browser: Browser

  beforeAll(async () => {
    scaffold = await launchWebScaffold({
      developerTools: false,
      profile: {
        packages: [{
          dir: fileURLToPath(new URL('../../../packages/client/awbotdsh-browser/', import.meta.url)),
          enabled: true,
        }],
      },
    })
    browser = await chromium.launch()
  }, 120_000)

  afterAll(async () => {
    try { await browser?.close() } finally { await scaffold?.close() }
  })

  it('exposes all browser automation tools to the real Agent registry', () => {
    const entry = [...scaffold.ctx.loader.entries()].find(candidate => candidate.options.id === 'awbotdsh-browser')
    expect(entry, [...scaffold.ctx.loader.entries()].map(candidate => candidate.options.id).join(', ')).toBeDefined()
    expect(entry?.fiber?.state).toBe(FiberState.ACTIVE)
    const agent = scaffold.ctx.agents.list()[0]!
    expect(scaffold.ctx.tools.schemas(agent).map(tool => tool.name)).toEqual(expect.arrayContaining([
      'awbotdsh_browser_capabilities',
      'awbotdsh_browser_extensions',
      'awbotdsh_browser_manage',
      'awbotdsh_browser_read',
      'awbotdsh_browser_act',
      'awbotdsh_browser_screenshot',
      'awbotdsh_browser_automa',
      'awbotdsh_browser_aipdd',
    ]))
  })

  it.each([
    { locale: 'zh', browserLocale: ZH_BROWSER_LOCALE, colorScheme: 'dark', settings: '设置', title: '浏览器设置', tabs: ['指纹窗口', 'Chrome 插件', '网页模型', 'RPA 任务', '内核与运行'] },
    { locale: 'en', browserLocale: 'en-US', colorScheme: 'light', settings: 'Settings', title: 'Browser settings', tabs: ['Fingerprint windows', 'Chrome extensions', 'Web models', 'RPA tasks', 'Kernel & runtime'] },
  ] as const)('renders every browser settings tab in $locale', async ({ locale, browserLocale, colorScheme, settings, title, tabs }) => {
    const page = await browser.newPage({ viewport: { width: 640, height: 900 }, locale: browserLocale, colorScheme })
    const tripwire = watchConsole(page)
    try {
      await mockState(page)
      await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
      await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
      await openSettings(page, locale)
      const dialog = page.getByRole('dialog', { name: settings, exact: true })
      await dialog.getByRole('button', { name: title, exact: true }).click()
      const root = page.locator('[data-awbotdsh-settings]')
      await root.getByRole('heading', { name: title, exact: true }).waitFor({ timeout: 10_000 })
      for (const tab of tabs) await root.getByRole('tab', { name: tab, exact: true }).waitFor()
      await assertNoHorizontalOverflow(page)
      await root.getByRole('tab', { name: tabs[1], exact: true }).click()
      await root.getByText('AIPDD Browser Extension', { exact: true }).waitFor()
      await assertNoHorizontalOverflow(page)
      await root.getByRole('tab', { name: tabs[2], exact: true }).click()
      await assertNoHorizontalOverflow(page)
      await root.getByRole('tab', { name: tabs[3], exact: true }).click()
      await root.getByText(/A long RPA task title for constrained layouts/).waitFor()
      await assertNoHorizontalOverflow(page)
      await root.getByRole('tab', { name: tabs[4], exact: true }).click()
      await assertNoHorizontalOverflow(page)
      expect(tripwire.pageErrors).toEqual([])
    } finally {
      await page.close()
    }
  }, 90_000)
})
