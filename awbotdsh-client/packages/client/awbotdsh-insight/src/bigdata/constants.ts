import type { ProvenanceSourceType, TokenScope } from './types.ts'

/** 协议版本；与 Origin 侧 p2p 契约一同演进。 */
export const PROTOCOL_VERSION = 'v1'

/**
 * 默认 Bootstrap 种子：Origin 已降级为普通 DHT 种子，不再承担注册/签名/分配。
 * 用户可换成任意已知节点地址（逗号分隔），旧 originBase 设置同样并入种子列表。
 */
export const DEFAULT_ORIGIN_BASE = 'https://api.aiworkin.com'

export const DEFAULT_BOOTSTRAP = [DEFAULT_ORIGIN_BASE] as const

export const ORIGIN_PATHS = {
  pubkey: '/p2p/pubkey',
  registry: '/p2p/registry',
  manifest: '/p2p/manifest',
  register: '/p2p/peer/register',
  heartbeat: '/p2p/peer/heartbeat',
  licenseRefresh: '/p2p/license/refresh',
  relay: '/p2p/relay',
  ingest: '/p2p/ingest/events',
  delta: '/p2p/delta',
  challenge: '/p2p/peer/challenge',
  overlay: '/p2p/overlay',
} as const

export function piecePath(dataset: string, dimKey: string, dimHash: string, revision: number, piece: number): string {
  return `/p2p/piece/${encodeURIComponent(dataset)}/${encodeURIComponent(dimKey)}/${encodeURIComponent(dimHash)}/r${revision}/${piece}`
}

/** Delta 文件按数据集与序号取；端点与 Origin 侧约定，落地前缺省返回上游不可用。 */
export function deltaPath(dataset: string, seq: number): string {
  return `${ORIGIN_PATHS.delta}/${encodeURIComponent(dataset)}/${seq}`
}

/** 凭据名：与供需插件复用同一 AIPDD Key，用户只需配置一次。 */
export const ORIGIN_KEY_REF = 'AIPDD_API_KEY'
export const PEER_KEY_REF = 'AWBOTDSH_INSIGHT_P2P_PEER_KEY'
export const NODE_KEY_REF = 'AWBOTDSH_INSIGHT_DHT_NODE_KEY'

/** 待决参数（方案 §10）：全部取默认并留配置位。 */
export const BIGDATA_DEFAULTS = {
  peerPort: 47654,
  diskBytes: 2 * 1024 * 1024 * 1024,
  pieceConcurrency: 4,
  pieceConcurrencyLimit: 8,
  pieceRetries: 3,
  queryConcurrency: 2,
  queryQps: 5,
  uploadBytesPerSec: 512 * 1024,
  heartbeatMs: 60_000,
  initialShards: 3,
  initialShardsMax: 8,
  ingestBatchSize: 200,
  manifestTtlMs: 5 * 60_000,
  registryTtlMs: 30 * 60_000,
  integrityTtlMs: 10 * 60_000,
  peerQueryTimeoutMs: 4000,
  originTimeoutMs: 15_000,
  supersedeGraceDays: 30,
  releaseGraceDays: 7,
} as const

/**
 * 义务阈值：分片的存储与运营由成员自己承担，未达阈值不得索取网络数据。
 * 阈值只允许下调负担（配额），不允许关闭做种义务本身。
 */
export const OBLIGATION = {
  minShardsHeld: 1,
  /** 心跳超过该秒数视为不在线，等同未履行运营义务。 */
  heartbeatStaleSeconds: 180,
  /** 做种端口必须处于监听状态；离线（休眠/断网）不算违规但会暂停权限。 */
  requireListening: true,
  /** 令牌临期阈值：小于该秒数时心跳会带回新 token。 */
  tokenRenewSeconds: 24 * 3600,
  /** 整片完整性复验的最低间隔由 BIGDATA_DEFAULTS.integrityTtlMs 控制。 */
} as const

export const QUERY_LIMITS = {
  min: 1,
  max: 2000,
  default: 200,
  /** 联机查询禁止深翻页枚举：offset+limit 上限。 */
  maxScannedRows: 5000,
} as const

export const BIGDATA_SCHEMA_VERSION = 1
/** 'BDSH' —— 拒绝非本插件创建的状态库。 */
export const BIGDATA_APPLICATION_ID = 0x42445348

export const TOKEN_SCOPES: readonly TokenScope[] = ['query', 'download', 'ingest', 'seed']

export const PROVENANCE_SOURCE_TYPES: readonly ProvenanceSourceType[] = [
  'self_operated',
  'public_web',
  'user_consented',
  'licensed_db',
  'own_business',
]
export const PROVENANCE_SOURCE_LABELS: Record<ProvenanceSourceType, string> = {
  self_operated: '自营采集',
  public_web: '公开网页',
  user_consented: '用户授权',
  licensed_db: '授权库',
  own_business: '自有业务',
}

/** 错误码与双语指引：错误必须可行动。 */
export const ERROR_CODES = {
  P2P_NO_LICENSE: {
    code: 'P2P_NO_LICENSE',
    zh: '尚未履行分片存储与运营义务，无法使用大数据工具。请在「大数据」页签完成入网：注册成员身份、下载并持有分片、保持做种在线与心跳。',
    en: 'Big-data tools require local shard storage and seeding operation. Join the network in the Big Data tab: register, hold verified shards, keep the seed listener and heartbeat alive.',
  },
  P2P_TOKEN_EXPIRED: {
    code: 'P2P_TOKEN_EXPIRED',
    zh: '成员令牌已过期，等待下一次心跳自动续发；可在「大数据」页签点击「立即同步」。',
    en: 'Member token expired. The next heartbeat renews it, or trigger "Sync now" in the Big Data tab.',
  },
  P2P_REVOKED: {
    code: 'P2P_REVOKED',
    zh: '本机成员身份已被吊销，联机权限失效；本机已持有的数据仍可正常查询与导出。',
    en: 'This member identity was revoked; network privileges are off. Locally held data stays queryable and exportable.',
  },
  P2P_QUOTA_EXCEEDED: {
    code: 'P2P_QUOTA_EXCEEDED',
    zh: '已触发并发或速率配额，稍后重试或降低查询频率；配额属于合法服务上限，不影响成员状态。',
    en: 'Concurrency or rate quota reached. Retry later; quota limits are legitimate service ceilings and do not affect membership.',
  },
  P2P_SHARD_NOT_HELD: {
    code: 'P2P_SHARD_NOT_HELD',
    zh: '该分片未被本机持有（或已撤销声明），请先补种或改用官方通道查询。',
    en: 'Shard is not held locally (declaration withdrawn). Seed it first or use the official channel.',
  },
  P2P_FRESHNESS_REQUIRED: {
    code: 'P2P_FRESHNESS_REQUIRED',
    zh: '该数据集要求新鲜度或敏感补全，需走官方通道直查；请配置平台 Key 后重试。',
    en: 'This dataset requires freshness or sensitive completion; use the official channel with a configured platform key.',
  },
  P2P_UPSTREAM_UNAVAILABLE: {
    code: 'P2P_UPSTREAM_UNAVAILABLE',
    zh: '官方通道当前不可用；可稍后重试，或改用本机已持有分片做有界查询。',
    en: 'Official channel unavailable. Retry later or query locally held shards instead.',
  },
  P2P_DECLARATION_MISSING: {
    code: 'P2P_DECLARATION_MISSING',
    zh: '缺少来源声明：请填写 source_type、一句话采集说明与合规确认；查询请补 scene 用途。',
    en: 'Missing declaration: provide source_type, a one-line collection note and legal confirm; queries need a scene.',
  },
  P2P_IPV6_REQUIRED: {
    code: 'P2P_IPV6_REQUIRED',
    zh: '共享数据业务要求先开通 IPv6。请在「设置 → 环境监测」或本页签点击「开通 IPv6」，完成后重新检测；路由器或运营商未下发 IPv6 前缀时也需先开启。',
    en: 'Shared data requires IPv6. Enable it from Settings → Environment check or this tab, then rescan; also enable IPv6 on the router or ISP when no prefix is advertised.',
  },
  // Origin 侧实现的细分错误：保留原始语义，避免全部折叠成「上游不可用」
  P2P_SHARD_UNKNOWN: {
    code: 'P2P_SHARD_UNKNOWN',
    zh: 'Origin 清单里没有该分片（本机清单可能过期），请立即同步后重试。',
    en: 'Origin has no such shard (local manifest may be stale). Run sync and retry.',
  },
  P2P_SHARD_MISSING: {
    code: 'P2P_SHARD_MISSING',
    zh: 'Origin 侧分片文件缺失，请稍后重试或换用其它副本。',
    en: 'Origin shard file is missing; retry later or use another replica.',
  },
  P2P_PIECE_RANGE: {
    code: 'P2P_PIECE_RANGE',
    zh: 'piece 序号越界：清单与文件不一致，请重新同步 Manifest。',
    en: 'Piece index out of range: manifest and file disagree; re-sync the manifest.',
  },
  P2P_PIECE_HASH: {
    code: 'P2P_PIECE_HASH',
    zh: 'piece 哈希与清单不一致：已判定坏源并换源，持续失败请重新下载该片。',
    en: 'Piece hash mismatch: source marked bad and switched; if it persists, re-download the shard.',
  },
  P2P_DELTA_UNKNOWN: {
    code: 'P2P_DELTA_UNKNOWN',
    zh: 'Origin 尚无该增量：保持 Base 查询，等待下一次同步。',
    en: 'Origin has no such delta yet; keep querying the base and sync later.',
  },
  P2P_DELTA_MISSING: {
    code: 'P2P_DELTA_MISSING',
    zh: '增量文件缺失，稍后同步会重试拉取。',
    en: 'Delta file missing; the next sync retries the download.',
  },
  P2P_DELTA_HASH: {
    code: 'P2P_DELTA_HASH',
    zh: '增量文件哈希不一致，已拒收；稍后重试。',
    en: 'Delta hash mismatch; rejected. Retry later.',
  },
  P2P_PEER_UNREACHABLE: {
    code: 'P2P_PEER_UNREACHABLE',
    zh: '目标成员不可达（离线或 NAT），改用 Origin/官方通道。',
    en: 'Target peer unreachable (offline/NAT); use Origin or the official channel.',
  },
  P2P_RELAY_FAILED: {
    code: 'P2P_RELAY_FAILED',
    zh: '经 Origin 中转失败，稍后重试或改用官方通道。',
    en: 'Origin relay failed; retry later or use the official channel.',
  },
  P2P_KEY_UNAVAILABLE: {
    code: 'P2P_KEY_UNAVAILABLE',
    zh: 'Origin 签名密钥未配置：网络暂不可用，请联系平台运维。',
    en: 'Origin signing key is not configured; the network is unavailable until ops fixes it.',
  },
} as const

export type P2PErrorCode = keyof typeof ERROR_CODES

/** 校验错误码是否已登记，避免未定义码泄漏到面板与工具输出。 */
export function isP2PErrorCode(value: string): value is P2PErrorCode {
  return Object.prototype.hasOwnProperty.call(ERROR_CODES, value)
}

export function errorGuidance(code: string, locale: 'zh' | 'en' = 'zh'): string {
  const entry = isP2PErrorCode(code) ? ERROR_CODES[code] : null
  if (!entry) return code
  return locale === 'en' ? entry.en : entry.zh
}

/** 数据目录内的相对布局；绝对路径由 settings.ts 拼接。 */
export const SHARD_FILE_SUFFIX = '.sqlite'
export const WATERMARK_FILE_PREFIX = 'wm_'
export const MANIFEST_CACHE_FILE = 'manifest.json'
export const REGISTRY_CACHE_FILE = 'registry.json'
export const STATE_DB_FILE = 'state.db'
export const BOOTSTRAP_FILE = 'bootstrap.json'
export const DEPRECATED_GRACE_MS = BIGDATA_DEFAULTS.supersedeGraceDays * 24 * 3600_000

export function shardPathOf(dataset: string, dimKey: string, dimHash: string, revision: number): string {
  return [dataset, dimKey, dimHash, `r${revision}${SHARD_FILE_SUFFIX}`].join('/')
}
