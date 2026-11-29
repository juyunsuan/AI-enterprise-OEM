import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { applyEntryPatches } from '@deepseek-ai/cordis-plugin-include'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { describe, expect, it } from 'vitest'
import { DEFAULT_PROFILE_PLUGINS } from '../../../boot/app-boot/src/profile.ts'

const packageName = '@aipdd/dsh-awbotdsh-drama'
const packageDir = fileURLToPath(new URL('../../../client/awbotdsh-drama/', import.meta.url))
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const dramaManifest = JSON.parse(readFileSync(packageDir + 'package.json', 'utf8'))

describe('web app drama composition', () => {
  it('ships drama as a runtime dependency and default profile plugin', () => {
    expect(manifest.dependencies[packageName]).toBe('workspace:*')
    expect(DEFAULT_PROFILE_PLUGINS[packageName]).toBe(dramaManifest.version)
    expect(dramaManifest.dsh.bundle.patch).toBe('./cordis.patch.yml')
    expect(dramaManifest.dsh.client.immediately).not.toBe(true)
  })

  it('composes the package-owned patch into an enabled entry', () => {
    const rows = loadOverlayPatches('awbotdsh-drama', packageDir + dramaManifest.dsh.bundle.patch)
      .flatMap(patch => patch.insert ?? [])
      .filter(row => row.id === 'awbotdsh-drama')
    expect(rows).toHaveLength(1)
    const configured = applyEntryPatches(rows, [], message => { throw new Error(message) }).data
    expect(configured).toEqual([{ id: 'awbotdsh-drama', name: packageName }])
  })
})
