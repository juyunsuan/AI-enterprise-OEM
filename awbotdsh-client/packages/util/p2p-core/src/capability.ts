import { decodeRawPublicKey, verifyEd25519 } from './crypto.ts'
import type { CapabilityClaims, CapabilityState, TokenVerdict } from './types.ts'

function base64UrlDecode(value: string): Buffer | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null
  const padded = value.replace(/-/g, '+').replace(/_/g, '/')
  const raw = Buffer.from(padded, 'base64')
  return raw.length ? raw : null
}

function verdictOf(verdict: Exclude<TokenVerdict, 'valid'>): CapabilityState {
  return { verdict, claims: null, secondsLeft: 0 }
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function optionalNumber(value: unknown): number | undefined {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

function normalizeClaims(raw: unknown): CapabilityClaims | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const row = raw as Record<string, unknown>
  const sub = optionalString(row.sub)
  const jti = optionalString(row.jti)
  const iat = optionalNumber(row.iat)
  const exp = optionalNumber(row.exp)
  if (!sub || !jti || iat === undefined || exp === undefined) return null
  const scope = Array.isArray(row.scope)
    ? row.scope.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : []
  const claims: CapabilityClaims = {
    sub,
    scope,
    iat: Math.floor(iat),
    exp: Math.floor(exp),
    jti,
  }
  const verified = optionalString(row.verified)
  if (verified) claims.verified = verified
  const shareId = optionalString(row.share_id)
  if (shareId) claims.share_id = shareId
  const version = optionalNumber(row.version)
  if (version !== undefined) claims.version = Math.floor(version)
  const maxDownloads = optionalNumber(row.max_downloads)
  if (maxDownloads !== undefined) claims.max_downloads = Math.floor(maxDownloads)
  return claims
}

/**
 * Ed25519 local verification for a JWT-style capability token. A missing or
 * malformed public key is untrusted; the payload is never trusted on its own.
 */
export function verifyCapabilityToken(token: string, publicKeyBase64: string, now = Date.now()): CapabilityState {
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
    // Non-JSON payload is a malformed token, never a trusted payload.
    void error
    return verdictOf('malformed')
  }
  const claims = normalizeClaims(parsed)
  if (!claims) return verdictOf('malformed')
  const publicKey = decodeRawPublicKey(publicKeyBase64)
  if (!publicKey) return verdictOf('bad_signature')
  const signingInput = `${parts[0]}.${parts[1]}`
  if (!verifyEd25519(signingInput, parts[2] ?? '', publicKey)) return verdictOf('bad_signature')
  if (claims.exp <= seconds) return { verdict: 'expired', claims, secondsLeft: 0 }
  return { verdict: 'valid', claims, secondsLeft: Math.max(0, claims.exp - seconds) }
}

export function hasScope(state: CapabilityState, scope: string): boolean {
  return state.verdict === 'valid' && (state.claims?.scope.includes(scope) ?? false)
}

export function needsRenewal(state: CapabilityState, thresholdSeconds = 24 * 3600): boolean {
  return state.verdict !== 'valid' || state.secondsLeft < thresholdSeconds
}
