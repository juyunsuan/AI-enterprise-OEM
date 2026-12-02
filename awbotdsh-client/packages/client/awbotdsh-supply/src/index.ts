import type { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'

export const name = 'awbotdsh-supply'
export const inject = ['webServer', 'credentials', 'tools', 'skills']

export { SupplyService } from './service.ts'
export { registerRoutes } from './routes.ts'
export { supplyTools } from './tools.ts'
export { SUPPLY_SKILL_CONTENT, SUPPLY_SKILL_DESCRIPTION, SUPPLY_SKILL_NAME, SUPPLY_SKILL_WHEN_TO_USE } from './skill.ts'

/** 供需服务宿主端：面板、平台通道与 Agent 工具；Key 未配置时所有能力拒绝执行。 */
export async function apply(ctx: Context): Promise<void> {
  const { SupplyService } = await import('./service.ts')
  const { registerRoutes } = await import('./routes.ts')
  const { supplyTools } = await import('./tools.ts')
  const skill = await import('./skill.ts')
  const service = await SupplyService.create(ctx)
  ctx.effect(() => () => { service.dispose() })
  registerRoutes(ctx, service)
  for (const definition of supplyTools(service)) {
    ctx.effect(() => ctx.tools.register(definition))
  }
  ctx.effect(() => ctx.skills.register({
    name: skill.SUPPLY_SKILL_NAME,
    description: skill.SUPPLY_SKILL_DESCRIPTION,
    source: 'runtime',
    content: skill.SUPPLY_SKILL_CONTENT,
    whenToUse: skill.SUPPLY_SKILL_WHEN_TO_USE,
  }))
  ctx.logger.info('供需服务已启用：/supply（使用前需在设置中填写 AIPDD API Key）')
}

/** 保留给测试与诊断：判断凭据是否已配置，不读取明文。 */
export async function hasSupplyKey(ctx: Context): Promise<boolean> {
  const resolved = await ctx.credentials.resolve(credentialRef('AIPDD_API_KEY')).catch(() => undefined)
  return Boolean(String(resolved?.value || '').trim())
}
