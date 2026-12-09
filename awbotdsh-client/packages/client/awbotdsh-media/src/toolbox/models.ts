import type { Context } from '@deepseek-ai/cordis'
import { optionalMediaGateway } from '../media/gateway.js'

/** One selectable model in a toolbox picker. */
export interface ToolModelOption {
  readonly id: string
  readonly name: string
}

/** Picker catalogs served to the native tools page. */
export interface ToolboxModelCatalog {
  readonly text: readonly ToolModelOption[]
  readonly image: readonly ToolModelOption[]
  readonly video: readonly ToolModelOption[]
  readonly audio: readonly ToolModelOption[]
  readonly music: readonly ToolModelOption[]
  readonly asr: readonly ToolModelOption[]
  readonly vision: readonly ToolModelOption[]
  readonly defaultText: { readonly provider: string; readonly model: string } | null
  /** Preselected model per picker kind; opening a tool shows these instead of silently using them. */
  readonly defaults: Partial<Record<'text' | 'image' | 'video' | 'audio' | 'music' | 'asr' | 'vision', string>>
  readonly error?: string
}

function isMusic(id: string): boolean {
  return /music|minimax|suno|udio/i.test(id)
}

async function textModels(ctx: Context): Promise<{ models: ToolModelOption[]; defaultText: ToolboxModelCatalog['defaultText'] }> {
  const models: ToolModelOption[] = []
  try {
    const rows = ctx.llm.listProviders()
    for (const provider of rows) {
      try {
        const listed = await ctx.llm.listModels(provider.id)
        for (const item of listed) {
          models.push({ id: `${provider.id}|${item.id}`, name: `${provider.name || provider.id} / ${item.name || item.id}` })
        }
      } catch {
        // 单个 provider 目录失败不影响其他 provider
      }
    }
  } catch {
    // 模型目录不可用时页面仍可跟随默认模型
  }
  let defaultText: ToolboxModelCatalog['defaultText'] = null
  try {
    const selection = ctx.agentDefaultModel.currentSelection()
    if (selection.provider && selection.model) defaultText = { provider: selection.provider, model: selection.model }
  } catch {
    // 默认模型服务未接入
  }
  return { models, defaultText }
}

/**
 * Read every picker catalog the native tools page needs.
 * Text comes from the DSH model gateway; media kinds come from the AIPDD service.
 */
export async function toolboxModels(ctx: Context): Promise<ToolboxModelCatalog> {
  const text = await textModels(ctx)
  const empty = { image: [], video: [], audio: [], music: [], asr: [], vision: [] } as const
  const textDefault = text.defaultText ? `${text.defaultText.provider}|${text.defaultText.model}` : (text.models[0]?.id ?? '')
  const media = optionalMediaGateway(ctx)
  if (media === undefined) {
    return { text: text.models, ...empty, defaultText: text.defaultText, defaults: { text: textDefault }, error: '媒体网关未接入：请安装并启用 AIPDD 多模态插件' }
  }
  try {
    const models = await media.api.listModels(ctx, AbortSignal.timeout(20_000))
    const image: ToolModelOption[] = []
    const video: ToolModelOption[] = []
    const audio: ToolModelOption[] = []
    const music: ToolModelOption[] = []
    const asr: ToolModelOption[] = []
    const vision: ToolModelOption[] = []
    for (const model of models) {
      const option = { id: model.id, name: model.id }
      if (model.kind === 'image') image.push(option)
      else if (model.kind === 'video') video.push(option)
      else if (model.kind === 'audio') (isMusic(model.id) ? music : audio).push(option)
      else if (model.kind === 'asr') asr.push(option)
      else if (model.kind === 'text' && /vision|vl|omni|multimodal|gpt-4o|gemini/i.test(model.id)) vision.push(option)
    }
    if (music.length === 0) {
      for (const source of ['newapi', 'plaza'] as const) {
        try {
          const config = await media.compute.resolveSource(ctx, source)
          const listed = await media.compute.listModels(config, AbortSignal.timeout(15_000))
          for (const model of listed) {
            if (isMusic(model.id) && !music.some(item => item.id === model.id)) music.push({ id: model.id, name: `${model.id} (${source})` })
          }
        } catch {
          // 单个算力源不可用时继续尝试下一个
        }
      }
    }
    const defaults: ToolboxModelCatalog['defaults'] = {
      text: textDefault,
      ...(vision[0] !== undefined ? { vision: vision[0].id } : {}),
      ...(music[0] !== undefined ? { music: music[0].id } : {}),
    }
    const resolve = async (kind: 'image' | 'video' | 'audio' | 'asr', options: readonly ToolModelOption[]): Promise<void> => {
      try {
        const id = await media.api.chooseModel(ctx, kind, undefined, AbortSignal.timeout(15_000))
        if (options.some(option => option.id === id)) defaults[kind] = id
      } catch {
        // No default for this capability; the page keeps the picker empty.
      }
    }
    await Promise.all([
      resolve('image', image),
      resolve('video', video),
      resolve('audio', audio),
      resolve('asr', asr),
    ])
    // 平台「模型设置」里按能力配置的默认模型优先于目录首项。
    const platformDefaults = (ctx.get('awbotdshPlatformModel') as { defaults?: () => Record<string, string> } | undefined)?.defaults?.() ?? {}
    const byKind = { image, video, audio, asr, vision } as const
    for (const kind of ['image', 'video', 'audio', 'asr', 'vision'] as const) {
      const wanted = platformDefaults[kind]
      if (wanted && byKind[kind].some(option => option.id === wanted)) defaults[kind] = wanted
    }
    const textWanted = platformDefaults.text
    const textHit = textWanted === undefined ? undefined : text.models.find(option => option.id === textWanted || option.id.endsWith(`|${textWanted}`))
    if (textHit !== undefined) defaults.text = textHit.id
    return { text: text.models, image, video, audio, music, asr, vision, defaultText: text.defaultText, defaults }
  } catch (error) {
    return {
      text: text.models,
      ...empty,
      defaultText: text.defaultText,
      defaults: { text: textDefault },
      error: error instanceof Error ? error.message : String(error),
    }
  }
}
