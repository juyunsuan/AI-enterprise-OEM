import type { Context, Volatile } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-skill'
import z from '@deepseek-ai/schemastery'
import { VECTCUT_SKILL_CONTENT, VECTCUT_SKILL_DESCRIPTION, VECTCUT_SKILL_NAME } from './skill.js'
import { bindRoot } from './paths.js'
import { vectcutTools } from './tools.js'

export const name = 'awbotdsh-vectcut'
export const inject = ['tools', 'skills']

/** 与 Host Config 同形：`root` 是目录设置里可改的存储根，volatile 字段在 Host 侧是实时引用。 */
export interface Config {
  /** 项目与草稿的存储根；空串用 `$DSH_HOME/awbotdsh-vectcut`。 */
  root: Volatile<string>
}

export const Config = z.object({
  root: z.string().default('').volatile(),
})

/**
 * Register the local VectCut tools and the model-invocable editing skill.
 * Everything stays on this machine: there is no HTTP client, upload, login, or render service.
 * @param ctx - Host context providing the tool and skill registries.
 * @param config - 已解析的 Config；`root` 是目录设置里可改的存储根。
 */
export function apply(ctx: Context, config: Config): void {
  bindRoot(config.root)
  for (const definition of vectcutTools()) ctx.effect(() => ctx.tools.register(definition))
  ctx.effect(() => ctx.skills.register({
    name: VECTCUT_SKILL_NAME,
    description: VECTCUT_SKILL_DESCRIPTION,
    source: 'runtime',
    content: VECTCUT_SKILL_CONTENT,
    whenToUse: '用户要把本机视频、图片、音频或字幕剪成一条片子，或要求生成剪映/CapCut 可编辑草稿时使用。',
  }))
  ctx.logger.info('AIPDD-VectCut 已启用：仅本地素材与本地草稿')
}
