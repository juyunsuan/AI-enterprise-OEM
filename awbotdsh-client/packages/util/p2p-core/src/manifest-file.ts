import { createReadStream } from 'node:fs'
import { merkleRoot, sha256Hex } from './crypto.ts'
import { DEFAULT_PIECE_SIZE } from './manifest.ts'
import type { PieceManifest } from './types.ts'

export interface FileManifestOptions {
  version?: string
  pieceSize?: number
}

/**
 * Streams a file into a piece manifest so multi-gigabyte assets never load
 * fully into memory. The final short piece is hashed as-is.
 */
export async function buildFileManifest(path: string, options: FileManifestOptions = {}): Promise<PieceManifest> {
  const pieceSize = options.pieceSize ?? DEFAULT_PIECE_SIZE
  if (!Number.isSafeInteger(pieceSize) || pieceSize <= 0) throw new Error('pieceSize must be a positive safe integer')
  const pieces: string[] = []
  let size = 0
  let pending: Buffer = Buffer.alloc(0)
  for await (const chunk of createReadStream(path)) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    size += buffer.length
    pending = pending.length ? Buffer.concat([pending, buffer]) : buffer
    while (pending.length >= pieceSize) {
      pieces.push(sha256Hex(pending.subarray(0, pieceSize)))
      pending = pending.subarray(pieceSize)
    }
  }
  if (pending.length) pieces.push(sha256Hex(pending))
  return {
    version: options.version ?? '1',
    size,
    pieceSize,
    pieces,
    root: merkleRoot(pieces),
  }
}
