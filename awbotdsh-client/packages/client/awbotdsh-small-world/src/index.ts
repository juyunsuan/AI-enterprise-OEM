import type { Context } from '@deepseek-ai/cordis'
import { SmallWorldSession } from './bridge.js'
import { registerRoutes } from './routes.js'

export const name = 'awbotdsh-small-world'
export const inject = ['webServer']

export async function apply(ctx: Context): Promise<void> {
  const session = new SmallWorldSession(ctx)
  registerRoutes(ctx, session)
  ctx.effect(() => () => session.dispose(), 'small-world: runtime lifetime')
  ctx.effect(() => session.startMailLoop(), 'small-world: 邮箱定时处理')
  await session.initialization
  ctx.logger.info('小世界已启用：本地数据、IPv6 诊断与桌面管理面板已就绪')
}
