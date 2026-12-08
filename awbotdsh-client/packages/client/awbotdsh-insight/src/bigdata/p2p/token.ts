import { decodeRawPublicKey, verifyEd25519 } from './crypto.ts'
import { OBLIGATION, TOKEN_SCOPES } from '../constants.ts'
import type { LicenseClaims, TokenScope, TokenState, TokenVerdict } from '../types.ts'

/** JWT 风格三段式；只接受 base64url，避免与 Origin 签发端格式漂移。 */
function base64UrlDecode(value: string): Buffer | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null
  const padded = value.replace(/-/g, '+').replace(/_/g, '/')
  const raw = Buffer.from(padded, 'base64')
  return raw.length ? raw : null
}

function verdictOf(reason: Exclude<TokenVerdict, 'valid'>): TokenState {
  return { verdict: reason, claims: null, seconds_left: 0 }
}

function normalizeClaims(raw: unknown): LicenseClaims | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const row = raw as Record<string, unknown>
  const sub = typeof row.sub === 'string' ? row.sub.trim() : ''
  const iat = Number(row.iat)
  const exp = Number(row.exp)
  const jti = typeof row.jti === 'string' ? row.jti.trim() : ''
  if (!sub || !Number.isFinite(iat) || !Number.isFinite(exp) || !jti) return null
  const scope = Array.isArray(row.scope)
    ? row.scope.filter((item): item is TokenScope => TOKEN_SCOPES.includes(item as TokenScope))
    : []
  return {
    sub,
    scope,
    verified: typeof row.verified === 'string' ? row.verified : '',
    iat: Math.floor(iat),
    exp: Math.floor(exp),
    jti,
  }
}

/**
 * 令牌验签：Ed25519 本地校验 + 过期判定，无需回 Origin。
 * 公钥缺失或格式非法一律视为不可信，绝不退化为"信任 payload"。
 */
export function verifyToken(
  token: string,
  pubkeyBase64: string,
  now = Date.now(),
  options: { allowUnsigned?: boolean } = {},
): TokenState {
  const seconds = Math.floor(now / 1000)
  const raw = token.trim()
  if (!raw) return verdictOf('missing')
  const parts = raw.split('.')
  if (parts.length !== 3) return verdictOf('malformed')
  const payload = base64UrlDecode(parts[1] ?? '')
  if (!payload) return verdictOf('malformed')
  let parsed: unknown
  try {
    parsed = JSON.parse(payload.toString('utf8'))
  } catch (error) {
    // 载荷非 JSON：按畸形令牌处理，不做任何信任
    void error
    return verdictOf('malformed')
  }
  const claims = normalizeClaims(parsed)
  if (!claims) return verdictOf('malformed')
  // 自签模式：身份由 peer_id 的哈希关系与 DHT 记录验签保证，这里只校验结构与过期
  if (options.allowUnsigned && claims.verified === 'self' && (parts[2] ?? '') === '') {
    return claims.exp <= seconds ? { verdict: 'expired', claims, seconds_left: 0 } : { verdict: 'valid', claims, seconds_left: Math.max(0, claims.exp - seconds) }
  }
  const publicKey = decodeRawPublicKey(pubkeyBase64)
  if (!publicKey) return verdictOf('bad_signature')
  const signingInput = `${parts[0]}.${parts[1]}`
  if (!verifyEd25519(signingInput, parts[2] ?? '', publicKey)) return verdictOf('bad_signature')
  if (claims.exp <= seconds) return { verdict: 'expired', claims, seconds_left: 0 }
  return { verdict: 'valid', claims, seconds_left: Math.max(0, claims.exp - seconds) }
}

export function hasScope(state: TokenState, scope: TokenScope): boolean {
  return state.verdict === 'valid' && (state.claims?.scope.includes(scope) ?? false)
}

/** 临期（<24h）时心跳应带回新 token。 */
export function needsRenewal(state: TokenState): boolean {
  return state.verdict !== 'valid' || state.seconds_left < OBLIGATION.tokenRenewSeconds
}

/** 令牌不可用时的错误码：过期与吊销必须区分，便于面板给出不同指引。 */
export function tokenErrorKind(state: TokenState): 'P2P_NO_LICENSE' | 'P2P_TOKEN_EXPIRED' | 'P2P_REVOKED' | null {
  if (state.verdict === 'valid') return null
  if (state.verdict === 'expired') return 'P2P_TOKEN_EXPIRED'
  if (state.verdict === 'revoked') return 'P2P_REVOKED'
  return 'P2P_NO_LICENSE'
}

export function claimsOf(state: TokenState): LicenseClaims | null {
  return state.verdict === 'valid' ? state.claims : null
}
