import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef, resolveCredentialRef } from '@deepseek-ai/dsh-credentials'
import {
  BIGDATA_DEFAULTS,
  OBLIGATION,
  ORIGIN_KEY_REF,
  PAIRING_SECRET_REF,
  PEER_KEY_REF,
  QUERY_LIMITS,
} from './constants.ts'
import { QueryEngine } from './engine.ts'
import { P2PError, isP2PError } from './errors.ts'
import { IngestQueue } from './ingest.ts'
import { LicenseGate } from './license.ts'
import { OwnerServer } from './owner-server.ts'
import { Downloader } from './p2p/downloader.ts'
import { ipv6GateError, type Ipv6GateLike } from './ipv6-gate.ts'
import { ProtocolClient } from './p2p/protocol-client.ts'
import { PeerServer } from './p2p/server.ts'
import { Watermarker } from './p2p/watermark.ts'
import { RegistryCache } from './registry.ts'
import {
  bigdataSettingsFile,
  loadBigdataSettings,
  manifestCacheFile,
  registryCacheFile,
  saveBigdataSettings,
  stateDbFile,
  overlayFile,
  watermarkLedgerFile,
  type BigdataSettings,
} from './settings.ts'
import { BigdataState } from './state-db.ts'
import { ShardStore } from './shard-store.ts'
import { SyncLoop, type SyncReport } from './sync.ts'
import type { ManifestSnapshot, QueryRequest, QueryResult } from './types.ts'

export type QueryRequester = 'owner' | 'tool' | 'mcp' | 'peer'

const IPV6_GATE_TTL_MS = 5 * 60_000

/**
 * 三面共用的服务核：闸门、配额、scene 校验、水印与归一化都在这一层，
 * Cordis 工具、owner API、MCP 与 peer 面不得各自实现一套权限逻辑。
 */
export class BigDataService {
  private timer: ReturnType<typeof setInterval> | undefined
  private startedAt = 0
  private readonly qpsWindow: number[] = []
  private activeQueries = 0
  private disposed = false
  private ipv6Snapshot: Ipv6GateLike | null = null
  private ipv6At = 0
  private ipv6Warned = ''

  private constructor(
    private readonly ctx: Context,
    private settingsValue: BigdataSettings,
    private readonly state: BigdataState,
    private readonly store: ShardStore,
    private readonly license: LicenseGate,
    private readonly registry: RegistryCache,
    private readonly client: ProtocolClient,
    private readonly engine: QueryEngine,
    private readonly sync: SyncLoop,
    private readonly ingest: IngestQueue,
    private readonly watermark: Watermarker,
    private readonly server: PeerServer,
    private readonly ownerServer: OwnerServer,
  ) {}

  static async create(ctx: Context): Promise<BigDataService> {
    const settings = await loadBigdataSettings()
    const state = await BigdataState.open(stateDbFile())
    const store = await ShardStore.create(state, undefined, settings.diskBytes)
    const settingsRef = { value: settings }
    let serviceRef: BigDataService | null = null
    const keyHolder = { value: '' }
    const client = new ProtocolClient({
      baseUrl: () => settingsRef.value.originBase,
      token: () => state.licenseValue('token'),
      platformKey: () => keyHolder.value,
      originPubkey: () => settingsRef.value.originPubkey,
    })
    const license = new LicenseGate(state, store, () => settingsRef.value)
    const registry = new RegistryCache(client, { registry: registryCacheFile(), manifests: manifestCacheFile() })
    await registry.load()
    const engine = new QueryEngine(state, store, registry)
    const downloader = new Downloader({
      state,
      store,
      client,
      settings: () => settingsRef.value,
      token: () => state.licenseValue('token'),
      resolveShard: shardId => resolveShard(registry, shardId),
      onReceived: bytes => state.bumpStats({ recv_bytes: bytes }),
    })
    const sync = new SyncLoop({
      state,
      store,
      license,
      registry,
      downloader,
      client,
      settings: () => settingsRef.value,
      persistPubkey: async key => { if (serviceRef) await serviceRef.applyDiscoveredPubkey(key) },
      readPeerKey: async () => (await resolveCredentialRef(ctx, credentialRef(PEER_KEY_REF)).catch(() => undefined)) ?? '',
      writePeerKey: async key => { await ctx.credentials.set(credentialRef(PEER_KEY_REF), key) },
    })
    const ingest = new IngestQueue({ state, client, license, contributeBack: () => settingsRef.value.contributeBack })
    const watermark = new Watermarker(watermarkLedgerFile(), state.licenseValue('peer_id') || 'self')
    const server = new PeerServer({
      state,
      store,
      license,
      engine,
      watermark,
      settings: () => settingsRef.value,
      originPubkey: () => settingsRef.value.originPubkey,
      onServed: (queries, bytes) => state.bumpStats({ served_q: queries, sent_bytes: bytes }),
    })
    const owner = new OwnerServer({
      checkPairing: async provided => (serviceRef ? serviceRef.checkPairing(provided) : false),
      ownerQuery: (body, pairing) => {
        if (!serviceRef) throw new P2PError('P2P_NO_LICENSE', '大数据服务尚未就绪')
        return serviceRef.ownerQuery(body, pairing)
      },
      ownerStatus: () => (serviceRef ? serviceRef.ownerStatus() : {}),
    })
    const service = new BigDataService(ctx, settings, state, store, license, registry, client, engine, sync, ingest, watermark, server, owner)
    service.keyHolder = keyHolder
    service.settingsRef = settingsRef
    serviceRef = service
    await service.refreshPlatformKey()
    return service
  }

  /** 与构造期闭包共享的配置引用：更新配置后所有后台闭包立即生效。 */
  private settingsRef!: { value: BigdataSettings }

  /** Origin 首次公布的签名公钥：落盘并同步给全部闭包。 */
  async applyDiscoveredPubkey(key: string): Promise<void> {
    this.settingsValue = await saveBigdataSettings({ originPubkey: key })
    this.settingsRef.value = this.settingsValue
  }

  /** 平台 Key 的共享槽位，供官方通道读取；只保存在内存。 */
  private keyHolder: { value: string } = { value: '' }

  /** 平台 Key 只在内存缓存一份供官方通道使用；不写日志、不进状态库。 */
  private async refreshPlatformKey(): Promise<void> {
    try {
      this.platformKeyValue = await this.readPlatformKey()
      this.keyHolder.value = this.platformKeyValue
    } catch (error) {
      // 凭据服务暂不可用：保持空值，官方通道会按缺 Key 处理
      void error
      this.platformKeyValue = ''
      this.keyHolder.value = ''
    }
  }

  private platformKeyValue = ''

  private async readPlatformKey(): Promise<string> {
    return ((await resolveCredentialRef(this.ctx, credentialRef(ORIGIN_KEY_REF)).catch(() => undefined)) ?? '').trim()
  }

  private async readIpv6Gate(force: boolean): Promise<Ipv6GateLike | null> {
    const env = this.ctx.get?.('awbotdshEnv') as { ipv6Gate?: (fresh?: boolean) => Promise<Ipv6GateLike> } | undefined
    if (!env || typeof env.ipv6Gate !== 'function') return null
    try {
      return await env.ipv6Gate(force)
    } catch (error) {
      this.ctx.logger.warn(`IPv6 检测失败：${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }

  private async refreshIpv6Gate(force = false): Promise<Ipv6GateLike | null> {
    if (!force && this.ipv6Snapshot && Date.now() - this.ipv6At < IPV6_GATE_TTL_MS) return this.ipv6Snapshot
    this.ipv6Snapshot = await this.readIpv6Gate(force)
    this.ipv6At = Date.now()
    return this.ipv6Snapshot
  }

  /** Network business requires a usable global IPv6 address; recheck only when about to block. */
  private async requireIpv6(): Promise<void> {
    let gate = await this.refreshIpv6Gate(false)
    if (gate && !gate.ready) gate = await this.refreshIpv6Gate(true)
    const error = ipv6GateError(gate)
    if (error) throw error
  }

  start(): void {
    if (this.timer) return
    this.startedAt = Date.now()
    void this.refreshIpv6Gate()
    void this.applyOwnerState()
    if (this.settingsValue.enabled) void this.applyNetworkState()
    this.timer = setInterval(() => { void this.tick() }, 60_000)
    this.timer.unref()
    const first = setTimeout(() => { void this.tick() }, 7000)
    first.unref()
  }

  private async tick(): Promise<void> {
    if (this.disposed || !this.settingsValue.enabled) return
    try {
      const gate = await this.refreshIpv6Gate(false)
      if (gate && !gate.ready) {
        if (this.ipv6Warned !== gate.reason) {
          this.ctx.logger.warn(`大数据同步暂停：${gate.message.zh}`)
          this.ipv6Warned = gate.reason
        }
        return
      }
      this.ipv6Warned = ''
      this.platformKeyValue = await this.readPlatformKey()
      if (this.server.listening) this.state.bumpStats({ online_s: 60 })
      await this.sync.tick()
      await this.ensureOverlay()
      await this.ingest.flush()
      this.enforceDiskQuota()
    } catch (error) {
      this.ctx.logger.warn(`大数据同步失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** 磁盘配额：先淘汰未声明的旧片；仍不足则释放声明（保留 7 天宽限），绝不静默删已声明片。 */
  private enforceDiskQuota(): void {
    const used = this.store.usedBytes()
    if (used <= this.settingsValue.diskBytes) return
    const need = used - this.settingsValue.diskBytes
    const plan = this.store.pickEvictions(need)
    for (const shard of plan.candidates) {
      void this.store.drop(shard.shard_id)
    }
    if (plan.available < need) {
      for (const shard of plan.declared) {
        if (this.store.usedBytes() <= this.settingsValue.diskBytes) break
        this.store.setDeclared(shard.shard_id, false)
        this.store.setStatus(shard.shard_id, 'deprecated')
      }
    }
  }

  /** owner 面（OEM 后端）始终在 loopback 上启动；端口被占用只降级不阻断。 */
  private async applyOwnerState(): Promise<void> {
    try {
      const key = await this.pairingKey()
      await this.ownerServer.start(this.settingsValue.ownerPort, key)
    } catch (error) {
      this.ctx.logger.warn(`owner API 启动失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** 首次入网后拉取 Origin 哨兵 overlay；失败留待下个 tick 重试，不阻断同步。 */
  private async ensureOverlay(): Promise<void> {
    const peerId = this.license.peerId()
    if (!peerId) return
    const file = overlayFile(peerId)
    if (existsSync(file)) return
    try {
      const bytes = await this.client.overlay()
      await mkdir(dirname(file), { recursive: true, mode: 0o700 })
      const temp = `${file}.tmp-${process.pid}-${Date.now()}`
      await writeFile(temp, bytes, { mode: 0o600 })
      await rename(temp, file)
    } catch (error) {
      // Origin 尚未实现 overlay 或网络抖动：下个 tick 再试
      void error
    }
  }

  private async applyNetworkState(): Promise<void> {
    if (!this.settingsValue.enabled) {
      await this.server.stop()
      return
    }
    const gate = await this.refreshIpv6Gate(false)
    if (gate && !gate.ready) {
      if (this.server.listening) await this.server.stop()
      return
    }
    if (!this.server.listening) {
      try {
        await this.server.start()
      } catch (error) {
        this.ctx.logger.warn(`做种端口 ${this.settingsValue.peerPort} 启动失败：${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  dispose(): void {
    this.disposed = true
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
    void this.server.stop()
    void this.ownerServer.stop()
    this.watermark.close()
    this.store.close()
    this.state.close()
  }

  /* ------------------------------------------------------------ 查询闸门 */

  async query(body: unknown, requester: QueryRequester = 'owner'): Promise<QueryResult> {
    await this.requireIpv6()
    const request = this.normalizeQuery(body, requester)
    this.checkQuota()
    this.activeQueries += 1
    try {
      this.license.requireLocal('查询共享数据需要先完成分片存储义务')
      const dataset = this.registry.dataset(request.dataset)
      if (dataset?.freshness_strict) return this.queryOfficial(request, requester)
      try {
        const result = await this.engine.query(request, { maxScan: QUERY_LIMITS.maxScannedRows })
        return result
      } catch (error) {
        if (isP2PError(error) && error.code === 'P2P_SHARD_NOT_HELD') return this.queryOfficial(request, requester)
        throw error
      }
    } finally {
      this.activeQueries -= 1
    }
  }

  private async queryOfficial(request: QueryRequest, requester: QueryRequester): Promise<QueryResult> {
    if (!this.platformKeyValue) {
      throw new P2PError('P2P_FRESHNESS_REQUIRED', '需要官方通道：请在设置中配置 AIPDD API Key')
    }
    const dataset = this.registry.dataset(request.dataset)
    const result = await this.client.queryOfficial(request, dataset?.api_path ?? '')
    if (requester !== 'owner') {
      const code = await this.watermark.record({ dataset: request.dataset, requester, scene: request.scene, filters: request.filters, rows: result.data })
      void code
    }
    return result
  }

  private normalizeQuery(body: unknown, requester: QueryRequester): QueryRequest {
    const input = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {}
    const dataset = typeof input.dataset === 'string' ? input.dataset.trim() : ''
    if (!dataset) throw new P2PError('P2P_DECLARATION_MISSING', '缺少 dataset')
    const scene = typeof input.scene === 'string' ? input.scene.trim() : ''
    if (!scene && requester !== 'owner' && requester !== 'tool') throw new P2PError('P2P_DECLARATION_MISSING', '联机查询必须声明 scene')
    const rawFilters = input.filters && typeof input.filters === 'object' && !Array.isArray(input.filters) ? input.filters as Record<string, unknown> : {}
    const filters: Record<string, string | number> = {}
    for (const [key, value] of Object.entries(rawFilters)) {
      if (typeof value === 'string' || typeof value === 'number') filters[key] = value
    }
    const limit = Math.min(QUERY_LIMITS.max, Math.max(QUERY_LIMITS.min, Math.floor(Number(input.limit ?? this.settingsValue.queryLimit) || QUERY_LIMITS.default)))
    return { dataset, filters, limit, scene: scene || '智慧分析本机查询' }
  }

  private checkQuota(): void {
    const now = Date.now()
    while (this.qpsWindow.length && now - (this.qpsWindow[0] ?? 0) > 1000) this.qpsWindow.shift()
    if (this.qpsWindow.length >= this.settingsValue.queryQps) throw new P2PError('P2P_QUOTA_EXCEEDED', `本机查询 QPS 上限 ${this.settingsValue.queryQps}`)
    if (this.activeQueries >= this.settingsValue.queryConcurrency) throw new P2PError('P2P_QUOTA_EXCEEDED', `本机查询并发上限 ${this.settingsValue.queryConcurrency}`)
    this.qpsWindow.push(now)
  }

  /* -------------------------------------------------------------- 只读面 */

  status(): Record<string, unknown> {
    const contribution = this.license.evaluate()
    const queue = this.state.all<Record<string, unknown>>('SELECT shard_id, dataset, revision, state, attempts, last_error FROM download_queue ORDER BY priority, updated_at LIMIT 50')
    const datasets = this.registry.snapshot().datasets.map(dataset => {
      const shards = this.store.list(dataset.dataset, ['active', 'holding', 'swapping'])
      const watermark = this.state.get<{ delta_seq: number, last_base_revision: number }>('SELECT delta_seq, last_base_revision FROM dataset_watermark WHERE dataset = ?', dataset.dataset)
      return {
        dataset: dataset.dataset,
        label: dataset.label,
        p2p_status: dataset.p2p_status,
        shards: shards.length,
        bytes: shards.reduce((sum, shard) => sum + shard.bytes, 0),
        delta_seq: Number(watermark?.delta_seq ?? 0),
        base_revision: Number(watermark?.last_base_revision ?? 0),
      }
    })
    return {
      enabled: this.settingsValue.enabled,
      ipv6: this.ipv6Snapshot,
      origin_base: this.settingsValue.originBase,
      origin_pubkey_configured: !!this.settingsValue.originPubkey,
      platform_key_configured: !!this.platformKeyValue,
      contribute_back: this.settingsValue.contributeBack,
      pairing_key: this.pairingKeyValue,
      contribution,
      disk: { used: this.store.usedBytes(), limit: this.settingsValue.diskBytes },
      listen: { ok: this.server.listening, port: this.server.listeningPort },
      owner_api: { ok: this.ownerServer.listening, port: this.ownerServer.listeningPort },
      queue,
      holdings: this.store.list('', ['active', 'holding', 'swapping', 'deprecated']).map(shard => ({
        shard_id: shard.shard_id,
        dataset: shard.dataset,
        revision: shard.revision,
        bytes: shard.bytes,
        status: shard.status,
        declared: shard.declared === 1,
      })),
      datasets,
      registry_version: this.registry.snapshot().registry_version,
      ingestion: this.ingest.stats(),
      stats: this.state.todayStats(),
      last_sync: this.sync.last(),
      uptime_s: this.startedAt ? Math.floor((Date.now() - this.startedAt) / 1000) : 0,
    }
  }

  datasets(): Record<string, unknown> {
    const registry = this.registry.snapshot()
    return {
      registry_version: registry.registry_version,
      datasets: registry.datasets.map(dataset => {
        const manifest = this.registry.manifestSnapshot(dataset.dataset)
        const shards = this.store.list(dataset.dataset, ['active', 'holding'])
        return {
          dataset: dataset.dataset,
          label: dataset.label,
          schema_version: dataset.schema_version,
          p2p_status: dataset.p2p_status,
          freshness_strict: dataset.freshness_strict,
          columns: dataset.columns,
          filter_fields: dataset.filter_fields,
          shard_dimensions: dataset.shard_dimensions,
          local_shards: shards.length,
          local_bytes: shards.reduce((sum, shard) => sum + shard.bytes, 0),
          manifest_verified: manifest?.verified ?? false,
          manifest_shards: manifest?.shards.filter(shard => shard.status === 'active').length ?? 0,
        }
      }),
    }
  }

  shardStatus(): Record<string, unknown> {
    const contribution = this.license.evaluate()
    const holdings = this.store.list('', ['active', 'holding', 'swapping', 'deprecated']).map(shard => ({
      shard_id: shard.shard_id,
      dataset: shard.dataset,
      revision: shard.revision,
      rows: shard.rows,
      bytes: shard.bytes,
      status: shard.status,
      declared: shard.declared === 1,
      verified_at: shard.last_verified_at,
      queried_at: shard.last_queried_at,
    }))
    const queue = this.state.all<Record<string, unknown>>('SELECT * FROM download_queue ORDER BY priority, updated_at LIMIT 50')
      .map(row => ({
        shard_id: String(row.shard_id ?? ''),
        dataset: String(row.dataset ?? ''),
        revision: Number(row.revision ?? 0),
        piece_count: Number(row.piece_count ?? 0),
        state: String(row.state ?? ''),
        attempts: Number(row.attempts ?? 0),
        last_error: String(row.last_error ?? ''),
      }))
    const deltaFailures = this.state.all<Record<string, unknown>>('SELECT dataset, seq, error, updated_at FROM delta_failures ORDER BY updated_at DESC LIMIT 10')
    return { contribution, holdings, queue, delta_failures: deltaFailures }
  }

  networkStats(): Record<string, unknown> {
    const datasets = this.registry.snapshot().datasets.map(dataset => {
      const manifest = this.registry.manifestSnapshot(dataset.dataset)
      const active = manifest?.shards.filter(shard => shard.status === 'active') ?? []
      return {
        dataset: dataset.dataset,
        shards: active.length,
        rows: active.reduce((sum, shard) => sum + shard.rows, 0),
        bytes: active.reduce((sum, shard) => sum + shard.bytes, 0),
      }
    })
    const peers = this.state.get<{ n: number }>('SELECT COUNT(*) AS n FROM peers_cache')
    const revocations = this.state.get<{ n: number }>('SELECT COUNT(*) AS n FROM revocations')
    return {
      registry_version: this.registry.snapshot().registry_version,
      datasets,
      peers_cached: Number(peers?.n ?? 0),
      revocations_seen: Number(revocations?.n ?? 0),
      today: this.state.todayStats(),
    }
  }

  async report(body: unknown): Promise<Record<string, unknown>> {
    const input = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {}
    const provenance = input.provenance && typeof input.provenance === 'object' && !Array.isArray(input.provenance)
      ? input.provenance as Record<string, unknown>
      : {}
    const row = this.ingest.enqueue({
      dataset: typeof input.dataset === 'string' ? input.dataset : '',
      op: input.op === 'insert' ? 'insert' : 'upsert',
      natural_key: typeof input.natural_key === 'string' ? input.natural_key : '',
      payload: input.payload && typeof input.payload === 'object' && !Array.isArray(input.payload) ? input.payload as Record<string, unknown> : {},
      provenance,
    })
    return { inbox: row, stats: this.ingest.stats(), contribute_back: this.settingsValue.contributeBack }
  }

  inbox(limit = 50): Record<string, unknown> {
    return { rows: this.ingest.list('', limit), stats: this.ingest.stats() }
  }

  async flushIngest(): Promise<Record<string, unknown>> {
    await this.requireIpv6()
    const result = await this.ingest.flush()
    return { ...result, stats: this.ingest.stats() }
  }

  async traces(input: { code?: string, requester?: string, limit?: number }): Promise<Array<Record<string, unknown>>> {
    return this.watermark.traces(input)
  }

  /* --------------------------------------------------------------- 配置 */

  settings(): Record<string, unknown> {
    return {
      ...this.settingsValue,
      settings_file: bigdataSettingsFile(),
      platform_key_configured: !!this.platformKeyValue,
      pairing_key: this.pairingKeyValue,
      defaults: BIGDATA_DEFAULTS,
      obligation: OBLIGATION,
    }
  }

  private pairingKeyValue = ''

  async updateSettings(body: unknown): Promise<Record<string, unknown>> {
    const input = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {}
    const before = this.settingsValue
    this.settingsValue = await saveBigdataSettings(input as Partial<BigdataSettings>)
    this.settingsRef.value = this.settingsValue
    if (before.enabled !== this.settingsValue.enabled || before.peerPort !== this.settingsValue.peerPort || before.peerBind !== this.settingsValue.peerBind) {
      await this.server.stop()
      if (this.settingsValue.enabled) await this.applyNetworkState()
    }
    if (before.ownerPort !== this.settingsValue.ownerPort) {
      await this.ownerServer.stop()
      await this.applyOwnerState()
    }
    return this.settings()
  }

  async join(): Promise<Record<string, unknown>> {
    await this.requireIpv6()
    this.settingsValue = await saveBigdataSettings({ enabled: true })
    await this.pairingKey()
    await this.applyNetworkState()
    const report = await this.syncNow()
    return { settings: this.settings(), sync: report, status: this.status() }
  }

  /** 退出网络：吊销本地令牌并停止做种；mode=delete 时同时删除分片与水印台账。 */
  async leave(mode: 'keep' | 'delete'): Promise<Record<string, unknown>> {
    this.settingsValue = await saveBigdataSettings({ enabled: false })
    this.settingsRef.value = this.settingsValue
    await this.server.stop()
    this.state.tx(() => {
      this.state.removeLicense(['token', 'peer_id', 'expires_at', 'scopes', 'joined_at', 'last_heartbeat_at'])
    })
    if (mode === 'delete') {
      for (const shard of this.store.list('', ['active', 'holding', 'swapping', 'deprecated'])) await this.store.drop(shard.shard_id)
      await this.watermark.purge()
      this.state.run('DELETE FROM placements')
      this.state.run('DELETE FROM peers_cache')
    }
    return { settings: this.settings(), status: this.status() }
  }

  async syncNow(): Promise<SyncReport> {
    await this.requireIpv6()
    this.platformKeyValue = await this.readPlatformKey()
    const report = await this.sync.tick()
    await this.ingest.flush()
    return report
  }

  /** OEM backend 配对密钥：仅 loopback 使用，插件签发后由后端保存。 */
  async pairingKey(): Promise<string> {
    if (this.pairingKeyValue) return this.pairingKeyValue
    const existing = (await resolveCredentialRef(this.ctx, credentialRef(PAIRING_SECRET_REF)).catch(() => undefined)) ?? ''
    if (existing) {
      this.pairingKeyValue = existing
      return existing
    }
    const secret = randomBytes(24).toString('hex')
    await this.ctx.credentials.set(credentialRef(PAIRING_SECRET_REF), secret)
    this.pairingKeyValue = secret
    return secret
  }

  async checkPairing(provided: string): Promise<boolean> {
    const expected = await this.pairingKey()
    return !!provided && provided.length === expected.length && provided === expected
  }

  /** owner 面探活：后端据此决定是否尝试本机跳。 */
  ownerStatus(): Record<string, unknown> {
    const contribution = this.license.evaluate()
    return {
      joined: contribution.joined,
      token_valid: contribution.token_verdict === 'valid',
      datasets_cached: this.store.list('', ['active']).length,
      listen_ok: this.server.listening,
    }
  }

  /** owner 面查询：要求配对密钥，避免同机其它进程直接借用共享网络权限。 */
  async ownerQuery(body: unknown, pairing: string): Promise<QueryResult> {
    if (!(await this.checkPairing(pairing))) throw new P2PError('P2P_NO_LICENSE', '配对密钥无效')
    return this.query(body, 'owner')
  }
}

function resolveShard(registry: RegistryCache, shardId: string): ManifestSnapshot['shards'][number] | null {
  for (const dataset of registry.snapshot().datasets) {
    const found = registry.manifestSnapshot(dataset.dataset)?.shards.find(shard => shard.shard_id === shardId)
    if (found) return found
  }
  return null
}
