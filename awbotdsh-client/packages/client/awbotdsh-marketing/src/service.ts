import type { Context } from '@deepseek-ai/cordis'
import { credentialRef, resolveCredentialRef } from '@deepseek-ai/dsh-credentials'
import { GEO_PLATFORMS, GEO_QUESTION_TYPES, MARKETING_FEATURES } from './constants.ts'
import {
  AIPDD_KEY_REF,
  CONNECTION_CATEGORIES,
  ConnectionsClient,
  type ConnectionDictionaryResult,
  type ConnectionLocation,
  type ConnectionPage,
} from './connections.ts'
import { SerpApiClient, SERPAPI_KEY_REF } from './serp.ts'
import {
  WECHAT_ARTICLE_STATUSES,
  WECHAT_MP_SECRET_REF,
  WechatMpClient,
  buildWechatArticlePrompt,
  normalizeWechatArticle,
  resolveWechatSecret,
  sanitizeWechatHtml,
} from './wechat.ts'
import { GeoCollector } from './collector.ts'
import { buildReport, geoMeta, asStringList, asText, brandAliases, topicScore } from './geo.ts'
import { createLlmRunner, type LlmRunner } from './llm.ts'
import {
  accountActivity,
  accountCandidates,
  extractMetrics,
  mediaCodeOf,
  MEDIA_PLATFORM_LABELS,
  voiceSummary,
  type MediaAccountCandidate,
  type MediaApiBridge,
  type MediaReply,
} from './media-bridge.ts'
import { PRESS_LANGUAGES, PRESS_PLATFORMS, PRESS_PRICING } from './press-platforms.ts'
import { DEFAULT_NAV } from './nav-defaults.ts'
import {
  INTENT_LEVELS,
  LEAD_STATUSES,
  OUTREACH_CHANNELS,
  OUTREACH_STATUSES,
  buildLeadExtractPrompt,
  buildOutreachPrompt,
  buildScorePrompt,
  leadDedupeKey,
  leadLevelOf,
  normalizeExtractedLeads,
  normalizeScore,
} from './growth.ts'
import {
  DISTRIBUTION_CONTENT_MAX,
  DISTRIBUTION_IMAGES_MAX,
  DISTRIBUTION_PLATFORMS,
  DISTRIBUTION_TITLE_MAX,
  buildVariantPrompt,
  distributionMeta,
  normalizeVariants,
  platformOf,
} from './distribution.ts'
import { BUILTIN_SKILLS, SKILL_CATEGORIES, artifactTitle, renderSkillPrompt } from './skills.ts'
import { loadSettings, normalizeSettings, pluginRoot, saveSettings } from './settings.ts'
import { MarketingStore } from './store.ts'
import type {
  BrandContext,
  DistributionContent,
  DistributionImage,
  DistributionLog,
  GeoBatch,
  GeoBatch as GeoBatchType,
  GeoObservation,
  GeoProject,
  FollowUpRecord,
  GeoQuestion,
  GeoTopic,
  GrowthEvidence,
  GrowthIntentLevel,
  GrowthLead,
  GrowthLeadStatus,
  GrowthLeadType,
  MarketingDatabase,
  MarketingSettings,
  MktArtifact,
  MktSkill,
  MktSkillRun,
  NavCategory,
  OutreachRecord,
  NavItem,
  SkillInput,
  TextSelection,
  WechatArticle,
  WechatMpConfig,
} from './types.ts'

/** Parse a `provider::model` picker value into an explicit text selection. */
function selectionOf(value: unknown): TextSelection | null {
  const raw = typeof value === 'string' ? value.trim() : ''
  const index = raw.indexOf('::')
  if (index <= 0 || index >= raw.length - 2) return null
  return { provider: raw.slice(0, index), model: raw.slice(index + 2) }
}

const nowIso = (): string => new Date().toISOString()

function maskCredential(value: string): string {
  const clean = value.trim()
  return clean.length <= 7 ? '••••••' : `${clean.slice(0, 3)}••••${clean.slice(-4)}`
}

/** 平台模型配置同步状态（由 awbotdsh-link 提供；插件未安装时为空）。 */
export interface PlatformSyncInfo {
  paired: boolean
  syncedAt: string
  providers: Array<{ id: string; key: string; name: string; models: string[] }>
  error: string
}

interface PlatformModelBridge {
  sync(force?: boolean): Promise<PlatformSyncInfo>
  status(): PlatformSyncInfo
}

const EMPTY_PLATFORM_SYNC: PlatformSyncInfo = {
  paired: false,
  syncedAt: '',
  providers: [],
  error: '',
}

function decorateProject(project: GeoProject): GeoProject & { brandAliasList: string[] } {
  return { ...project, brandAliasList: brandAliases(project) }
}

export class MarketingService {
  private settings: MarketingSettings
  private readonly llm: LlmRunner
  private readonly collector: GeoCollector
  private readonly connections: ConnectionsClient
  private readonly serp: SerpApiClient
  private readonly wechat: WechatMpClient

  private constructor(
    private readonly ctx: Context,
    private readonly store: MarketingStore,
    settings: MarketingSettings,
  ) {
    this.settings = settings
    this.llm = createLlmRunner(ctx, () => this.settings)
    this.collector = new GeoCollector(ctx, store, () => this.settings, this.llm)
    this.connections = ConnectionsClient.fromContext(ctx)
    this.serp = SerpApiClient.fromContext(ctx)
    this.wechat = new WechatMpClient()
  }

  static async create(ctx: Context): Promise<MarketingService> {
    const settings = await loadSettings()
    const store = new MarketingStore()
    await store.init()
    const service = new MarketingService(ctx, store, settings)
    await service.seedNav()
    service.collector.start()
    return service
  }

  getSettings(): MarketingSettings {
    return structuredClone(this.settings)
  }

  async models(): Promise<unknown> {
    const catalog = await this.llm.catalog()
    return {
      ...catalog,
      parserSelection: this.settings.parserSelection,
      bindings: this.settings.modelBindings,
    }
  }

  /** awbotdsh-api-link 的媒体接口；插件未安装时返回 null。 */
  private mediaBridge(): MediaApiBridge | null {
    return (this.ctx.get('awbotdshMediaApi') as MediaApiBridge | undefined) ?? null
  }

  /** 「模型设置」渠道同步状态：由 AWBotDSH 连接插件提供，插件未安装时为空。 */
  platformSyncStatus(): PlatformSyncInfo {
    const bridge = this.ctx.get('awbotdshPlatformModel') as PlatformModelBridge | undefined
    try {
      return bridge?.status() ?? structuredClone(EMPTY_PLATFORM_SYNC)
    } catch {
      return structuredClone(EMPTY_PLATFORM_SYNC)
    }
  }

  private async credentialStatus(ref: string): Promise<{ configured: boolean; masked: string }> {
    const credentials = this.ctx.get('credentials')
    if (!credentials) return { configured: false, masked: '' }
    try {
      const info = await credentials.describe(credentialRef(ref))
      if (!info.configured) return { configured: false, masked: '' }
      const value = (await resolveCredentialRef(this.ctx, credentialRef(ref)).catch(() => undefined)) ?? ''
      return { configured: true, masked: value ? maskCredential(value) : (info.masked || '') }
    } catch {
      return { configured: false, masked: '' }
    }
  }

  async platformKeyStatus(): Promise<{ configured: boolean; masked: string }> {
    return this.credentialStatus(AIPDD_KEY_REF)
  }

  async serpKeyStatus(): Promise<{ configured: boolean; masked: string }> {
    return this.credentialStatus(SERPAPI_KEY_REF)
  }

  async updateSerpKey(body: Record<string, unknown>): Promise<unknown> {
    const credentials = this.ctx.get('credentials')
    if (!credentials) throw new Error('宿主凭据服务不可用：无法保存 SerpAPI Key')
    const key = asText(body.key ?? body.apiKey).trim()
    if (body.clear === true) {
      await credentials.unset(credentialRef(SERPAPI_KEY_REF))
    } else {
      if (!key) throw new Error('请填写 SerpAPI Key')
      await credentials.set(credentialRef(SERPAPI_KEY_REF), key)
    }
    return { serpKey: await this.serpKeyStatus() }
  }

  async connectionsMeta(): Promise<unknown> {
    const platformKey = await this.platformKeyStatus()
    let dictionaries: ConnectionDictionaryResult = { options: {}, issues: [] }
    let locations: ConnectionLocation[] = []
    let error = ''
    if (platformKey.configured) {
      const [dictionaryResult, locationResult] = await Promise.allSettled([
        this.connections.dictionaries(),
        this.connections.locations(),
      ])
      if (dictionaryResult.status === 'fulfilled') dictionaries = dictionaryResult.value
      else error = dictionaryResult.reason instanceof Error ? dictionaryResult.reason.message : String(dictionaryResult.reason)
      if (locationResult.status === 'fulfilled') locations = locationResult.value
      else if (!error) error = locationResult.reason instanceof Error ? locationResult.reason.message : String(locationResult.reason)
    }
    return {
      categories: [...CONNECTION_CATEGORIES],
      dictionaries,
      locations,
      platformKey,
      error,
    }
  }

  async connectionsResources(query: Record<string, unknown>): Promise<ConnectionPage> {
    return this.connections.resources(query)
  }

  async connectionsContact(sourceType: string, resourceId: string): Promise<Record<string, string>> {
    return this.connections.contact(sourceType, resourceId)
  }

  /** AIworkin 搜索结果一键新增到达人库；联系方式按需补拉，拉取失败不影响入库。 */
  async addConnectionCreator(body: Record<string, unknown>): Promise<unknown> {
    const name = asText(body.name).trim()
    if (!name) throw new Error('请填写达人名称')
    const sourceType = asText(body.sourceType) || 'profile'
    const resourceId = asText(body.resourceId ?? body.id)
    let contact: Record<string, string> = {}
    let warning = ''
    if (resourceId) {
      try {
        contact = await this.connections.contact(sourceType, resourceId)
      } catch (error) {
        warning = error instanceof Error ? error.message : String(error)
      }
    }
    const tags = asStringList(body.tags)
    const lead = await this.saveLead({
      type: 'KOL',
      name,
      company: asText(body.company),
      platform: asText(body.channel),
      contact: contact.wechat || contact.phone || contact.email || asText(body.contact),
      email: contact.email,
      phone: contact.phone,
      category: asText(body.category) || tags[0] || '',
      followers: Number(body.followers) || 0,
      tags,
      notes: asText(body.description) || asText(body.headline),
      source: 'AIworkin 达人建联',
    })
    return { lead, warning }
  }

  async wechatState(): Promise<unknown> {
    const db = this.store.snapshot()
    return {
      config: { ...this.settings.wechat },
      secret: await this.credentialStatus(WECHAT_MP_SECRET_REF),
      statuses: [...WECHAT_ARTICLE_STATUSES],
      articles: db.wechatArticles
        .slice()
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)),
    }
  }

  async saveWechatConfig(body: Record<string, unknown>): Promise<unknown> {
    const credentials = this.ctx.get('credentials')
    if (body.secret !== undefined || body.clearSecret === true) {
      if (!credentials) throw new Error('宿主凭据服务不可用：无法保存公众号 AppSecret')
      if (body.clearSecret === true) {
        await credentials.unset(credentialRef(WECHAT_MP_SECRET_REF))
      } else if (asText(body.secret).trim()) {
        await credentials.set(credentialRef(WECHAT_MP_SECRET_REF), asText(body.secret).trim())
      }
    }
    const current = this.getSettings()
    const next: WechatMpConfig = {
      appId: body.appId === undefined ? current.wechat.appId : asText(body.appId).trim().slice(0, 64),
      author: body.author === undefined ? current.wechat.author : asText(body.author).trim().slice(0, 120),
      thumbMediaId: body.thumbMediaId === undefined ? current.wechat.thumbMediaId : asText(body.thumbMediaId).trim().slice(0, 200),
    }
    this.settings = await saveSettings(normalizeSettings({
      parserSelection: current.parserSelection,
      modelBindings: current.modelBindings,
      wechat: next,
    }, current))
    return this.wechatState()
  }

  async testWechat(): Promise<unknown> {
    const appId = this.settings.wechat.appId.trim()
    if (!appId) throw new Error('请先填写公众号 AppID')
    const secret = await resolveWechatSecret(this.ctx)
    if (!secret) throw new Error('请先填写公众号 AppSecret')
    await this.wechat.accessToken(appId, secret)
    return { ok: true }
  }

  async createWechatArticle(body: Record<string, unknown>): Promise<WechatArticle> {
    const topic = asText(body.topic).trim()
    if (!topic) throw new Error('请填写公众号文章主题')
    const raw = await this.llm.json({
      system: '你是微信公众号主编，只输出 JSON，不编造事实。',
      user: buildWechatArticlePrompt({
        topic,
        audience: asText(body.audience),
        tone: asText(body.tone),
        words: Number(body.words) || 800,
      }),
      maxTokens: 6000,
      signal: AbortSignal.timeout(180_000),
    }, selectionOf(body.model))
    const article = normalizeWechatArticle(raw)
    return this.store.mutate((db) => {
      const row: WechatArticle = {
        id: this.store.nextId(db, 'wechatArticles'),
        ...article,
        author: this.settings.wechat.author,
        thumbMediaId: this.settings.wechat.thumbMediaId,
        status: 'DRAFT',
        mediaId: '',
        publishId: '',
        error: '',
        createdAt: nowIso(),
        updatedAt: nowIso(),
      }
      db.wechatArticles.push(row)
      return structuredClone(row)
    })
  }

  async saveWechatArticle(body: Record<string, unknown>): Promise<WechatArticle> {
    const id = Number(body.id || 0)
    const title = asText(body.title).trim().slice(0, 64)
    const digest = asText(body.digest).trim().slice(0, 120)
    const content = sanitizeWechatHtml(body.content)
    if (!title) throw new Error('请填写公众号文章标题')
    if (!content) throw new Error('请填写公众号文章正文')
    return this.store.mutate((db) => {
      if (id) {
        const row = db.wechatArticles.find(item => item.id === id)
        if (!row) throw new Error('公众号文章不存在')
        row.title = title
        row.digest = digest
        row.content = content
        if (body.author !== undefined) row.author = asText(body.author).slice(0, 16)
        if (body.thumbMediaId !== undefined) row.thumbMediaId = asText(body.thumbMediaId).trim().slice(0, 200)
        row.status = 'DRAFT'
        row.error = ''
        row.updatedAt = nowIso()
        return structuredClone(row)
      }
      const row: WechatArticle = {
        id: this.store.nextId(db, 'wechatArticles'),
        title,
        digest,
        content,
        author: asText(body.author).slice(0, 16) || this.settings.wechat.author,
        thumbMediaId: asText(body.thumbMediaId).trim().slice(0, 200) || this.settings.wechat.thumbMediaId,
        status: 'DRAFT',
        mediaId: '',
        publishId: '',
        error: '',
        createdAt: nowIso(),
        updatedAt: nowIso(),
      }
      db.wechatArticles.push(row)
      return structuredClone(row)
    })
  }

  async removeWechatArticle(id: number): Promise<unknown> {
    return this.store.mutate((db) => {
      const before = db.wechatArticles.length
      db.wechatArticles = db.wechatArticles.filter(item => item.id !== id)
      if (db.wechatArticles.length === before) throw new Error('公众号文章不存在')
      return { id }
    })
  }

  async sendWechatArticle(id: number, publish: boolean): Promise<WechatArticle> {
    const db = this.store.snapshot()
    const article = db.wechatArticles.find(item => item.id === id)
    if (!article) throw new Error('公众号文章不存在')
    const appId = this.settings.wechat.appId.trim()
    if (!appId) throw new Error('请先在「发送配置」填写公众号 AppID')
    const secret = await resolveWechatSecret(this.ctx)
    if (!secret) throw new Error('请先在「发送配置」填写公众号 AppSecret')
    const thumbMediaId = article.thumbMediaId || this.settings.wechat.thumbMediaId
    if (!thumbMediaId) throw new Error('请先填写封面图片素材的 thumb_media_id（公众平台素材库可获取）')
    try {
      const token = await this.wechat.accessToken(appId, secret)
      const mediaId = await this.wechat.addDraft(token, {
        title: article.title,
        author: article.author || this.settings.wechat.author,
        digest: article.digest,
        content: article.content,
        thumbMediaId,
      })
      const publishId = publish ? await this.wechat.submitPublish(token, mediaId) : ''
      return await this.store.mutate((next) => {
        const row = next.wechatArticles.find(item => item.id === id)
        if (!row) throw new Error('公众号文章不存在')
        row.mediaId = mediaId
        row.publishId = publishId
        row.status = publish ? 'PUBLISHED' : 'SENT'
        row.error = ''
        row.updatedAt = nowIso()
        return structuredClone(row)
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await this.store.mutate((next) => {
        const row = next.wechatArticles.find(item => item.id === id)
        if (row) {
          row.status = 'FAILED'
          row.error = message
          row.updatedAt = nowIso()
        }
      })
      throw error
    }
  }

  /** 立即拉取平台「模型设置」渠道并刷新本机 DSH 模型供应商。 */
  async syncPlatformModels(): Promise<unknown> {
    const bridge = this.ctx.get('awbotdshPlatformModel') as PlatformModelBridge | undefined
    if (!bridge || typeof bridge.sync !== 'function') {
      throw new Error('平台连接插件未就绪：请确认 AWBotDSH 已登录并配对平台账号')
    }
    const platformSync = await bridge.sync(true)
    // 渠道被删除 / 停用 / 模型下架后，旧绑定不再指向平台模型配置：同步即剔除
    const catalog = await this.llm.catalog()
    const platformProviders = new Map(
      catalog.providers
        .filter(provider => provider.source === 'platform')
        .map(provider => [provider.id, provider]),
    )
    const valid = (picked: { provider: string; model: string } | null): boolean => {
      if (!picked) return true
      const provider = platformProviders.get(picked.provider)
      return Boolean(provider?.models.some(model => model.id === picked.model))
    }
    const current = this.getSettings()
    const bindings = Object.fromEntries(
      Object.entries(current.modelBindings).filter(([, picked]) => valid(picked)),
    )
    const parserSelection = valid(current.parserSelection) ? current.parserSelection : null
    const pruned = Object.keys(bindings).length !== Object.keys(current.modelBindings).length
      || parserSelection !== current.parserSelection
    if (pruned) this.settings = await saveSettings({ parserSelection, modelBindings: bindings, wechat: current.wechat })
    return { platformSync, models: await this.models(), pruned }
  }

  /**
   * GEO 模型必须来自平台「模型设置」同步的渠道：本地自建供应商不在候选里，
   * 已保存的旧绑定也要在再次保存时改成平台渠道。
   */
  private async assertPlatformBindings(next: MarketingSettings): Promise<void> {
    const picks: Array<[string, { provider: string; model: string } | null]> = [
      ...Object.entries(next.modelBindings),
      ...(next.parserSelection ? [['解析模型', next.parserSelection] as [string, { provider: string; model: string }]] : []),
    ]
    if (!picks.length) return
    const catalog = await this.llm.catalog()
    const platformProviders = new Map(
      catalog.providers
        .filter(provider => provider.source === 'platform')
        .map(provider => [provider.id, provider]),
    )
    const problems: string[] = []
    for (const [label, picked] of picks) {
      if (!picked) continue
      const provider = platformProviders.get(picked.provider)
      if (!provider) {
        problems.push(`${label}：供应商「${picked.provider}」不在平台模型配置里`)
      } else if (!provider.models.some(model => model.id === picked.model)) {
        problems.push(`${label}：模型「${picked.model}」不在「${provider.name}」的模型列表里`)
      }
    }
    if (!problems.length) return
    throw new Error(
      `GEO 模型必须从平台模型配置中选择（${problems.join('；')}）。`
      + '请先在平台「模型服务 → 模型设置」配置豆包等渠道，连接 AWBotDSH 后点「同步平台模型配置」再选。',
    )
  }

  async state(): Promise<unknown> {
    const db = this.store.snapshot()
    let catalog: unknown = { providers: [], defaultSelection: null }
    try {
      catalog = await this.models()
    } catch {
      // 模型目录不可用时仍可查看与管理本地数据
    }
    return {
      features: [...MARKETING_FEATURES],
      settings: this.getSettings(),
      meta: {
        ...geoMeta(this.settings),
        pressLanguages: [...PRESS_LANGUAGES],
        pressPricing: [...PRESS_PRICING],
        pressPlatforms: [...PRESS_PLATFORMS],
        dataDir: pluginRoot(),
      },
      projects: db.projects
        .slice()
        .sort((left, right) => right.id - left.id)
        .map(decorateProject),
      modelCatalog: catalog,
      platformSync: this.platformSyncStatus(),
      platformKey: await this.platformKeyStatus(),
      serpKey: await this.serpKeyStatus(),
    }
  }

  async updateSettings(body: Record<string, unknown>): Promise<unknown> {
    const current = this.getSettings()
    const bindings = body.modelBindings && typeof body.modelBindings === 'object'
      ? body.modelBindings
      : current.modelBindings
    const next = normalizeSettings({
      parserSelection: body.parserSelection === undefined ? current.parserSelection : body.parserSelection,
      modelBindings: bindings,
    }, current)
    if (typeof body.platform === 'string' && body.platform) {
      if (body.provider && body.model) {
        next.modelBindings[body.platform] = { provider: asText(body.provider), model: asText(body.model) }
      } else {
        Reflect.deleteProperty(next.modelBindings, body.platform)
      }
    }
    await this.assertPlatformBindings(next)
    this.settings = await saveSettings(next)
    return {
      settings: this.getSettings(),
      meta: { ...geoMeta(this.settings), dataDir: pluginRoot() },
      models: await this.models(),
    }
  }

  async projectDetail(id: number): Promise<unknown> {
    const db = this.store.snapshot()
    const project = this.requireProject(db, id)
    return {
      project: decorateProject(project),
      questions: db.questions
        .filter(item => item.projectId === id)
        .sort((left, right) => left.priority.localeCompare(right.priority) || left.id - right.id),
      batches: db.batches
        .filter(item => item.projectId === id)
        .sort((left, right) => right.id - left.id)
        .map(batch => ({ ...batch, observationCount: db.observations.filter(row => row.batchId === batch.id).length })),
      topics: db.topics
        .filter(item => item.projectId === id)
        .sort((left, right) => right.totalScore - left.totalScore || left.id - right.id),
      auto: await this.autoStatus(id),
    }
  }

  report(projectId: number, batchId = 0): unknown {
    return structuredClone(buildReport(this.store.snapshot(), projectId, batchId))
  }

  observations(batchId: number): Array<Record<string, unknown>> {
    const db = this.store.snapshot()
    const batch = this.requireBatch(db, batchId)
    const questions = db.questions.filter(item => item.projectId === batch.projectId)
    return db.observations
      .filter(item => item.batchId === batchId)
      .sort((left, right) => left.id - right.id)
      .map(item => ({
        ...item,
        questionText: questions.find(question => question.id === item.questionId)?.text || '',
        questionType: questions.find(question => question.id === item.questionId)?.type || '',
      }))
  }

  async createProject(body: Record<string, unknown>): Promise<unknown> {
    const brand = asText(body.brand || '').trim()
    if (!brand) throw new Error('请填写品牌名称')
    const now = nowIso()
    const project = await this.store.mutate((db) => {
      const row: GeoProject = {
        id: this.store.nextId(db, 'projects'),
        brand: brand.slice(0, 120),
        brandAliases: asText(body.brand_aliases ?? body.brandAliases ?? '').slice(0, 300),
        industry: asText(body.industry ?? '').slice(0, 120),
        competitors: asStringList(body.competitors),
        platforms: asStringList(body.platforms).filter(item => (GEO_PLATFORMS as readonly string[]).includes(item)),
        status: 'ACTIVE',
        autoCollect: 0,
        autoCollectBy: '',
        autoCollectAt: null,
        note: asText(body.note ?? ''),
        createdAt: now,
        updatedAt: now,
      }
      if (!row.platforms.length) row.platforms = [...GEO_PLATFORMS]
      db.projects.push(row)
      return row
    })
    return structuredClone(decorateProject(project))
  }

  async updateProject(id: number, body: Record<string, unknown>): Promise<unknown> {
    const updated = await this.store.mutate((db) => {
      const row = this.requireProject(db, id)
      for (const key of ['brand', 'brand_aliases', 'industry', 'note'] as const) {
        if (body[key] === undefined) continue
        const column = key === 'brand_aliases' ? 'brandAliases' : key
        if (column === 'brand') row.brand = asText(body[key]).slice(0, 120)
        else if (column === 'brandAliases') row.brandAliases = asText(body[key]).slice(0, 300)
        else if (column === 'industry') row.industry = asText(body[key]).slice(0, 120)
        else row.note = asText(body[key])
      }
      if (body.status !== undefined) row.status = body.status === 'PAUSED' ? 'PAUSED' : 'ACTIVE'
      if (body.competitors !== undefined) row.competitors = asStringList(body.competitors)
      if (body.platforms !== undefined) {
        row.platforms = asStringList(body.platforms).filter(item => (GEO_PLATFORMS as readonly string[]).includes(item))
      }
      row.updatedAt = nowIso()
      return row
    })
    return structuredClone(decorateProject(updated))
  }

  async removeProject(id: number): Promise<unknown> {
    return this.store.mutate((db) => {
      const project = this.requireProject(db, id)
      const batches = db.batches.filter(item => item.projectId === id).map(item => item.id)
      db.observations = db.observations.filter(item => !batches.includes(item.batchId))
      db.batches = db.batches.filter(item => item.projectId !== id)
      db.questions = db.questions.filter(item => item.projectId !== id)
      db.topics = db.topics.filter(item => item.projectId !== id)
      db.runs = db.runs.filter(item => item.projectId !== id)
      db.projects = db.projects.filter(item => item.id !== project.id)
      return { id }
    })
  }

  async createQuestion(projectId: number, body: Record<string, unknown>): Promise<unknown> {
    const text = asText(body.text || '').trim()
    if (!text) throw new Error('请填写监控问题')
    return this.store.mutate((db) => {
      this.requireProject(db, projectId)
      const now = nowIso()
      const row: GeoQuestion = {
        id: this.store.nextId(db, 'questions'),
        projectId,
        seq: asText(body.seq ?? '').slice(0, 16),
        text,
        type: this.questionType(body.type),
        scenario: asText(body.scenario ?? '').slice(0, 300),
        expectedAnswerForm: asText(body.expected_answer_form ?? body.expectedAnswerForm ?? '').slice(0, 200),
        priority: this.questionPriority(body.priority),
        status: 'ACTIVE',
        createdAt: now,
        updatedAt: now,
      }
      db.questions.push(row)
      return structuredClone(row)
    })
  }

  async updateQuestion(id: number, body: Record<string, unknown>): Promise<unknown> {
    return this.store.mutate((db) => {
      const row = this.requireQuestion(db, id)
      if (body.text !== undefined) {
        const text = asText(body.text).trim()
        if (!text) throw new Error('请填写监控问题')
        row.text = text
      }
      if (body.type !== undefined) row.type = this.questionType(body.type)
      if (body.scenario !== undefined) row.scenario = asText(body.scenario).slice(0, 300)
      if (body.expected_answer_form !== undefined) row.expectedAnswerForm = asText(body.expected_answer_form).slice(0, 200)
      if (body.expectedAnswerForm !== undefined) row.expectedAnswerForm = asText(body.expectedAnswerForm).slice(0, 200)
      if (body.priority !== undefined) row.priority = this.questionPriority(body.priority)
      if (body.seq !== undefined) row.seq = asText(body.seq).slice(0, 16)
      if (body.status !== undefined) row.status = body.status === 'RETIRED' ? 'RETIRED' : 'ACTIVE'
      row.updatedAt = nowIso()
      return structuredClone(row)
    })
  }

  async removeQuestion(id: number): Promise<unknown> {
    return this.store.mutate((db) => {
      this.requireQuestion(db, id)
      db.observations = db.observations.filter(item => item.questionId !== id)
      db.questions = db.questions.filter(item => item.id !== id)
      db.topics = db.topics.map(item => item.questionId === id ? { ...item, questionId: 0 } : item)
      return { id }
    })
  }

  async createBatch(projectId: number, body: Record<string, unknown>): Promise<unknown> {
    const periodLabel = asText(body.period_label ?? body.periodLabel ?? '').trim()
    if (!periodLabel) throw new Error('请填写采集周期（如 2026-W49 / 2026-12）')
    return this.store.mutate((db) => {
      const project = this.requireProject(db, projectId)
      const now = nowIso()
      const row: GeoBatch = {
        id: this.store.nextId(db, 'batches'),
        projectId,
        periodLabel,
        channel: this.batchChannel(body.channel),
        dataNature: body.data_nature === 'real' || body.dataNature === 'real' ? 'real' : 'simulated',
        platforms: asStringList(body.platforms).length ? asStringList(body.platforms) : [...project.platforms],
        note: asText(body.note ?? ''),
        createdBy: 'owner',
        createdAt: now,
        updatedAt: now,
      }
      db.batches.push(row)
      return structuredClone(row)
    })
  }

  async updateBatch(id: number, body: Record<string, unknown>): Promise<unknown> {
    return this.store.mutate((db) => {
      const row = this.requireBatch(db, id)
      if (body.period_label !== undefined) row.periodLabel = asText(body.period_label)
      if (body.channel !== undefined) row.channel = this.batchChannel(body.channel)
      if (body.data_nature !== undefined) row.dataNature = body.data_nature === 'real' ? 'real' : 'simulated'
      if (body.platforms !== undefined) row.platforms = asStringList(body.platforms)
      if (body.note !== undefined) row.note = asText(body.note)
      row.updatedAt = nowIso()
      return structuredClone(row)
    })
  }

  async removeBatch(id: number): Promise<unknown> {
    return this.store.mutate((db) => {
      this.requireBatch(db, id)
      db.observations = db.observations.filter(item => item.batchId !== id)
      db.batches = db.batches.filter(item => item.id !== id)
      for (const run of db.runs) {
        if (run.batchId === id) run.batchId = 0
      }
      return { id }
    })
  }

  async createObservation(batchId: number, body: Record<string, unknown>): Promise<unknown> {
    return this.store.mutate((db) => {
      const batch = this.requireBatch(db, batchId)
      const platform = asText(body.platform || '')
      if (!(GEO_PLATFORMS as readonly string[]).includes(platform)) throw new Error('请选择监控平台')
      const questionId = Number(body.question_id ?? body.questionId ?? 0)
      const question = db.questions.find(item => item.id === questionId)
      if (!question || question.projectId !== batch.projectId) throw new Error('请选择本项目的监控问题')
      const duplicate = db.observations.find(item =>
        item.batchId === batchId && item.questionId === questionId && item.platform === platform,
      )
      if (duplicate) throw new Error(`「${question.text}」在 ${platform} 已录过观测，请直接编辑那条记录`)
      const now = nowIso()
      const row: GeoObservation = {
        id: this.store.nextId(db, 'observations'),
        batchId,
        questionId,
        platform,
        ...this.observationFields(body),
        createdAt: now,
        updatedAt: now,
      }
      db.observations.push(row)
      return structuredClone(row)
    })
  }

  async updateObservation(id: number, body: Record<string, unknown>): Promise<unknown> {
    return this.store.mutate((db) => {
      const row = this.requireObservation(db, id)
      if (body.platform !== undefined) {
        const platform = asText(body.platform)
        if (!(GEO_PLATFORMS as readonly string[]).includes(platform)) throw new Error('请选择监控平台')
        row.platform = platform
      }
      if (body.question_id !== undefined || body.questionId !== undefined) {
        row.questionId = Number(body.question_id ?? body.questionId ?? 0)
      }
      Object.assign(row, this.observationFields(body))
      row.updatedAt = nowIso()
      return structuredClone(row)
    })
  }

  async removeObservation(id: number): Promise<unknown> {
    return this.store.mutate((db) => {
      this.requireObservation(db, id)
      db.observations = db.observations.filter(item => item.id !== id)
      return { id }
    })
  }

  async createTopic(projectId: number, body: Record<string, unknown>): Promise<unknown> {
    return this.store.mutate((db) => {
      this.requireProject(db, projectId)
      const now = nowIso()
      const row: GeoTopic = {
        id: this.store.nextId(db, 'topics'),
        projectId,
        ...this.topicFields(body, null),
        createdAt: now,
        updatedAt: now,
      }
      db.topics.push(row)
      return structuredClone(row)
    })
  }

  async updateTopic(id: number, body: Record<string, unknown>): Promise<unknown> {
    return this.store.mutate((db) => {
      const row = this.requireTopic(db, id)
      Object.assign(row, this.topicFields(body, row))
      row.updatedAt = nowIso()
      return structuredClone(row)
    })
  }

  async removeTopic(id: number): Promise<unknown> {
    return this.store.mutate((db) => {
      this.requireTopic(db, id)
      db.topics = db.topics.filter(item => item.id !== id)
      return { id }
    })
  }

  autoStatus(projectId: number): unknown {
    return this.collector.statusOf(projectId)
  }

  async setAutoCollect(projectId: number, enabled: boolean): Promise<unknown> {
    return this.collector.setEnabled(projectId, enabled, 'owner')
  }

  async collectNow(projectId: number): Promise<unknown> {
    return this.collector.collectNow(projectId)
  }

  async cancelCollect(runId: number): Promise<unknown> {
    return this.collector.cancel(runId)
  }

  skillsState(): unknown {
    const db = this.store.snapshot()
    const builtins: MktSkill[] = BUILTIN_SKILLS.map((skill, index) => ({
      ...skill,
      id: -(index + 1),
      builtin: true,
      enabled: true,
      runCount: db.skillRuns.filter(run => run.skillKey === skill.skillKey).length,
      createdAt: '',
      updatedAt: '',
    }))
    return {
      skills: [...builtins, ...db.skills].sort((left, right) => left.name.localeCompare(right.name, 'zh-CN')),
      categories: [...SKILL_CATEGORIES],
      context: db.brandContext,
      runs: db.skillRuns.slice().sort((left, right) => right.id - left.id).slice(0, 50),
      artifacts: db.artifacts.slice().sort((left, right) => right.id - left.id).slice(0, 100),
    }
  }

  async runSkill(skillKey: string, inputs: Record<string, unknown>, model?: string): Promise<unknown> {
    const db = this.store.snapshot()
    const builtin = BUILTIN_SKILLS.find(item => item.skillKey === skillKey)
    const custom = db.skills.find(item => item.skillKey === skillKey)
    const skill = builtin ?? custom
    if (!skill) throw new Error('技能不存在')
    for (const field of skill.inputs) {
      if (!field.required) continue
      const value = inputs[field.key]
      if (value === undefined || value === null || asText(value).trim() === '') {
        throw new Error(`请填写「${field.label}」`)
      }
    }
    const now = nowIso()
    const run = await this.store.mutate((state) => {
      const id = this.store.nextId(state, 'skillRuns')
      const row: MktSkillRun = {
        id,
        skillId: 'id' in skill ? Number(skill.id) : 0,
        skillKey,
        skillName: skill.name,
        status: 'RUNNING',
        mode: 'llm',
        input: { ...inputs },
        output: '',
        artifactId: 0,
        error: '',
        createdAt: now,
        finishedAt: null,
      }
      state.skillRuns.push(row)
      return structuredClone(row)
    })
    try {
      const prompt = renderSkillPrompt(skill, inputs, db.brandContext)
      const output = await this.llm.complete({
        system: '你是资深营销顾问，输出可直接执行的中文方案；结构清晰，不编造事实与数据。',
        user: prompt,
        maxTokens: 4000,
        signal: AbortSignal.timeout(120_000),
      }, selectionOf(model))
      return await this.store.mutate((state) => {
        const target = state.skillRuns.find(item => item.id === run.id)
        if (!target) throw new Error('技能运行记录已丢失')
        const artifact: MktArtifact = {
          id: this.store.nextId(state, 'artifacts'),
          title: artifactTitle(skill, inputs),
          kind: skill.outputFormat,
          body: output,
          status: 'READY',
          sourceRunId: target.id,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        }
        state.artifacts.push(artifact)
        target.status = 'DONE'
        target.output = output
        target.artifactId = artifact.id
        target.finishedAt = artifact.createdAt
        const own = state.skills.find(item => item.skillKey === skillKey)
        if (own) {
          own.runCount += 1
          own.updatedAt = nowIso()
        }
        return structuredClone({ run: target, artifact })
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await this.store.mutate((state) => {
        const target = state.skillRuns.find(item => item.id === run.id)
        if (!target) return
        target.status = 'FAILED'
        target.error = message.slice(0, 500)
        target.finishedAt = nowIso()
      })
      throw error
    }
  }

  async saveSkill(body: Record<string, unknown>): Promise<unknown> {
    const name = asText(body.name).trim()
    const promptTemplate = asText(body.promptTemplate).trim()
    const id = Number(body.id || 0)
    if (!name) throw new Error('请填写技能名称')
    if (!promptTemplate) throw new Error('请填写提示词模板')
    const category = SKILL_CATEGORIES.some(item => item.key === body.category)
      ? String(body.category)
      : 'CONTENT'
    return this.store.mutate((db) => {
      if (id) {
        const row = db.skills.find(item => item.id === id)
        if (!row) throw new Error('自定义技能不存在')
        row.name = name.slice(0, 60)
        row.category = category
        row.description = asText(body.description).slice(0, 500)
        row.channel = asText(body.channel).slice(0, 40)
        row.promptTemplate = promptTemplate
        row.inputs = this.skillInputs(body.inputs)
        row.outputFormat = asText(body.outputFormat) || 'MARKDOWN'
        row.enabled = body.enabled !== false
        row.updatedAt = nowIso()
        return structuredClone(row)
      }
      const skillId = this.store.nextId(db, 'skills')
      const row: MktSkill = {
        id: skillId,
        skillKey: `custom-${skillId}`,
        name: name.slice(0, 60),
        category,
        description: asText(body.description).slice(0, 500),
        channel: asText(body.channel).slice(0, 40),
        promptTemplate,
        inputs: this.skillInputs(body.inputs),
        outputFormat: asText(body.outputFormat) || 'MARKDOWN',
        builtin: false,
        enabled: body.enabled !== false,
        runCount: 0,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      }
      db.skills.push(row)
      return structuredClone(row)
    })
  }

  async removeSkill(id: number): Promise<unknown> {
    return this.store.mutate((db) => {
      const row = db.skills.find(item => item.id === id)
      if (!row) throw new Error('自定义技能不存在')
      db.skills = db.skills.filter(item => item.id !== id)
      return { id }
    })
  }

  async saveContext(body: Record<string, unknown>): Promise<unknown> {
    return this.store.mutate((db) => {
      const context: BrandContext = {
        brandName: asText(body.brandName).slice(0, 80),
        industry: asText(body.industry).slice(0, 60),
        positioning: asText(body.positioning).slice(0, 500),
        tone: asText(body.tone).slice(0, 200),
        audiences: asStringList(body.audiences),
        keywords: asStringList(body.keywords),
        competitors: asStringList(body.competitors),
        updatedAt: nowIso(),
      }
      const empty = !context.brandName && !context.industry && !context.positioning && !context.tone
        && !context.audiences.length && !context.keywords.length && !context.competitors.length
      db.brandContext = empty ? null : context
      return db.brandContext ? structuredClone(db.brandContext) : null
    })
  }

  async removeArtifact(id: number): Promise<unknown> {
    return this.store.mutate((db) => {
      const row = db.artifacts.find(item => item.id === id)
      if (!row) throw new Error('内容资产不存在')
      db.artifacts = db.artifacts.filter(item => item.id !== id)
      return { id }
    })
  }

  navState(): unknown {
    const db = this.store.snapshot()
    return {
      categories: db.navCategories
        .slice()
        .sort((left, right) => left.sortOrder - right.sortOrder || left.id - right.id),
      items: db.navItems
        .slice()
        .sort((left, right) => left.sortOrder - right.sortOrder || left.id - right.id),
    }
  }

  async saveNavCategory(body: Record<string, unknown>): Promise<unknown> {
    const name = asText(body.name).trim()
    if (!name) throw new Error('请填写分类名称')
    const id = Number(body.id || 0)
    const rawParent = body.parentId
    const parentId = rawParent === null || rawParent === undefined || rawParent === ''
      ? null
      : Math.max(0, Math.floor(Number(rawParent) || 0))
    return this.store.mutate((db) => {
      if (parentId !== null) {
        const parent = db.navCategories.find(item => item.id === parentId)
        if (!parent) throw new Error('父分类不存在')
        if (parent.parentId !== null) throw new Error('仅支持两级分类')
      }
      const current = id ? db.navCategories.find(item => item.id === id) : null
      if (id && !current) throw new Error('分类不存在')
      if (current && parentId === current.id) throw new Error('分类不能以自己为父级')
      if (current && parentId !== null && db.navCategories.some(item => item.parentId === current.id)) {
        throw new Error('该分类下还有子分类，不能改成二级分类')
      }
      if (db.navCategories.some(item =>
        item.id !== id && item.parentId === parentId && item.name === name,
      )) {
        throw new Error('同一层级下已有同名分类')
      }
      const sortOrder = Math.max(0, Math.floor(Number(body.sortOrder ?? current?.sortOrder ?? db.navCategories.length) || 0))
      const visible = body.visible !== false
      if (current) {
        current.name = name.slice(0, 100)
        current.parentId = parentId
        current.sortOrder = sortOrder
        current.visible = visible
        return structuredClone(current)
      }
      const row: NavCategory = {
        id: this.store.nextId(db, 'navCategories'),
        name: name.slice(0, 100),
        parentId,
        sortOrder,
        visible,
      }
      db.navCategories.push(row)
      return structuredClone(row)
    })
  }

  async removeNavCategory(id: number): Promise<unknown> {
    return this.store.mutate((db) => {
      const row = db.navCategories.find(item => item.id === id)
      if (!row) throw new Error('分类不存在')
      const childIds = db.navCategories.filter(item => item.parentId === id).map(item => item.id)
      const removed = new Set([id, ...childIds])
      db.navItems = db.navItems.filter(item => !removed.has(item.categoryId))
      db.navCategories = db.navCategories.filter(item => !removed.has(item.id))
      return { id, removedCategories: [...removed] }
    })
  }

  async saveNavItem(body: Record<string, unknown>): Promise<unknown> {
    const title = asText(body.title).trim()
    const url = this.normalizeHttpUrl(asText(body.url))
    if (!title) throw new Error('请填写站点名称')
    const categoryId = Math.max(0, Math.floor(Number(body.categoryId || 0)))
    const id = Number(body.id || 0)
    return this.store.mutate((db) => {
      if (!db.navCategories.some(item => item.id === categoryId)) throw new Error('分类不存在')
      const current = id ? db.navItems.find(item => item.id === id) : null
      if (id && !current) throw new Error('站点不存在')
      const sortOrder = Math.max(0, Math.floor(Number(body.sortOrder ?? current?.sortOrder ?? db.navItems.length) || 0))
      const visible = body.visible !== false
      if (current) {
        current.categoryId = categoryId
        current.title = title.slice(0, 120)
        current.description = asText(body.description).slice(0, 500)
        current.url = url
        current.logoUrl = asText(body.logoUrl).slice(0, 500)
        current.sortOrder = sortOrder
        current.visible = visible
        return structuredClone(current)
      }
      const row: NavItem = {
        id: this.store.nextId(db, 'navItems'),
        categoryId,
        title: title.slice(0, 120),
        description: asText(body.description).slice(0, 500),
        url,
        logoUrl: asText(body.logoUrl).slice(0, 500),
        sortOrder,
        visible,
      }
      db.navItems.push(row)
      return structuredClone(row)
    })
  }

  async removeNavItem(id: number): Promise<unknown> {
    return this.store.mutate((db) => {
      if (!db.navItems.some(item => item.id === id)) throw new Error('站点不存在')
      db.navItems = db.navItems.filter(item => item.id !== id)
      return { id }
    })
  }

  async importNav(body: Record<string, unknown>): Promise<unknown> {
    const categories = Array.isArray(body.categories) ? body.categories : []
    const items = Array.isArray(body.items) ? body.items : []
    if (!categories.length && !items.length) throw new Error('没有可导入的导航数据')
    return this.store.mutate((db) => {
      const idMap = new Map<number, number>()
      const nextCategories: NavCategory[] = []
      const createCategory = (row: Record<string, unknown>, parentId: number | null): number | null => {
        const name = asText(row.name).trim()
        if (!name) return null
        const id = this.store.nextId(db, 'navCategories')
        nextCategories.push({
          id,
          name: name.slice(0, 100),
          parentId,
          sortOrder: Math.max(0, Math.floor(Number(row.sortOrder) || nextCategories.length)),
          visible: row.visible !== false,
        })
        const oldId = Number(row.id || 0)
        if (oldId) idMap.set(oldId, id)
        return id
      }
      const rows = categories.filter(item => item && typeof item === 'object') as Array<Record<string, unknown>>
      for (const row of rows) {
        if (row.parentId === null || row.parentId === undefined) createCategory(row, null)
      }
      for (const row of rows) {
        const oldParent = Number(row.parentId || 0)
        if (!oldParent) continue
        const parentId = idMap.get(oldParent)
        if (parentId) createCategory(row, parentId)
      }
      const nextItems: NavItem[] = []
      for (const raw of items) {
        if (!raw || typeof raw !== 'object') continue
        const row = raw as Record<string, unknown>
        const oldCategory = Number(row.categoryId || 0)
        const categoryId = idMap.get(oldCategory)
        if (!categoryId) continue
        const title = asText(row.title).trim()
        const url = asText(row.url).trim()
        if (!title || !url) continue
        nextItems.push({
          id: this.store.nextId(db, 'navItems'),
          categoryId,
          title: title.slice(0, 120),
          description: asText(row.description).slice(0, 500),
          url: url.slice(0, 500),
          logoUrl: asText(row.logoUrl).slice(0, 500),
          sortOrder: Math.max(0, Math.floor(Number(row.sortOrder) || nextItems.length)),
          visible: row.visible !== false,
        })
      }
      db.navCategories = nextCategories
      db.navItems = nextItems
      return { categories: nextCategories.length, items: nextItems.length }
    })
  }

  distributionState(): unknown {
    const db = this.store.snapshot()
    const contents = db.distributionContents
      .slice()
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .map((row) => {
        const logs = db.distributionLogs.filter(log => log.contentId === row.id)
        return {
          ...row,
          platformNames: row.platformCodes.map(code => platformOf(code)?.name || code),
          totalViews: logs.reduce((sum, log) => sum + log.views, 0),
          totalLikes: logs.reduce((sum, log) => sum + log.likes, 0),
          totalComments: logs.reduce((sum, log) => sum + log.comments, 0),
          lastMetricsAt: logs.map(log => log.updatedAt).sort().at(-1) || null,
        }
      })
    return { meta: distributionMeta(), contents }
  }

  distributionDetail(id: number): unknown {
    const db = this.store.snapshot()
    const content = this.requireDistribution(db, id)
    return {
      content,
      logs: db.distributionLogs
        .filter(log => log.contentId === id)
        .sort((left, right) => right.id - left.id),
    }
  }

  async saveDistribution(body: Record<string, unknown>): Promise<unknown> {
    const id = Number(body.id || 0)
    const title = asText(body.title).trim()
    const content = asText(body.content).trim()
    if (!title) throw new Error('请填写标题')
    if (!content) throw new Error('请填写正文')
    if (title.length > DISTRIBUTION_TITLE_MAX) throw new Error(`标题不能超过 ${DISTRIBUTION_TITLE_MAX} 字`)
    if (content.length > DISTRIBUTION_CONTENT_MAX) throw new Error(`正文不能超过 ${DISTRIBUTION_CONTENT_MAX} 字`)
    const mediaType = body.mediaType === 'ARTICLE' ? 'ARTICLE' : 'MOMENT'
    const platformCodes = asStringList(body.platformCodes)
      .filter(code => DISTRIBUTION_PLATFORMS.some(platform => platform.code === code))
    if (!platformCodes.length) throw new Error('请至少选择一个发布平台')
    for (const code of platformCodes) {
      const platform = platformOf(code)
      if (platform && platform.mediaType !== mediaType) {
        throw new Error(`平台「${platform.name}」与内容形态不匹配`)
      }
    }
    const images = this.distributionImages(body.images)
    const tags = asText(body.tags).slice(0, 200)
    const autoPublish = body.autoPublish === true
    return this.store.mutate((db) => {
      const now = nowIso()
      if (id) {
        const row = this.requireDistribution(db, id)
        row.title = title
        row.content = content
        row.mediaType = mediaType
        row.images = images
        row.platformCodes = platformCodes
        row.autoPublish = autoPublish
        row.tags = tags
        row.variants = Object.fromEntries(
          Object.entries(row.variants).filter(([code]) => platformCodes.includes(code)),
        )
        row.updatedAt = now
        return structuredClone(row)
      }
      const row: DistributionContent = {
        id: this.store.nextId(db, 'distributionContents'),
        title,
        content,
        mediaType,
        images,
        platformCodes,
        autoPublish,
        status: 'DRAFT',
        tags,
        lastDistributedAt: null,
        variants: {},
        createdAt: now,
        updatedAt: now,
      }
      db.distributionContents.push(row)
      return structuredClone(row)
    })
  }

  async removeDistribution(id: number): Promise<unknown> {
    return this.store.mutate((db) => {
      this.requireDistribution(db, id)
      db.distributionLogs = db.distributionLogs.filter(log => log.contentId !== id)
      db.distributionContents = db.distributionContents.filter(row => row.id !== id)
      return { id }
    })
  }

  async markDistribution(id: number): Promise<unknown> {
    return this.store.mutate((db) => {
      const row = this.requireDistribution(db, id)
      row.status = 'DISTRIBUTED'
      row.lastDistributedAt = nowIso()
      row.updatedAt = row.lastDistributedAt
      return structuredClone(row)
    })
  }

  async saveDistributionLog(contentId: number, body: Record<string, unknown>): Promise<unknown> {
    const platformCode = asText(body.platformCode)
    const platform = platformOf(platformCode)
    if (!platform) throw new Error('不支持的平台编码')
    const statusRaw = asText(body.status)
    const status = statusRaw === 'SUCCESS' || statusRaw === 'FILLED' ? statusRaw : 'FAILED'
    const count = (value: unknown): number => Math.max(0, Math.floor(Number(value) || 0))
    return this.store.mutate((db) => {
      const content = this.requireDistribution(db, contentId)
      if (!content.platformCodes.includes(platformCode)) throw new Error(`平台「${platform.name}」未在该内容勾选`)
      const now = nowIso()
      const existing = db.distributionLogs.find(log => log.contentId === contentId && log.platformCode === platformCode)
      const row: DistributionLog = existing ?? {
        id: this.store.nextId(db, 'distributionLogs'),
        contentId,
        platformCode,
        platformName: platform.name,
        status,
        publishedUrl: '',
        errorMsg: '',
        source: 'MANUAL',
        views: 0,
        likes: 0,
        comments: 0,
        createdAt: now,
        updatedAt: now,
      }
      row.status = status
      row.publishedUrl = asText(body.publishedUrl).slice(0, 500)
      row.errorMsg = asText(body.errorMsg).slice(0, 500)
      row.views = count(body.views)
      row.likes = count(body.likes)
      row.comments = count(body.comments)
      row.updatedAt = now
      if (!existing) db.distributionLogs.push(row)
      if (status === 'SUCCESS') {
        content.status = 'DISTRIBUTED'
        content.lastDistributedAt = now
        content.updatedAt = now
      }
      return structuredClone(row)
    })
  }

  async removeDistributionLog(id: number): Promise<unknown> {
    return this.store.mutate((db) => {
      if (!db.distributionLogs.some(log => log.id === id)) throw new Error('发布记录不存在')
      db.distributionLogs = db.distributionLogs.filter(log => log.id !== id)
      return { id }
    })
  }

  /**
   * 用媒体接口刷新一条已发布内容的表现；只覆盖接口返回的指标，缺失项保留原值。
   * @param contentId - 内容台账 id。
   * @param platformCode - 分发平台编码（xiaohongshu/douyin/weixin）。
   * @returns 更新后的发布记录、实际覆盖的指标与本次成本说明。
   */
  async refreshDistributionPerformance(contentId: number, platformCode: string): Promise<unknown> {
    const db = this.store.snapshot()
    const content = this.requireDistribution(db, contentId)
    const log = db.distributionLogs.find(item => item.contentId === content.id && item.platformCode === platformCode)
    if (!log) throw new Error('该平台还没有发布记录：请先回写发布链接')
    if (!log.publishedUrl) throw new Error('该发布记录没有发布链接：请先补填发布链接才能刷新表现')
    const code = mediaCodeOf(platformCode)
    if (!code) throw new Error('该平台不支持自动刷新：媒体接口只覆盖小红书、抖音、微信公众号')
    const bridge = this.mediaBridge()
    if (!bridge) {
      throw new Error('媒体接口不可用：请安装并启用「接口能力」插件（awbotdsh-api-link），'
        + '并在「设置 → 接口能力」确认平台已配对、开关已打开')
    }
    const reply = await bridge.call(
      'media_post',
      code,
      'detail',
      { url: log.publishedUrl },
      undefined,
      AbortSignal.timeout(60_000),
    ) as MediaReply | null
    const metrics = extractMetrics(reply ?? {})
    const updated = {
      views: metrics.views ?? log.views,
      likes: metrics.likes ?? log.likes,
      comments: metrics.comments ?? log.comments,
    }
    const row = await this.store.mutate((state) => {
      const target = state.distributionLogs.find(item => item.id === log.id)
      if (!target) throw new Error('发布记录不存在')
      target.views = updated.views
      target.likes = updated.likes
      target.comments = updated.comments
      target.updatedAt = nowIso()
      return structuredClone(target)
    })
    return {
      log: row,
      updated,
      costNote: typeof reply?.cost_note === 'string' ? reply.cost_note : '',
      warning: metrics.views === null && metrics.likes === null && metrics.comments === null
        ? '详情里没有找到可识别的互动字段，已保留原值；可稍后重试或人工回写'
        : '',
    }
  }

  async generateDistributionVariants(id: number, codes: string[], model?: string): Promise<unknown> {
    const db = this.store.snapshot()
    const content = this.requireDistribution(db, id)
    const targets = (codes.length ? codes : content.platformCodes)
      .filter(code => content.platformCodes.includes(code))
    if (!targets.length) throw new Error('请选择已勾选的发布平台')
    const variants: Record<string, { title: string; content: string }> = {}
    for (let index = 0; index < targets.length; index += 5) {
      const chunk = targets.slice(index, index + 5)
      const raw = await this.llm.json({
        system: '你是多平台内容运营，严格按 JSON 输出各平台适配文案，不编造事实。',
        user: buildVariantPrompt(content, chunk),
        maxTokens: 6000,
        signal: AbortSignal.timeout(180_000),
      }, selectionOf(model))
      Object.assign(variants, normalizeVariants(raw, chunk))
    }
    return this.store.mutate((state) => {
      const row = this.requireDistribution(state, id)
      row.variants = { ...row.variants, ...variants }
      row.updatedAt = nowIso()
      return structuredClone({ variants: row.variants })
    })
  }

  private requireDistribution(db: MarketingDatabase, id: number): DistributionContent {
    const row = db.distributionContents.find(item => item.id === id)
    if (!row) throw new Error('分发内容不存在')
    return row
  }

  private distributionImages(value: unknown): DistributionImage[] {
    if (!Array.isArray(value)) return []
    return value.slice(0, DISTRIBUTION_IMAGES_MAX).flatMap((item) => {
      if (!item || typeof item !== 'object') return []
      const row = item as Record<string, unknown>
      const url = asText(row.url).trim()
      if (!url) return []
      return [{ name: asText(row.name).slice(0, 200), url: url.slice(0, 500) }]
    })
  }

  growthState(type: GrowthLeadType): unknown {
    const db = this.store.snapshot()
    const leads = db.leads
      .filter(lead => lead.type === type)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    const leadIds = new Set(leads.map(lead => lead.id))
    const outreach = db.outreach
      .filter(item => leadIds.has(item.leadId))
      .sort((left, right) => right.id - left.id)
    const followUps = db.followUps
      .filter(item => leadIds.has(item.leadId))
      .sort((left, right) => left.dueAt.localeCompare(right.dueAt))
    return {
      meta: {
        statuses: [...LEAD_STATUSES],
        levels: [...INTENT_LEVELS],
        channels: [...OUTREACH_CHANNELS],
        outreachStatuses: [...OUTREACH_STATUSES],
        types: [
          { value: 'KOL', label: '达人建联' },
          { value: 'GOOGLE', label: 'Google 潜客' },
        ],
      },
      leads,
      outreach,
      followUps,
      stats: {
        total: leads.length,
        hot: leads.filter(lead => lead.level === 'HOT').length,
        contacted: leads.filter(lead => lead.status === 'CONTACTED').length,
        qualified: leads.filter(lead => lead.status === 'QUALIFIED').length,
        pendingFollowUps: followUps.filter(item => item.status === 'PENDING').length,
      },
    }
  }

  async saveLead(body: Record<string, unknown>): Promise<unknown> {
    const id = Number(body.id || 0)
    const type = this.growthType(body.type)
    const lead = this.leadFromBody(body, type)
    if (!lead.name) throw new Error('请填写线索名称')
    return this.store.mutate((db) => {
      if (id) {
        const row = this.requireLead(db, id)
        Object.assign(row, lead, { type, updatedAt: nowIso() })
        return structuredClone(row)
      }
      const duplicate = db.leads.find(item => item.type === type && leadDedupeKey(item) === leadDedupeKey(lead))
      if (duplicate) throw new Error(`线索已存在：${duplicate.name}`)
      const row: GrowthLead = {
        id: this.store.nextId(db, 'leads'),
        ...lead,
        type,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      }
      db.leads.push(row)
      return structuredClone(row)
    })
  }

  async removeLead(id: number): Promise<unknown> {
    return this.store.mutate((db) => {
      this.requireLead(db, id)
      db.leads = db.leads.filter(item => item.id !== id)
      db.outreach = db.outreach.filter(item => item.leadId !== id)
      db.followUps = db.followUps.filter(item => item.leadId !== id)
      return { id }
    })
  }

  async scoreLead(id: number, model?: string): Promise<unknown> {
    const db = this.store.snapshot()
    const lead = this.requireLead(db, id)
    const raw = await this.llm.json({
      system: '你是严谨的线索分析师，只输出 JSON，不编造事实。',
      user: buildScorePrompt(lead),
      maxTokens: 2000,
      signal: AbortSignal.timeout(90_000),
    }, selectionOf(model))
    const score = normalizeScore(raw)
    return this.store.mutate((state) => {
      const row = this.requireLead(state, id)
      row.score = score.score
      row.level = leadLevelOf(score.score)
      row.scoreReason = score.reason
      row.opening = score.opening
      row.risk = score.risk
      row.updatedAt = nowIso()
      return structuredClone(row)
    })
  }

  async generateOutreach(leadId: number, channel: string, goal: string, model?: string): Promise<unknown> {
    const db = this.store.snapshot()
    const lead = this.requireLead(db, leadId)
    if (!OUTREACH_CHANNELS.some(item => item.value === channel)) throw new Error('不支持的触达渠道')
    const draft = await this.llm.complete({
      system: '你是销售开发代表，输出可直接发送的中文消息，不夸大、不编造案例。',
      user: buildOutreachPrompt(lead, channel, goal),
      maxTokens: 800,
      signal: AbortSignal.timeout(60_000),
    }, selectionOf(model))
    return this.store.mutate((state) => {
      const now = nowIso()
      const row: OutreachRecord = {
        id: this.store.nextId(state, 'outreach'),
        leadId,
        channel,
        draft,
        finalText: '',
        status: 'DRAFT',
        sentAt: null,
        createdAt: now,
        updatedAt: now,
      }
      state.outreach.push(row)
      return structuredClone(row)
    })
  }

  async saveOutreach(body: Record<string, unknown>): Promise<unknown> {
    const leadId = Number(body.leadId || 0)
    const id = Number(body.id || 0)
    const channel = asText(body.channel)
    if (!OUTREACH_CHANNELS.some(item => item.value === channel)) throw new Error('不支持的触达渠道')
    const statusRaw = asText(body.status)
    const status = OUTREACH_STATUSES.some(item => item.value === statusRaw)
      ? statusRaw as OutreachRecord['status']
      : 'DRAFT'
    return this.store.mutate((db) => {
      const lead = this.requireLead(db, leadId)
      const now = nowIso()
      if (id) {
        const row = this.requireOutreach(db, id)
        row.channel = channel
        row.draft = asText(body.draft)
        row.finalText = asText(body.finalText)
        row.status = status
        row.sentAt = status === 'SENT' || status === 'REPLIED' ? (row.sentAt || now) : null
        row.updatedAt = now
        if (status === 'SENT') lead.status = 'CONTACTED'
        if (status === 'REPLIED') lead.status = 'REPLIED'
        lead.updatedAt = now
        return structuredClone(row)
      }
      const row: OutreachRecord = {
        id: this.store.nextId(db, 'outreach'),
        leadId,
        channel,
        draft: asText(body.draft),
        finalText: asText(body.finalText),
        status,
        sentAt: status === 'SENT' || status === 'REPLIED' ? now : null,
        createdAt: now,
        updatedAt: now,
      }
      db.outreach.push(row)
      if (status === 'SENT') lead.status = 'CONTACTED'
      if (status === 'REPLIED') lead.status = 'REPLIED'
      lead.updatedAt = now
      return structuredClone(row)
    })
  }

  async removeOutreach(id: number): Promise<unknown> {
    return this.store.mutate((db) => {
      this.requireOutreach(db, id)
      db.outreach = db.outreach.filter(item => item.id !== id)
      return { id }
    })
  }

  async saveFollowUp(body: Record<string, unknown>): Promise<unknown> {
    const leadId = Number(body.leadId || 0)
    const id = Number(body.id || 0)
    const dueRaw = asText(body.dueAt)
    const dueAt = dueRaw ? new Date(dueRaw) : new Date()
    if (Number.isNaN(dueAt.getTime())) throw new Error('跟进日期无效')
    const statusRaw = asText(body.status)
    const status = statusRaw === 'DONE' || statusRaw === 'CANCELLED' ? statusRaw : 'PENDING'
    return this.store.mutate((db) => {
      this.requireLead(db, leadId)
      const now = nowIso()
      if (id) {
        const row = this.requireFollowUp(db, id)
        row.dueAt = dueAt.toISOString()
        row.note = asText(body.note).slice(0, 1000)
        row.status = status
        row.updatedAt = now
        return structuredClone(row)
      }
      const row: FollowUpRecord = {
        id: this.store.nextId(db, 'followUps'),
        leadId,
        dueAt: dueAt.toISOString(),
        note: asText(body.note).slice(0, 1000),
        status,
        createdAt: now,
        updatedAt: now,
      }
      db.followUps.push(row)
      return structuredClone(row)
    })
  }

  async removeFollowUp(id: number): Promise<unknown> {
    return this.store.mutate((db) => {
      this.requireFollowUp(db, id)
      db.followUps = db.followUps.filter(item => item.id !== id)
      return { id }
    })
  }

  async googleProspect(query: string, maxResults = 10, model?: string): Promise<unknown> {
    const text = query.trim()
    if (!text) throw new Error('请填写搜索关键词或场景')
    const result = await this.serp.search(text, maxResults)
    const sources = result.sources
    let candidates: Array<Record<string, string>> = []
    let warning = ''
    if (sources.length) {
      try {
        const raw = await this.llm.json({
          system: '你是潜客线索整理助手，只输出 JSON，不编造事实。',
          user: buildLeadExtractPrompt(text, sources),
          maxTokens: 4000,
          signal: AbortSignal.timeout(90_000),
        }, selectionOf(model))
        candidates = normalizeExtractedLeads(raw)
      } catch (error) {
        warning = error instanceof Error ? error.message : String(error)
      }
    }
    return { query: text, answer: result.answer, sources, candidates, warning }
  }

  /**
   * 用媒体接口按关键词发现真实达人账号（小红书/抖音/公众号账号搜索）。
   * 每次搜索按次计费；单个平台失败只记警告，不补齐、不编造。
   * @param query - 达人关键词或场景。
   * @param maxResults - 最多返回的账号数。
   * @returns 账号候选、平台级失败警告与各平台成本说明。
   */
  async discoverKolByMedia(query: string, maxResults = 10, options: { verify?: boolean; verifyLimit?: number } = {}): Promise<unknown> {
    const text = query.trim()
    if (!text) throw new Error('请填写达人搜索关键词或场景')
    const bridge = this.mediaBridge()
    if (!bridge) {
      throw new Error('媒体接口不可用：请安装并启用「接口能力」插件（awbotdsh-api-link），'
        + '并在「设置 → 接口能力」确认平台已配对、开关已打开')
    }
    const limit = Math.max(1, Math.min(20, Math.floor(maxResults || 10)))
    const found = await this.mediaAccounts(bridge, text, limit)
    const cost = [...found.cost]
    let verified = 0
    if (options.verify === true && found.candidates.length) {
      const verifyLimit = Math.max(1, Math.min(5, Math.floor(options.verifyLimit || 3)))
      for (const candidate of found.candidates.slice(0, verifyLimit)) {
        try {
          const reply = await bridge.call(
            'media_account_posts',
            candidate.platform,
            'account_list',
            { account_id: candidate.accountId },
            undefined,
            AbortSignal.timeout(90_000),
          ) as MediaReply | null
          candidate.verification = accountActivity(reply ?? {}, 10)
          if (candidate.verification.costNote) cost.push(`${candidate.platformLabel}·${candidate.name}：${candidate.verification.costNote}`)
          verified += 1
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          candidate.verification = {
            posts: 0, totalLikes: 0, totalComments: 0, latestAt: '', samples: [], warning: message, costNote: '',
          }
          found.warnings.push(`${candidate.platformLabel}·${candidate.name} 作品核验失败：${message}`)
        }
      }
    }
    return { query: text, accounts: found.candidates, warnings: found.warnings, cost, verified }
  }

  /**
   * 平台声量：按品牌/产品词搜索三平台公开内容，汇总发帖与互动，作为 GEO 观测之外的实据。
   * @param query - 品牌、产品或品类关键词。
   * @param platforms - 平台代码（xhs/dy/wx）；空数组表示三平台全查。
   * @param maxResults - 每个平台取多少条高互动样本。
   * @returns 各平台汇总、总互动、失败警告与成本说明。
   */
  async platformVoice(query: string, platforms: string[] = [], maxResults = 5): Promise<unknown> {
    const text = query.trim()
    if (!text) throw new Error('请填写品牌或产品关键词')
    const bridge = this.mediaBridge()
    if (!bridge) {
      throw new Error('媒体接口不可用：请安装并启用「接口能力」插件（awbotdsh-api-link），'
        + '并在「设置 → 接口能力」确认平台已配对、开关已打开')
    }
    const requested = platforms.length ? platforms : ['xhs', 'dy', 'wx']
    const codes = [...new Set(requested.map(value => value.trim().toLowerCase())
      .filter((value): value is 'xhs' | 'dy' | 'wx' => value === 'xhs' || value === 'dy' || value === 'wx'))]
    if (!codes.length) throw new Error('平台只接受 xhs / dy / wx')
    const limit = Math.max(1, Math.min(10, Math.floor(maxResults || 5)))
    const results: Array<Record<string, unknown>> = []
    const warnings: string[] = []
    const cost: string[] = []
    for (const code of codes) {
      try {
        const reply = await bridge.call(
          'media_search',
          code,
          'search',
          { keyword: text },
          undefined,
          AbortSignal.timeout(90_000),
        ) as MediaReply | null
        const summary = voiceSummary(reply ?? {}, code, limit)
        if (typeof reply?.cost_note === 'string' && reply.cost_note) cost.push(`${MEDIA_PLATFORM_LABELS[code]}：${reply.cost_note}`)
        results.push({ platform: code, platformLabel: MEDIA_PLATFORM_LABELS[code], ...summary })
      } catch (error) {
        warnings.push(`${MEDIA_PLATFORM_LABELS[code]}搜索失败：${error instanceof Error ? error.message : String(error)}`)
      }
    }
    const totals = results.reduce<{ posts: number; likes: number; comments: number; views: number }>((sum, row) => ({
      posts: sum.posts + Number(row.posts || 0),
      likes: sum.likes + Number(row.totalLikes || 0),
      comments: sum.comments + Number(row.totalComments || 0),
      views: sum.views + Number(row.totalViews || 0),
    }), { posts: 0, likes: 0, comments: 0, views: 0 })
    return {
      query: text,
      results,
      totals,
      warnings,
      cost,
      notice: '平台声量是公开内容与展示互动值的统计，不等于销量或真实市场份额；样本缺失时不要下结论。',
    }
  }

  /** 按三平台搜索真实账号；单个平台失败只记警告，不中断其它平台。每次查询按次计费。 */
  private async mediaAccounts(
    bridge: MediaApiBridge,
    query: string,
    limit: number,
  ): Promise<{ candidates: MediaAccountCandidate[]; warnings: string[]; cost: string[] }> {
    const candidates: MediaAccountCandidate[] = []
    const warnings: string[] = []
    const cost: string[] = []
    for (const code of ['xhs', 'dy', 'wx'] as const) {
      try {
        const args: Record<string, unknown> = { keyword: query }
        if (code === 'wx') args.type = 'account'
        const reply = await bridge.call('media_search', code, 'search', args, undefined, AbortSignal.timeout(90_000)) as MediaReply | null
        if (typeof reply?.cost_note === 'string' && reply.cost_note) {
          cost.push(`${MEDIA_PLATFORM_LABELS[code]}：${reply.cost_note}`)
        }
        candidates.push(...accountCandidates(reply ?? {}, code, limit))
      } catch (error) {
        warnings.push(`${MEDIA_PLATFORM_LABELS[code]}搜索失败：${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return { candidates: candidates.slice(0, limit), warnings, cost }
  }

  async importLeads(body: Record<string, unknown>): Promise<unknown> {
    const type = this.growthType(body.type)
    const rows = Array.isArray(body.leads) ? body.leads : []
    if (!rows.length) throw new Error('没有可导入的线索')
    return this.store.mutate((db) => {
      let created = 0
      let skipped = 0
      for (const item of rows) {
        if (!item || typeof item !== 'object') {
          skipped += 1
          continue
        }
        const lead = this.leadFromBody(item as Record<string, unknown>, type)
        if (!lead.name) {
          skipped += 1
          continue
        }
        const key = leadDedupeKey(lead)
        if (db.leads.some(existing => existing.type === type && leadDedupeKey(existing) === key)) {
          skipped += 1
          continue
        }
        db.leads.push({
          id: this.store.nextId(db, 'leads'),
          ...lead,
          type,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        })
        created += 1
      }
      return { created, skipped }
    })
  }

  private growthType(value: unknown): GrowthLeadType {
    return value === 'GOOGLE' ? 'GOOGLE' : 'KOL'
  }

  private leadFromBody(body: Record<string, unknown>, type: GrowthLeadType): Omit<GrowthLead, 'id' | 'type' | 'createdAt' | 'updatedAt'> {
    const score = Math.max(0, Math.min(100, Math.floor(Number(body.score) || 0)))
    const levelRaw = asText(body.level)
    const level: GrowthIntentLevel = INTENT_LEVELS.some(item => item.value === levelRaw)
      ? levelRaw as GrowthIntentLevel
      : leadLevelOf(score)
    const statusRaw = asText(body.status)
    const status: GrowthLeadStatus = LEAD_STATUSES.some(item => item.value === statusRaw)
      ? statusRaw as GrowthLeadStatus
      : 'NEW'
    return {
      name: asText(body.name).trim().slice(0, 120),
      company: asText(body.company).slice(0, 160),
      title: asText(body.title).slice(0, 120),
      platform: asText(body.platform).slice(0, 40),
      profileUrl: asText(body.profileUrl).slice(0, 500),
      contact: asText(body.contact).slice(0, 200),
      email: asText(body.email).slice(0, 160),
      phone: asText(body.phone).slice(0, 60),
      category: asText(body.category).slice(0, 80),
      followers: Math.max(0, Math.floor(Number(body.followers) || 0)),
      tags: asStringList(body.tags),
      score,
      level,
      scoreReason: asText(body.scoreReason).slice(0, 1000),
      opening: asText(body.opening).slice(0, 500),
      risk: asText(body.risk).slice(0, 300),
      status,
      notes: asText(body.notes).slice(0, 2000),
      source: asText(body.source).slice(0, 120) || (type === 'GOOGLE' ? 'Google 潜客' : '达人建联'),
      evidence: this.growthEvidence(body.evidence),
    }
  }

  private growthEvidence(value: unknown): GrowthEvidence[] {
    if (!Array.isArray(value)) return []
    return value.slice(0, 20).flatMap((item) => {
      if (!item || typeof item !== 'object') return []
      const row = item as Record<string, unknown>
      const url = asText(row.url).trim()
      if (!url) return []
      return [{
        title: asText(row.title).slice(0, 200),
        url: url.slice(0, 500),
        snippet: asText(row.snippet).slice(0, 1000),
      }]
    })
  }

  private requireLead(db: MarketingDatabase, id: number): GrowthLead {
    const row = db.leads.find(item => item.id === id)
    if (!row) throw new Error('线索不存在')
    return row
  }

  private requireOutreach(db: MarketingDatabase, id: number): OutreachRecord {
    const row = db.outreach.find(item => item.id === id)
    if (!row) throw new Error('触达记录不存在')
    return row
  }

  private requireFollowUp(db: MarketingDatabase, id: number): FollowUpRecord {
    const row = db.followUps.find(item => item.id === id)
    if (!row) throw new Error('跟进记录不存在')
    return row
  }

  dispose(): void {
    this.collector.dispose()
  }

  private async seedNav(): Promise<void> {
    const db = this.store.snapshot()
    if (db.navCategories.length || db.counters.navCategories > 0) return
    await this.store.mutate((state) => {
      DEFAULT_NAV.forEach((category, categoryIndex) => {
        const categoryId = this.store.nextId(state, 'navCategories')
        state.navCategories.push({
          id: categoryId,
          name: category.name,
          parentId: null,
          sortOrder: categoryIndex,
          visible: true,
        })
        category.items.forEach((item, itemIndex) => {
          state.navItems.push({
            id: this.store.nextId(state, 'navItems'),
            categoryId,
            title: item.title,
            description: item.description,
            url: item.url,
            logoUrl: '',
            sortOrder: itemIndex,
            visible: true,
          })
        })
      })
    })
  }

  private skillInputs(value: unknown): SkillInput[] {
    if (!Array.isArray(value)) return []
    const rows: SkillInput[] = []
    for (const item of value) {
      if (!item || typeof item !== 'object') continue
      const row = item as Record<string, unknown>
      const key = asText(row.key).trim()
      if (!key) continue
      const typeRaw = asText(row.type)
      const type: SkillInput['type'] = typeRaw === 'TEXTAREA' || typeRaw === 'SELECT' || typeRaw === 'NUMBER'
        ? typeRaw
        : 'TEXT'
      rows.push({
        key: key.slice(0, 40),
        label: (asText(row.label).trim() || key).slice(0, 80),
        type,
        required: Boolean(row.required),
        placeholder: asText(row.placeholder).slice(0, 200),
        options: asStringList(row.options).slice(0, 30),
      })
    }
    return rows
  }

  private normalizeHttpUrl(raw: string): string {
    let parsed: URL
    try {
      parsed = new URL(raw)
    } catch {
      throw new Error('网址格式不正确')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('只支持 http(s) 网址')
    return parsed.toString().slice(0, 500)
  }

  private observationFields(body: Record<string, unknown>): Omit<GeoObservation, 'id' | 'batchId' | 'questionId' | 'platform' | 'createdAt' | 'updatedAt'> {
    const mentioned = Number(body.brand_mentioned ?? body.brandMentioned ?? 0) ? 1 : 0
    const rank = Number(body.rank_position ?? body.rankPosition ?? 0)
    const sentiments = ['正面', '中性', '负面', '未提及'] as const
    const genres = ['报告', '官网', '评测', '百科', '社区', '无'] as const
    const sentimentRaw = asText(body.sentiment ?? '')
    const genreRaw = asText(body.citation_genre ?? body.citationGenre ?? '')
    return {
      brandMentioned: mentioned,
      rankPosition: mentioned && rank > 0 ? Math.floor(rank) : null,
      sentiment: mentioned
        ? (sentiments as readonly string[]).includes(sentimentRaw) ? sentimentRaw as typeof sentiments[number] : '中性'
        : '未提及',
      citationGenre: mentioned
        ? (genres as readonly string[]).includes(genreRaw) ? genreRaw as typeof genres[number] : '无'
        : '无',
      citationDomains: asText(body.citation_domains ?? body.citationDomains ?? '').slice(0, 500),
      modelVersion: asText(body.model_version ?? body.modelVersion ?? '').slice(0, 64),
      answerExcerpt: asText(body.answer_excerpt ?? body.answerExcerpt ?? ''),
    }
  }

  private topicFields(body: Record<string, unknown>, existing: GeoTopic | null): Omit<GeoTopic, 'id' | 'projectId' | 'createdAt' | 'updatedAt'> {
    const title = body.title === undefined ? existing?.title || '' : asText(body.title).trim()
    if (!title) throw new Error('请填写选题名称')
    const gapTypes = ['引用真空点', '竞品覆盖点', '弱覆盖点', '名次缺口', '品牌被错误描述点'] as const
    const gapRaw = asText(body.gap_type ?? body.gapType ?? existing?.gapType ?? '引用真空点')
    const clamp = (value: unknown, fallback: number): number =>
      Math.max(0, Math.min(10, Math.floor(Number(value ?? fallback) || 0)))
    const platformCount = Math.max(0, Math.floor(Number(body.platform_count ?? body.platformCount ?? existing?.platformCount ?? 0) || 0))
    const styleBonus = Math.max(0, Math.min(2, Math.floor(Number(body.style_bonus ?? body.styleBonus ?? existing?.styleBonus ?? 0) || 0)))
    const blacklisted = Number(body.blacklisted ?? existing?.blacklisted ?? 0) ? 1 : 0
    const scores = {
      gapScore: clamp(body.gap_score ?? body.gapScore, existing?.gapScore ?? 0),
      citableScore: clamp(body.citable_score ?? body.citableScore, existing?.citableScore ?? 0),
      businessScore: clamp(body.business_score ?? body.businessScore, existing?.businessScore ?? 0),
      supplyScore: clamp(body.supply_score ?? body.supplyScore, existing?.supplyScore ?? 0),
      styleBonus,
      platformCount,
      blacklisted: blacklisted === 1,
    }
    const statusRaw = asText(body.status ?? existing?.status ?? 'CANDIDATE')
    return {
      title: title.slice(0, 200),
      gapType: (gapTypes as readonly string[]).includes(gapRaw) ? gapRaw as typeof gapTypes[number] : '引用真空点',
      questionId: Math.max(0, Number(body.question_id ?? body.questionId ?? existing?.questionId ?? 0) || 0),
      platformCount,
      gapScore: scores.gapScore,
      citableScore: scores.citableScore,
      businessScore: scores.businessScore,
      supplyScore: scores.supplyScore,
      styleBonus,
      totalScore: topicScore(scores),
      blacklisted: blacklisted,
      status: blacklisted
        ? 'REJECTED'
        : ['CANDIDATE', 'SELECTED', 'REJECTED'].includes(statusRaw)
          ? statusRaw as GeoTopic['status']
          : 'CANDIDATE',
      note: asText(body.note ?? existing?.note ?? ''),
    }
  }

  private batchChannel(value: unknown): 'A' | 'B' | 'C' {
    return value === 'B' || value === 'C' ? value : 'A'
  }

  private questionType(value: unknown): GeoQuestion['type'] {
    const text = asText(value)
    return GEO_QUESTION_TYPES.some(item => item.type === text) ? text as GeoQuestion['type'] : '品类词'
  }

  private questionPriority(value: unknown): GeoQuestion['priority'] {
    return value === 'P0' || value === 'P2' ? value : 'P1'
  }

  private requireProject(db: MarketingDatabase, id: number): GeoProject {
    const row = db.projects.find(item => item.id === id)
    if (!row) throw new Error('GEO 项目不存在')
    return row
  }

  private requireBatch(db: MarketingDatabase, id: number): GeoBatchType {
    const row = db.batches.find(item => item.id === id)
    if (!row) throw new Error('采集批次不存在')
    this.requireProject(db, row.projectId)
    return row
  }

  private requireQuestion(db: MarketingDatabase, id: number): GeoQuestion {
    const row = db.questions.find(item => item.id === id)
    if (!row) throw new Error('监控问题不存在')
    this.requireProject(db, row.projectId)
    return row
  }

  private requireObservation(db: MarketingDatabase, id: number): GeoObservation {
    const row = db.observations.find(item => item.id === id)
    if (!row) throw new Error('观测记录不存在')
    this.requireBatch(db, row.batchId)
    return row
  }

  private requireTopic(db: MarketingDatabase, id: number): GeoTopic {
    const row = db.topics.find(item => item.id === id)
    if (!row) throw new Error('选题不存在')
    this.requireProject(db, row.projectId)
    return row
  }
}
