import { createHash } from 'node:crypto'
import { isPeerId, type NodeIdentity } from './identity.ts'
import { RecordStore, verifyRecord, type SignedRecord } from './record-store.ts'
import { RoutingTable, bucketIndex, type RoutingNode } from './routing.ts'

const ALPHA = 3
const LOOKUP_ROUNDS = 8
const DEFAULT_TTL_MS = 10 * 60_000

/** DHT 线上的最小 RPC 契约：所有节点（插件、OEM 后端、Bootstrap 种子）都实现这几个入口。 */
export interface DhtWire {
  ping(from: NodeInfo): Promise<{ ok: boolean }>
  findNode(from: NodeInfo, target: string): Promise<RoutingNode[]>
  findValue(from: NodeInfo, key: string): Promise<{ record: SignedRecord | null, nodes: RoutingNode[] }>
  store(from: NodeInfo, record: SignedRecord): Promise<{ stored: boolean }>
}

/** 节点自我介绍：id + 对外地址 + 公钥；对端据此验签并回填路由表。 */
export interface NodeInfo {
  peerId: string
  endpoint: string
  publicKey: string
}

export interface DhtOptions {
  identity: NodeIdentity
  /** 对外可达的地址（http://host:port）；空串表示仅出站。 */
  endpoint: () => string
  /** 发送 RPC 到某个节点的 HTTP 客户端。 */
  rpc: (endpoint: string, method: string, body: unknown) => Promise<unknown>
  /** 初始种子节点地址（Bootstrap）。 */
  bootstrap: string[]
  clock?: () => number
}

export function nodeInfoOf(id: string, endpoint: string, publicKey: string): NodeInfo {
  return { peerId: id, endpoint, publicKey }
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function nodeFromWire(value: unknown): RoutingNode | null {
  const row = recordOf(value)
  const id = typeof row.id === 'string' ? row.id : ''
  const endpoint = typeof row.endpoint === 'string' ? row.endpoint : ''
  if (!isPeerId(id) || !/^https?:\/\//i.test(endpoint)) return null
  return { id, endpoint: endpoint.replace(/\/+$/, ''), publicKey: typeof row.publicKey === 'string' ? row.publicKey : '', lastSeen: Date.now(), reachable: true }
}

/**
 * Kademlia DHT 节点：去中心化发现与记录存储。
 * - 路由表按异或距离分桶；查找是 α 并行、逐轮逼近最近节点。
 * - 记录以发布者签名信封流转，未验签一律不入表。
 * - 无中心服务器：任意已知节点都可作 Bootstrap，Origin 只是一个普通种子。
 */
export class DhtNode {
  readonly routing: RoutingTable
  readonly records = new RecordStore()
  readonly identity: NodeIdentity
  private readonly options: DhtOptions
  private readonly clock: () => number

  constructor(options: DhtOptions) {
    this.options = options
    this.identity = options.identity
    this.clock = options.clock ?? Date.now
    this.routing = new RoutingTable(this.identity.peerId, this.clock)
  }

  get selfId(): string {
    return this.identity.peerId
  }

  info(): NodeInfo {
    return nodeInfoOf(this.identity.peerId, this.options.endpoint(), this.identity.publicKeyBase64)
  }

  /** 读取公开的 peer 目录：列表是线索不是信任，每个条目都必须分别验 id/地址/公钥。 */
  private seedEndpoints(): string[] {
    return this.options.bootstrap.map(value => value.trim().replace(/\/+$/, '')).filter(value => /^https?:\/\//i.test(value))
  }

  /** 启动/周期刷新：向种子（及其返回的邻居）做一次 FIND_NODE，逐步填满路由表。 */
  async bootstrap(): Promise<number> {
    const seeds = this.seedEndpoints()
    if (!seeds.length) return 0
    let added = 0
    for (const endpoint of seeds) {
      try {
        const info = recordOf(await this.options.rpc(endpoint, 'info', {}))
        const node = nodeFromWire({ id: info.peerId, endpoint: info.endpoint || endpoint, publicKey: info.publicKey })
        if (!node) continue
        if (this.routing.touch(node)) added += 1
        const neighbors = await this.findNode(node, this.selfId)
        for (const neighbor of neighbors) if (this.routing.touch(neighbor)) added += 1
      } catch (error) {
        // 单个种子不可达不影响其它种子；下一轮再试
        void error
      }
    }
    return added
  }

  /* ------------------------------------------------------------- 本机入口 */

  async handleInfo(): Promise<NodeInfo> {
    return this.info()
  }

  async handlePing(from: NodeInfo): Promise<{ ok: boolean }> {
    if (from.peerId !== this.selfId) this.routing.touch({ id: from.peerId, endpoint: from.endpoint, publicKey: from.publicKey, reachable: true })
    return { ok: true }
  }

  async handleFindNode(from: NodeInfo, target: string): Promise<RoutingNode[]> {
    if (from.peerId !== this.selfId) this.routing.touch({ id: from.peerId, endpoint: from.endpoint, publicKey: from.publicKey, reachable: true })
    const wanted = isPeerId(target) ? target : ''
    if (!wanted) return []
    const closest = this.routing.closest(wanted, 20)
    return closest.map(node => ({ ...node, reachable: true }))
  }

  async handleFindValue(from: NodeInfo, key: string): Promise<{ record: SignedRecord | null, nodes: RoutingNode[] }> {
    if (from.peerId !== this.selfId) this.routing.touch({ id: from.peerId, endpoint: from.endpoint, publicKey: from.publicKey, reachable: true })
    // key 是 recordKey 的哈希（DHT 键空间）：记录表按 recordKey 保存，故按哈希反查
    const record = this.records.list().find(item => hashOfRecordKey(item.recordKey) === key) ?? null
    if (record) return { record, nodes: [] }
    return { record: null, nodes: this.routing.closest(key, 20) }
  }

  async handleStore(from: NodeInfo, record: SignedRecord): Promise<{ stored: boolean }> {
    if (from.peerId !== this.selfId) this.routing.touch({ id: from.peerId, endpoint: from.endpoint, publicKey: from.publicKey, reachable: true })
    // 发布者公钥由 from 提供：记录只能属于发送它的节点，不能转存他人身份的记录
    if (!from.publicKey || !verifyRecord(record, (message, signature, publicKey) => this.identity.verify(message, signature, publicKey), from.publicKey)) {
      return { stored: false }
    }
    if (record.publisher !== from.peerId) return { stored: false }
    // 同键同版本来自同一发布者：已存在即视为存储成功（副本幂等）
    const existing = this.records.get(record.recordKey)
    return { stored: existing ? existing.version >= record.version : this.records.put(record) }
  }

  /* --------------------------------------------------------------- RPC */

  private async findNode(node: RoutingNode, target: string): Promise<RoutingNode[]> {
    try {
      const raw = await this.options.rpc(node.endpoint, 'find_node', { from: this.info(), target })
      const list = Array.isArray(recordOf(raw).nodes) ? recordOf(raw).nodes as unknown[] : []
      this.routing.touch({ ...node, reachable: true })
      return list.map(nodeFromWire).filter((item): item is RoutingNode => item !== null)
    } catch (error) {
      void error
      this.routing.markUnreachable(node.id)
      return []
    }
  }

  /** 迭代查找：每轮向最近的 α 个未查询节点发 FIND_NODE，直到候选集不再变近。 */
  async lookup(target: string, wantRecord = false): Promise<{ nodes: RoutingNode[], record: SignedRecord | null }> {
    if (!isPeerId(target)) return { nodes: [], record: null }
    const shortlist = new Map<string, RoutingNode>()
    for (const node of this.routing.closest(target, 20)) shortlist.set(node.id, node)
    const queried = new Set<string>()
    let bestRecord: SignedRecord | null = null
    for (let round = 0; round < LOOKUP_ROUNDS; round += 1) {
      const candidates = [...shortlist.values()]
        .filter(node => !queried.has(node.id))
        .sort((a, b) => (a.id === target ? -1 : b.id === target ? 1 : 0))
        .slice(0, ALPHA)
      if (!candidates.length) break
      for (const node of candidates) queried.add(node.id)
      const results = await Promise.all(candidates.map(async node => {
        try {
          if (wantRecord) {
            const raw = recordOf(await this.options.rpc(node.endpoint, 'find_value', { from: this.info(), key: target }))
            this.routing.touch({ ...node, reachable: true })
            const nodes = Array.isArray(raw.nodes) ? raw.nodes.map(nodeFromWire).filter((item): item is RoutingNode => item !== null) : []
            return { nodes, record: raw.record ? (raw.record as SignedRecord) : null }
          }
          const nodes = await this.findNode(node, target)
          return { nodes, record: null }
        } catch (error) {
          void error
          this.routing.markUnreachable(node.id)
          return { nodes: [] as RoutingNode[], record: null }
        }
      }))
      for (const result of results) {
        if (result.record && !bestRecord) bestRecord = result.record
        for (const node of result.nodes) if (!shortlist.has(node.id) && node.id !== this.selfId) shortlist.set(node.id, node)
      }
      if (bestRecord) break
    }
    const nodes = this.routing.closest(target, 20)
    return { nodes, record: bestRecord }
  }

  /** 存储记录到距键最近的 K 个节点（含自己）。 */
  async store(record: SignedRecord): Promise<number> {
    this.records.put(record)
    const key = hashOfRecordKey(record.recordKey)
    const { nodes } = await this.lookup(key)
    // 本机就是离键最近的节点之一：保留本地副本，保证发布者离线时仍可应答
    let stored = this.records.get(record.recordKey) ? 1 : 0
    await Promise.all(nodes.slice(0, 8).map(async node => {
      try {
        const raw = recordOf(await this.options.rpc(node.endpoint, 'store', { from: this.info(), record }))
        if (raw.stored === true) stored += 1
        this.routing.touch({ ...node, reachable: true })
      } catch (error) {
        void error
        this.routing.markUnreachable(node.id)
      }
    }))
    return stored
  }

  /** 按 recordKey 取记录：先本地，再迭代查找；取回时必须重新验签后才算数。 */
  async fetch(recordKey: string, publicKey: string): Promise<SignedRecord | null> {
    const local = this.records.get(recordKey)
    if (local) return local
    // find_value 的 key 就是 recordKey 的哈希；对端据此定位最近的节点
    const { record } = await this.lookup(hashOfRecordKey(recordKey), true)
    if (!record) return null
    if (!verifyRecord(record, (message, signature, keyValue) => this.identity.verify(message, signature, keyValue), publicKey)) return null
    this.records.put(record)
    return record
  }

  /** 外部节点发来的“加入”提示：把 from 回填进路由表。 */
  touchFrom(from: NodeInfo): void {
    if (from.peerId === this.selfId || !isPeerId(from.peerId)) return
    this.routing.touch({ id: from.peerId, endpoint: from.endpoint, publicKey: from.publicKey, reachable: true })
  }

  /** 桶满时先探活最久未见者，失败再淘汰，符合 Kademlia 的 LRU 语义。 */
  async touchOrEvict(from: NodeInfo): Promise<void> {
    if (from.peerId === this.selfId || !isPeerId(from.peerId)) return
    if (this.routing.touch({ id: from.peerId, endpoint: from.endpoint, publicKey: from.publicKey, reachable: true })) return
    const index = bucketIndex(this.selfId, from.peerId)
    const oldest = this.routing.bucket(index)[0]
    if (oldest) {
      try {
        await this.options.rpc(oldest.endpoint, 'ping', { from: this.info() })
      } catch (error) {
        void error
        this.routing.markUnreachable(oldest.id)
      }
    }
    this.routing.evictStale(index)
    this.routing.touch({ id: from.peerId, endpoint: from.endpoint, publicKey: from.publicKey, reachable: true })
  }

  prune(ttlMs = DEFAULT_TTL_MS): { nodes: number, records: number } {
    return { nodes: this.routing.prune(ttlMs, this.clock()), records: this.records.prune(this.clock()) }
  }
}

/** 记录键的哈希 = sha256(recordKey)，作为 DHT 的 160 位目标（取前 40 hex）。 */
export function hashOfRecordKey(recordKey: string): string {
  return createHash('sha256').update(recordKey).digest('hex').slice(0, 40)
}
