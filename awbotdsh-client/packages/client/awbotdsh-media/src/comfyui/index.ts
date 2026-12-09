import type { Context } from '@deepseek-ai/cordis'
import { setComfyAssetRoot } from './assets.js'
import { apply, inject, name } from './host/host.js'

export { inject, name }

/** Mount the vendored ComfyUI host with plugin-relative bridge assets. */
export async function applyComfyUI(ctx: Context, assetRoot: string): Promise<void> {
  setComfyAssetRoot(assetRoot)
  await apply(ctx)
}
