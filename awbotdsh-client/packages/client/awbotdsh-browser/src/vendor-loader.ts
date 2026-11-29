/**
 * vendor 层（CJS 内核封装）的加载入口。
 *
 * 源码里写 `./vendor/x.cjs` 是按各自文件位置成立的，但 tsdown 会把多个模块并进同一个
 * `lib/index.js`：并完之后 `./vendor` 与 `../vendor` 都可能指错地方，插件就会在**加载阶段**
 * 直接抛 `Cannot find module`——表现是"模型服务里根本没有网页模型"，而且没有任何界面提示。
 * 所以这里按候选位置逐个探测，并在失败时给出可行动说明。
 *
 * 打包产物里 vendor 固定在 `lib/vendor/`（见 scripts/copy-vendor.mjs）；开发态跑源码时是 `src/vendor/`。
 */
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const bases = [join(here, 'vendor'), join(here, '..', 'vendor'), join(here, '..', '..', 'src', 'vendor')]

/**
 * 取一个内置内核模块。
 * @param file - vendor 目录下的文件名，如 `ws-client.cjs`。
 * @returns 模块导出，类型由调用方声明。
 */
export function vendorRequire<T>(file: string): T {
  const req = createRequire(import.meta.url)
  const tried: string[] = []
  for (const base of bases) {
    const target = join(base, file)
    if (!existsSync(target)) {
      tried.push(target)
      continue
    }
    return req(target) as T
  }
  throw new Error('内置内核模块不可用：' + file + '（找过 ' + String(tried.length) + ' 个位置，随包应位于 lib/vendor/）')
}
