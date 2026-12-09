import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto'
import { createReadStream } from 'node:fs'

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

/** Lower-case hex sha256 of a string (utf8) or byte array. */
export function sha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex')
}

/** Streaming file sha256 so large cloud-drive files never load fully into memory. */
export function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(path)
    stream.on('data', chunk => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => {
      resolve(hash.digest('hex'))
    })
  })
}

/**
 * Canonical JSON used by every signature: sorted keys, no whitespace, undefined
 * members omitted. Any serializer drift is a verification failure, never a
 * fallback.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    // JSON.stringify 对 undefined / 函数 / symbol 返回 undefined，一律回落 'null'。
    if (value === undefined || typeof value === 'function' || typeof value === 'symbol') return 'null'
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item)).join(',')}]`
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).filter(key => record[key] !== undefined).sort()
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
}

/** Merkle root over hex piece digests; the odd node is duplicated at each level. */
export function merkleRoot(leaves: readonly string[]): string {
  const clean = leaves.map(leaf => leaf.trim().toLowerCase()).filter(leaf => /^[0-9a-f]{64}$/.test(leaf))
  if (!clean.length) return ''
  let level: Buffer[] = clean.map(leaf => Buffer.from(leaf, 'hex'))
  while (level.length > 1) {
    const next: Buffer[] = []
    for (let index = 0; index < level.length; index += 2) {
      const left = level[index] as Buffer
      const right = level[index + 1] ?? left
      next.push(createHash('sha256').update(left).update(right).digest())
    }
    level = next
  }
  return (level[0] as Buffer).toString('hex')
}

/** Base64 or base64url into a 32-byte Ed25519 raw public key; null on wrong length. */
export function decodeRawPublicKey(value: string): Buffer | null {
  const normalized = value.trim().replace(/-/g, '+').replace(/_/g, '/')
  if (!normalized) return null
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')
  const raw = Buffer.from(padded, 'base64')
  return raw.length === 32 ? raw : null
}

/** Base64 or base64url into a 64-byte signature; null when malformed. */
export function decodeSignature(value: string): Buffer | null {
  const normalized = value.trim().replace(/-/g, '+').replace(/_/g, '/')
  if (!normalized || !/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) return null
  const raw = Buffer.from(normalized, 'base64')
  return raw.length === 64 ? raw : null
}

export function publicKeyFromRaw(raw: Buffer) {
  return createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki' })
}

export function verifyEd25519(message: string, signatureBase64: string, publicKeyRaw: Buffer): boolean {
  const signature = decodeSignature(signatureBase64)
  if (!signature) return false
  try {
    return verifySignature(null, Buffer.from(message, 'utf8'), publicKeyFromRaw(publicKeyRaw), signature)
  } catch (error) {
    // Malformed key or signature is a verification failure, never a pass.
    void error
    return false
  }
}
