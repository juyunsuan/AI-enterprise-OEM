/**
 * Remote 的组合点：fork 构建 bundle 只在这里接入。
 *
 * 该包发布的是构建产物（dist/index.js），没有类型声明，所以边界必须是显式的：
 * 这里只承认「它是一个 Cordis 插件定义」，其余一概不假设。
 * 组合而非复制：Remote 行为仍由 services/ds-harness-remote 单一真源决定，
 * 上游修复照常生效，它启动失败也不会把整张卡一起打死。
 */
import type { Context } from '@deepseek-ai/cordis'

/** Remote bundle 的插件定义形状；无类型发布，故只声明装配所需的最小面。 */
type RemotePlugin = {
  readonly name: string
  readonly inject: readonly string[]
  readonly apply: (ctx: Context) => void | Promise<void>
}

/**
 * 把 Remote 挂成子 fiber。
 * @param ctx - 本插件的 context。
 */
export async function mountRemote(ctx: Context): Promise<void> {
  const module = await import('@aipdd/aipdd-ds-harness-remote' as string) as unknown as RemotePlugin
  ctx.plugin({ name: module.name, inject: [...module.inject], apply: module.apply })
}
