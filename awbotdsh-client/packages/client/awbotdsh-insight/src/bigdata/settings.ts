import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { BIGDATA_DEFAULTS, DEFAULT_BOOTSTRAP, DEFAULT_ORIGIN_BASE, QUERY_LIMITS } from './constants.ts'
import { pluginRoot } from '../settings.ts'
export { p2pEnvRoot, p2pEnvSettingsFile } from '@deepseek-ai/dsh-p2p-core'
import {
  loadP2PEnvSettings,
  saveP2PEnvSettings,
  type P2PEnvSettings,
} from '@deepseek-ai/dsh-p2p-core'

/** 大数据域自成一套配置与目录，避免与热点/趋势既有链路互相影响。 */
export function bigdataRoot(): string {
  return join(pluginRoot(), 'bigdata')
}

export function bigdataSettingsFile(): string {
  return join(bigdataRoot(), 'settings.json')
}

export function stateDbFile(): string {
  return join(bigdataRoot(), 'state.db')
}

export function shardsDir(): string {
  return join(bigdataRoot(), 'shards')
}

export function deltasDir(): string {
  return join(bigdataRoot(), 'deltas')
}

export function manifestCacheFile(): string {
  return join(bigdataRoot(), 'manifest.json')
}

export function registryCacheFile(): string {
  return join(bigdataRoot(), 'registry.json')
}

export function bootstrapFile(): string {
  return join(bigdataRoot(), 'bootstrap.json')
}

function safePeerId(peerId: string): string {
  return peerId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'self'
}

/** Origin 下发的哨兵 overlay（文件层追溯），命名与协议一致。 */
export function overlayFile(peerId: string): string {
  return join(bigdataRoot(), `wm_${safePeerId(peerId)}.sqlite`)
}

/** 本机结果水印台账；与 Origin overlay 分开存放，避免互相覆盖。 */
export function watermarkLedgerFile(): string {
  return join(bigdataRoot(), 'watermark_ledger.sqlite')
}

export interface BigdataSettings {
  /** 入网开关：开启即承诺存储与运营义务；不提供"暂停做种"这类减责开关。 */
  enabled: boolean
  /** 旧字段：Origin 地址；它现在只是 Bootstrap 种子之一，保留以兼容已有配置。 */
  originBase: string
  /** 数据集发布者 Ed25519 公钥（base64 raw 32B）；缺省即拒绝采信任何清单与分片。 */
  originPubkey: string
  /** DHT Bootstrap 种子地址列表（任意已知节点即可）。 */
  bootstrap: string[]
  peerPort: number
  peerBind: '0.0.0.0' | '127.0.0.1'
  advertiseEndpoint: string
  diskBytes: number
  pieceConcurrency: number
  queryConcurrency: number
  queryQps: number
  uploadBytesPerSec: number
  heartbeatMs: number
  initialShards: number
  queryLimit: number
  /** 把本机采集数据回流到共享网络，默认关；开启时面板明示换取全量查询权限。 */
  contributeBack: boolean
}

export function defaultBigdataSettings(): BigdataSettings {
  return {
    enabled: false,
    originBase: DEFAULT_ORIGIN_BASE,
    originPubkey: '',
    bootstrap: [...DEFAULT_BOOTSTRAP],
    peerPort: BIGDATA_DEFAULTS.peerPort,
    peerBind: '0.0.0.0',
    advertiseEndpoint: '',
    diskBytes: BIGDATA_DEFAULTS.diskBytes,
    pieceConcurrency: BIGDATA_DEFAULTS.pieceConcurrency,
    queryConcurrency: BIGDATA_DEFAULTS.queryConcurrency,
    queryQps: BIGDATA_DEFAULTS.queryQps,
    uploadBytesPerSec: BIGDATA_DEFAULTS.uploadBytesPerSec,
    heartbeatMs: BIGDATA_DEFAULTS.heartbeatMs,
    initialShards: BIGDATA_DEFAULTS.initialShards,
    queryLimit: QUERY_LIMITS.default,
    contributeBack: false,
  }
}

function intWithin(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.floor(parsed)))
}

function urlOf(value: unknown, fallback: string): string {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw) return fallback
  if (!/^https?:\/\//i.test(raw) || raw.includes('..')) return fallback
  return raw.replace(/\/+$/, '')
}

/** Bootstrap 种子：接受逗号/空白分隔的 http(s) 地址，去重限长；空或全非法时回落默认。 */
function bootstrapOf(value: unknown, fallback: string[]): string[] {
  const items = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[\s,]+/)
      : fallback
  const seen = new Set<string>()
  for (const item of items) {
    const raw = typeof item === 'string' ? item.trim().replace(/\/+$/, '') : ''
    if (!raw || !/^https?:\/\//i.test(raw) || raw.includes('..')) continue
    seen.add(raw)
    if (seen.size >= 8) break
  }
  return seen.size ? [...seen] : [...fallback]
}

/** Origin 公钥只接受 base64（标准或 base64url），长度必须落在 Ed25519 raw key。 */
function pubkeyOf(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim().replace(/-/g, '+').replace(/_/g, '/') : ''
  if (!raw) return ''
  const padded = raw.padEnd(Math.ceil(raw.length / 4) * 4, '=')
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(padded)) return ''
  return Buffer.from(padded, 'base64').length === 32 ? padded : ''
}

export function normalizeBigdataSettings(
  raw: unknown,
  base: BigdataSettings = defaultBigdataSettings(),
): BigdataSettings {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  /** 未提供的键沿用当前值；提供但非法的值由 cast 自行回落到该键的旧值。 */
  const pick = <K extends keyof BigdataSettings>(key: K, cast: (value: unknown, fallback: BigdataSettings[K]) => BigdataSettings[K]): BigdataSettings[K] =>
    input[key] === undefined ? cast(base[key], base[key]) : cast(input[key], base[key])
  return {
    enabled: pick('enabled', value => value === true),
    originBase: pick('originBase', value => urlOf(value, DEFAULT_ORIGIN_BASE)),
    originPubkey: pick('originPubkey', value => pubkeyOf(value)),
    bootstrap: pick('bootstrap', (value, fallback) => bootstrapOf(value, fallback)),
    peerPort: pick('peerPort', value => intWithin(value, BIGDATA_DEFAULTS.peerPort, 1024, 65535)),
    peerBind: pick('peerBind', value => {
      const candidate = typeof value === 'string' ? value.trim() : ''
      return candidate === '127.0.0.1' || candidate === '0.0.0.0' ? candidate : '0.0.0.0'
    }),
    advertiseEndpoint: pick('advertiseEndpoint', value => {
      const candidate = typeof value === 'string' ? value.trim() : ''
      return /^https?:\/\//i.test(candidate) && !candidate.includes('..') ? candidate.replace(/\/+$/, '') : ''
    }),
    diskBytes: pick('diskBytes', value => intWithin(value, BIGDATA_DEFAULTS.diskBytes, 128 * 1024 * 1024, 64 * 1024 * 1024 * 1024)),
    pieceConcurrency: pick('pieceConcurrency', value => intWithin(value, BIGDATA_DEFAULTS.pieceConcurrency, 1, BIGDATA_DEFAULTS.pieceConcurrencyLimit)),
    queryConcurrency: pick('queryConcurrency', value => intWithin(value, BIGDATA_DEFAULTS.queryConcurrency, 1, 16)),
    queryQps: pick('queryQps', value => intWithin(value, BIGDATA_DEFAULTS.queryQps, 1, 60)),
    uploadBytesPerSec: pick('uploadBytesPerSec', value => intWithin(value, BIGDATA_DEFAULTS.uploadBytesPerSec, 32 * 1024, 16 * 1024 * 1024)),
    heartbeatMs: pick('heartbeatMs', value => intWithin(value, BIGDATA_DEFAULTS.heartbeatMs, 30_000, 900_000)),
    initialShards: pick('initialShards', value => intWithin(value, BIGDATA_DEFAULTS.initialShards, 1, BIGDATA_DEFAULTS.initialShardsMax)),
    queryLimit: pick('queryLimit', value => intWithin(value, QUERY_LIMITS.default, QUERY_LIMITS.min, QUERY_LIMITS.max)),
    contributeBack: pick('contributeBack', value => value === true),
  }
}

export async function loadBigdataSettings(): Promise<BigdataSettings> {
  const env = await loadP2PEnvSettings()
  try {
    const raw = JSON.parse(await readFile(bigdataSettingsFile(), 'utf8'))
    return overlayEnv(normalizeBigdataSettings(raw), env)
  } catch {
    // 首次运行或文件损坏：以环境级共享配置为默认，不阻断插件启动
    return overlayEnv(defaultBigdataSettings(), env)
  }
}

/** 环境级 P2P 配置是这些能力项的唯一真源；本插件旧字段只作迁移来源。 */
function overlayEnv(settings: BigdataSettings, env: P2PEnvSettings): BigdataSettings {
  return {
    ...settings,
    bootstrap: [...env.bootstrap],
    peerPort: env.peerPort,
    peerBind: env.peerBind,
    advertiseEndpoint: env.advertiseEndpoint,
    diskBytes: env.diskBytes,
    contributeBack: env.contributeBack,
  }
}

/** 原子写入，权限仅当前用户可读；配置里不会出现任何密钥。能力项写入环境级共享配置。 */
export async function saveBigdataSettings(next: Partial<BigdataSettings>): Promise<BigdataSettings> {
  const envPatch: Partial<P2PEnvSettings> = {}
  if (next.bootstrap !== undefined) envPatch.bootstrap = next.bootstrap
  if (next.bootstrap !== undefined) envPatch.bootstrap = next.bootstrap
  if (next.peerPort !== undefined) envPatch.peerPort = next.peerPort
  if (next.peerBind !== undefined) envPatch.peerBind = next.peerBind
  if (next.advertiseEndpoint !== undefined) envPatch.advertiseEndpoint = next.advertiseEndpoint
  if (next.diskBytes !== undefined) envPatch.diskBytes = next.diskBytes
  if (next.contributeBack !== undefined) envPatch.contributeBack = next.contributeBack
  if (Object.keys(envPatch).length) await saveP2PEnvSettings(envPatch)
  const local = normalizeBigdataSettings({ ...await loadLocalBigdataSettings(), ...next })
  await mkdir(dirname(bigdataSettingsFile()), { recursive: true })
  const temp = `${bigdataSettingsFile()}.tmp-${process.pid}-${Date.now()}`
  await writeFile(temp, JSON.stringify(local, null, 2) + '\n', { mode: 0o600 })
  try {
    await rename(temp, bigdataSettingsFile())
  } catch (error) {
    // 目标被占用时先删后改名，保持与宿主其它插件一致的落盘语义
    void error
    await rm(bigdataSettingsFile(), { force: true })
    await rename(temp, bigdataSettingsFile())
  }
  return overlayEnv(local, await loadP2PEnvSettings())
}

/** 仅读本插件自己的文件（不含环境覆盖），供合并写入时使用。 */
async function loadLocalBigdataSettings(): Promise<BigdataSettings> {
  try {
    return normalizeBigdataSettings(JSON.parse(await readFile(bigdataSettingsFile(), 'utf8')))
  } catch {
    return defaultBigdataSettings()
  }
}
