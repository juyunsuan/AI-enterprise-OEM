import { bitmapOf, countSetBits, missingPieces, setBit, validateManifest, verifyPiece } from './manifest.ts'
import type { PieceManifest, PieceSink, PieceSource, SchedulerOptions, TransferResult } from './types.ts'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Fetches a manifest piece-by-piece from any number of sources. Correctness is
 * decided only by the manifest hash; a source that lies is marked bad and the
 * scheduler moves on. Verified pieces stay in the sink so a retry can resume.
 */
export class PieceScheduler {
  async run(options: SchedulerOptions): Promise<TransferResult> {
    const errors = validateManifest(options.manifest)
    if (errors.length) throw new Error(`invalid manifest: ${errors.join('; ')}`)
    const { manifest, sources, sink } = options
    const total = manifest.pieces.length
    const bitmap = options.initialBitmap && options.initialBitmap.length * 8 >= total
      ? new Uint8Array(options.initialBitmap)
      : bitmapOf(total)
    const completed = { value: countSetBits(bitmap, total) }
    const receivedBytes = { value: 0 }
    const failures = new Map<string, number>()
    const threshold = Math.max(1, options.badSourceThreshold ?? 3)
    const missing = missingPieces(bitmap, total)
    const failedPieces: number[] = []

    await sink.prepare(manifest, bitmap)
    if (total === 0) {
      try {
        await sink.commit()
        return { ok: true, completed: 0, total: 0, failedPieces, bitmap, receivedBytes: 0, aborted: false, error: '' }
      } catch (error) {
        await sink.abort().catch(() => undefined)
        return { ok: false, completed: 0, total: 0, failedPieces, bitmap, receivedBytes: 0, aborted: false, error: messageOf(error) }
      }
    }

    const concurrency = Math.max(1, Math.min(options.concurrency ?? 4, missing.length))
    let cursor = 0
    const worker = async (): Promise<void> => {
      while (true) {
        if (options.signal?.aborted === true) return
        const index = missing[cursor]
        cursor += 1
        if (index === undefined) return
        const outcome = await this.fetchOne(manifest, index, sources, sink, failures, threshold, options)
        if (outcome === null) {
          failedPieces.push(index)
          continue
        }
        setBit(bitmap, index)
        completed.value += 1
        receivedBytes.value += outcome
        options.onProgress?.({
          completedPieces: completed.value,
          totalPieces: total,
          receivedBytes: receivedBytes.value,
          activeSource: '',
        })
      }
    }
    await Promise.all(Array.from({ length: concurrency }, worker))

    failedPieces.sort((left, right) => left - right)
    if (options.signal?.aborted === true || failedPieces.length > 0) {
      return {
        ok: false,
        completed: completed.value,
        total,
        failedPieces,
        bitmap,
        receivedBytes: receivedBytes.value,
        aborted: options.signal?.aborted === true,
        error: '',
      }
    }
    try {
      await sink.commit()
      return {
        ok: true,
        completed: completed.value,
        total,
        failedPieces,
        bitmap,
        receivedBytes: receivedBytes.value,
        aborted: false,
        error: '',
      }
    } catch (error) {
      await sink.abort().catch(() => undefined)
      return {
        ok: false,
        completed: completed.value,
        total,
        failedPieces,
        bitmap,
        receivedBytes: receivedBytes.value,
        aborted: false,
        error: messageOf(error),
      }
    }
  }

  private async fetchOne(
    manifest: PieceManifest,
    index: number,
    sources: readonly PieceSource[],
    sink: PieceSink,
    failures: Map<string, number>,
    threshold: number,
    options: SchedulerOptions,
  ): Promise<number | null> {
    for (const source of sources) {
      if ((failures.get(source.label) ?? 0) >= threshold) continue
      try {
        const payload = await source.fetch(index)
        if (options.signal?.aborted === true) return null
        if (!verifyPiece(manifest, index, payload.body)) {
          const error = new Error(`piece ${index} hash mismatch from ${source.label}`)
          failures.set(source.label, (failures.get(source.label) ?? 0) + 1)
          options.onSourceFailure?.(source.label, error)
          continue
        }
        await sink.write(index, payload.body)
        return payload.body.length
      } catch (error) {
        failures.set(source.label, (failures.get(source.label) ?? 0) + 1)
        options.onSourceFailure?.(source.label, error)
      }
    }
    return null
  }
}
