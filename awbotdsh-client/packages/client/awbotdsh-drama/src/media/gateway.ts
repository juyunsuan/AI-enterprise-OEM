import type { Context } from '@deepseek-ai/cordis'
import type { AipddMediaService } from '@aipdd/dsh-awbotdsh-api-link'

/**
 * The AIPDD multimodal gateway is another plugin's service, so it is optional:
 * the panel, project store and local backend must load without it.
 */
export function optionalMediaGateway(ctx: Context): AipddMediaService | undefined {
  return ctx.get('aipddMedia')
}

export function requireMediaGateway(ctx: Context): AipddMediaService {
  const media = optionalMediaGateway(ctx)
  if (!media) throw new Error('媒体网关未接入：图片 / 视频 / 语音生成需要安装并启用 AIPDD 多模态插件；音视频项目与本地后端不受影响')
  return media
}
