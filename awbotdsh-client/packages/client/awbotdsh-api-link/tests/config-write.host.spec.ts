/**
 * 真起 profile + ConfigEditor + Settings 的配置写入回归。
 *
 * 为什么必须是组合级而不是单测：面板写通道时链路是
 * `POST /api/media-api/settings` → `settings.mutate(ns, [{op:'set',path:['billing'],value:'awcoin'}])`
 * → volatile 路径判定 → config-editor 落盘。单测桩住 settings 就只能验证参数校验，
 * 而线上报障恰好发生在参数校验之后（schema 单独调用是合法的）。
 * 这条测试同时是产品可见插件所需的组合级证据。
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Context } from '@deepseek-ai/cordis'
import Timer from '@deepseek-ai/cordis-plugin-timer'
import { boot, initProfile, readProfilePatches, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import ConfigEditor from '@deepseek-ai/dsh-config-editor'
import Hmr from '@deepseek-ai/dsh-hmr'
import Settings from '@deepseek-ai/dsh-settings'
import { onTestFinished, expect, it } from 'vitest'
import { Config } from '../src/index.ts'

const ENTRY = 'awbotdsh-api-link'

async function compose(): Promise<Context> {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'api-link-config-')))
  const dir = join(home, 'profiles', 'test')
  onTestFinished(() => { rmSync(home, { recursive: true, force: true }) })
  initProfile(dir, ['test-bundle'])
  const bundle = join(dir, 'node_modules', 'test-bundle')
  mkdirSync(bundle, { recursive: true })
  writeFileSync(join(home, 'package.json'), '{"name":"test-installation"}\n')
  writeFileSync(join(bundle, 'package.json'), JSON.stringify({ name: 'test-bundle', version: '1.0.0', dsh: { bundle: { patch: 'cordis.patch.yml' } } }))
  writeFileSync(join(bundle, 'cordis.patch.yml'), JSON.stringify([{ insert: [
    { id: 'config-editor', name: 'cordis:editor' },
    { id: 'settings', name: 'cordis:settings' },
    { id: ENTRY, name: 'cordis:probe' },
  ] }]))
  writeFileSync(join(dir, 'cordis.yml'), '[]\n')
  const profile: ProfileContext = {
    name: 'test', startedBundles: ['test-bundle'], dir, patchPath: join(dir, 'cordis.patch.yml'),
    installAnchor: join(home, 'package.json'), cwd: home, home,
    overlayPaths: [], telemetryDisabledEnv: undefined,
  }
  // 只装配配置面：apply 留空，避免把 webServer / tools / credentials 整串依赖拖进来。
  const Probe = { Config, apply: () => undefined }
  const ctx = await boot('test', join(dir, 'cordis.yml'), readProfilePatches('test', profile), (row: Context) => {
    row.provide('profileContext', profile)
    row.provide('appReady', { onReady: (listener: () => void) => { listener(); return () => {} } })
    Object.assign(row.loader.builtins, { editor: ConfigEditor, settings: Settings, probe: Probe })
  })
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(Timer)
  const hmr = ctx.plugin(Hmr, { root: [], ignored: [], debounce: 0 })
  await hmr.await()
  await ctx.hmr.runExclusive(async () => {})
  return ctx
}

it('把默认付费通道改成 AWcoin 能真正落盘并读回', async () => {
  const ctx = await compose()
  const before = ctx.settings?.describe().find(row => row.ns === ENTRY)
  expect(before, `配置入口 ${ENTRY} 未出现`).toBeDefined()
  await ctx.settings!.mutate(ENTRY, [{ op: 'set', path: ['billing'], value: 'awcoin' }])
  const after = ctx.settings!.describe().find(row => row.ns === ENTRY)
  expect(JSON.stringify(after?.value ?? after)).toContain('awcoin')
}, 120_000)

it('非法通道值在写入前就被挡住，不会静默存下坏值', async () => {
  const ctx = await compose()
  await expect(ctx.settings!.mutate(ENTRY, [{ op: 'set', path: ['billing'], value: 'free' }])).rejects.toThrow()
}, 120_000)
