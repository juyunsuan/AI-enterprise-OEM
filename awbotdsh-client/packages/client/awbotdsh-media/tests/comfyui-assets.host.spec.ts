import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { comfyAssetPath, setComfyAssetRoot } from '../src/comfyui/assets.ts'
import { installComfyExtension } from '../src/comfyui/host/extension-install.js'

describe('内置 ComfyUI 资源', () => {
  it('从插件 assets 写入桥接扩展', async () => {
    const root = resolve(import.meta.dirname, '../assets/comfyui')
    setComfyAssetRoot(root)
    expect(comfyAssetPath('bridge.js')).toBe(join(root, 'bridge.js'))

    const target = await mkdtemp(join(tmpdir(), 'drama-comfy-extension-'))
    try {
      const result = await installComfyExtension({ customNodesDir: target }, 'http://127.0.0.1:3080')
      expect(result.status).toBe('installed')
      const loader = await readFile(join(target, 'dsh-comfyui-bridge', 'web', 'loader.js'), 'utf8')
      expect(loader).toContain('http://127.0.0.1:3080')
    } finally {
      await rm(target, { recursive: true, force: true })
    }
  })
})
