import { promises as fs, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import type { ExternalKnowledgeInput, KnowledgeService } from './service.js'
import type { Entry } from './types.js'
import type { OnlineKb } from './online-kb.js'
import { decodeText, fileKind, unpackZip } from './import-files.js'
import { slug } from './storage-layout.js'
import { P2P_ENV_DEFAULTS } from '@deepseek-ai/dsh-p2p-core'

/**
 * 知识中心：平台知识库、内部共享知识库、行业知识库（P2P）。
 * 平台/内部内容走平台 HTTP；行业知识包通过 bigdata 独立 P2P 服务的本地控制面存取。
 * 这里只做编排与导入，分片、加密、做种由 bigdata 服务负责。
 */

export interface P2PAdapter {
  status(): Promise<any>
  catalog(): Promise<any>
  publish(pack: any): Promise<any>
  fetchPack(packId: string, existingKeys?: string[]): Promise<any>
}

/** 组织哈希的规范口径：平台与 P2P 服务登记成员、密钥时必须用同一算法。 */
export function orgIdHashOf(orgType: string, orgUserId: string): string {
  return createHash('sha256').update(`awbotdsh:${orgType}:${orgUserId}`).digest('hex').slice(0, 32)
}

/**
 * 独立 awbotdsh-p2p 服务的控制面适配器。
 * 只访问本机控制端口；地址与协议取自环境级共享配置（ctx.p2pEnv），
 * 配对密钥来自凭据服务或状态目录的 pairing.key，不落插件配置。
 */
export class BigdataP2PAdapter implements P2PAdapter {
  private readonly baseUrl: string
  private readonly protocol: string

  constructor(env: { controlUrl?: string; protocol?: string } = {}) {
    const base = env.controlUrl || process.env.AWBOTDSH_P2P_URL || process.env.AWBOTDSH_BIGDATA_URL || P2P_ENV_DEFAULTS.controlUrl
    this.baseUrl = base.replace(/\/+$/, '')
    this.protocol = env.protocol || process.env.AWBOTDSH_P2P_PROTOCOL || P2P_ENV_DEFAULTS.protocol
  }

  private pairingKey(): string {
    const direct = String(process.env.AWBOTDSH_P2P_PAIRING_KEY || process.env.P2P_SVC_PAIRING_KEY || '').trim()
    if (direct) return direct
    for (const dir of [process.env.AWBOTDSH_P2P_STATE_DIR, process.env.P2P_SVC_STATE_DIR]) {
      if (!dir) continue
      try { return readFileSync(path.join(dir, 'pairing.key'), 'utf8').trim() } catch { /* try next */ }
    }
    return ''
  }

  private async call(pathname: string, init: RequestInit = {}, timeoutMs = 15000): Promise<any> {
    const pairing = this.pairingKey()
    if (!pairing) {
      throw new Error('未配置 P2P 配对密钥：请设置 AWBOTDSH_P2P_PAIRING_KEY，或设置 AWBOTDSH_P2P_STATE_DIR 指向含 pairing.key 的服务状态目录')
    }
    let response: Response
    try {
      response = await fetch(`${this.baseUrl}${pathname}`, {
        ...init,
        headers: {
          accept: 'application/json',
          'x-pairing-key': pairing,
          'x-p2p-protocol': this.protocol,
          ...(init.body ? { 'content-type': 'application/json' } : {}),
          ...(init.headers || {}),
        },
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error: any) {
      throw new Error(`P2P 服务不可用（${this.baseUrl}）：${error?.message || error}。请先启动 awbotdsh-p2p 后台服务。`)
    }
    const text = await response.text()
    let data: any = null
    try { data = text ? JSON.parse(text) : null } catch { /* non-json error body */ }
    if (!response.ok || data?.status === 'error') {
      throw new Error((data && (data.error_message || data.error || data.message)) || `P2P 服务返回 HTTP ${response.status}`)
    }
    return data && typeof data === 'object' && 'data' in data ? data.data : data
  }

  status(): Promise<any> {
    return this.call('/status')
  }

  catalog(): Promise<any> {
    return this.call('/catalog')
  }

  publish(pack: any): Promise<any> {
    return this.call('/publish', { method: 'POST', body: JSON.stringify(pack) })
  }

  /** 下载 → 导入交接 → 读取 handoff JSONL；bigdata 只交付校验后的内容。 */
  async fetchPack(packId: string, existingKeys: string[] = []): Promise<any> {
    const downloaded = await this.call('/download', {
      method: 'POST',
      body: JSON.stringify({ pack_id: packId, target_kb: 'awbotdsh-knowledge', conflict_policy: 'skip', seed_after: true }),
    }, 600000)
    const revision = Number(downloaded?.revision || 1)
    const imported = await this.call('/import', {
      method: 'POST',
      body: JSON.stringify({ pack_id: packId, revision, target_kb: 'awbotdsh-knowledge', conflict_policy: 'skip', existing_keys: existingKeys.slice(0, 2000) }),
    }, 600000)
    const handoff = String(imported?.handoff || '')
    const entries: any[] = []
    if (handoff) {
      for (const line of readFileSync(handoff, 'utf8').split(/\r?\n/)) {
        if (!line.trim()) continue
        try { entries.push(JSON.parse(line)) } catch { /* skip malformed handoff row */ }
      }
    }
    return {
      pack_id: packId,
      revision,
      handoff,
      entries: entries.map((entry) => {
        let meta: any = {}
        try { meta = JSON.parse(String(entry.meta || '{}')) } catch { /* keep empty meta */ }
        return {
          id: String(entry.entry_id || ''),
          title: String(entry.title || ''),
          body: String(entry.content || ''),
          industry: String(entry.industry || ''),
          tags: Array.isArray(meta.tags) ? meta.tags : [],
          type: meta.type,
          project: meta.project,
        }
      }),
    }
  }
}

type PlatformItem = { topic: any; system: any; item: any }

export class KnowledgeCenter {
  constructor(
    private readonly service: KnowledgeService,
    private readonly online: OnlineKb,
    private readonly p2p: P2PAdapter = new BigdataP2PAdapter(),
  ) {}

  private entries(): Entry[] {
    return [...this.service.store.entries.values()].filter(entry => !entry.archived)
  }

  async state() {
    const [platform, p2p] = await Promise.all([
      this.online.status(await this.online.listSpaces().catch(() => [])),
      this.p2p.status().catch((error: any) => ({ connected: false, error: String(error?.message || error) })),
    ])
    const entries = this.entries()
    return {
      platform,
      p2p,
      local: {
        entries: entries.length,
        projects: [...new Set(entries.map(entry => entry.project).filter(Boolean))].slice(0, 100),
      },
    }
  }

  localEntries(query = '') {
    const keyword = query.trim().toLowerCase()
    return this.entries()
      .filter(entry => !keyword || [entry.title, entry.project, ...(entry.tags || [])].join(' ').toLowerCase().includes(keyword))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 300)
      .map(entry => ({
        id: entry.id,
        title: entry.title,
        type: entry.type,
        tags: entry.tags || [],
        project: entry.project,
        updatedAt: entry.updatedAt,
        chars: entry.body.length,
      }))
  }

  platformCatalog() {
    return this.online.serviceManifest()
  }

  async internalSpaces() {
    const spaces = await this.online.listSpaces()
    return spaces
      .filter(space => space.visibility === 'ORG')
      .map(space => ({
        id: space.id,
        name: space.name,
        description: space.description,
        ownerUserId: space.ownerUserId,
        pageCount: space.pageCount,
        updatedAt: space.updatedAt,
      }))
  }

  async internalPages(spaceId: number) {
    const data = await this.online.listPages(spaceId)
    const list = Array.isArray(data?.list) ? data.list : []
    return { list: list.filter((page: any) => page.status === 'PUBLISHED') }
  }

  private platformItems(manifest: any): PlatformItem[] {
    const rows: PlatformItem[] = []
    for (const topic of Array.isArray(manifest?.topics) ? manifest.topics : []) {
      for (const system of Array.isArray(topic?.systems) ? topic.systems : []) {
        for (const item of Array.isArray(system?.items) ? system.items : []) rows.push({ topic, system, item })
      }
    }
    return rows
  }

  async syncPlatform(input: { itemIds?: number[]; project?: string } = {}) {
    const manifest = await this.online.serviceManifest()
    const wanted = new Set((input.itemIds || []).map(Number))
    const items = this.platformItems(manifest).filter(row => !wanted.size || wanted.has(Number(row.item.id)))
    const inputs: ExternalKnowledgeInput[] = []
    const errors: string[] = []
    let downloaded = 0
    for (const row of items) {
      try {
        const bytes = await this.online.platformFile(Number(row.item.id))
        downloaded += 1
        await this.collectPlatformItem(row, bytes, inputs)
      } catch (error: any) {
        errors.push(`${row.topic?.name || ''}/${row.system?.name || ''}/${row.item?.title || row.item?.id}：${error?.message || error}`)
      }
    }
    const imported = await this.service.importExternal(inputs, { project: input.project })
    return { downloaded, files: inputs.length, imported, errors }
  }

  private async collectPlatformItem(row: PlatformItem, bytes: Buffer, inputs: ExternalKnowledgeInput[]) {
    const topicName = String(row.topic?.name || '平台知识库')
    const systemName = String(row.system?.name || '未分类')
    const project = `${topicName} / ${systemName}`
    const item = row.item || {}
    const fileName = String(item.fileName || item.title || `item-${item.id}`)
    if (/\.zip$/i.test(fileName)) {
      try {
        const files = unpackZip(bytes)
        const texts = files.filter(file => fileKind(file.path) === 'text' && !file.attachment)
        if (texts.length) {
          for (const file of texts) {
            try {
              const body = decodeText(Buffer.from(file.data, 'base64'))
              inputs.push({
                title: path.posix.basename(file.path),
                body,
                tags: ['平台知识库', topicName, systemName],
                type: 'note',
                project,
                source: `platform:${row.topic?.id || 0}:${row.system?.id || 0}:${item.id}`,
                sourceTitle: `${project} / ${fileName}`,
                sourceRef: `platform:item:${item.id}:${file.path}`,
              })
            } catch (error: any) {
              // 非文本条目按附件保存，不阻断整个知识包
              await this.saveAttachment(topicName, systemName, file.path, Buffer.from(file.data, 'base64'), inputs, item, project)
            }
          }
          return
        }
      } catch {
        // ZIP 无法展开时按普通附件处理
      }
    }
    const kind = fileKind(fileName)
    const textual = kind === 'text' || /^text\//i.test(String(item.mimeType || ''))
    if (textual) {
      try {
        const body = decodeText(bytes)
        inputs.push({
          title: String(item.title || fileName),
          body,
          tags: ['平台知识库', topicName, systemName],
          type: 'note',
          project,
          source: `platform:${row.topic?.id || 0}:${row.system?.id || 0}:${item.id}`,
          sourceTitle: `${project} / ${fileName}`,
          sourceRef: `platform:item:${item.id}:${fileName}`,
        })
        return
      } catch {
        // 编码不支持时按附件保存
      }
    }
    await this.saveAttachment(topicName, systemName, fileName, bytes, inputs, item, project)
  }

  private async saveAttachment(
    topicName: string,
    systemName: string,
    fileName: string,
    bytes: Buffer,
    inputs: ExternalKnowledgeInput[],
    item: any,
    project: string,
  ) {
    const safe = path.posix.basename(fileName).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 120) || 'file'
    const relative = path.posix.join('sources', 'center', slug(topicName), slug(systemName), safe)
    const target = this.service.store.local(relative)
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(target, bytes)
    inputs.push({
      title: String(item.title || fileName),
      body: `# ${item.title || fileName}\n\n${item.description || ''}\n\n文件已下载到本地：\`${relative}\`\n\n文件大小：${bytes.length} 字节`,
      tags: ['平台知识库', '附件', topicName, systemName],
      type: 'note',
      project,
      source: `platform:file:${relative}`,
      sourceTitle: `${project} / ${fileName}`,
      sourceRef: `platform:item:${item.id}:${relative}`,
    })
  }

  async syncInternal(input: { spaceIds?: number[]; project?: string } = {}) {
    const spaces = await this.internalSpaces()
    const wanted = new Set((input.spaceIds || []).map(Number))
    const selected = spaces.filter(space => !wanted.size || wanted.has(space.id))
    const inputs: ExternalKnowledgeInput[] = []
    const errors: string[] = []
    let pages = 0
    for (const space of selected) {
      try {
        const rows: any[] = []
        for (let page = 1; page <= 20; page += 1) {
          const listed = await this.online.listPages(space.id, page, 200)
          const list = Array.isArray(listed?.list) ? listed.list : []
          rows.push(...list)
          const total = Number(listed?.total || 0)
          if (list.length < 200 || rows.length >= total) break
        }
        for (const row of rows) {
          try {
            const detail = await this.online.readPage(Number(row.id))
            inputs.push({
              title: String(detail?.title || row.title || '内部知识页'),
              body: String(detail?.body || ''),
              tags: ['内部共享', space.name],
              type: 'note',
              project: `${space.name}`,
              source: `platform:internal:${space.id}:${row.id}`,
              sourceTitle: `${space.name} / ${detail?.title || row.title || ''}`,
              sourceRef: `platform:internal:${space.id}:${row.id}`,
            })
            pages += 1
          } catch (error: any) {
            errors.push(`${space.name} / ${row.title || row.id}：${error?.message || error}`)
          }
        }
      } catch (error: any) {
        errors.push(`${space.name}：${error?.message || error}`)
      }
    }
    const imported = await this.service.importExternal(inputs, { project: input.project })
    return { spaces: selected.length, pages, imported, errors }
  }

  async shareToInternal(input: { spaceId: number; entryIds: string[] }) {
    const spaces = await this.online.listSpaces()
    const space = spaces.find(row => Number(row.id) === Number(input.spaceId))
    if (!space) throw new Error('内部共享知识库不存在或无权访问')
    if (space.visibility !== 'ORG') throw new Error('只能分享到企业/服务商内部（ORG）知识库')
    const ids = [...new Set(input.entryIds || [])]
    if (!ids.length) throw new Error('请选择要分享的知识')
    const pages: any[] = []
    const errors: string[] = []
    for (const id of ids) {
      const entry = this.service.store.entries.get(id)
      if (!entry) {
        errors.push(`${id}：本地知识不存在`)
        continue
      }
      try {
        const page = await this.online.writePage({
          spaceId: space.id,
          slug: `kb-${entry.id}`,
          type: entry.type === 'note' ? 'SUMMARY' : entry.type === 'project' ? 'SYNTHESIS' : 'CONCEPT',
          title: entry.title,
          body: entry.body,
          frontmatter: { tags: entry.tags || [], project: entry.project || '', source: 'awbotdsh-knowledge', entryId: entry.id },
          status: 'PUBLISHED',
          sourceIds: [],
        })
        pages.push({ entryId: id, pageId: page?.id, title: page?.title || entry.title })
      } catch (error: any) {
        errors.push(`${entry.title}：${error?.message || error}`)
      }
    }
    return { shared: pages.length, pages, errors }
  }

  async ensureInternalSpace() {
    const me = await this.online.me()
    const spaces = await this.online.listSpaces()
    const existing = spaces.find(space => space.visibility === 'ORG')
    if (existing) return existing
    const identities = Array.isArray(me?.identities) ? me.identities : []
    const orgType = identities.includes('SERVICE_PROVIDER') ? 'PROVIDER'
      : me?.enterprise || identities.includes('ENTERPRISE_USER') ? 'ENTERPRISE' : ''
    if (!orgType) throw new Error('当前账号没有企业或服务商身份，无法创建内部共享知识库')
    return this.online.createSpace({
      name: '内部共享知识库',
      description: '企业/服务商内部共享知识',
      scopeType: orgType,
      orgType,
      orgUserId: me.userId,
      visibility: 'ORG',
    })
  }

  async publishIndustry(input: {
    entryIds: string[]
    title: string
    description?: string
    industry: string
    visibility: 'PUBLIC' | 'ORG'
    orgType?: 'ENTERPRISE' | 'PROVIDER'
    orgUserId?: string
    tags?: string[]
    legalConfirm?: boolean
  }) {
    if (input.legalConfirm !== true) {
      throw new Error('分享前需确认内容来源合法、拥有分享权且不含敏感信息')
    }
    const entries = [...new Set(input.entryIds || [])]
      .map(id => this.service.store.entries.get(id))
      .filter((entry): entry is Entry => Boolean(entry))
    if (!entries.length) throw new Error('请选择要分享的本地知识')
    const title = String(input.title || '').trim()
    if (!title) throw new Error('请填写知识包标题')
    const industry = String(input.industry || '').trim()
    if (!industry) throw new Error('请填写行业分类')
    let orgType = input.orgType
    let orgUserId = input.orgUserId
    if (input.visibility === 'ORG') {
      if (!orgType || !orgUserId) {
        const me = await this.online.me()
        orgType = Array.isArray(me?.identities) && me.identities.includes('SERVICE_PROVIDER') ? 'PROVIDER' : 'ENTERPRISE'
        orgUserId = me?.userId
      }
      if (!orgUserId) throw new Error('内部共享需要企业/服务商组织身份')
    }
    // 内容指纹进 pack_id：同选择同内容幂等，内容变了就是新包，避免 revision 冲突。
    const fingerprint = entries.map(entry => `${entry.id}:${entry._bodyHash || entry.updatedAt}`).join('|')
    const packId = 'kb-' + createHash('sha256').update(`${title}:${fingerprint}`).digest('hex').slice(0, 24)
    return this.p2p.publish({
      pack_id: packId,
      revision: 1,
      title,
      industry,
      visibility: input.visibility,
      org_id_hash: input.visibility === 'ORG' ? orgIdHashOf(orgType || '', orgUserId || '') : '',
      source_kb: 'awbotdsh-knowledge',
      entries: entries.map(entry => ({
        entry_id: entry.id,
        title: entry.title,
        content: entry.body,
        industry,
        meta: {
          tags: [...new Set([...(entry.tags || []), ...(input.tags || [])])].slice(0, 12),
          type: entry.type,
          project: entry.project || '',
          updatedAt: entry.updatedAt,
          description: String(input.description || ''),
        },
      })),
      source: {
        source_type: 'own_business',
        collection_method: '用户从本地知识库显式分享到知识中心',
        source_urls: [],
        legal_confirm: true,
      },
    })
  }

  async industryCatalog() {
    return this.p2p.catalog()
  }

  async downloadIndustry(input: { packId: string; project?: string }) {
    const packId = String(input.packId || '').trim()
    if (!packId) throw new Error('知识包 ID 无效')
    const data = await this.p2p.fetchPack(packId, [...this.service.store.entries.keys()])
    const entries = Array.isArray(data?.entries) ? data.entries : Array.isArray(data?.pack?.entries) ? data.pack.entries : []
    if (!entries.length) throw new Error('知识包没有可导入的条目')
    const inputs: ExternalKnowledgeInput[] = entries.map((entry: any) => ({
      title: String(entry.title || '未命名知识'),
      body: String(entry.body || ''),
      tags: Array.isArray(entry.tags) ? entry.tags : [],
      type: ['note', 'method', 'pitfall', 'project'].includes(entry.type) ? entry.type : 'note',
      project: input.project || String(entry.project || `行业知识库/${packId}`),
      source: `p2p:${packId}`,
      sourceTitle: `行业知识库 ${packId}`,
      sourceRef: `p2p:${packId}:${entry.id || entry.title}`,
    }))
    const imported = await this.service.importExternal(inputs, { project: input.project })
    return { packId, revision: data?.revision || 1, imported }
  }
}