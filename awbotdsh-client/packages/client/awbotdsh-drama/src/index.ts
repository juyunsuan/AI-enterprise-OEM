import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@aipdd/dsh-awbotdsh-api-link'
import type {} from '@deepseek-ai/dsh-skill'
import { applyComfyUI } from './comfyui/index.js'
import { registerRoutes } from './routes.js'
import { DramaService } from './service.js'
import { DRAMA_SKILL_CONTENT, DRAMA_SKILL_DESCRIPTION, DRAMA_SKILL_NAME, DRAMA_SKILL_WHEN } from './skill.js'
import { toolboxTools } from './toolbox/agent-tools.js'
import { dramaTools } from './tools.js'

export const name = 'awbotdsh-drama'
export const inject = ['tools', 'webServer', 'llm', 'agentDefaultModel', 'skills', 'credentials']

export async function apply(ctx: Context): Promise<void> {
  const service = await DramaService.create(ctx)
  ctx.effect(() => async () => {
    await service.dispose()
  })
  for (const definition of dramaTools(service)) ctx.effect(() => ctx.tools.register(definition))
  for (const definition of toolboxTools(service)) ctx.effect(() => ctx.tools.register(definition))
  registerRoutes(ctx, service)
  try {
    await applyComfyUI(ctx, fileURLToPath(new URL('../assets/comfyui/', import.meta.url)))
  } catch (error) {
    ctx.logger?.warn?.(`ComfyUI 宿主未就绪：${error instanceof Error ? error.message : String(error)}`)
  }
  ctx.effect(() => ctx.skills.register({
    name: DRAMA_SKILL_NAME,
    description: DRAMA_SKILL_DESCRIPTION,
    source: 'runtime',
    content: DRAMA_SKILL_CONTENT,
    whenToUse: DRAMA_SKILL_WHEN,
  }))
  ctx.logger?.info('音视频已启用：原生工具箱 + 核心工具')
}
