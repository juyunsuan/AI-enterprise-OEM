import type { AddressInfo } from 'node:net'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
// oxlint-disable typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access
import { fileURLToPath } from 'node:url'
import { chromium, type Page } from 'playwright'
import { expect, it, onTestFailed, onTestFinished } from 'vitest'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { saveFailureShot, ZH_BROWSER_LOCALE } from './support.ts'
// @ts-expect-error -- runtime JavaScript has no generated declarations.
import { createLocalServer } from '../../../packages/client/awbotdsh-small-world/runtime/lib/http.js'
// @ts-expect-error -- runtime JavaScript has no generated declarations.
import { Store } from '../../../packages/client/awbotdsh-small-world/runtime/lib/storage.js'
// @ts-expect-error -- runtime JavaScript has no generated declarations.
import { SocialService } from '../../../packages/client/awbotdsh-small-world/runtime/lib/social.js'
// @ts-expect-error -- runtime JavaScript has no generated declarations.
import { getThemeState } from '../../../packages/client/awbotdsh-small-world/runtime/lib/themes.js'

const PACKAGE = fileURLToPath(new URL('../../../packages/client/awbotdsh-small-world/package.json', import.meta.url))

async function openSocialPanel(page: Page, url: string) {
  await page.goto(url, { waitUntil: 'load' })
  await page.getByRole('button', { name: '小世界', exact: true }).click()
  await page.getByRole('heading', { name: '社交世界', exact: true }).waitFor()
  await page.getByRole('button', { name: '频道', exact: true }).click()
}

it('renders and operates the local-first social panel in the assembled web host', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'small-world-social-host-'))
  const initialStore = new Store(directory)
  initialStore.setSetting('control_port', '0')
  initialStore.close()
  const previousDataDir = process.env.AWBOT_SMALL_WORLD_DATA_DIR
  process.env.AWBOT_SMALL_WORLD_DATA_DIR = directory
  const scaffold = await launchWebScaffold({ extraInstallAnchors: [PACKAGE] })
  onTestFinished(async () => {
    await scaffold.close()
    if (previousDataDir === undefined) delete process.env.AWBOT_SMALL_WORLD_DATA_DIR
    else process.env.AWBOT_SMALL_WORLD_DATA_DIR = previousDataDir
    rmSync(directory, { recursive: true, force: true })
  })
  await scaffold.ctx.loader.create({ name: '@aipdd/dsh-awbotdsh-small-world' })
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: ZH_BROWSER_LOCALE })
  const browserConsole = watchConsole(page)
  onTestFailed(async () => {
    await saveFailureShot(page, 'small-world-social')
  })

  await openSocialPanel(page, scaffold.authenticatedUrl)
  await page.getByRole('tab', { name: '别人看我', exact: true }).waitFor()
  await page.getByRole('tab', { name: '我看别人', exact: true }).waitFor()

  await page.getByRole('button', { name: '新建频道', exact: true }).click()
  await page.getByRole('textbox', { name: '频道名称', exact: true }).fill('视觉实验')
  await page.getByRole('textbox', { name: '频道描述', exact: true }).fill('长文本与签名版本测试频道')
  await page.getByRole('button', { name: '创建频道', exact: true }).click()
  await page.getByRole('button', { name: /视觉实验/ }).waitFor()
  await page.getByRole('button', { name: '发布', exact: true }).click()
  await page.getByRole('textbox', { name: '内容标题', exact: true }).fill('本地优先社交')
  await page.getByRole('textbox', { name: '内容摘要', exact: true }).fill('内容保存在作者节点，不经过平台服务器')
  await page.getByRole('textbox', { name: '正文', exact: true }).fill('第一段正文\n\n**签名内容**\n> 本地保存')
  await page.locator('form').getByRole('button', { name: '发布', exact: true }).click()
  await page.getByRole('button', { name: '本地优先社交', exact: true }).waitFor()
  await page.getByRole('button', { name: '本地优先社交', exact: true }).click()
  await page.getByText('签名版本链', { exact: true }).click()
  await page.getByText('v1 ·', { exact: false }).waitFor()

  await page.getByRole('button', { name: '聊天', exact: true }).click()
  const navBox = await page.getByRole('navigation', { name: '社交世界', exact: true }).boundingBox()
  const conversationBox = await page.getByRole('textbox', { name: '搜索会话', exact: true }).boundingBox()
  expect(navBox?.width).toBeLessThan(260)
  expect(conversationBox?.x).toBeGreaterThan((navBox?.x ?? 0) + (navBox?.width ?? 0))
  await page.getByRole('button', { name: '发起聊天', exact: true }).click()
  await page.getByRole('textbox', { name: '对方身份公钥或地址', exact: true }).fill('peer-test-public-key')
  await page.getByRole('textbox', { name: '对方显示名称', exact: true }).fill('测试联系人')
  await page.getByRole('button', { name: '新建私聊', exact: true }).click()
  await page.getByRole('textbox', { name: '消息仅保存在双方本地…', exact: true }).fill('这是一条本地签名消息')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.getByText('这是一条本地签名消息', { exact: true }).waitFor()

  await page.getByRole('button', { name: 'Bot', exact: true }).click()
  const myBotsBox = await page.getByRole('heading', { level: 2, name: '我的 Bot', exact: true }).boundingBox()
  const installBox = await page.getByRole('heading', { level: 2, name: '安装签名 Bot', exact: true }).boundingBox()
  expect(installBox?.x).toBeLessThan(myBotsBox?.x ?? 0)

  await page.getByRole('button', { name: '频道', exact: true }).click()
  await page.getByRole('tab', { name: '我看别人', exact: true }).click()
  await page.getByRole('heading', { level: 2, name: '我的订阅', exact: true }).waitFor()
  await expect.poll(() => page.getByRole('heading', { name: '频道动态' }).count()).toBe(0)

  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(() => page.locator('body').evaluate(element => element.hasAttribute('data-ds-dark-theme'))).toBe(true)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => page.locator('[data-sidebar-drawer]').getAttribute('data-sidebar-collapsed')).toBe('true')
  await expect.poll(() => page.locator('[data-sidebar-drawer] > div[inert]').first().evaluate(element => getComputedStyle(element).visibility)).toBe('hidden')
  await expect.poll(() => page.getByRole('heading', { name: '社交世界', exact: true }).evaluate(element => element.getBoundingClientRect().width)).toBeGreaterThan(300)
  await page.getByRole('heading', { name: '社交世界', exact: true }).waitFor()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  expect(browserConsole.pageErrors).toEqual([])
}, 120_000)

it('renders signed public content and recovers from detail failures in the visitor page', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'small-world-social-visitor-'))
  const store = new Store(directory)
  const credentials = new Map<string, string>()
  const social = new SocialService(store, {
    getCredential: async (name: string) => credentials.get(name) ?? null,
    setCredential: async (name: string, value: string) => { credentials.set(name, value) },
  })
  const channel = await social.createChannel({ name: '公开频道' })
  const content = await social.createContent({
    channelId: channel.id,
    title: '访客可见的签名内容',
    summary: '作者本地保存，访客只读',
    body: '第一段正文\n\n**签名内容**\n> 本地保存',
  })
  await social.createComment({ contentId: content.id, body: '这条评论已通过公开审核' })
  const runtime = {
    open: true,
    store,
    social: social.dispatch.bind(social),
    publicConfig: () => null,
    theme: () => getThemeState(store).theme as unknown,
    live: { status: () => ({ sessionId: null }) },
  }
  store.setSetting('port', '17630')
  const server = await createLocalServer(runtime, { host: '::1', port: 0 })
  const port = (server.address() as AddressInfo).port
  store.setSetting('port', String(port))
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: ZH_BROWSER_LOCALE })
    const browserConsole = watchConsole(page)
    await page.goto(`http://[::1]:${port}`, { waitUntil: 'load' })
    await page.getByRole('heading', { name: '访客可见的签名内容', exact: true }).waitFor()
    await page.route(`**/api/social/contents/${content.id}`, route => route.abort())
    await page.getByRole('button', { name: '阅读全文', exact: true }).click()
    await page.getByRole('alert').waitFor()
    await page.getByRole('button', { name: '关闭', exact: true }).click()
    await page.unroute(`**/api/social/contents/${content.id}`)
    await page.getByRole('button', { name: '阅读全文', exact: true }).click()
    await page.getByText('这条评论已通过公开审核', { exact: true }).waitFor()
    await expect.poll(() => page.locator('#article-body').textContent()).toBe('第一段正文\n\n**签名内容**\n> 本地保存')
    await page.getByRole('button', { name: '关闭', exact: true }).click()
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('dark')
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    expect(browserConsole.pageErrors).toEqual([])
  } finally {
    await browser.close()
    server.closeAllConnections()
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    store.close()
    rmSync(directory, { recursive: true, force: true })
  }
}, 120_000)

it('keeps the world tab alive when an older host omits home fields', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'small-world-legacy-home-'))
  const initialStore = new Store(directory)
  initialStore.setSetting('control_port', '0')
  initialStore.close()
  const previousDataDir = process.env.AWBOT_SMALL_WORLD_DATA_DIR
  process.env.AWBOT_SMALL_WORLD_DATA_DIR = directory
  const scaffold = await launchWebScaffold({ extraInstallAnchors: [PACKAGE] })
  onTestFinished(async () => {
    await scaffold.close()
    if (previousDataDir === undefined) delete process.env.AWBOT_SMALL_WORLD_DATA_DIR
    else process.env.AWBOT_SMALL_WORLD_DATA_DIR = previousDataDir
    rmSync(directory, { recursive: true, force: true })
  })
  await scaffold.ctx.loader.create({ name: '@aipdd/dsh-awbotdsh-small-world' })
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: ZH_BROWSER_LOCALE })
  const browserConsole = watchConsole(page)
  onTestFailed(() => saveFailureShot(page, 'small-world-legacy-home'))
  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await page.route('**/api/awbotdsh/small-world', async (route) => {
    const request = route.request()
    if (request.method() !== 'POST') { await route.continue(); return }
    const body = request.postDataJSON() as { action?: string } | null
    if (body?.action !== 'small-world:home') { await route.continue(); return }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ result: { name: '旧版小世界', contents: [], gallery: [] } }),
    })
  })
  await page.getByRole('button', { name: '小世界', exact: true }).click()
  await page.getByRole('tab', { name: '小世界', exact: true }).click()
  await page.getByRole('heading', { name: '旧版小世界', exact: true }).waitFor()
  await page.getByRole('button', { name: '浏览小世界', exact: true }).waitFor()
  const tabLabels = await page.getByRole('tab').evaluateAll(els => els.map(el => el.textContent ?? ''))
  expect(tabLabels.indexOf('数字云盘')).toBe(tabLabels.indexOf('AI 邮箱') + 1)
  await page.getByRole('tab', { name: '数字云盘', exact: true }).click()
  const drivePanel = page.locator('#small-world-tab-drive-panel')
  await drivePanel.getByPlaceholder('搜索标题、艺人、分类、标签…').waitFor()
  expect(await drivePanel.locator('select').count()).toBe(1)
  expect(await drivePanel.getByText('全部题材', { exact: true }).count()).toBe(0)
  await drivePanel.getByRole('tab', { name: 'P2P 下载', exact: true }).click()
  await drivePanel.getByPlaceholder('粘贴他人分享链接，P2P 分片拉取').waitFor()
  expect(await drivePanel.locator('select').count()).toBe(0)
  await drivePanel.getByRole('tab', { name: '搜索', exact: true }).click()
  await page.getByRole('tab', { name: '管理', exact: true }).click()
  await page.getByRole('heading', { name: '摄像头与麦克风', exact: true }).waitFor()
  expect(browserConsole.pageErrors).toEqual([])
}, 120_000)

async function openLivePanel(page: Page, url: string) {
  await page.goto(url, { waitUntil: 'load' })
  await page.getByRole('button', { name: '小世界', exact: true }).click()
  await page.locator('#small-world-tab-live').click()
  await page.getByRole('button', { name: '生成推流地址', exact: true }).waitFor()
}

it('builds a reachable OBS ingest URL from the panel', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'small-world-live-host-'))
  const initialStore = new Store(directory)
  initialStore.setSetting('control_port', '0')
  initialStore.setSetting('port', '17651')
  initialStore.close()
  const previousDataDir = process.env.AWBOT_SMALL_WORLD_DATA_DIR
  process.env.AWBOT_SMALL_WORLD_DATA_DIR = directory
  const scaffold = await launchWebScaffold({ extraInstallAnchors: [PACKAGE] })
  onTestFinished(async () => {
    await scaffold.close()
    if (previousDataDir === undefined) delete process.env.AWBOT_SMALL_WORLD_DATA_DIR
    else process.env.AWBOT_SMALL_WORLD_DATA_DIR = previousDataDir
    rmSync(directory, { recursive: true, force: true })
  })
  await scaffold.ctx.loader.create({ name: '@aipdd/dsh-awbotdsh-small-world' })
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: ZH_BROWSER_LOCALE })
  const browserConsole = watchConsole(page)
  onTestFailed(async () => {
    await saveFailureShot(page, 'small-world-live')
  })

  await openLivePanel(page, scaffold.authenticatedUrl)
  await page.getByRole('button', { name: '生成推流地址', exact: true }).click()
  await expect.poll(() => page.getByRole('alert').first().textContent()).toContain('还没有可用的对外地址')

  await page.getByRole('textbox', { name: '推流主机（域名 / IP）', exact: true }).fill('live.example.com')
  await page.getByRole('button', { name: '生成推流地址', exact: true }).click()
  const codes = page.locator('[class*="obsValue"] code')
  await expect.poll(() => codes.first().textContent()).toMatch(/^http:\/\/live\.example\.com:17651\/api\/live\/whip\?token=[0-9a-f]{48}$/)
  await expect.poll(() => codes.nth(2).textContent()).toBe('http://live.example.com:17651/')

  const before = await codes.first().textContent()
  await page.getByRole('button', { name: '按此地址重新生成', exact: true }).click()
  await expect.poll(() => codes.first().textContent()).not.toBe(before)
  await expect.poll(() => codes.first().textContent()).toMatch(/^http:\/\/live\.example\.com:17651\/api\/live\/whip\?token=[0-9a-f]{48}$/)

  await page.setViewportSize({ width: 390, height: 844 })
  const hostField = page.getByRole('textbox', { name: '推流主机（域名 / IP）', exact: true })
  await expect.poll(() => hostField.boundingBox().then(box => box ? box.x + box.width : 0)).toBeLessThanOrEqual(390)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  expect(browserConsole.pageErrors).toEqual([])
}, 120_000)
