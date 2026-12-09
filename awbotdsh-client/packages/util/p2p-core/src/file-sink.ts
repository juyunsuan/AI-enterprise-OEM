import { existsSync } from 'node:fs'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { sha256File, sha256Hex } from './crypto.ts'
import { lastSetBit } from './manifest.ts'
import type { PieceManifest, PieceSink } from './types.ts'

/**
 * Writes verified pieces into `<target>.part`, keeping the resume prefix marked
 * by the bitmap, then atomically renames the complete file into place.
 */
export class FilePieceSink implements PieceSink {
  private readonly tempPath: string
  private pieceSize = 0

  constructor(private readonly targetPath: string, private readonly expectedSha256 = '') {
    this.tempPath = `${targetPath}.part`
  }

  async prepare(manifest: PieceManifest, bitmap: Uint8Array): Promise<void> {
    this.pieceSize = manifest.pieceSize
    await mkdir(dirname(this.targetPath), { recursive: true, mode: 0o700 })
    const handle = await open(this.tempPath, existsSync(this.tempPath) ? 'r+' : 'w+')
    try {
      const last = lastSetBit(bitmap, manifest.pieces.length)
      const keep = last < 0 ? 0 : Math.min(manifest.size, (last + 1) * manifest.pieceSize)
      await handle.truncate(keep)
    } finally {
      await handle.close()
    }
  }

  async write(index: number, body: Uint8Array): Promise<void> {
    const handle = await open(this.tempPath, 'r+')
    try {
      await handle.write(body, 0, body.length, index * this.pieceSize)
    } finally {
      await handle.close()
    }
  }

  async commit(): Promise<{ path: string; sha256: string }> {
    const actual = await sha256File(this.tempPath)
    if (this.expectedSha256 && actual !== this.expectedSha256.toLowerCase()) {
      throw new Error(`final sha256 mismatch: ${actual.slice(0, 12)}...`)
    }
    await rename(this.tempPath, this.targetPath)
    return { path: this.targetPath, sha256: actual }
  }

  async abort(): Promise<void> {
    await rm(this.tempPath, { force: true })
  }
}

/** In-memory sink for tests and small transfers; useful before a file path exists. */
export class MemoryPieceSink implements PieceSink {
  private pieceSize = 0
  bytes = new Uint8Array(0)

  constructor(private readonly initial?: Uint8Array) {}

  // oxlint-disable-next-line typescript/require-await -- PieceSink 是 Promise 接口，async 保证分配越界等同步异常仍以 rejection 传播
  async prepare(manifest: PieceManifest): Promise<void> {
    this.pieceSize = manifest.pieceSize
    const next = new Uint8Array(manifest.size)
    if (this.initial) next.set(this.initial.subarray(0, Math.min(this.initial.length, next.length)))
    this.bytes = next
  }

  // oxlint-disable-next-line typescript/require-await -- PieceSink 是 Promise 接口，async 保证 offset 越界的同步异常仍以 rejection 传播
  async write(index: number, body: Uint8Array): Promise<void> {
    this.bytes.set(body, index * this.pieceSize)
  }

  // oxlint-disable-next-line typescript/require-await -- 与 FilePieceSink 共用同一异步接口，统一以 Promise 结算
  async commit(): Promise<{ path: string; sha256: string }> {
    return { path: '', sha256: sha256Hex(this.bytes) }
  }

  // oxlint-disable-next-line typescript/require-await -- 与 FilePieceSink 共用同一异步接口，调用方一律 await 后 .catch
  async abort(): Promise<void> {
    this.bytes = new Uint8Array(0)
  }
}
