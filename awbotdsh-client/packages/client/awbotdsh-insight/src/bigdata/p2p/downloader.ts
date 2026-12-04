import { existsSync } from 'node:fs'
import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { BIGDATA_DEFAULTS, deltaPath } from '../constants.ts'
import type { BigdataSettings } from '../settings.ts'
import { deltasDir } from '../settings.ts'
import type { BigdataState } from '../state-db.ts'
import type { ShardStore } from '../shard-store.ts'
import type { DownloadTask, ManifestDelta, ManifestShard } from '../types.ts'
import { sha256File, sha256Hex } from './crypto.ts'
import type { ProtocolClient } from './protocol-client.ts'

export interface DownloaderDeps {
  state: BigdataState
  store: ShardStore
  client: ProtocolClient
  settings: () => BigdataSettings
  token: () => string
  /** 从当前已验签清单解析分片定义；解析不到视为清单已换版，放弃本次下载。 */
  resolveShard: (shardId: string) => ManifestShard | null
  /** 统计回调：接收字节数。 */
  onReceived?: (bytes: number) => void
}

interface PieceSource {
  label: string
  fetch: (index: number) => Promise<{ body: Buffer, sha256: string }>
}

export interface DownloadSummary {
  downloaded: string[]
  failed: string[]
  skipped: string[]
}

function now(): string {
  return new Date().toISOString()
}

function bitmapOf(count: number): Uint8Array {
  return new Uint8Array(Math.ceil(count / 8))
}

function hasBit(bitmap: Uint8Array, index: number): boolean {
  return (bitmap[index >> 3]! & (1 << (index & 7))) !== 0
}

function setBit(bitmap: Uint8Array, index: number): void {
  bitmap[index >> 3] = (bitmap[index >> 3] ?? 0) | (1 << (index & 7))
}

function toTask(row: Record<string, unknown>): DownloadTask {
  const bitmap = row.piece_bitmap instanceof Uint8Array ? row.piece_bitmap : new Uint8Array(0)
  let sources: string[] = []
  try {
    const parsed: unknown = JSON.parse(String(row.sources ?? '[]'))
    sources = Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch (error) {
    // 队列里的 sources 只是提示信息，损坏时按空列表继续
    void error
    sources = []
  }
  return {
    shard_id: String(row.shard_id ?? ''),
    dataset: String(row.dataset ?? ''),
    revision: Number(row.revision ?? 0),
    bytes: Number(row.bytes ?? 0),
    piece_bitmap: bitmap,
    piece_count: Number(row.piece_count ?? 0),
    sources,
    priority: Number(row.priority ?? 100),
    state: String(row.state ?? 'queued') as DownloadTask['state'],
    attempts: Number(row.attempts ?? 0),
    last_error: String(row.last_error ?? ''),
    updated_at: String(row.updated_at ?? ''),
  }
}

/**
 * 分片下载器：piece 级多源竞速，逐片 sha256 与整片 sha256 双重校验，断点续传。
 * 正确性只认已验签清单里的哈希，任何一源给错片都算该源失败并换源。
 */
export class Downloader {
  constructor(private readonly deps: DownloaderDeps) {}

  /** 入队；本地已有同版本 active 片则跳过，revision 更高才覆盖。 */
  enqueue(shard: ManifestShard, priority = 100): boolean {
    const local = this.deps.store.get(shard.shard_id)
    if (local && local.status === 'active' && local.revision >= shard.revision) return false
    const pieceCount = shard.pieces.length
    this.deps.state.run(
      `INSERT INTO download_queue (shard_id, dataset, revision, bytes, piece_bitmap, piece_count, next_piece, sources, priority, state, attempts, last_error, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, '[]', ?, 'queued', 0, '', ?)
       ON CONFLICT(shard_id) DO UPDATE SET revision = excluded.revision, bytes = excluded.bytes, piece_count = excluded.piece_count,
         priority = MIN(download_queue.priority, excluded.priority), state = 'queued', updated_at = excluded.updated_at`,
      shard.shard_id, shard.dataset, shard.revision, shard.bytes, bitmapOf(pieceCount), pieceCount, priority, now(),
    )
    return true
  }

  async runOnce(limit = 3): Promise<DownloadSummary> {
    const summary: DownloadSummary = { downloaded: [], failed: [], skipped: [] }
    const tasks = this.deps.state.all<Record<string, unknown>>(
      'SELECT * FROM download_queue WHERE state IN (?, ?) ORDER BY priority ASC, updated_at ASC LIMIT ?',
      'queued', 'running', limit,
    ).map(toTask)
    for (const task of tasks) {
      const outcome = await this.downloadOne(task)
      if (outcome === 'done') summary.downloaded.push(task.shard_id)
      else if (outcome === 'skipped') summary.skipped.push(task.shard_id)
      else summary.failed.push(task.shard_id)
    }
    return summary
  }

  private async downloadOne(task: DownloadTask): Promise<'done' | 'failed' | 'skipped'> {
    const shard = this.deps.resolveShard(task.shard_id)
    if (!shard) {
      this.fail(task, '清单中已无该分片（可能已换版）', true)
      return 'skipped'
    }
    if (!shard.pieces.length) {
      this.fail(task, '清单缺少 piece 哈希，拒绝下载', true)
      return 'failed'
    }
    const path = this.deps.store.pathOf(shard)
    const temp = `${path}.part`
    await this.deps.store.ensureParent(path)
    this.deps.state.run('UPDATE download_queue SET state = ?, updated_at = ? WHERE shard_id = ?', 'running', now(), task.shard_id)

    const bitmap = task.piece_bitmap.length * 8 >= shard.pieces.length ? task.piece_bitmap : bitmapOf(shard.pieces.length)
    const sources = this.sourcesFor(shard)
    const missing: number[] = []
    for (let index = 0; index < shard.pieces.length; index += 1) if (!hasBit(bitmap, index)) missing.push(index)

    // 续传：先把已落盘的部分写进临时文件（来自 Process 重启前已校验的片）
    await this.ensureTemp(temp, shard.bytes, task.piece_bitmap.length ? bitmap : null, shard.piece_size)

    const failures: number[] = []
    const concurrency = Math.max(1, Math.min(BIGDATA_DEFAULTS.pieceConcurrencyLimit, this.deps.settings().pieceConcurrency))
    let cursor = 0
    const worker = async (): Promise<void> => {
      while (cursor < missing.length) {
        const index = missing[cursor]
        cursor += 1
        if (index === undefined) break
        const ok = await this.fetchPiece(shard, index, sources, temp)
        if (ok) setBit(bitmap, index)
        else failures.push(index)
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, missing.length || 1) }, worker))

    this.deps.state.run('UPDATE download_queue SET piece_bitmap = ?, updated_at = ? WHERE shard_id = ?', bitmap, now(), task.shard_id)
    if (failures.length) {
      this.fail(task, `仍有 ${failures.length} 片未取到：${failures.slice(0, 5).join(',')}`, false)
      return 'failed'
    }

    const actual = await sha256File(temp)
    if (shard.sqlite_sha256 && actual !== shard.sqlite_sha256) {
      await rm(temp, { force: true })
      this.resetBits(task, shard.pieces.length)
      this.fail(task, `整片 sha256 不匹配（${actual.slice(0, 12)}…）`, false)
      return 'failed'
    }
    await rename(temp, path)
    this.commit(shard, path)
    this.deps.state.run('DELETE FROM download_queue WHERE shard_id = ?', task.shard_id)
    return 'done'
  }

  /** 已校验的旧片保留在临时文件里，未校验的尾部截断，避免拼进坏数据。 */
  private async ensureTemp(temp: string, bytes: number, bitmap: Uint8Array | null, pieceSize: number): Promise<void> {
    // Windows 不接受对追加模式句柄做 ftruncate；续传读取需要随机写，用 r+/w+
    const handle = await open(temp, existsSync(temp) ? 'r+' : 'w+')
    try {
      if (!bitmap) {
        await handle.truncate(0)
        return
      }
      let last = -1
      for (let index = 0; index < bitmap.length * 8; index += 1) if (hasBit(bitmap, index)) last = index
      const keep = Math.min(bytes, (last + 1) * pieceSize)
      await handle.truncate(keep)
    } finally {
      await handle.close()
    }
  }

  private async fetchPiece(shard: ManifestShard, index: number, sources: PieceSource[], temp: string): Promise<boolean> {
    const expected = (shard.pieces[index] ?? '').toLowerCase()
    if (!expected) return false
    for (const source of sources) {
      if (this.isBadSource(shard.shard_id, source.label)) continue
      try {
        const piece = await source.fetch(index)
        if (sha256Hex(piece.body) !== expected) {
          this.recordBad(shard.shard_id, source.label)
          continue
        }
        const handle = await open(temp, 'r+')
        try {
          await handle.write(piece.body, 0, piece.body.length, index * shard.piece_size)
        } finally {
          await handle.close()
        }
        this.deps.onReceived?.(piece.body.length)
        return true
      } catch (error) {
        // 单一源失败即换下一源；错误只记在源台账里，不向外抛
        void error
        this.recordBad(shard.shard_id, source.label)
      }
    }
    return false
  }

  private sourcesFor(shard: ManifestShard): PieceSource[] {
    const sources: PieceSource[] = []
    const peers = this.deps.state.all<{ peer_id: string, endpoint: string }>(
      `SELECT p.peer_id, c.endpoint FROM placements p JOIN peers_cache c ON c.peer_id = p.peer_id
       WHERE p.shard_id = ? AND c.endpoint != '' AND c.queryable = 1 AND c.health > 0 ORDER BY c.health DESC LIMIT 4`,
      shard.shard_id,
    )
    for (const peer of peers) {
      sources.push({
        label: `peer:${peer.endpoint}`,
        fetch: async index => {
          const response = await fetch(`${peer.endpoint.replace(/\/+$/, '')}/p2p/piece/${encodeURIComponent(shard.dataset)}/${encodeURIComponent(shard.dim_key)}/${encodeURIComponent(shard.dim_hash)}/r${shard.revision}/${index}`, {
            method: 'GET',
            headers: { authorization: `Bearer ${this.deps.token()}` },
            signal: AbortSignal.timeout(BIGDATA_DEFAULTS.peerQueryTimeoutMs),
          })
          if (!response.ok) throw new Error(`peer piece HTTP ${response.status}`)
          return { body: Buffer.from(await response.arrayBuffer()), sha256: (response.headers.get('x-piece-sha256') ?? '').toLowerCase() }
        },
      })
    }
    sources.push({
      label: 'origin',
      fetch: index => this.deps.client.piece(shard.dataset, shard.dim_key, shard.dim_hash, shard.revision, index),
    })
    for (const peer of peers.slice(0, 1)) {
      sources.push({ label: `relay:${peer.peer_id}`, fetch: index => this.deps.client.relay(peer.peer_id, shard.shard_id, index) })
    }
    return sources
  }

  private commit(shard: ManifestShard, path: string): void {
    this.deps.state.tx(() => {
      this.deps.store.upsert({ shard, status: 'active', declared: false, path })
      // 同维度旧 revision 让位：标 deprecated，由 GC 按宽限期清理
      const older = this.deps.state.all<{ shard_id: string }>(
        'SELECT shard_id FROM shards WHERE dataset = ? AND dim_key = ? AND dim_hash = ? AND shard_id != ? AND status IN (?, ?)',
        shard.dataset, shard.dim_key, shard.dim_hash, shard.shard_id, 'active', 'holding',
      )
      for (const row of older) this.deps.store.setStatus(row.shard_id, 'deprecated')
      this.deps.state.run(
        `INSERT INTO dataset_watermark (dataset, registry_version, manifest_version, delta_seq, last_base_revision, updated_at)
         VALUES (?, 0, 0, 0, ?, ?) ON CONFLICT(dataset) DO UPDATE SET last_base_revision = MAX(dataset_watermark.last_base_revision, excluded.last_base_revision), updated_at = excluded.updated_at`,
        shard.dataset, shard.revision, now(),
      )
    })
  }

  /**
   * Delta 拉取：按数据集+seq 取不可变小文件，校验摘要后登记；
   * 端点尚未在 Origin 侧落地时保留 queued 状态并记录错误，不伪造数据。
   */
  async downloadDelta(dataset: string, delta: ManifestDelta): Promise<boolean> {
    const path = join(deltasDir(), dataset, `d${delta.seq}.sqlite`)
    try {
      const file = await this.deps.client.delta(dataset, delta.seq)
      const actual = sha256Hex(file.body)
      if (delta.sha256 && actual !== delta.sha256) throw new Error(`delta sha256 不匹配：${deltaPath(dataset, delta.seq)}`)
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      await writeFile(path, file.body, { mode: 0o600 })
      this.deps.state.tx(() => {
        this.deps.state.run(
          `INSERT INTO deltas_seen (dataset, seq, delta_id, sha256, row_count, path, status, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'held', ?)
           ON CONFLICT(dataset, seq) DO UPDATE SET delta_id = excluded.delta_id, sha256 = excluded.sha256, row_count = excluded.row_count, path = excluded.path, status = 'held', updated_at = excluded.updated_at`,
          dataset, delta.seq, delta.delta_id, delta.sha256, delta.rows, path, now(),
        )
        this.deps.state.run(
          `INSERT INTO dataset_watermark (dataset, registry_version, manifest_version, delta_seq, last_base_revision, updated_at)
           VALUES (?, 0, 0, ?, 0, ?) ON CONFLICT(dataset) DO UPDATE SET delta_seq = MAX(dataset_watermark.delta_seq, excluded.delta_seq), updated_at = excluded.updated_at`,
          dataset, delta.seq, now(),
        )
      })
      return true
    } catch (error) {
      this.deps.state.run(
        `INSERT INTO delta_failures (dataset, seq, error, updated_at)
         VALUES (?, ?, ?, ?) ON CONFLICT(dataset, seq) DO UPDATE SET error = excluded.error, updated_at = excluded.updated_at`,
        dataset, delta.seq, error instanceof Error ? error.message : String(error), now(),
      )
      return false
    }
  }

  private isBadSource(shardId: string, label: string): boolean {
    const row = this.deps.state.get<{ fails: number }>('SELECT fails FROM bad_sources WHERE shard_id = ? AND source = ?', shardId, label)
    return Number(row?.fails ?? 0) >= BIGDATA_DEFAULTS.pieceRetries
  }

  private recordBad(shardId: string, label: string): void {
    this.deps.state.run(
      `INSERT INTO bad_sources (shard_id, source, fails, updated_at) VALUES (?, ?, 1, ?)
       ON CONFLICT(shard_id, source) DO UPDATE SET fails = bad_sources.fails + 1, updated_at = excluded.updated_at`,
      shardId, label, now(),
    )
    this.deps.state.run('DELETE FROM placements WHERE shard_id = ? AND peer_id = ?', shardId, label.replace(/^peer:/, ''))
  }

  private fail(task: DownloadTask, reason: string, terminal: boolean): void {
    this.deps.state.run(
      'UPDATE download_queue SET state = ?, attempts = attempts + 1, last_error = ?, updated_at = ? WHERE shard_id = ?',
      terminal ? 'failed' : 'queued', reason.slice(0, 300), now(), task.shard_id,
    )
  }

  private resetBits(task: DownloadTask, pieceCount: number): void {
    this.deps.state.run('UPDATE download_queue SET piece_bitmap = ? WHERE shard_id = ?', bitmapOf(pieceCount), task.shard_id)
  }
}
