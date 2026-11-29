import { VECTCUT_SKILL_CONTENT, VECTCUT_SKILL_DESCRIPTION, VECTCUT_SKILL_NAME } from './skill.js'
import { vectcutTools } from './tools.js'

export const name = 'awbotdsh-vectcut'
export const inject = ['tools', 'skills']

/**
 * Register the local VectCut tools and the model-invocable editing skill.
 * Everything stays on this machine: there is no HTTP client, upload, login, or render service.
 * @param ctx - Host context providing the tool and skill registries.
 */
export function apply(ctx: any): void {
  for (const definition of vectcutTools()) ctx.effect(() => ctx.tools.register(definition))
  ctx.effect(() => ctx.skills.register({
    name: VECTCUT_SKILL_NAME,
    description: VECTCUT_SKILL_DESCRIPTION,
    source: 'runtime',
    content: VECTCUT_SKILL_CONTENT,
    whenToUse: '用户要把本机视频、图片、音频或字幕剪成一条片子，或要求生成剪映/CapCut 可编辑草稿时使用。',
  }))
  ctx.logger?.info('AIPDD-VectCut 已启用：仅本地素材与本地草稿')
}
