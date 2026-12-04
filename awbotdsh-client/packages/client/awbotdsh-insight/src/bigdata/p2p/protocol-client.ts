import { BIGDATA_DEFAULTS, ORIGIN_PATHS, PROTOCOL_VERSION, deltaPath, piecePath } from '../constants.ts'
import { P2PError, toP2PError } from '../errors.ts'
import type {
  Envelope,
  IngestEvent,
  ManifestDelta,
  ManifestShard,
  ManifestSnapshot,
  ManifestWatermark,
  PeerHeartbeatRequest,
  PeerHeartbeatResponse,
  PeerRegisterResponse,
  QueryRequest,
  QueryResult,
  RegistryDataset,
  RegistrySnapshot,
} from '../types.ts'
import { canonicalJson, decodeRawPublicKey, verifyEd25519 } from './crypto.ts'

export interface ProtocolOptions {
  baseUrl: () => string
  /** 成员令牌（/p2p/* 用）；未入网时为空串。 */
  token: () => string
  /** 平台 Key（官方业务 API 用）；与供需插件共用一个凭据名。 */
  platformKey?: () => string
  originPubkey: () => string
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

function num(value: unknown, fallback = 0): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** 分片 id 约定 `dataset/dim_key/dim_hash/r<rev>`；不合法返回空。 */
export function parseShardId(shardId: string): { dataset: string, dimKey: string, dimHash: string, revision: number } | null {
  const parts = shardId.split('/')
  if (parts.length !== 4) return null
  const [dataset, dimKey, dimHash, suffix] = parts
  const revision = /^r(\d+)$/.exec(suffix ?? '')
  if (!dataset || !dimKey || !dimHash || !revision) return null
  return { dataset, dimKey, dimHash, revision: Number(revision[1]) }
}

function statusOf(value: unknown): RegistryDataset['p2p_status'] {
  if (value === 'removed') return 'removed'
  if (value === 'deprecating') return 'deprecating'
  if (value === 'unregistered') return 'unregistered'
  return 'active'
}

function normalizeDataset(key: string, value: unknown): RegistryDataset {
  const row = recordOf(value)
  return {
    dataset: key,
    schema_version: str(row.schema_version) || '1',
    label: str(row.label) || key,
    value_language: str(row.value_language) || 'zh',
    columns: Array.isArray(row.columns)
      ? row.columns.map(column => {
        const item = recordOf(column)
        const type = str(item.type) === 'number' ? 'number' : str(item.type) === 'date' ? 'date' : 'text'
        return { key: str(item.key), label: str(item.label) || str(item.key), type: type as 'text' | 'number' | 'date' }
      }).filter(column => !!column.key)
      : [],
    filter_fields: Array.isArray(row.filter_fields)
      ? row.filter_fields.map(field => {
        const item = recordOf(field)
        const type = str(item.value_type) === 'number' ? 'number' : str(item.value_type) === 'date' ? 'date' : 'text'
        return { key: str(item.key), label: str(item.label) || str(item.key), value_type: type as 'text' | 'number' | 'date' }
      }).filter(field => !!field.key)
      : [],
    shard_dimensions: stringArray(row.shard_dimensions),
    max_rows_per_shard: num(row.max_rows_per_shard, 500000),
    api_path: str(row.api_path),
    p2p_status: statusOf(row.p2p_status),
    freshness_strict: row.freshness_strict === true,
  }
}

export function normalizeRegistry(raw: unknown, fetchedAt = new Date().toISOString()): RegistrySnapshot {
  const root = recordOf(raw)
  const datasets = recordOf(root.datasets)
  return {
    registry_version: num(root.registry_version),
    datasets: Object.keys(datasets).map(key => normalizeDataset(key, datasets[key])),
    removed: stringArray(root.removed),
    unchanged: root.unchanged === true,
    fetched_at: fetchedAt,
  }
}

function normalizeShard(raw: unknown, datasetHint: string): ManifestShard | null {
  const row = recordOf(raw)
  const shardId = str(row.shard_id)
  const parsed = parseShardId(shardId)
  if (!parsed) return null
  const dim = recordOf(row.dim)
  const pieces = stringArray(row.pieces).map(piece => piece.toLowerCase())
  return {
    shard_id: shardId,
    dataset: str(row.dataset) || parsed.dataset || datasetHint,
    dim_key: str(dim.key) || parsed.dimKey,
    dim_value: str(dim.value),
    dim_hash: parsed.dimHash,
    schema_version: str(row.schema_version) || '1',
    revision: num(row.revision, parsed.revision),
    rows: num(row.rows),
    bytes: num(row.bytes),
    sqlite_sha256: str(row.sqlite_sha256).toLowerCase(),
    piece_size: num(row.piece_size, 1048576) || 1048576,
    merkle_root: str(row.merkle_root).toLowerCase(),
    pieces,
    parent_shard_id: str(recordOf(row.lineage).parent),
    replaced_by: stringArray(row.replaced_by),
    status: str(row.status) === 'superseded' ? 'superseded' : 'active',
    created_at: str(row.created_at),
  }
}

function normalizeDelta(raw: unknown): ManifestDelta | null {
  const row = recordOf(raw)
  const id = str(row.delta_id)
  if (!id) return null
  return {
    delta_id: id,
    dataset: str(row.dataset),
    seq: num(row.seq),
    rows: num(row.rows),
    bytes: num(row.bytes),
    sha256: str(row.sha256).toLowerCase(),
    created_at: str(row.created_at),
  }
}

function normalizeWatermarks(raw: unknown): ManifestWatermark[] {
  const root = recordOf(raw)
  return Object.keys(root).map(dataset => {
    const row = recordOf(root[dataset])
    return { dataset, delta_seq: num(row.delta_seq), last_base_revision: num(row.last_base_revision) }
  })
}

/** 验签覆盖除 signature/key_id 以外的清单正文，序列化口径与 Origin 共用 canonicalJson。 */
export function normalizeManifest(raw: unknown, dataset: string, pubkey: string, fetchedAt = new Date().toISOString()): ManifestSnapshot {
  const root = recordOf(raw)
  const deltas = Array.isArray(root.deltas) ? root.deltas.map(normalizeDelta).filter((item): item is ManifestDelta => item !== null) : []
  const shards = Array.isArray(root.shards) ? root.shards.map(item => normalizeShard(item, dataset)).filter((item): item is ManifestShard => item !== null) : []
  const watermarks = normalizeWatermarks(root.watermarks)
  const signature = str(root.signature)
  const keyId = str(root.key_id)
  // 验签覆盖 Origin 实际签名的原始正文（去掉 signature/key_id），不能拿归一化后的对象重算
  const signedRoot: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(root)) {
    if (key !== 'signature' && key !== 'key_id') signedRoot[key] = value
  }
  const canonical = canonicalJson(signedRoot)
  const key = decodeRawPublicKey(pubkey)
  const verified = !!key && !!signature && verifyEd25519(canonical, signature, key)
  return {
    dataset,
    manifest_version: num(root.manifest_version),
    shards,
    deltas,
    watermarks,
    signature,
    key_id: keyId,
    canonical,
    verified,
    fetched_at: fetchedAt,
  }
}

function watermarksOf(value: unknown): Record<string, { delta_seq: number }> {
  const out: Record<string, { delta_seq: number }> = {}
  for (const [dataset, entry] of Object.entries(recordOf(value))) {
    out[dataset] = { delta_seq: num(recordOf(entry).delta_seq) }
  }
  return out
}

async function errorFromResponse(response: Response, fallback: string): Promise<P2PError> {
  let code = response.headers.get('x-p2p-error') ?? ''
  let message = ''
  try {
    const root = recordOf(await response.json())
    const detail = root.detail
    if (detail && typeof detail === 'object') {
      const row = recordOf(detail)
      code = code || str(row.error_code)
      message = str(row.error_message)
    } else if (typeof detail === 'string') {
      message = detail
    }
  } catch (error) {
    // 非 JSON 错误体：只用状态码与兜底文案
    void error
  }
  return toP2PError(code, message || fallback, response.status >= 500)
}

/**
 * Origin 官方通道客户端：注册、心跳、清单、分片与上报都走这里。
 * 统一信封解析 + 错误码映射；网络失败按可重试的上游不可用处理。
 */
export class ProtocolClient {
  private readonly fetchImpl: typeof fetch

  constructor(private readonly options: ProtocolOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch
  }

  private url(path: string): string {
    const base = this.options.baseUrl().replace(/\/+$/, '')
    return `${base}${path}`
  }

  private headers(withAuth: boolean, keySource: 'license' | 'platform' = 'license'): Record<string, string> {
    const headers: Record<string, string> = {
      accept: 'application/json',
      'x-awbotdsh-protocol': PROTOCOL_VERSION,
    }
    const token = withAuth ? (keySource === 'platform' ? this.options.platformKey?.() ?? '' : this.options.token()) : ''
    if (token) headers.authorization = `Bearer ${token}`
    return headers
  }

  private async json<T>(method: 'GET' | 'POST', path: string, options: { body?: unknown, withAuth?: boolean, keySource?: 'license' | 'platform', timeoutMs?: number } = {}): Promise<T> {
    const timeout = options.timeoutMs ?? this.options.timeoutMs ?? BIGDATA_DEFAULTS.originTimeoutMs
    const init: RequestInit = {
      method,
      headers: { ...this.headers(options.withAuth === true, options.keySource), ...(options.body === undefined ? {} : { 'content-type': 'application/json' }) },
      signal: AbortSignal.timeout(timeout),
    }
    if (options.body !== undefined) init.body = JSON.stringify(options.body)
    let response: Response
    try {
      response = await this.fetchImpl(this.url(path), init)
    } catch (error) {
      throw new P2PError('P2P_UPSTREAM_UNAVAILABLE', error instanceof Error ? error.message : String(error), { retryable: true })
    }
    let payload: Envelope<T>
    try {
      payload = await response.json() as Envelope<T>
    } catch (error) {
      // 非 JSON 响应（网关错误页等）按上游不可用处理，不泄露响应正文
      void error
      throw new P2PError('P2P_UPSTREAM_UNAVAILABLE', `HTTP ${response.status}`, { retryable: response.status >= 500 })
    }
    if (!response.ok || payload.status === 'error') {
      // Origin 用 FastAPI 的 detail 承载协议错误；两种信封都收敛到同一个错误码
      const detail = recordOf(recordOf(payload).detail ?? payload)
      const code = str(detail.error_code) || str(payload.error_code)
      const message = str(detail.error_message) || str(payload.error_message) || `HTTP ${response.status}`
      throw toP2PError(code, message, response.status >= 500)
    }
    return (payload.data ?? ({} as T)) as T
  }

  async pubkey(): Promise<string> {
    const data = await this.json<{ public_key?: string, key_id?: string }>('GET', ORIGIN_PATHS.pubkey)
    return str(data.public_key)
  }

  async registry(sinceVersion = 0): Promise<RegistrySnapshot> {
    const data = await this.json<unknown>('GET', `${ORIGIN_PATHS.registry}?since_version=${sinceVersion}`)
    return normalizeRegistry(data)
  }

  async manifest(dataset: string, sinceVersion = 0): Promise<ManifestSnapshot> {
    const data = await this.json<unknown>('GET', `${ORIGIN_PATHS.manifest}?dataset=${encodeURIComponent(dataset)}&since_version=${sinceVersion}`)
    return normalizeManifest(data, dataset, this.options.originPubkey())
  }

  async register(body: Record<string, unknown>): Promise<PeerRegisterResponse> {
    const data = await this.json<Record<string, unknown>>('POST', ORIGIN_PATHS.register, { body })
    const peerId = str(data.peer_id)
    const token = str(data.token)
    if (!peerId || !token) throw new P2PError('P2P_UPSTREAM_UNAVAILABLE', '注册响应缺少 peer_id/token')
    return { peer_id: peerId, peer_key: str(data.peer_key), token, expires_at: str(data.expires_at) }
  }

  async heartbeat(body: PeerHeartbeatRequest): Promise<PeerHeartbeatResponse> {
    const data = await this.json<Record<string, unknown>>('POST', ORIGIN_PATHS.heartbeat, { body, withAuth: true })
    const challenge = recordOf(data.challenge)
    return {
      registry_version: num(data.registry_version),
      watermarks: watermarksOf(data.watermarks),
      revocations: stringArray(data.revocations),
      revocation_seq: num(data.revocation_seq),
      assign: Array.isArray(data.assign)
        ? data.assign.map(item => {
          const row = recordOf(item)
          return { shard_id: str(row.shard_id), revision: num(row.revision), action: 'seed' as const }
        }).filter(item => !!item.shard_id)
        : [],
      token: str(data.token),
      expires_at: String(data.expires_at ?? ''),
      revoked: data.revoked === true,
      challenge: data.challenge && typeof data.challenge === 'object'
        ? { shard_id: str(challenge.shard_id), piece_index: num(challenge.piece_index), nonce: str(challenge.nonce) }
        : null,
      challenge_required: data.challenge_required === true,
    }
  }

  /** 拉取本成员的哨兵 overlay（wm_{peer}.sqlite）；只接受 SQLite 文件头。 */
  async overlay(): Promise<Buffer> {
    const timeout = this.options.timeoutMs ?? BIGDATA_DEFAULTS.originTimeoutMs
    let response: Response
    try {
      response = await this.fetchImpl(this.url(ORIGIN_PATHS.overlay), {
        method: 'GET',
        headers: this.headers(true),
        signal: AbortSignal.timeout(timeout),
      })
    } catch (error) {
      throw new P2PError('P2P_UPSTREAM_UNAVAILABLE', error instanceof Error ? error.message : String(error), { retryable: true })
    }
    if (!response.ok) throw await errorFromResponse(response, `overlay HTTP ${response.status}`)
    const body = Buffer.from(await response.arrayBuffer())
    if (body.subarray(0, 16).toString('latin1') !== 'SQLite format 3\u0000') {
      throw new P2PError('P2P_UPSTREAM_UNAVAILABLE', 'overlay 不是 SQLite 文件')
    }
    return body
  }

  /** 应答 Origin 存储挑战；用本机该片的 sha256 证明仍在真实持有。 */
  async challengeAnswer(body: { peer_id: string, shard_id: string, piece_index: number, nonce: string, piece_sha256: string }): Promise<{ ok: boolean }> {
    const data = await this.json<Record<string, unknown>>('POST', ORIGIN_PATHS.challenge, { body, withAuth: true })
    return { ok: data.ok === true }
  }

  /** 分片 piece：只认 X-Piece-Sha256 与清单哈希，服务端声明不参与校验。 */
  async piece(dataset: string, dimKey: string, dimHash: string, revision: number, index: number): Promise<{ body: Buffer, sha256: string }> {
    const timeout = this.options.timeoutMs ?? BIGDATA_DEFAULTS.originTimeoutMs
    let response: Response
    try {
      response = await this.fetchImpl(this.url(piecePath(dataset, dimKey, dimHash, revision, index)), {
        method: 'GET',
        headers: this.headers(true),
        signal: AbortSignal.timeout(timeout),
      })
    } catch (error) {
      throw new P2PError('P2P_UPSTREAM_UNAVAILABLE', error instanceof Error ? error.message : String(error), { retryable: true })
    }
    if (!response.ok) throw await errorFromResponse(response, `piece ${index} HTTP ${response.status}`)
    const body = Buffer.from(await response.arrayBuffer())
    const sha256 = (response.headers.get('x-piece-sha256') ?? '').toLowerCase()
    return { body, sha256 }
  }

  async relay(peerId: string, shardId: string, piece: number): Promise<{ body: Buffer, sha256: string }> {
    const path = `${ORIGIN_PATHS.relay}?peer=${encodeURIComponent(peerId)}&shard=${encodeURIComponent(shardId)}&piece=${piece}`
    const timeout = this.options.timeoutMs ?? BIGDATA_DEFAULTS.originTimeoutMs
    const response = await this.fetchImpl(this.url(path), { method: 'GET', headers: this.headers(true), signal: AbortSignal.timeout(timeout) })
    if (!response.ok) throw await errorFromResponse(response, `relay HTTP ${response.status}`)
    return { body: Buffer.from(await response.arrayBuffer()), sha256: (response.headers.get('x-piece-sha256') ?? '').toLowerCase() }
  }

  async ingest(events: IngestEvent[]): Promise<void> {
    await this.json('POST', ORIGIN_PATHS.ingest, { body: { events }, withAuth: true })
  }

  /** Delta 二进制：以 sha256 头或清单摘要核对，二者都缺即拒收。 */
  async delta(dataset: string, seq: number): Promise<{ body: Buffer, sha256: string }> {
    const timeout = this.options.timeoutMs ?? BIGDATA_DEFAULTS.originTimeoutMs
    let response: Response
    try {
      response = await this.fetchImpl(this.url(deltaPath(dataset, seq)), {
        method: 'GET',
        headers: this.headers(true),
        signal: AbortSignal.timeout(timeout),
      })
    } catch (error) {
      throw new P2PError('P2P_UPSTREAM_UNAVAILABLE', error instanceof Error ? error.message : String(error), { retryable: true })
    }
    if (!response.ok) throw await errorFromResponse(response, `delta ${seq} HTTP ${response.status}`)
    return { body: Buffer.from(await response.arrayBuffer()), sha256: (response.headers.get('x-delta-sha256') ?? '').toLowerCase() }
  }

  /**
   * 官方通道查询：数据集各自的 `/api/{dataset}/query` 接收扁平筛选字段 + page/page_size/limit，
   * 响应是扁平信封（data 即行数组），与 /p2p/* 的嵌套信封不同。
   */
  async queryOfficial(request: QueryRequest, apiPath: string): Promise<QueryResult> {
    const path = apiPath || `/api/${request.dataset}/query`
    const body: Record<string, unknown> = {
      ...request.filters,
      page: 1,
      page_size: Math.min(200, Math.max(1, request.limit)),
      limit: request.limit,
    }
    const timeout = this.options.timeoutMs ?? BIGDATA_DEFAULTS.originTimeoutMs
    let response: Response
    try {
      response = await this.fetchImpl(this.url(path), {
        method: 'POST',
        headers: { ...this.headers(true, 'platform'), 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
      })
    } catch (error) {
      throw new P2PError('P2P_UPSTREAM_UNAVAILABLE', error instanceof Error ? error.message : String(error), { retryable: true })
    }
    let payload: Record<string, unknown>
    try {
      payload = recordOf(await response.json())
    } catch (error) {
      // 网关错误页不是 JSON：按上游不可用处理
      void error
      throw new P2PError('P2P_UPSTREAM_UNAVAILABLE', `HTTP ${response.status}`, { retryable: response.status >= 500 })
    }
    if (!response.ok || payload.status === 'error') {
      throw toP2PError(str(payload.error_code), str(payload.error_message) || `HTTP ${response.status}`, response.status >= 500)
    }
    const rows = Array.isArray(payload.data) ? payload.data : []
    return {
      status: 'ok',
      data: rows.map(row => recordOf(row) as QueryResult['data'][number]),
      total: num(payload.total),
      total_capped: payload.total_capped === true,
      served_by: 'origin',
      data_version: { delta_seq: num(recordOf(payload.data_version).delta_seq) },
      dataset: str(payload.dataset) || request.dataset,
    }
  }
}
