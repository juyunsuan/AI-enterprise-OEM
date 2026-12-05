import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { ZH_BROWSER_LOCALE } from './support.ts'

const DRAMA = fileURLToPath(new URL('../../../packages/client/awbotdsh-drama/package.json', import.meta.url))

it('serves the audio/video panel without the optional AIPDD media plugin', async () => {
  const home = mkdtempSync(path.join(tmpdir(), 'drama-panel-'))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const scaffold = await launchWebScaffold({ extraInstallAnchors: [DRAMA] })
  onTestFinished(async () => {
    await scaffold.close()
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    rmSync(home, { recursive: true, force: true })
  })
  await scaffold.ctx.loader.create({ name: '@aipdd/dsh-awbotdsh-drama' })
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: ZH_BROWSER_LOCALE })
  const browserConsole = watchConsole(page)
  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await page.getByRole('button', { name: '音视频', exact: true }).first().click()
  const frame = page.frameLocator('iframe[title="音视频工作台"]')
  await frame.getByRole('heading', { name: '音视频', exact: true }).waitFor()
  await expect.poll(() => frame.getByText(/媒体网关/, { exact: false }).count(), { timeout: 15_000 }).toBeGreaterThan(0)
  expect(browserConsole.pageErrors).toEqual([])
}, 120_000)
