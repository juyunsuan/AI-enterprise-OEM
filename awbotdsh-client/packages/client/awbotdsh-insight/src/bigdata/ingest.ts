import { randomUUID } from 'node:crypto'
import { BIGDATA_DEFAULTS, PROVENANCE_SOURCE_TYPES } from './constants.ts'
import { P2PError } from './errors.ts'
import type { LicenseGate } from './license.ts'
import type { BigdataState } from './state-db.ts'
import type { IngestEvent, IngestOp, IngestProvenance, InboxRow, ProvenanceSourceType } from './types.ts'
import type { ProtocolClient } from './p2p/protocol-client.ts'

export interface IngestInput {
  dataset: string
  op?: IngestOp
  natural_key?: string
  payload: Record<string, unknown>
  provenance: {
    source_type?: string
    collection_method?: string
    source_urls?: unknown
    legal_confirm?: unknown
    declared_at?: unknown
  }
}

export interface IngestDeps {
  state: BigdataState
  client: ProtocolClient
  license: LicenseGate
  /** 回流开关默认关；关闭时面板/工具仍可入队，但不上报。 */
  contributeBack: () => boolean
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function toInboxRow(row: Record<string, unknown>): InboxRow {
  return {
    id: Number(row.id ?? 0),
    event_id: String(row.event_id ?? ''),
    dataset: String(row.dataset ?? ''),
    op: String(row.op ?? 'upsert') === 'insert' ? 'insert' : 'upsert',
    natural_key: String(row.natural_key ?? ''),
    payload_json: String(row.payload_json ?? '{}'),
    provenance_json: String(row.provenance_json ?? '{}'),
    status: String(row.status ?? 'queued') as InboxRow['status'],
    error: String(row.error ?? ''),
    created_at: String(row.created_at ?? ''),
    sent_at: String(row.sent_at ?? ''),
  }
}

/**
 * Ingest 客户端：来源声明先校验、再离线入 inbox，批量上报只走本机 → Origin。
 * 默认不自动上报（面板开关默认关）；声明不全直接拒绝入队，避免把不合规数据送出去。
 */
export class IngestQueue {
  constructor(private readonly deps: IngestDeps) {}

  validate(input: IngestInput): IngestEvent {
    const dataset = typeof input.dataset === 'string' ? input.dataset.trim().slice(0, 100) : ''
    if (!dataset) throw new P2PError('P2P_DECLARATION_MISSING', '缺少 dataset')
    if (!input.payload || typeof input.payload !== 'object' || Array.isArray(input.payload)) {
      throw new P2PError('P2P_DECLARATION_MISSING', 'payload 必须是对象')
    }
    const sourceType = typeof input.provenance.source_type === 'string' ? input.provenance.source_type : ''
    if (!PROVENANCE_SOURCE_TYPES.includes(sourceType as ProvenanceSourceType)) {
      throw new P2PError('P2P_DECLARATION_MISSING', `source_type 必须是 ${PROVENANCE_SOURCE_TYPES.join('/')}`)
    }
    const method = typeof input.provenance.collection_method === 'string' ? input.provenance.collection_method.trim() : ''
    if (!method) throw new P2PError('P2P_DECLARATION_MISSING', '请填写一句话采集说明 collection_method')
    if (input.provenance.legal_confirm !== true) throw new P2PError('P2P_DECLARATION_MISSING', '必须勾选合规确认 legal_confirm')
    const urls = Array.isArray(input.provenance.source_urls) ? input.provenance.source_urls.filter((item): item is string => typeof item === 'string') : []
    for (const url of urls) {
      if (!isHttpUrl(url)) throw new P2PError('P2P_DECLARATION_MISSING', `来源链接必须是 http/https：${url.slice(0, 80)}`)
    }
    const declaredAt = Number(input.provenance.declared_at)
    const provenance: IngestProvenance = {
      source_type: sourceType as ProvenanceSourceType,
      collection_method: method.slice(0, 200),
      source_urls: urls.slice(0, 10).map(url => url.slice(0, 500)),
      legal_confirm: true,
      declared_at: Number.isFinite(declaredAt) && declaredAt > 0 ? Math.floor(declaredAt) : Math.floor(Date.now() / 1000),
    }
    const op: IngestOp = input.op === 'insert' ? 'insert' : 'upsert'
    return {
      event_id: randomUUID(),
      dataset,
      op,
      natural_key: typeof input.natural_key === 'string' ? input.natural_key.slice(0, 200) : '',
      payload: input.payload,
      ts: Math.floor(Date.now() / 1000),
      provenance,
    }
  }

  /** 离线可写：先入本机队列，是否上报由回流开关与联机权限决定。 */
  enqueue(input: IngestInput): InboxRow {
    const event = this.validate(input)
    const now = new Date().toISOString()
    this.deps.state.run(
      `INSERT INTO inbox (event_id, dataset, op, natural_key, payload_json, provenance_json, status, error, created_at, sent_at)
       VALUES (?, ?, ?, ?, ?, ?, 'queued', '', ?, '')`,
      event.event_id, event.dataset, event.op, event.natural_key, JSON.stringify(event.payload), JSON.stringify(event.provenance), now,
    )
    const id = Number(this.deps.state.get<{ id: number }>('SELECT id FROM inbox WHERE event_id = ?', event.event_id)?.id ?? 0)
    return this.get(id)
  }

  get(id: number): InboxRow {
    const row = this.deps.state.get<Record<string, unknown>>('SELECT * FROM inbox WHERE id = ?', id)
    if (!row) throw new Error(`收件箱记录 #${id} 不存在`)
    return toInboxRow(row)
  }

  list(status = '', limit = 50): InboxRow[] {
    const rows = this.deps.state.all<Record<string, unknown>>(
      `SELECT * FROM inbox WHERE (? = '' OR status = ?) ORDER BY id DESC LIMIT ?`,
      status, status, Math.min(500, Math.max(1, limit)),
    )
    return rows.map(toInboxRow)
  }

  stats(): { queued: number, sent: number, failed: number, total: number } {
    const row = this.deps.state.get<{ queued: number, sent: number, failed: number, total: number }>(
      `SELECT
         SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) AS queued,
         SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent,
         SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
         COUNT(*) AS total FROM inbox`,
    )
    return {
      queued: Number(row?.queued ?? 0),
      sent: Number(row?.sent ?? 0),
      failed: Number(row?.failed ?? 0),
      total: Number(row?.total ?? 0),
    }
  }

  /** 批量上报（≤200 条/批）。未开回流或联机义务未满足时不发送，也不丢数据。 */
  async flush(): Promise<{ sent: number, failed: number, skipped: boolean }> {
    if (!this.deps.contributeBack()) return { sent: 0, failed: 0, skipped: true }
    const state = this.deps.license.evaluate()
    if (!state.network_allowed || !state.token_scopes.includes('ingest')) return { sent: 0, failed: 0, skipped: true }
    const batch = this.list('queued', BIGDATA_DEFAULTS.ingestBatchSize)
    if (!batch.length) return { sent: 0, failed: 0, skipped: false }
    const events: IngestEvent[] = batch.map(row => {
      const payload = JSON.parse(row.payload_json) as Record<string, unknown>
      const provenance = JSON.parse(row.provenance_json) as IngestProvenance
      return {
        event_id: row.event_id,
        dataset: row.dataset,
        op: row.op,
        natural_key: row.natural_key,
        payload,
        ts: Math.floor(Date.parse(row.created_at) / 1000) || Math.floor(Date.now() / 1000),
        provenance,
      }
    })
    try {
      await this.deps.client.ingest(events)
      const sentAt = new Date().toISOString()
      this.deps.state.tx(() => {
        for (const row of batch) this.deps.state.run('UPDATE inbox SET status = ?, error = ?, sent_at = ? WHERE id = ?', 'sent', '', sentAt, row.id)
      })
      return { sent: batch.length, failed: 0, skipped: false }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const terminal = error instanceof P2PError && error.code === 'P2P_DECLARATION_MISSING'
      this.deps.state.tx(() => {
        for (const row of batch) {
          this.deps.state.run('UPDATE inbox SET status = ?, error = ? WHERE id = ?', terminal ? 'failed' : 'queued', message.slice(0, 300), row.id)
        }
      })
      return { sent: 0, failed: terminal ? batch.length : 0, skipped: false }
    }
  }
}
