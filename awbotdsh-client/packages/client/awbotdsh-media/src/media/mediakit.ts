/**
 * 火山 AI MediaKit 的独立配置：成片画质增强的可选凭据。
 *
 * 只写入本机凭据库（`VOLCENGINE_MEDIAKIT_API_KEY`）；读取时兼容用户已有的
 * `VOLCENGINE_API_KEY` 环境变量/凭据，状态里只返回掩码，不返回明文。
 */
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { Context } from '@deepseek-ai/cordis'

const PRIMARY = credentialRef('VOLCENGINE_MEDIAKIT_API_KEY')
const FALLBACK = credentialRef('VOLCENGINE_API_KEY')

/** 面板展示与状态行使用的 MediaKit 凭据情况。 */
export interface MediaKitKeyStatus {
  configured: boolean
  masked: string
  /** 命中的凭据来源描述；未配置为空串。 */
  source: string
}

/** 读取 MediaKit Key 状态（只读，不返回明文）。 */
export async function mediaKitKeyStatus(ctx: Context): Promise<MediaKitKeyStatus> {
  const credentials = ctx.get('credentials')
  if (credentials === undefined) return { configured: false, masked: '', source: '' }
  for (const [ref, label] of [[PRIMARY, '本机凭据库'], [FALLBACK, 'VOLCENGINE_API_KEY']] as const) {
    const info = await credentials.describe(ref).catch(() => null)
    if (info?.configured) return { configured: true, masked: info.masked || '', source: label }
  }
  return { configured: false, masked: '', source: '' }
}

/** 保存 MediaKit Key 到本机凭据库。 */
export async function saveMediaKitKey(ctx: Context, value: unknown): Promise<MediaKitKeyStatus> {
  const credentials = ctx.get('credentials')
  if (credentials === undefined) throw new Error('凭据服务不可用，无法保存 MediaKit Key')
  const key = typeof value === 'string' ? value.trim() : ''
  if (key.length < 8 || key.length > 512 || /\s/u.test(key)) {
    throw new Error('MediaKit API Key 格式不正确：不能为空、不含空白字符，长度 8–512')
  }
  await credentials.set(PRIMARY, key)
  return mediaKitKeyStatus(ctx)
}

/** 清除本机保存的 MediaKit Key；环境变量里的回退值不受影响。 */
export async function clearMediaKitKey(ctx: Context): Promise<MediaKitKeyStatus> {
  const credentials = ctx.get('credentials')
  if (credentials === undefined) throw new Error('凭据服务不可用，无法清除 MediaKit Key')
  await credentials.unset(PRIMARY).catch(() => undefined)
  return mediaKitKeyStatus(ctx)
}
