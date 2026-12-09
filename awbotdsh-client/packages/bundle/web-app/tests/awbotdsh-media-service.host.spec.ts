import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { applyEntryPatches } from '@deepseek-ai/cordis-plugin-include'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { describe, expect, it } from 'vitest'
import { DEFAULT_PROFILE_PLUGINS } from '../../../boot/app-boot/src/profile.ts'

const packageName = '@aipdd/dsh-awbotdsh-media'
const packageDir = fileURLToPath(new URL('../../../client/awbotdsh-media/', import.meta.url))
// JSON.parse 返回 any，是真正的无类型边界：按本测试实际读取的字段就地收窄成局部接口，避免 any 逃逸到断言。
interface BundleManifest { dependencies: Record<string, string> }
interface MediaManifest {
  version: string
  dsh: {
    bundle: { patch: string }
    client: { immediately?: boolean }
  }
}
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as BundleManifest
const mediaManifest = JSON.parse(readFileSync(packageDir + 'package.json', 'utf8')) as MediaManifest

describe('web app media composition', () => {
  it('ships media as a runtime dependency and default profile plugin', () => {
    expect(manifest.dependencies[packageName]).toBe('workspace:*')
    expect(DEFAULT_PROFILE_PLUGINS[packageName]).toBe(mediaManifest.version)
    expect(mediaManifest.dsh.bundle.patch).toBe('./cordis.patch.yml')
    expect(mediaManifest.dsh.client.immediately).not.toBe(true)
  })

  it('composes the package-owned patch into an enabled entry', () => {
    const rows = loadOverlayPatches('awbotdsh-media', packageDir + mediaManifest.dsh.bundle.patch)
      .flatMap(patch => patch.insert ?? [])
      .filter(row => row.id === 'awbotdsh-media')
    expect(rows).toHaveLength(1)
    const configured = applyEntryPatches(rows, [], (message) => { throw new Error(message) }).data
    expect(configured).toEqual([{ id: 'awbotdsh-media', name: packageName }])
  })
})
