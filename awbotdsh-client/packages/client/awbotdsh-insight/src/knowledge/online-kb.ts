/**
 * AWBot 平台线上知识库连接器。
 *
 * - 账号密码只在登录时使用一次，不落盘；只保存 30 天平台令牌。
 * - `enabled` 是用户开关：关闭时线上工具直接拒绝，不发任何请求。
 * - 数据根：<DSH_HOME>/awbotdsh-kb/online.json（0600）。
 */
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { list, record, records, strOf, text, num } from './narrow.js'

export interface OnlineKbState {
  enabled: boolean
  baseUrl: string
  username: string
  token: string
  tokenAt: string
  spaceId: number
  spaceName: string
  syncedAt: string
  syncStats: { pages: number; memories: number; entities: number; written: number }
  serviceSyncedAt: string
  serviceDir: string
  serviceStats: { topics: number; systems: number; items: number; bytes: number }
}

const EMPTY: OnlineKbState = {
  enabled: false,
  baseUrl: '',
  username: '',
  token: '',
  tokenAt: '',
  spaceId: 0,
  spaceName: '',
  syncedAt: '',
  syncStats: { pages: 0, memories: 0, entities: 0, written: 0 },
  serviceSyncedAt: '',
  serviceDir: '',
  serviceStats: { topics: 0, systems: 0, items: 0, bytes: 0 },
}

function cleanBase(raw: unknown): string {
  const value = strOf(raw).trim().replace(/\/+$/, '')
  if (!value) return ''
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('平台地址格式不正确')
  }
  if (!/^https?:$/.test(url.protocol)) throw new Error('平台地址只支持 http/https')
  return value
}

export class OnlineKb {
  private state: OnlineKbState = { ...EMPTY }

  constructor(private readonly home: string) {}

  private get file(): string {
    return join(this.home, 'awbotdsh-kb', 'online.json')
  }

  async init(): Promise<void> {
    let saved: Record<string, unknown> = {}
    try {
      const parsed: unknown = JSON.parse(await readFile(this.file, 'utf8'))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) saved = record(parsed)
    } catch {
      saved = {}
    }
    this.state = {
      ...EMPTY,
      enabled: Boolean(saved.enabled),
      baseUrl: strOf(saved.baseUrl),
      username: strOf(saved.username),
      token: strOf(saved.token),
      tokenAt: strOf(saved.tokenAt),
      spaceId: num(saved.spaceId),
      spaceName: strOf(saved.spaceName),
      syncedAt: strOf(saved.syncedAt),
      syncStats: { ...EMPTY.syncStats, ...record(saved.syncStats) },
      serviceSyncedAt: strOf(saved.serviceSyncedAt),
      serviceDir: strOf(saved.serviceDir),
      serviceStats: { ...EMPTY.serviceStats, ...record(saved.serviceStats) },
    }
  }

  private async persist(): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true })
    await writeFile(this.file, JSON.stringify(this.state, null, 2), { mode: 0o600 })
    await chmod(this.file, 0o600).catch(() => undefined)
  }

  status(spaces?: unknown[]) {
    return {
      enabled: this.state.enabled,
      baseUrl: this.state.baseUrl,
      username: this.state.username,
      connected: Boolean(this.state.token),
      tokenAt: this.state.tokenAt,
      spaceId: this.state.spaceId,
      spaceName: this.state.spaceName,
      syncedAt: this.state.syncedAt,
      syncStats: this.state.syncStats,
      serviceSyncedAt: this.state.serviceSyncedAt,
      serviceDir: this.state.serviceDir,
      serviceStats: this.state.serviceStats,
      spaces: spaces || [],
    }
  }

  async login(input: { baseUrl?: unknown; username?: unknown; password?: unknown }): Promise<unknown> {
    const baseUrl = cleanBase(input.baseUrl)
    const username = strOf(input.username).trim()
    const password = typeof input.password === 'string' ? input.password : ''
    if (!baseUrl) throw new Error('请填写平台地址')
    if (!username || !password) throw new Error('请填写平台账号和密码')
    const res = await fetch(`${baseUrl}/api/public/awbotdsh/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password }),
      signal: AbortSignal.timeout(20000),
    })
    const data = record(await res.json().catch(() => null))
    if (!res.ok || data.ok !== true) {
      throw new Error(text(data.message) || `平台返回 HTTP ${res.status}`)
    }
    if (!data.token) throw new Error('平台没有返回登录令牌')
    this.state.baseUrl = baseUrl
    this.state.username = username
    this.state.token = strOf(data.token)
    this.state.tokenAt = new Date().toISOString()
    this.state.spaceId = 0
    this.state.spaceName = ''
    this.state.syncedAt = ''
    this.state.syncStats = { ...EMPTY.syncStats }
    this.state.serviceSyncedAt = ''
    this.state.serviceDir = ''
    this.state.serviceStats = { ...EMPTY.serviceStats }
    await this.persist()
    const spaces = await this.listSpaces().catch(() => [])
    return this.status(spaces)
  }

  async save(input: { enabled?: unknown; spaceId?: unknown }): Promise<unknown> {
    if (input.enabled !== undefined) this.state.enabled = Boolean(input.enabled)
    if (input.spaceId !== undefined) {
      const spaceId = Math.max(0, Math.floor(num(input.spaceId)))
      if (spaceId !== this.state.spaceId) {
        this.state.syncedAt = ''
        this.state.syncStats = { ...EMPTY.syncStats }
      }
      this.state.spaceId = spaceId
      this.state.spaceName = ''
    }
    await this.persist()
    return this.status()
  }

  async logout(): Promise<unknown> {
    this.state.token = ''
    this.state.tokenAt = ''
    this.state.spaceId = 0
    this.state.spaceName = ''
    this.state.syncedAt = ''
    this.state.syncStats = { ...EMPTY.syncStats }
    await this.persist()
    return this.status()
  }

  private async call(pathname: string, init: RequestInit = {}): Promise<unknown> {
    if (!this.state.token) throw new Error('还没有连接平台账号，请先在「知识库」设置里登录')
    const res = await fetch(`${this.state.baseUrl}${pathname}`, {
      ...init,
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${this.state.token}`,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...record(init.headers),
      },
      signal: AbortSignal.timeout(30000),
    })
    const parsed: unknown = await res.json().catch(() => null)
    const data = record(parsed)
    if (res.status === 401) {
      this.state.token = ''
      await this.persist().catch(() => undefined)
      throw new Error('平台登录已失效，请重新连接')
    }
    if (!res.ok) {
      throw new Error(text(data.message) || text(data.error) || `平台返回 HTTP ${res.status}`)
    }
    if (typeof data.code === 'number' && data.code !== 0) {
      throw new Error(text(data.message) || '平台知识库请求失败')
    }
    return parsed && typeof parsed === 'object' && 'data' in parsed ? parsed.data : parsed
  }

  async listSpaces(): Promise<Record<string, unknown>[]> {
    return records(await this.call('/api/backend/enterprise/kb/spaces'))
  }

  /** 当前平台账号身份（用于判断企业/服务商内部共享范围）。 */
  async me(): Promise<Record<string, unknown>> {
    return record(await this.call('/api/backend/enterprise/me'))
  }

  /** 可见知识空间下的页面列表（内部共享知识库同步用，可分页）。 */
  async listPages(spaceId: number, page = 1, pageSize = 200): Promise<Record<string, unknown>> {
    const params = new URLSearchParams({ spaceId: String(spaceId), page: String(page), pageSize: String(pageSize) })
    return record(await this.call(`/api/backend/enterprise/kb/pages?${params.toString()}`))
  }

  /** 写入平台知识页（把选中本地知识分享到组织内部知识库）。 */
  async writePage(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const response = await this.call('/api/backend/enterprise/kb/pages/write', {
      method: 'POST',
      body: JSON.stringify(body),
    })
    return record(response)
  }

  /** 创建知识空间（首次内部分享时自动建 ORG 空间）。 */
  async createSpace(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const response = await this.call('/api/backend/enterprise/kb/spaces/create', {
      method: 'POST',
      body: JSON.stringify(body),
    })
    return record(response)
  }

  /** 平台知识库文件字节（知识中心同步用）。 */
  async platformFile(itemId: number): Promise<Buffer> {
    return this.downloadItem(itemId)
  }

  private async ensureSpace(): Promise<number> {
    if (this.state.spaceId) return this.state.spaceId
    const spaces = await this.listSpaces()
    if (!spaces.length) throw new Error('平台上还没有可用的知识库空间')
    const first = record(spaces[0])
    this.state.spaceId = num(first.id)
    this.state.spaceName = strOf(first.name)
    await this.persist()
    return this.state.spaceId
  }

  private ensureEnabled(): void {
    if (!this.state.enabled) throw new Error('线上知识库未开启：到「设置 → 知识库」打开开关')
  }

  /** 设备绑定是同步的前提：直接读 Link 插件保存的主机令牌。 */
  private async devicePaired(): Promise<boolean> {
    try {
      const raw = record(JSON.parse(await readFile(join(this.home, 'awbotdsh-link', 'link.json'), 'utf8')))
      return Boolean(strOf(raw.token).trim())
    } catch {
      return false
    }
  }

  private failure(code: string, message: string): Error {
    return Object.assign(new Error(message), { code })
  }

  /**
   * 一键同步：先验证设备绑定，再把平台侧 Agent 记忆提炼进当前空间，
   * 记录页数与记忆统计；成功后自动开启线上分支。
   */
  async sync(): Promise<unknown> {
    if (!(await this.devicePaired())) {
      throw this.failure('DEVICE_UNBOUND', '设备尚未绑定：请先到「设置 → 账号与余额」用平台生成的配对码完成设备绑定')
    }
    if (!this.state.token) {
      throw this.failure('ONLINE_LOGIN', '还没有连接平台账号：请到「设置 → 知识库」填写平台账号并连接')
    }
    const spaceId = await this.ensureSpace()
    const consolidated = record(await this.call('/api/backend/enterprise/kb/consolidate', {
      method: 'POST',
      body: JSON.stringify({ spaceId, limit: 100 }),
    }))
    const pages = record(await this.call(`/api/backend/enterprise/kb/pages?spaceId=${spaceId}&page=1&pageSize=1`))
    const listedPages = list(pages.items)
    const rawTotal = pages.total
    const total = rawTotal === undefined || rawTotal === null ? listedPages.length || 0 : Number(rawTotal) || 0
    this.state.enabled = true
    this.state.syncedAt = new Date().toISOString()
    this.state.syncStats = {
      pages: total,
      memories: num(consolidated.eventsScanned),
      entities: num(consolidated.entitiesUpdated),
      written: list(consolidated.pagesWritten).length,
    }
    const spaces = await this.listSpaces().catch(() => [])
    await this.persist()
    return { ...this.status(spaces), spaceId }
  }

  async readPage(pageId: number): Promise<Record<string, unknown>> {
    this.ensureEnabled()
    const id = Math.max(0, Math.floor(num(pageId)))
    if (!id) throw new Error('线上知识页 ID 无效')
    return record(await this.call(`/api/backend/enterprise/kb/pages/${id}`))
  }

  async search(query: string, topK = 8): Promise<unknown> {
    this.ensureEnabled()
    const spaceId = await this.ensureSpace()
    const params = new URLSearchParams({
      spaceId: String(spaceId),
      q: strOf(query).slice(0, 200),
      topK: String(Math.max(1, Math.min(20, Math.floor(topK) || 8))),
    })
    const data = await this.call(`/api/backend/enterprise/kb/search?${params.toString()}`)
    return { spaceId, query, result: data }
  }

  async ask(question: string): Promise<unknown> {
    this.ensureEnabled()
    const spaceId = await this.ensureSpace()
    const data = await this.call('/api/backend/enterprise/kb/ask', {
      method: 'POST',
      body: JSON.stringify({ spaceId, question: strOf(question).slice(0, 2000) }),
    })
    return { spaceId, question, result: data }
  }

  /** 平台知识库服务目录：主题 / 知识体系 / 文件条目（需已连接平台账号）。 */
  async serviceManifest(): Promise<Record<string, unknown>> {
    if (!this.state.token) throw new Error('还没有连接平台账号，请先在「知识库」设置里登录')
    return record(await this.call('/api/backend/enterprise/kb-service/manifest'))
  }

  /**
   * 下载平台知识库服务内容到本机：按「主题 / 知识体系 / 文件名」落盘。
   * 只要求平台登录态；是否开启线上检索开关不影响显式下载。
   */
  async downloadServices(): Promise<unknown> {
    if (!this.state.token) throw new Error('还没有连接平台账号，请先在「知识库」设置里登录')
    const manifest = await this.serviceManifest()
    const topics = records(manifest.topics)
    const root = join(this.home, 'awbotdsh-kb', 'services')
    let systems = 0
    let items = 0
    let bytes = 0
    for (const topic of topics) {
      const topicName = segment(topic.name, `topic-${num(topic.id)}`)
      for (const system of records(topic.systems)) {
        systems += 1
        const systemName = segment(system.name, `system-${num(system.id)}`)
        for (const item of records(system.items)) {
          const itemId = num(item.id)
          if (!itemId) continue
          const fileName = segment(item.fileName || item.title, `item-${itemId}`)
          const bytesOfItem = await this.downloadItem(itemId)
          const target = join(root, topicName, systemName, fileName)
          await mkdir(dirname(target), { recursive: true })
          await writeFile(target, bytesOfItem)
          items += 1
          bytes += bytesOfItem.byteLength
        }
      }
    }
    this.state.serviceSyncedAt = new Date().toISOString()
    this.state.serviceDir = root
    this.state.serviceStats = { topics: topics.length, systems, items, bytes }
    await this.persist()
    const spaces = await this.listSpaces().catch(() => [])
    return {
      ...this.status(spaces),
      serviceDir: root,
      serviceStats: this.state.serviceStats,
    }
  }

  private async downloadItem(itemId: number): Promise<Buffer> {
    const res = await fetch(`${this.state.baseUrl}/api/backend/enterprise/kb-service/items/${itemId}/file`, {
      headers: { authorization: `Bearer ${this.state.token}` },
      signal: AbortSignal.timeout(120000),
    })
    if (res.status === 401) {
      this.state.token = ''
      await this.persist().catch(() => undefined)
      throw new Error('平台登录已失效，请重新连接')
    }
    if (!res.ok) {
      const data = record(await res.json().catch(() => null))
      throw new Error(text(data.message) || text(data.error) || `平台返回 HTTP ${res.status}`)
    }
    return Buffer.from(await res.arrayBuffer())
  }
}

/** 路径段只保留安全字符，避免平台侧名称带出目录穿越。 */
function segment(raw: unknown, fallback: string): string {
  const value = strOf(raw)
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/^\.+$/, '')
    .trim()
    .slice(0, 120)
  return value || fallback
}
