import { credentialRef, resolveCredentialRef } from '@deepseek-ai/dsh-credentials'
import type { Context } from '@deepseek-ai/cordis'
import { SupplyKeyRequiredError, SupplyError } from './errors.ts'

/** 与 `awbotdsh-aipdd` 共用的 AIPDD Key 凭据名：客户只需填写一次。 */
export const AIPDD_KEY_REF = 'AIPDD_API_KEY'
export const AIPDD_KEY_PATTERN = /^sk-[a-fA-F0-9]{48}$/
export const AIWORKIN_DEFAULT_BASE_URL = 'https://api.aiworkin.com'

/** 平台地址可私有部署；只接受 http/https，非法值直接报错，避免把 Key 发到意外主机。 */
export function platformBaseUrl(): string {
  const raw = String(process.env.AIWORKIN_BASE_URL || AIWORKIN_DEFAULT_BASE_URL).trim().replace(/\/+$/, '')
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new SupplyError('AIWORKIN_BASE_URL 不是合法地址', 'CONFIG_INVALID', 500)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SupplyError('AIWORKIN_BASE_URL 只支持 http/https', 'CONFIG_INVALID', 500)
  }
  return raw
}

export function platformMcpUrl(): string {
  return `${platformBaseUrl()}/mcp`
}

/** 校验格式：与平台 AIPDD Key 的签发形态一致（sk- + 48 位十六进制）。 */
export function validateKeyFormat(value: unknown): string {
  const key = typeof value === 'string' ? value.trim() : ''
  if (!key) throw new SupplyError('请填写 AIPDD API Key', 'AIPDD_KEY_FORMAT', 400)
  if (!AIPDD_KEY_PATTERN.test(key)) {
    throw new SupplyError('AIPDD API Key 格式不正确（应为 sk- 开头的 51 位字符）', 'AIPDD_KEY_FORMAT', 400)
  }
  return key
}

export function maskKey(key: string): string {
  const clean = key.trim()
  return clean.length <= 7 ? 'sk-****' : `${clean.slice(0, 3)}****${clean.slice(-4)}`
}

/** 每次操作重新解析，Key 变更立即生效；未配置时抛出可识别的门槛错误。 */
export async function resolveSupplyKey(ctx: Context): Promise<string> {
  const value = await resolveCredentialRef(ctx, credentialRef(AIPDD_KEY_REF)).catch(() => undefined)
  const key = String(value || '').trim()
  if (!key) throw new SupplyKeyRequiredError()
  return key
}

export async function describeSupplyKey(ctx: Context): Promise<{ configured: boolean; masked: string }> {
  const value = await resolveCredentialRef(ctx, credentialRef(AIPDD_KEY_REF)).catch(() => undefined)
  const key = String(value || '').trim()
  if (!key) return { configured: false, masked: '' }
  return { configured: true, masked: maskKey(key) }
}

export async function saveSupplyKey(ctx: Context, value: unknown): Promise<string> {
  const key = validateKeyFormat(value)
  await ctx.credentials.set(credentialRef(AIPDD_KEY_REF), key)
  return key
}

export async function clearSupplyKey(ctx: Context): Promise<void> {
  await ctx.credentials.unset(credentialRef(AIPDD_KEY_REF))
}
