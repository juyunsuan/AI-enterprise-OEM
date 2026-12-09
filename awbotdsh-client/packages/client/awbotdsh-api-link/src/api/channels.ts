/**
 * 付费通道选择：一次判定，不做兜底。
 *
 * 判定顺序（`resolveChannel`）：
 *  1. 总开关 `enabled` 关掉 → 两条通道都不走，给出开启入口；
 *  2. 通道取值：本次 `billing` 参数 → 用户默认设置 → `points`；
 *  3. `points` 需要「已配对 + 平台启用 API 广场 + 平台签发的 ek_/lk_ + 平台返回的出站地址」，
 *     缺一即拒并给具体引导，绝不因为积分通道不可用而改用 AIPDD 直连（那是用户自己的上游钱包）；
 *  4. `awcoin` 需要用户绑定的 sk- AIPDD Key，缺失同样拒绝并指路，不回落积分；
 *  5. 出站地址只来自配对档案、平台返回的 `apiPlaza.baseUrl` 或环境变量常量，且必须是 http(s)；
 *     重定向的同源自限在传输层（awbotdsh-aipdd 的请求内核）做。
 */
import { credentialRef, resolveCredentialRef } from '@deepseek-ai/dsh-credentials'
import type { Context } from '@deepseek-ai/cordis'
import { AIPDD_KEY_REF, awcoinMediaBase, normalizeGatewayBase, type PlazaProbe } from './plaza.ts'
import type { ChannelSource, MediaChannel } from './types.ts'
import { strOf } from '../narrow.js'


/** 平台积分通道（本站 API 广场）。 */
export const POINTS_LABEL = '平台积分'
/** AIPDD 直连通道（用户自己的上游钱包）。 */
export const AIPDD_LABEL = 'AIPDD 直连'

/** 通道取值校验：只接受 points / awcoin，其它值直接拒，避免拼错参数悄悄换扣费口径。 */
export function channelOf(value: unknown): MediaChannel | undefined {
  const raw = strOf(value).trim().toLowerCase()
  if (!raw) return undefined
  if (raw !== 'points' && raw !== 'awcoin') {
    throw new Error(`billing 只接受 points（平台积分）或 awcoin（上游直连），收到 ${raw}`)
  }
  return raw
}

/** 通道解析所需的运行时事实。 */
export interface ChannelInputs {
  /** 总开关（设置 `enabled`）。 */
  readonly enabled: boolean
  /** 用户默认通道（设置 `billing`）。 */
  readonly defaultChannel: MediaChannel
  /** API 广场状态探针。 */
  readonly plaza: PlazaProbe
}

/**
 * 解析一次调用实际使用的通道。
 * @param ctx - Host context，用于读本机凭据库。
 * @param inputs - 设置与平台状态。
 * @param requested - 本次 `billing` 参数，省略时取默认设置。
 * @returns 通道、出站地址与明文 Key（明文只在实现内部流转，绝不回显）。
 */
export async function resolveChannel(ctx: Context, inputs: ChannelInputs, requested?: unknown): Promise<ChannelSource> {
  if (!inputs.enabled) {
    throw new Error('接口能力已关闭：请到「设置 → 接口能力」打开总开关后再调用 media_* 工具')
  }
  const channel = channelOf(requested) ?? inputs.defaultChannel
  if (channel === 'points') {
    const plaza = await inputs.plaza.cached()
    if (!plaza.paired) throw new Error(`积分通道不可用：${plaza.reason || '请先在「设置 → 账号与余额」配对平台账号'}`)
    if (!plaza.enabled) {
      throw new Error(`积分通道不可用：${plaza.reason || '平台未启用 API 广场'}`
        + '。本插件不会擅自改用 AIPDD 直连扣你自己的上游钱包；确实要走上游钱包时，'
        + '请到「设置 → 接口能力」把默认通道改为 AIPDD 直连')
    }
    const key = await inputs.plaza.plazaKey()
    if (!key) {
      throw new Error('积分通道缺少平台签发的 ek_ Key：请在平台「API Key 管理」签发 ek_ 后到「设置 → 账号与余额」重新配对，'
        + '或在「设置 → 接口能力」点「重新读取平台配置」')
    }
    const baseUrl = normalizeGatewayBase(plaza.baseUrl)
    if (!baseUrl) throw new Error('积分通道缺少出站地址：平台未返回 apiPlaza.baseUrl，请到「设置 → 接口能力」重新读取平台配置')
    return { channel, label: POINTS_LABEL, baseUrl, key, keyRef: 'AWBOTDSH_API_PLAZA_KEY' }
  }
  const key = (await resolveCredentialRef(ctx, credentialRef(AIPDD_KEY_REF)).catch(() => '') || '').trim()
  if (!key) {
    throw new Error('AIPDD 直连需要 sk- 开头的 AIPDD API Key：请在「设置 → API 聚合设置」绑定'
      + '（该通道由上游按次扣费，平台不经手、不记录）')
  }
  return { channel: 'awcoin', label: AIPDD_LABEL, baseUrl: awcoinMediaBase(), key, keyRef: AIPDD_KEY_REF }
}
