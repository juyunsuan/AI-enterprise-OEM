import { merkleRoot, sha256Hex } from './crypto.ts'
import type { PieceManifest } from './types.ts'

export const DEFAULT_PIECE_SIZE = 1024 * 1024

export interface BuildManifestOptions {
  version?: string
  pieceSize?: number
}

function expectedPieceCount(size: number, pieceSize: number): number {
  return size === 0 ? 0 : Math.ceil(size / pieceSize)
}

/** Expected byte length of one piece; the final piece may be shorter. */
export function pieceLength(manifest: PieceManifest, index: number): number {
  if (index < 0 || index >= manifest.pieces.length) return -1
  const start = index * manifest.pieceSize
  return Math.min(manifest.pieceSize, manifest.size - start)
}

/** Build an immutable manifest over the complete file bytes. */
export function buildPieceManifest(data: Uint8Array, options: BuildManifestOptions = {}): PieceManifest {
  const pieceSize = options.pieceSize ?? DEFAULT_PIECE_SIZE
  if (!Number.isSafeInteger(pieceSize) || pieceSize <= 0) throw new Error('pieceSize must be a positive safe integer')
  const pieces: string[] = []
  for (let offset = 0; offset < data.length; offset += pieceSize) {
    pieces.push(sha256Hex(data.subarray(offset, Math.min(offset + pieceSize, data.length))))
  }
  return {
    version: options.version ?? '1',
    size: data.length,
    pieceSize,
    pieces,
    root: merkleRoot(pieces),
  }
}

/** Structural and hash validation; returns every problem instead of the first. */
export function validateManifest(manifest: PieceManifest): string[] {
  const errors: string[] = []
  if (typeof manifest.version !== 'string' || !manifest.version) errors.push('version is required')
  if (!Number.isSafeInteger(manifest.size) || manifest.size < 0) errors.push('size must be a non-negative safe integer')
  if (!Number.isSafeInteger(manifest.pieceSize) || manifest.pieceSize <= 0) errors.push('pieceSize must be a positive safe integer')
  if (!Array.isArray(manifest.pieces)) {
    errors.push('pieces must be an array')
    return errors
  }
  if (Number.isSafeInteger(manifest.size) && Number.isSafeInteger(manifest.pieceSize) && manifest.pieceSize > 0) {
    const expected = expectedPieceCount(manifest.size, manifest.pieceSize)
    if (manifest.pieces.length !== expected) errors.push(`pieces length ${manifest.pieces.length} != expected ${expected}`)
  }
  for (const [index, piece] of manifest.pieces.entries()) {
    if (typeof piece !== 'string' || !/^[0-9a-f]{64}$/i.test(piece)) errors.push(`piece ${index} is not a hex sha256`)
  }
  if (manifest.root) {
    const actual = merkleRoot(manifest.pieces)
    if (actual !== manifest.root.toLowerCase()) errors.push('merkle root does not match pieces')
  }
  return errors
}

/** True when one downloaded body matches the manifest hash and expected length. */
export function verifyPiece(manifest: PieceManifest, index: number, body: Uint8Array): boolean {
  const expected = manifest.pieces[index]
  if (!expected) return false
  if (body.length !== pieceLength(manifest, index)) return false
  return sha256Hex(body) === expected.toLowerCase()
}

export function bitmapOf(pieceCount: number): Uint8Array {
  return new Uint8Array(Math.ceil(pieceCount / 8))
}

export function hasBit(bitmap: Uint8Array, index: number): boolean {
  return ((bitmap[index >> 3] ?? 0) & (1 << (index & 7))) !== 0
}

export function setBit(bitmap: Uint8Array, index: number): void {
  bitmap[index >> 3] = (bitmap[index >> 3] ?? 0) | (1 << (index & 7))
}

export function countSetBits(bitmap: Uint8Array, pieceCount: number): number {
  let count = 0
  for (let index = 0; index < pieceCount; index += 1) if (hasBit(bitmap, index)) count += 1
  return count
}

/** Highest verified piece index, or -1 when nothing was verified. */
export function lastSetBit(bitmap: Uint8Array, pieceCount: number): number {
  for (let index = pieceCount - 1; index >= 0; index -= 1) if (hasBit(bitmap, index)) return index
  return -1
}

export function missingPieces(bitmap: Uint8Array, pieceCount: number): number[] {
  const missing: number[] = []
  for (let index = 0; index < pieceCount; index += 1) if (!hasBit(bitmap, index)) missing.push(index)
  return missing
}
