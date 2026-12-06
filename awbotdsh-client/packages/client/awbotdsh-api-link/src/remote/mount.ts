/**
 * Remote 的组合点：fork 构建 bundle 只在这里接入。
 *
 * 该包发布的是构建产物（dist/index.js），没有类型声明，所以边界必须是显式的：
 * 这里只承认「它是一个 Cordis 插件定义」，其余一概不假设。
 * 组合而非复制：Remote 行为仍由 services/ds-harness-remote 单一真源决定，
 * 上游修复照常生效，它启动失败也不会把整张卡一起打死。
 */
import type { Context } from '@deepseek-ai/cordis'

/**
 * Remote bundle 的插件定义形状；无类型发布，故只声明装配所需的最小面。
 *
 * `inject` 必须可选：fork 的 bundle 不导出顶层 inject，而是在 apply 内部
 * 按需 ctx.inject。把它当必选展开 undefined 会让整个插件在加载期就判异常。
 */
type RemotePlugin = {
  readonly name: string
  readonly inject?: readonly string[]
  readonly Config?: unknown
  readonly apply: (ctx: Context, config?: unknown) => void | Promise<void>
}

/**
 * 把 Remote 挂成子 fiber。
 * @param ctx - 本插件的 context。
 */
export async function mountRemote(ctx: Context): Promise<void> {
  const module = await import('@aipdd/aipdd-ds-harness-remote' as string) as unknown as RemotePlugin
  // Config 来自无类型的构建产物，无法在这里约束成 schema；边界已收敛到本文件。
  ctx.plugin({
    name: module.name,
    ...(Array.isArray(module.inject) ? { inject: [...module.inject] } : {}),
    ...(module.Config === undefined ? {} : { Config: module.Config }),
    apply: module.apply,
  } as never, undefined as never)
}