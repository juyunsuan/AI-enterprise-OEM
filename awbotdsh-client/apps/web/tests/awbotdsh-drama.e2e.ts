import { fileURLToPath } from 'node:url'
import { FiberState } from '@deepseek-ai/cordis'
// 类型增强：ctx.aipddMedia 由 api-link 入口声明；本测试按目录加载插件，不经过任何导入链。
import type {} from '@aipdd/dsh-awbotdsh-api-link'
import type {} from '@deepseek-ai/dsh-tools'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchWebScaffold, watchConsole, type WebScaffold } from './scaffold.ts'
import { openSettings, ZH_BROWSER_LOCALE } from './support.ts'

const DRAMA_TOOLS = [
  'drama_check', 'drama_projects', 'drama_ingest', 'drama_episodes', 'drama_script',
  'drama_media', 'drama_run', 'drama_models', 'drama_backend', 'drama_cancel',
]

describe('web e2e: AWBotDSH drama integration', () => {
  let scaffold: WebScaffold
  let browser: Browser

  beforeAll(async () => {
    scaffold = await launchWebScaffold({
      developerTools: false,
      profile: {
        packages: [
          {
            dir: fileURLToPath(new URL('../../../packages/client/awbotdsh-api-link/', import.meta.url)),
            enabled: true,
          },
          {
            dir: fileURLToPath(new URL('../../../packages/client/awbotdsh-drama/', import.meta.url)),
            enabled: true,
          },
        ],
      },
    })
    browser = await chromium.launch()
  }, 120_000)

  afterAll(async () => {
    try { await browser?.close() } finally { await scaffold?.close() }
  })

  it('activates the Host plugin and exposes drama tools to the real Agent registry', () => {
    const entry = [...scaffold.ctx.loader.entries()].find(candidate => candidate.options.id === 'awbotdsh-drama')
    expect(entry, [...scaffold.ctx.loader.entries()].map(candidate => candidate.options.id).join(', ')).toBeDefined()
    expect(entry?.fiber?.state).toBe(FiberState.ACTIVE)
    expect(scaffold.ctx.aipddMedia.api.AIPDD_KEY_REF).toBe('AIPDD_API_KEY')
    const agent = scaffold.ctx.agents.list()[0]!
    expect(scaffold.ctx.tools.schemas(agent).map(tool => tool.name)).toEqual(expect.arrayContaining(DRAMA_TOOLS))
  })

  it.each([
    { locale: 'zh', browserLocale: ZH_BROWSER_LOCALE, settings: '设置', title: '音视频', panelTitle: '音视频工作台', heading: '项目' },
    { locale: 'en', browserLocale: 'en-US', settings: 'Settings', title: 'Audio / video', panelTitle: 'Audio / video workspace', heading: 'Projects' },
  ] as const)('renders the workspace and settings frame in $locale', async ({ locale, browserLocale, settings, title, panelTitle, heading }) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: browserLocale })
    const tripwire = watchConsole(page)
    try {
      await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
      await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
      await page.getByRole('button', { name: title, exact: true }).click()
      const workspace = page.frameLocator(`iframe[title="${panelTitle}"]`)
      await workspace.getByRole('heading', { name: heading, exact: true }).waitFor({ timeout: 30_000 })
      await expectFrameLocale(workspace, locale)

      await openSettings(page, locale)
      const dialog = page.getByRole('dialog', { name: settings, exact: true })
      await dialog.getByRole('button', { name: title, exact: true }).click()
      const frame = page.frameLocator(`iframe[title="${locale === 'zh' ? '音视频设置' : 'Audio / video settings'}"]`)
      await frame.getByRole('heading', { name: locale === 'zh' ? '短剧生产设置' : 'Drama production settings', exact: true }).waitFor({ timeout: 30_000 })
      await expectFrameLocale(frame, locale)
      expect(tripwire.pageErrors).toEqual([])
    } finally {
      await page.close()
    }
  }, 90_000)

  it('removes drama tools on disposal without removing the AIPDD media service', async () => {
    const entry = [...scaffold.ctx.loader.entries()].find(candidate => candidate.options.id === 'awbotdsh-drama')
    expect(entry?.fiber).toBeDefined()
    await entry?.fiber?.dispose()

    const agent = scaffold.ctx.agents.list()[0]!
    const names = scaffold.ctx.tools.schemas(agent).map(tool => tool.name)
    for (const name of DRAMA_TOOLS) expect(names).not.toContain(name)
    expect(scaffold.ctx.aipddMedia.api.AIPDD_KEY_REF).toBe('AIPDD_API_KEY')
  })
})

async function expectFrameLocale(frame: ReturnType<Page['frameLocator']>, locale: string): Promise<void> {
  await frame.locator('html').waitFor()
  await expect.poll(() => frame.locator('html').getAttribute('lang')).toBe(locale === 'zh' ? 'zh-CN' : locale)
}
