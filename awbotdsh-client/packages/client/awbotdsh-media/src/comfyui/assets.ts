import { join } from 'node:path'

let assetRoot = ''

/** Point the vendored ComfyUI runtime at the plugin's packaged bridge assets. */
export function setComfyAssetRoot(dir: string): void {
  assetRoot = dir
}

/** Resolve one bridge asset shipped with the plugin. */
export function comfyAssetPath(name: string): string {
  if (!assetRoot) throw new Error('ComfyUI 资源目录尚未初始化')
  return join(assetRoot, name)
}
