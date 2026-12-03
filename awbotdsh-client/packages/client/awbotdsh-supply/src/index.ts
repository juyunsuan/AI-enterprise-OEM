import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-tools'
import { registerRoutes } from './routes.ts'
import { SupplyService } from './service.ts'
import { SUPPLY_SKILL_CONTENT, SUPPLY_SKILL_DESCRIPTION, SUPPLY_SKILL_NAME, SUPPLY_SKILL_WHEN_TO_USE } from './skill.ts'
import { supplyTools } from './tools.ts'

export const name = 'awbotdsh-supply'
export const inject = ['webServer', 'credentials', 'tools', 'skills']

/** 供需服务宿主端：面板、平台通道与 Agent 工具；Key 未配置时所有能力拒绝执行。 */
export async function apply (ctx: Context): Promise<void> {
  const service = await SupplyService.create(ctx)
  ctx.effect(() => () => { service.dispose() })
  registerRoutes(ctx, service)
  for (const definition of supplyTools(service)) {
    ctx.effect(() => ctx.tools.register(definition))
  }
  ctx.effect(() => ctx.skills.register({
    name: SUPPLY_SKILL_NAME,
    description: SUPPLY_SKILL_DESCRIPTION,
    source: 'runtime',
    content: SUPPLY_SKILL_CONTENT,
    whenToUse: SUPPLY_SKILL_WHEN_TO_USE,
  }))
  ctx.logger.info('供需服务已启用：/supply（使用前需在设置中填写 AIPDD API Key）')
}
