import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-tools'
import { registerRoutes } from './routes.ts'
import { InsightService } from './service.ts'
import { INSIGHT_SKILL_CONTENT, INSIGHT_SKILL_DESCRIPTION, INSIGHT_SKILL_NAME, INSIGHT_SKILL_WHEN_TO_USE } from './skill.ts'
import { insightTools } from './tools.ts'

export const name = 'awbotdsh-insight'
export const inject = ['webServer', 'llm', 'web', 'agentDefaultModel', 'tools', 'skills']

/** 智慧分析宿主端：本机数据、独立面板、网页采集与本机定时任务，不依赖企业平台。 */
export async function apply(ctx: Context): Promise<void> {
  const service = await InsightService.create(ctx)
  ctx.effect(() => () => { service.dispose() })
  registerRoutes(ctx, service)
  for (const definition of insightTools(service)) {
    ctx.effect(() => ctx.tools.register(definition))
  }
  ctx.effect(() => ctx.skills.register({
    name: INSIGHT_SKILL_NAME,
    description: INSIGHT_SKILL_DESCRIPTION,
    source: 'runtime',
    content: INSIGHT_SKILL_CONTENT,
    whenToUse: INSIGHT_SKILL_WHEN_TO_USE,
  }))
  ctx.logger.info('智慧分析已启用：/insight（数据保存在本机）')
}
