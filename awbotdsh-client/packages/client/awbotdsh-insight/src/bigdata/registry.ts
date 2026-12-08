import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { BIGDATA_DEFAULTS } from './constants.ts'
import { normalizeManifest, normalizeRegistry } from './p2p/protocol-client.ts'
import { recordKeyOf } from './p2p/record-store.ts'
import type { DhtNode } from './p2p/dht.ts'
import type { ManifestSnapshot, RegistryDataset, RegistrySnapshot } from './types.ts'

interface ManifestCache {
  version: 1
  datasets: Record<string, ManifestSnapshot>
}

const EMPTY_REGISTRY: RegistrySnapshot = { registry_version: 0, datasets: [], removed: [], unchanged: false, fetched_at: '' }

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T
  } catch (error) {
    // 首次运行或缓存损坏：返回 null 由调用方重新拉取
    void error
    return null
  }
}

function mergeManifest(base: ManifestSnapshot, patch: ManifestSnapshot): ManifestSnapshot {
  const shards = new Map(base.shards.map(shard => [shard.shard_id, shard]))
  for (const shard of patch.shards) shards.set(shard.shard_id, shard)
  const deltas = new Map(base.deltas.map(delta => [delta.delta_id, delta]))
  for (const delta of patch.deltas) deltas.set(delta.delta_id, delta)
  const watermarks = new Map(base.watermarks.map(item => [item.dataset, item]))
  for (const item of patch.watermarks) watermarks.set(item.dataset, item)
  return {
    ...patch,
    shards: [...shards.values()],
    deltas: [...deltas.values()],
    watermarks: [...watermarks.values()],
    verified: patch.verified,
  }
}

async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 })
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`
  await writeFile(temp, JSON.stringify(value) + '\n', { mode: 0o600 })
  try {
    await rename(temp, file)
  } catch (error) {
    // 目标被占用时先删后改名，与包内其它落盘语义一致
    void error
    await rm(file, { force: true })
    await rename(temp, file)
  }
}

function ageOk(fetchedAt: string, ttlMs: number, now = Date.now()): boolean {
  const at = Date.parse(fetchedAt)
  return Number.isFinite(at) && now - at < ttlMs
}

/**
 * 数据集目录缓存：面板与工具按 Registry 动态渲染，不写死任何数据集名。
 * 目录与清单都从 DHT 取（发布者签名信封）；未通过验签的清单一律不落盘、不参与路由。
 */
export class RegistryCache {
  private registry: RegistrySnapshot = EMPTY_REGISTRY
  private manifests = new Map<string, ManifestSnapshot>()

  constructor(
    private readonly dht: DhtNode,
    private readonly pubkey: () => string,
    private readonly files: { registry: string, manifests: string },
    private readonly clock: () => number = Date.now,
  ) {}

  async load(): Promise<RegistrySnapshot> {
    const cached = await readJson<RegistrySnapshot>(this.files.registry)
    if (cached && Array.isArray(cached.datasets)) this.registry = cached
    const manifests = await readJson<ManifestCache>(this.files.manifests)
    if (manifests?.datasets) {
      for (const [dataset, manifest] of Object.entries(manifests.datasets)) this.manifests.set(dataset, manifest)
    }
    return this.registry
  }

  snapshot(): RegistrySnapshot {
    return structuredClone(this.registry)
  }

  dataset(key: string): RegistryDataset | null {
    return this.registry.datasets.find(dataset => dataset.dataset === key) ?? null
  }

  async refresh(force = false): Promise<RegistrySnapshot> {
    if (!force && ageOk(this.registry.fetched_at, BIGDATA_DEFAULTS.registryTtlMs, this.clock()) && this.registry.datasets.length) return this.registry
    const record = await this.dht.fetch(recordKeyOf('registry', 'all'), this.pubkey())
    if (!record) {
      // DHT 暂无目录记录：保留既有缓存，仅刷新时间戳，等待下一次同步
      this.registry = { ...this.registry, fetched_at: new Date(this.clock()).toISOString() }
      return this.registry
    }
    const next = normalizeRegistry(record.payload, new Date(this.clock()).toISOString())
    const removed = new Set(next.removed)
    const merged: RegistrySnapshot = this.registry.datasets.length
      ? {
        registry_version: Math.max(this.registry.registry_version, next.registry_version),
        datasets: [...this.registry.datasets.filter(dataset => !removed.has(dataset.dataset) && !next.datasets.some(item => item.dataset === dataset.dataset)), ...next.datasets],
        removed: [...new Set([...this.registry.removed, ...next.removed])],
        unchanged: false,
        fetched_at: new Date(this.clock()).toISOString(),
      }
      : next
    this.registry = merged
    for (const dataset of removed) this.manifests.delete(dataset)
    await writeJsonAtomic(this.files.registry, this.registry)
    return this.registry
  }

  async manifest(dataset: string, force = false): Promise<ManifestSnapshot> {
    const cached = this.manifests.get(dataset)
    if (!force && cached?.verified && ageOk(cached.fetched_at, BIGDATA_DEFAULTS.manifestTtlMs, this.clock())) return cached
    const record = await this.dht.fetch(recordKeyOf('manifest', dataset), this.pubkey())
    if (!record) {
      if (cached) return cached
      // 无记录时返回未验签的占位清单：调用方据 verified=false 跳过，不伪造数据
      return normalizeManifest({}, dataset, this.pubkey(), new Date(this.clock()).toISOString())
    }
    const next = normalizeManifest(record.payload, dataset, this.pubkey(), new Date(this.clock()).toISOString())
    // 未通过签名时绝不并入缓存，避免污染路由
    if (!next.verified) {
      this.manifests.set(dataset, next)
      return next
    }
    const merged = cached?.verified && next.manifest_version >= cached.manifest_version ? mergeManifest(cached, next) : next
    this.manifests.set(dataset, merged)
    await this.persistManifests()
    return merged
  }

  manifestSnapshot(dataset: string): ManifestSnapshot | null {
    return this.manifests.get(dataset) ?? null
  }

  private async persistManifests(): Promise<void> {
    const datasets: Record<string, ManifestSnapshot> = {}
    for (const [dataset, manifest] of this.manifests) if (manifest.verified) datasets[dataset] = manifest
    await writeJsonAtomic(this.files.manifests, { version: 1, datasets } satisfies ManifestCache)
  }

  /** 过滤值按 Registry 声明的类型转换；未知字段拒绝，杜绝注入面扩大。 */
  coerceFilter(dataset: RegistryDataset, key: string, value: string | number): string | number | null {
    const field = dataset.filter_fields.find(item => item.key === key)
    if (!field) return null
    if (field.value_type === 'number') {
      const parsed = Number(value)
      return Number.isFinite(parsed) ? parsed : null
    }
    const text = String(value).trim()
    return text ? text.slice(0, 200) : null
  }
}
