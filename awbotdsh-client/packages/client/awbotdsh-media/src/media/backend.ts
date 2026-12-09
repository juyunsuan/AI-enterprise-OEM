import type { Context } from '@deepseek-ai/cordis'
import type { MediaStatus } from '../types.js'
import { probeAipdd } from './aipdd.js'
import { probeVolc } from './volc.js'

export interface MediaGateways {
  primary: MediaStatus
  gateways: MediaStatus[]
}

/**
 * 媒体网关全部由宿主配套插件提供，本插件不自建网关、不保存模型 Key。
 * 这里只做能力探测：AIPDD 多模态插件的 AIPDD 通道、火山 MediaKit 通道（成片增强）。
 */
export async function probeMediaGateways(ctx: Context): Promise<MediaGateways> {
  const [aipdd, volc] = await Promise.all([probeAipdd(ctx), probeVolc(ctx)])
  const gateways = [aipdd, volc]
  const primary = gateways.find(row => row.available) || aipdd
  return { primary, gateways }
}

export async function probeMediaGateway(ctx: Context): Promise<MediaStatus> {
  return (await probeMediaGateways(ctx)).primary
}
