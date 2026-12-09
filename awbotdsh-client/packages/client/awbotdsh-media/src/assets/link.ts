import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { pluginRoot } from '../settings.js'

const LINK_TTL_SECONDS = 24 * 60 * 60

function secretFile(): string {
  return `${pluginRoot()}/asset-link.key`
}

let cachedSecret: Buffer | null = null

async function secret(): Promise<Buffer> {
  if (cachedSecret) return cachedSecret
  try {
    const raw = (await readFile(secretFile(), 'utf8')).trim()
    const parsed = Buffer.from(raw, 'base64url')
    if (parsed.length >= 32) {
      cachedSecret = parsed
      return parsed
    }
  } catch {
    // 首次生成
  }
  const next = randomBytes(32)
  await mkdir(dirname(secretFile()), { recursive: true })
  await writeFile(secretFile(), next.toString('base64url'), { mode: 0o600 })
  await chmod(secretFile(), 0o600).catch(() => undefined)
  cachedSecret = next
  return next
}

function sign(value: string, key: Buffer): string {
  return createHmac('sha256', key).update(value).digest('base64url')
}

export interface AssetLinkToken {
  projectId: string
  relative: string
  expiresAt: number
}

export async function createAssetToken(
  projectId: string,
  relative: string,
  ttlSeconds = LINK_TTL_SECONDS,
): Promise<{ token: string; expiresAt: number }> {
  const expiresAt = Math.floor(Date.now() / 1000) + Math.max(60, Math.min(7 * 24 * 60 * 60, Math.round(ttlSeconds)))
  const payload = Buffer.from(JSON.stringify({ p: projectId, r: relative, e: expiresAt }), 'utf8').toString('base64url')
  const token = `${payload}.${sign(payload, await secret())}`
  return { token, expiresAt }
}

export async function verifyAssetToken(token: string): Promise<AssetLinkToken> {
  const [payload, signature] = (token || '').split('.')
  if (!payload || !signature) throw new Error('资产外链无效')
  const expected = sign(payload, await secret())
  const left = Buffer.from(signature)
  const right = Buffer.from(expected)
  if (left.length !== right.length || !timingSafeEqual(left, right)) throw new Error('资产外链签名不匹配')
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    throw new Error('资产外链内容无效')
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('资产外链内容无效')
  const fields = parsed as Record<string, unknown>
  const projectId = typeof fields.p === 'string' ? fields.p : ''
  const relative = typeof fields.r === 'string' ? fields.r : ''
  const expiresAt = Number(fields.e)
  if (!projectId || !relative || !Number.isFinite(expiresAt)) throw new Error('资产外链内容无效')
  if (expiresAt * 1000 < Date.now()) throw new Error('资产外链已过期')
  return { projectId, relative, expiresAt }
}

export function localAssetUrl(publicBaseUrl: string, token: string): string {
  const base = (publicBaseUrl || '').trim().replace(/\/+$/, '')
  const path = `/drama-asset/${token}`
  return base ? `${base}${path}` : path
}
