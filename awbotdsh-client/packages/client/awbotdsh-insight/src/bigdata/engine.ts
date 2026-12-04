import type { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { QUERY_LIMITS } from './constants.ts'
import { P2PError } from './errors.ts'
import type { BigdataState } from './state-db.ts'
import type { ShardStore } from './shard-store.ts'
import type { RegistryCache } from './registry.ts'
import type { LocalShard, QueryRequest, QueryResult, QueryRow } from './types.ts'
import { deltasDir } from './settings.ts'

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

interface ShardColumns {
  data: string[]
  delta: string[]
  hasFts: boolean
}

/** 分片内部契约：`data` 明细表 + 可选 `fts` 全文表；Delta 文件用 `delta` 表 + op 列。 */
function columnsOf(db: DatabaseSync, table: string): string[] {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>
  return rows.map(row => String(row.name ?? '')).filter(name => IDENTIFIER.test(name))
}

function hasTable(db: DatabaseSync, name: string): boolean {
  const row = db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name = ?").get(name)
  return !!row
}

function toJsonValue(value: unknown): unknown {
  if (typeof value === 'bigint') return Number(value)
  if (value instanceof Uint8Array) return undefined
  return value
}

function jsonRow(row: Record<string, unknown>): QueryRow {
  const out: QueryRow = { id: String(row.id ?? '') }
  for (const [key, value] of Object.entries(row)) {
    if (key === 'id') continue
    const converted = toJsonValue(value)
    if (converted !== undefined) out[key] = converted
  }
  return out
}

/**
 * 本地查询引擎：逐分片只读打开、参数化过滤，再在内存里做 Delta 覆盖与 tombstone 过滤。
 * 不 ATTACH 多库是为了让每个分片保持独立只读句柄，避免跨库 SQL 注入面与锁竞争。
 */
export class QueryEngine {
  constructor(
    private readonly state: BigdataState,
    private readonly store: ShardStore,
    private readonly registry: RegistryCache,
  ) {}

  async query(request: QueryRequest, options: { maxScan?: number, shardFilter?: (shard: LocalShard) => boolean } = {}): Promise<QueryResult> {
    const dataset = this.registry.dataset(request.dataset)
    if (!dataset || dataset.p2p_status === 'removed') throw new P2PError('P2P_DECLARATION_MISSING', `数据集不存在或已下线：${request.dataset}`)
    const limit = Math.min(QUERY_LIMITS.max, Math.max(QUERY_LIMITS.min, Math.floor(request.limit || QUERY_LIMITS.default)))
    const maxScan = Math.min(QUERY_LIMITS.maxScannedRows, Math.max(limit, options.maxScan ?? QUERY_LIMITS.maxScannedRows))

    const filters: Array<{ key: string, value: string | number }> = []
    let freeText = ''
    for (const [key, value] of Object.entries(request.filters)) {
      // q 是保留的自由词过滤键，不参与字段白名单校验；其它键必须来自 Registry
      if (key === 'q') {
        if (typeof value === 'string') freeText = value.trim().slice(0, 120)
        continue
      }
      const coerced = this.registry.coerceFilter(dataset, key, value)
      if (coerced === null) throw new P2PError('P2P_DECLARATION_MISSING', `筛选字段不在数据集白名单内或取值非法：${key}`)
      filters.push({ key, value: coerced })
    }

    const all = this.store.list(dataset.dataset, ['active'])
    const matching = all
      .filter(shard => !options.shardFilter || options.shardFilter(shard))
      .filter(shard => this.dimensionMatches(shard, dataset.shard_dimensions, filters))
    if (!matching.length) throw new P2PError('P2P_SHARD_NOT_HELD', `本机未持有 ${dataset.dataset} 的可用分片`)

    const wantedColumns = ['id', ...dataset.columns.map(column => column.key).filter(key => IDENTIFIER.test(key)), 'prov_type', 'prov_ts']
    const base = new Map<string, QueryRow>()
    const order: string[] = []
    let scanned = 0
    let capped = false

    for (const shard of matching) {
      if (base.size >= maxScan) {
        capped = true
        break
      }
      let db
      let columns
      try {
        db = await this.store.openReadonly(shard)
        columns = this.columnsFor(db, shard.path)
      } catch (error) {
        // 损坏/被占用的分片不应拖垮整次查询；同步循环会重新复核并降级该片
        void error
        continue
      }
      if (!columns.data.length) continue
      const projected = wantedColumns.filter(column => columns.data.includes(column))
      const { sql, params } = this.buildSelect('data', projected, filters, freeText, columns.hasFts, Math.min(limit * 2, maxScan - base.size))
      let rows: Record<string, unknown>[]
      try {
        rows = db.prepare(sql).all(...params) as Record<string, unknown>[]
      } catch (error) {
        // 单分片 schema 漂移不应拖垮整次查询：跳过并继续其余分片
        void error
        continue
      }
      for (const row of rows) {
        const json = jsonRow(row)
        if (!base.has(json.id)) order.push(json.id)
        base.set(json.id, json)
        scanned += 1
        if (scanned >= maxScan) {
          capped = true
          break
        }
      }
      this.store.touchQueried(shard.shard_id)
    }

    this.applyDeltas(dataset.dataset, base, order, request.filters, maxScan)

    const data = order.slice(0, limit).map(id => base.get(id)).filter((row): row is QueryRow => !!row)
    const total = base.size
    return {
      status: 'ok',
      data,
      total,
      total_capped: capped || total > maxScan,
      served_by: 'local',
      data_version: { delta_seq: this.deltaSeq(dataset.dataset) },
      dataset: dataset.dataset,
    }
  }

  private dimensionMatches(shard: LocalShard, dimensions: string[], filters: Array<{ key: string, value: string | number }>): boolean {
    if (!dimensions.includes(shard.dim_key)) return true
    const filter = filters.find(item => item.key === shard.dim_key)
    if (!filter) return true
    return !shard.dim_value || String(filter.value) === shard.dim_value
  }

  private columnsFor(db: DatabaseSync, path: string): ShardColumns {
    return {
      data: existsSync(path) && hasTable(db, 'data') ? columnsOf(db, 'data') : [],
      delta: hasTable(db, 'delta') ? columnsOf(db, 'delta') : [],
      hasFts: hasTable(db, 'fts'),
    }
  }

  /** 只接受 Registry 白名单列名进 SQL；值一律参数绑定。 */
  private buildSelect(table: string, columns: string[], filters: Array<{ key: string, value: string | number }>, freeText: string, hasFts: boolean, limit: number): { sql: string, params: Array<string | number> } {
    const where: string[] = []
    const params: Array<string | number> = []
    for (const filter of filters) {
      if (!columns.includes(filter.key)) continue
      if (typeof filter.value === 'number') {
        where.push(`${filter.key} = ?`)
        params.push(filter.value)
      } else {
        where.push(`${filter.key} LIKE ?`)
        params.push(`%${filter.value}%`)
      }
    }
    if (freeText) {
      // CJK 在 unicode61 下整段成词，前缀 MATCH 覆盖不到子串；与文本列 LIKE 取并集保证召回
      const conditions: string[] = []
      if (hasFts) {
        conditions.push('id IN (SELECT rowid FROM fts WHERE fts MATCH ?)')
        params.push(freeTextMatch(freeText))
      }
      for (const column of columns) {
        if (column === 'id' || column === 'prov_type' || column === 'prov_ts') continue
        conditions.push(`${column} LIKE ?`)
        params.push(`%${freeText}%`)
      }
      if (conditions.length) where.push(`(${conditions.join(' OR ')})`)
    }
    const list = columns.join(', ')
    const sql = `SELECT ${list} FROM ${table}${where.length ? ` WHERE ${where.join(' AND ')}` : ''} LIMIT ?`
    params.push(limit)
    return { sql, params }
  }

  /** Delta 覆盖：同 id upsert 覆盖 Base，tombstone 删除；只消费已落地的 delta 文件。 */
  private applyDeltas(dataset: string, base: Map<string, QueryRow>, order: string[], filters: Record<string, unknown>, maxScan: number): void {
    const rows = this.state.all<{ seq: number, path: string }>(
      'SELECT seq, path FROM deltas_seen WHERE dataset = ? AND status = ? AND path != ? ORDER BY seq ASC',
      dataset, 'held', '',
    )
    for (const row of rows) {
      const path = row.path || join(deltasDir(), dataset, `d${row.seq}.sqlite`)
      if (!existsSync(path)) continue
      // Delta 为不可变小文件，逐次打开即可，避免占用分片句柄额度
      let db: DatabaseSync | null = null
      try {
        db = this.store.openFile(path)
        if (!hasTable(db, 'delta')) continue
        const columns = columnsOf(db, 'delta')
        const projected = ['id', ...columns.filter(column => column !== 'op' && column !== 'id')]
        const { sql, params } = this.buildSelect('delta', projected, this.deltaFilters(columns, filters), '', false, maxScan)
        const deltaRows = db.prepare(sql).all(...params) as Record<string, unknown>[]
        const opColumn = columns.includes('op')
        const opRows = opColumn ? db.prepare('SELECT id, op FROM delta').all() as Array<{ id: string, op: string }> : []
        const tombstones = new Set(opRows.filter(item => item.op === 'tombstone' || item.op === 'delete').map(item => String(item.id)))
        for (const deltaRow of deltaRows) {
          const json = jsonRow(deltaRow)
          if (tombstones.has(json.id)) {
            base.delete(json.id)
            continue
          }
          if (!base.has(json.id)) order.push(json.id)
          base.set(json.id, { ...base.get(json.id), ...json })
        }
      } catch (error) {
        // Delta 损坏交由同步循环重新下载，不阻断已就绪的 Base 结果
        void error
        continue
      } finally {
        db?.close()
      }
    }
  }

  private deltaFilters(columns: string[], filters: Record<string, unknown>): Array<{ key: string, value: string | number }> {
    return Object.entries(filters)
      .filter(([key, value]) => key !== 'q' && columns.includes(key) && (typeof value === 'string' || typeof value === 'number'))
      .map(([key, value]) => ({ key, value: value as string | number }))
  }

  deltaSeq(dataset: string): number {
    return Number(this.state.get<{ delta_seq: number }>('SELECT delta_seq FROM dataset_watermark WHERE dataset = ?', dataset)?.delta_seq ?? 0)
  }

}

/** FTS5 查询串：清除语法字符后作为短语查询，兼容 unicode61 与 trigram 分词。 */
export function freeTextMatch(query: string): string {
  const tokens = query.replace(/["'()*:^-]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 8)
  return `"${tokens.map(token => token.slice(0, 40)).join(' ')}"`
}
