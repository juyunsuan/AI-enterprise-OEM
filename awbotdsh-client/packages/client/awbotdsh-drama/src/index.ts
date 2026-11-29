import type { Context } from '@deepseek-ai/cordis'
import type {} from '@aipdd/dsh-awbotdsh-aipdd'
import type {} from '@deepseek-ai/dsh-skill'
import { registerRoutes } from './routes.js'
import { DramaService } from './service.js'
import { DRAMA_SKILL_CONTENT, DRAMA_SKILL_DESCRIPTION, DRAMA_SKILL_NAME, DRAMA_SKILL_WHEN } from './skill.js'
import { dramaTools } from './tools.js'

export const name = 'awbotdsh-drama'
export const inject = ['tools', 'webServer', 'llm', 'agentDefaultModel', 'skills', 'credentials', 'aipddMedia']

export async function apply(ctx: Context): Promise<void> {
  const service = await DramaService.create(ctx)
  let disposed = false
  let startupTimer: ReturnType<typeof setTimeout> | undefined
  const refreshBackendTools = (): Promise<Record<string, unknown>> => disposed
    ? Promise.resolve({ registered: 0, total: 0, running: false, disposed: true })
    : service.refreshBackendTools()
  ctx.effect(() => async () => {
    disposed = true
    if (startupTimer) clearTimeout(startupTimer)
    await service.dispose()
  })
  for (const definition of dramaTools(service)) ctx.effect(() => ctx.tools.register(definition))
  registerRoutes(ctx, service)
  ctx.effect(() => ctx.skills.register({
    name: DRAMA_SKILL_NAME,
    description: DRAMA_SKILL_DESCRIPTION,
    source: 'runtime',
    content: DRAMA_SKILL_CONTENT,
    whenToUse: DRAMA_SKILL_WHEN,
  }))
  if (service.getSettings().backendEnabled) {
    startupTimer = setTimeout(() => {
      startupTimer = undefined
      void refreshBackendTools().catch((error) => {
        if (disposed) return
        ctx.logger?.warn?.(`视频/短剧：当前系统 Agent 工具注册失败：${error instanceof Error ? error.message : String(error)}；可在设置里点「重新注册」或调用 drama_backend(refresh-tools)`)
      })
    }, 200)
    if (typeof startupTimer.unref === 'function') startupTimer.unref()
  }
  ctx.logger?.info('视频/短剧已启用：核心工具 + 当前系统工具页')
}
