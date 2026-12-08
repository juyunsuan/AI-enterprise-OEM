import { OBLIGATION } from './constants.ts'
import { failureMessage } from './errors.ts'
import type { LicenseGate } from './license.ts'
import type { RegistryCache } from './registry.ts'
import type { BigdataSettings } from './settings.ts'
import type { BigdataState } from './state-db.ts'
import type { ShardStore } from './shard-store.ts'
import type { Downloader } from './p2p/downloader.ts'
import type { ProtocolClient } from './p2p/protocol-client.ts'
import type { DhtNode } from './p2p/dht.ts'
import { manifestRecord, registryRecord } from './dht-publish.ts'
import type { ManifestSnapshot, ManifestShard, PeerHeartbeatRequest } from './types.ts'

/** 注册上报的客户端标识；版本跟随插件 dsh 清单，升级时同步修改。 */
export const APP_PLATFORM = 'awbotdsh-insight'
export const APP_VERSION = '0.1.0'

export interface SyncDeps {
  state: BigdataState
  store: ShardStore
  license: LicenseGate
  registry: RegistryCache
  downloader: Downloader
  client: ProtocolClient
  dht: DhtNode
  settings: () => BigdataSettings
  /** peer_key 只放宿主凭据服务；读写都经回调，绝不落 state.db。 */
  readPeerKey: () => Promise<string>
  writePeerKey: (key: string) => Promise<void>
  /** 数据集目录的发布者公钥：用于验签 DHT 取回的清单/目录记录。 */
  publisherPubkey: () => string
  clock?: () => number
}

export interface SyncReport {
  at: string
  registered: boolean
  heartbeat: boolean
  registry_version: number
  manifests: number
  queued: number
  downloaded: number
  failed: number
  declared: number
  verified: number
  dht_nodes: number
  dht_published: number
  error: string
}

/**
 * 同步循环：挂在 insight 既有每分钟 tick 上。
 * 身份与心跳本地自签，发现走 DHT；Origin 只作为 Bootstrap 种子与官方查询通道。
 * 只推进事实：引导/发布/心跳/清单/下载/声明/复核/GC；任务失败不抛给宿主，留在报告里。
 */
export class SyncLoop {
  private running = false
  private lastReport: SyncReport | null = null
  private readonly clock: () => number

  constructor(private readonly deps: SyncDeps) {
    this.clock = deps.clock ?? Date.now
  }

  last(): SyncReport | null {
    return this.lastReport
  }

  async tick(): Promise<SyncReport> {
    const report: SyncReport = {
      at: new Date(this.clock()).toISOString(),
      registered: false, heartbeat: false, registry_version: 0, manifests: 0, queued: 0, downloaded: 0, failed: 0, declared: 0, verified: 0,
      dht_nodes: 0, dht_published: 0, error: '',
    }
    if (this.running) return report
    this.running = true
    try {
      const settings = this.deps.settings()
      if (!settings.enabled) return report
      await this.ensureRegistered(report, settings)
      if (!report.registered) return report
      await this.dhtBootstrap(report)
      // 先取目录/清单：它们是 DHT 记录，取回后才知道有哪些数据集与分片
      await this.deps.registry.refresh()
      report.registry_version = this.deps.registry.snapshot().registry_version
      await this.sendHeartbeat(report, settings)
      report.dht_published = await this.publishToDht()
      await this.pullManifests(report)
      const summary = await this.deps.downloader.runOnce()
      report.downloaded = summary.downloaded.length
      report.failed = summary.failed.length
      // 先复核再声明：本轮下载的片通过复核后立即对外声明，避免滞后一拍
      report.verified = await this.verifyHeld()
      report.declared = this.declareShards(settings)
      await this.deps.store.gc()
    } catch (error) {
      report.error = failureMessage(error)
    } finally {
      this.running = false
      this.lastReport = report
    }
    return report
  }

  /** 首次入网：写入自签身份（peer_id + 公钥）与自签令牌，不访问任何服务器。 */
  private async ensureRegistered(report: SyncReport, _settings: BigdataSettings): Promise<void> {
    if (this.deps.license.joined()) {
      report.registered = true
      return
    }
    try {
      const registered = this.deps.client.registerLocal({ peerId: this.deps.dht.selfId, publicKey: this.deps.dht.info().publicKey })
      await this.commitRegistration(registered)
      report.registered = true
    } catch (error) {
      // 自签身份写盘失败（凭据服务不可用等）：留在报告里，下一轮重试，不阻断同步的其它步骤
      report.error = failureMessage(error)
    }
  }

  private async commitRegistration(registered: { peer_key: string, peer_id: string, token: string, expires_at: string }): Promise<void> {
    await this.deps.writePeerKey(registered.peer_key)
    this.deps.state.tx(() => {
      this.deps.state.setLicense('peer_id', registered.peer_id)
      this.deps.state.setLicense('joined_at', new Date(this.clock()).toISOString())
      this.deps.state.setLicense('revoked', '0')
    })
    this.deps.license.setToken(registered.token, registered.expires_at, ['query', 'download', 'ingest', 'seed'])
  }

  private async dhtBootstrap(report: SyncReport): Promise<void> {
    await this.deps.dht.bootstrap()
    report.dht_nodes = this.deps.dht.routing.size()
  }

  /** 把本机目录/清单签名后存进 DHT，供其它节点按 recordKey 发现。 */
  private async publishToDht(): Promise<number> {
    const pubkey = this.deps.publisherPubkey()
    if (!pubkey) return 0
    let published = 0
    const registry = this.deps.registry.snapshot()
    if (registry.datasets.length) {
      const record = registryRecord(this.deps.dht, registry)
      if (record) published += await this.deps.dht.store(record)
    }
    for (const dataset of registry.datasets) {
      const manifest = this.deps.registry.manifestSnapshot(dataset.dataset)
      if (!manifest?.verified) continue
      const record = manifestRecord(this.deps.dht, manifest)
      if (record) published += await this.deps.dht.store(record)
    }
    return published
  }

  private async sendHeartbeat(report: SyncReport, settings: BigdataSettings): Promise<void> {
    const age = this.deps.license.heartbeatAgeSeconds()
    // 从未心跳过（age 为 Infinity）也必须发一次，否则 join 后永远不算在线
    if (Number.isFinite(age) && age * 1000 < settings.heartbeatMs) return
    const stats = this.deps.state.todayStats()
    const request: PeerHeartbeatRequest = {
      peer_id: this.deps.license.peerId(),
      token: this.deps.state.licenseValue('token'),
      endpoint: settings.advertiseEndpoint,
      holds: this.deps.store.declaredHolds(),
      watermark: this.watermarks(),
      stats: { uptime_s: stats.online_s, served_q: stats.served_q, sent_bytes: stats.sent_bytes, avg_latency_ms: 0 },
      revocation_seq: this.deps.license.revocationSeq(),
    }
    const response = this.deps.client.heartbeatLocal({ body: request, registryVersion: report.registry_version })
    if (response.token) this.deps.license.setToken(response.token, response.expires_at, ['query', 'download', 'ingest', 'seed'])
    // 心跳成功本身必须刷新时间戳：换发令牌不等于“心跳过”
    this.deps.license.markHeartbeat()
    report.heartbeat = true
  }

  private watermarks(): Record<string, number> {
    const rows = this.deps.state.all<{ dataset: string, delta_seq: number }>('SELECT dataset, delta_seq FROM dataset_watermark')
    const out: Record<string, number> = {}
    for (const row of rows) out[row.dataset] = Number(row.delta_seq)
    return out
  }

  /**
   * 清单与水位：每个数据集只补足「首片」目标（默认 1~3 片，取体积最小的活性分片），
   * 覆盖度不足由本机按 DHT 清单自行决定，不再依赖中心指派，避免一入网就把整库往本机拉。
   */
  private async pullManifests(report: SyncReport): Promise<void> {
    const settings = this.deps.settings()
    const target = Math.max(OBLIGATION.minShardsHeld, settings.initialShards)
    const datasets = this.deps.registry.snapshot().datasets.filter(dataset => dataset.p2p_status === 'active')
    for (const dataset of datasets) {
      let manifest: ManifestSnapshot
      try {
        manifest = await this.deps.registry.manifest(dataset.dataset)
      } catch (error) {
        // 单数据集清单拉取失败不影响其它数据集
        void error
        continue
      }
      report.manifests += 1
      if (!manifest.verified) continue
      const held = this.deps.store.list(dataset.dataset, ['active', 'holding', 'swapping']).length
      const need = Math.max(0, target - held)
      if (need > 0) {
        const fresh = manifest.shards
          .filter(shard => shard.status === 'active' && !this.deps.store.get(shard.shard_id))
          .sort((a, b) => a.bytes - b.bytes)
          .slice(0, need)
        for (const shard of fresh) if (this.deps.downloader.enqueue(shard, 50)) report.queued += 1
      }
      for (const delta of manifest.deltas.slice(-3)) {
        const seen = this.deps.state.get('SELECT seq FROM deltas_seen WHERE dataset = ? AND seq = ?', dataset.dataset, delta.seq)
        if (!seen) await this.deps.downloader.downloadDelta(dataset.dataset, delta)
      }
    }
  }

  /**
   * 声明持有：凡已通过完整性复核的活性分片都对外声明（声明即做种义务）。
   * initialShards 只限制首次下载目标，不限制声明；已声明片不自动回收。
   */
  private declareShards(_settings: BigdataSettings): number {
    const candidates = this.deps.store.list('', ['active'])
      .filter(shard => !shard.declared && !this.deps.store.verifyWindowStale(shard))
    for (const shard of candidates) this.deps.store.setDeclared(shard.shard_id, true)
    return candidates.length
  }

  /** 复核窗口外的分片逐个重算摘要；失配立即降级，避免把坏片当库存。 */
  private async verifyHeld(): Promise<number> {
    const stale = this.deps.store.list('', ['active', 'holding']).filter(shard => this.deps.store.verifyWindowStale(shard))
    let verified = 0
    for (const shard of stale.slice(0, 4)) {
      const manifest = this.deps.registry.manifestSnapshot(shard.dataset)
      const definition = manifest?.shards.find(item => item.shard_id === shard.shard_id)
      const report = await this.deps.store.verifyIntegrity(shard, definition?.pieces ?? [])
      if (report.ok) {
        this.deps.store.markVerified(shard.shard_id)
        verified += 1
      } else {
        this.deps.store.setStatus(shard.shard_id, 'deprecated')
      }
    }
    return verified
  }

  /** 清单解析：供下载器按 shard_id 取最新定义。 */
  resolveShard(shardId: string): ManifestShard | null {
    for (const dataset of this.deps.registry.snapshot().datasets) {
      const manifest = this.deps.registry.manifestSnapshot(dataset.dataset)
      const found = manifest?.shards.find(shard => shard.shard_id === shardId)
      if (found) return found
    }
    return null
  }
}
