/** 营销插件共享数据类型；本文件只放类型，不放运行时代码。 */

/** 宿主模型选择：provider/model 由 DSH 模型网关解析。 */
export interface TextSelection {
  provider: string
  model: string
}

/** 公众号发送配置：AppID 与展示信息走设置；AppSecret 只存宿主凭据服务。 */
export interface WechatMpConfig {
  appId: string
  author: string
  /** 公众号永久图片素材的 media_id，草稿必需；用户在公众平台素材库获取。 */
  thumbMediaId: string
}

/** 插件设置；不含任何密钥。 */
export type MarketingAppearance = 'follow' | 'light' | 'dark'

export interface MarketingSettings {
  /** 面板外观；缺省视为 follow。 */
  appearance?: MarketingAppearance
  /** 解析观测字段使用的模型；为空时跟随宿主默认模型。 */
  parserSelection: TextSelection | null
  /** 监控平台 → 宿主模型。只有完成绑定的平台才参与自动采集。 */
  modelBindings: Record<string, TextSelection>
  wechat: WechatMpConfig
}

/** 营销功能项目录。 */
export interface MarketingFeature {
  id: string
  name: string
  description: string
  status: 'ready'
  tags: string[]
}

export type GeoQuestionType = '品类词' | '决策词' | '竞品对比词' | '品牌词'
export type GeoSentiment = '正面' | '中性' | '负面' | '未提及'
export type GeoCitationGenre = '报告' | '官网' | '评测' | '百科' | '社区' | '无'
export type GeoGapType = '引用真空点' | '竞品覆盖点' | '弱覆盖点' | '名次缺口' | '品牌被错误描述点'
export type GeoChannel = 'A' | 'B' | 'C'
export type GeoDataNature = 'simulated' | 'real'
export type GeoQuestionStatus = 'ACTIVE' | 'RETIRED'
export type GeoTopicStatus = 'CANDIDATE' | 'SELECTED' | 'REJECTED'
export type GeoRunStatus = 'PENDING' | 'RUNNING' | 'DONE' | 'CANCELLED' | 'CLOSED'
export type GeoItemStatus = 'PENDING' | 'DONE' | 'FAILED'

export interface GeoProject {
  id: number
  brand: string
  brandAliases: string
  industry: string
  competitors: string[]
  platforms: string[]
  status: 'ACTIVE' | 'PAUSED'
  autoCollect: 0 | 1
  autoCollectBy: string
  autoCollectAt: string | null
  note: string
  createdAt: string
  updatedAt: string
}

export interface GeoQuestion {
  id: number
  projectId: number
  seq: string
  text: string
  type: GeoQuestionType
  scenario: string
  expectedAnswerForm: string
  priority: 'P0' | 'P1' | 'P2'
  status: GeoQuestionStatus
  createdAt: string
  updatedAt: string
}

export interface GeoBatch {
  id: number
  projectId: number
  periodLabel: string
  channel: GeoChannel
  dataNature: GeoDataNature
  platforms: string[]
  note: string
  createdBy: string
  createdAt: string
  updatedAt: string
}

export interface GeoObservation {
  id: number
  batchId: number
  questionId: number
  platform: string
  brandMentioned: 0 | 1
  rankPosition: number | null
  sentiment: GeoSentiment
  citationGenre: GeoCitationGenre
  citationDomains: string
  modelVersion: string
  answerExcerpt: string
  createdAt: string
  updatedAt: string
}

export interface GeoTopic {
  id: number
  projectId: number
  title: string
  gapType: GeoGapType
  questionId: number
  platformCount: number
  gapScore: number
  citableScore: number
  businessScore: number
  supplyScore: number
  styleBonus: number
  totalScore: number
  blacklisted: 0 | 1
  status: GeoTopicStatus
  note: string
  createdAt: string
  updatedAt: string
}

export interface GeoCollectItem {
  id: number
  runId: number
  projectId: number
  questionId: number
  platform: string
  status: GeoItemStatus
  attempts: number
  error: string
  observationId: number
  modelVersion: string
  rawAnswer: string | null
  answeredAt: string | null
  createdAt: string
  updatedAt: string
}

export interface GeoCollectRun {
  id: number
  projectId: number
  weekStart: string
  periodLabel: string
  mode: 'auto' | 'manual'
  status: GeoRunStatus
  planned: number
  done: number
  failed: number
  batchId: number
  startedAt: string | null
  finishedAt: string | null
  windowStart: string | null
  windowEnd: string | null
  lastError: string
  items: GeoCollectItem[]
  createdAt: string
  updatedAt: string
}

export type SkillInputType = 'TEXT' | 'TEXTAREA' | 'SELECT' | 'NUMBER'

export interface SkillInput {
  key: string
  label: string
  type: SkillInputType
  required: boolean
  placeholder: string
  options: string[]
}

export interface MktSkill {
  id: number
  skillKey: string
  name: string
  category: string
  description: string
  channel: string
  promptTemplate: string
  inputs: SkillInput[]
  outputFormat: string
  builtin: boolean
  enabled: boolean
  runCount: number
  createdAt: string
  updatedAt: string
}

export interface MktSkillRun {
  id: number
  skillId: number
  skillKey: string
  skillName: string
  status: 'RUNNING' | 'DONE' | 'FAILED'
  mode: 'llm'
  input: Record<string, unknown>
  output: string
  artifactId: number
  error: string
  createdAt: string
  finishedAt: string | null
}

export interface BrandContext {
  brandName: string
  industry: string
  positioning: string
  tone: string
  audiences: string[]
  keywords: string[]
  competitors: string[]
  updatedAt: string
}

export interface MktArtifact {
  id: number
  title: string
  kind: string
  body: string
  status: 'DRAFT' | 'READY' | 'ARCHIVED'
  sourceRunId: number
  createdAt: string
  updatedAt: string
}

export interface NavCategory {
  id: number
  name: string
  parentId: number | null
  sortOrder: number
  visible: boolean
}

export interface NavItem {
  id: number
  categoryId: number
  title: string
  description: string
  url: string
  logoUrl: string
  sortOrder: number
  visible: boolean
}

export type DistributionMediaType = 'MOMENT' | 'ARTICLE'
export type DistributionLogStatus = 'FILLED' | 'SUCCESS' | 'FAILED'

export interface DistributionImage {
  name: string
  url: string
}

export interface DistributionVariant {
  title: string
  content: string
}

export interface DistributionContent {
  id: number
  title: string
  content: string
  mediaType: DistributionMediaType
  images: DistributionImage[]
  platformCodes: string[]
  autoPublish: boolean
  status: 'DRAFT' | 'DISTRIBUTED'
  tags: string
  lastDistributedAt: string | null
  variants: Record<string, DistributionVariant>
  createdAt: string
  updatedAt: string
}

export interface DistributionLog {
  id: number
  contentId: number
  platformCode: string
  platformName: string
  status: DistributionLogStatus
  publishedUrl: string
  errorMsg: string
  source: 'MANUAL' | 'AI'
  views: number
  likes: number
  comments: number
  createdAt: string
  updatedAt: string
}

export type GrowthLeadType = 'KOL' | 'GOOGLE'
export type GrowthLeadStatus = 'NEW' | 'CONTACTED' | 'REPLIED' | 'QUALIFIED' | 'IGNORED'
export type GrowthIntentLevel = 'HOT' | 'WARM' | 'COLD'

export type WechatArticleStatus = 'DRAFT' | 'SENT' | 'PUBLISHED' | 'FAILED'

export interface WechatArticle {
  id: number
  title: string
  digest: string
  content: string
  author: string
  thumbMediaId: string
  status: WechatArticleStatus
  mediaId: string
  publishId: string
  error: string
  createdAt: string
  updatedAt: string
}

export interface GrowthEvidence {
  title: string
  url: string
  snippet: string
}

export interface GrowthLead {
  id: number
  type: GrowthLeadType
  name: string
  company: string
  title: string
  platform: string
  profileUrl: string
  contact: string
  email: string
  phone: string
  category: string
  followers: number
  tags: string[]
  score: number
  level: GrowthIntentLevel
  scoreReason: string
  opening: string
  risk: string
  status: GrowthLeadStatus
  notes: string
  source: string
  evidence: GrowthEvidence[]
  createdAt: string
  updatedAt: string
}

export interface OutreachRecord {
  id: number
  leadId: number
  channel: string
  draft: string
  finalText: string
  status: 'DRAFT' | 'SENT' | 'REPLIED' | 'FAILED'
  sentAt: string | null
  createdAt: string
  updatedAt: string
}

export interface FollowUpRecord {
  id: number
  leadId: number
  dueAt: string
  note: string
  status: 'PENDING' | 'DONE' | 'CANCELLED'
  createdAt: string
  updatedAt: string
}

export type CounterKey = 'projects' | 'questions' | 'batches' | 'observations' | 'topics' | 'runs' | 'items'
  | 'skills' | 'skillRuns' | 'artifacts' | 'navCategories' | 'navItems'
  | 'distributionContents' | 'distributionLogs'
  | 'leads' | 'outreach' | 'followUps'
  | 'wechatArticles'

/** 插件本地数据库；整体原子写回 store.json。 */
export interface MarketingDatabase {
  version: 1
  counters: Record<CounterKey, number>
  projects: GeoProject[]
  questions: GeoQuestion[]
  batches: GeoBatch[]
  observations: GeoObservation[]
  topics: GeoTopic[]
  runs: GeoCollectRun[]
  skills: MktSkill[]
  skillRuns: MktSkillRun[]
  artifacts: MktArtifact[]
  brandContext: BrandContext | null
  navCategories: NavCategory[]
  navItems: NavItem[]
  distributionContents: DistributionContent[]
  distributionLogs: DistributionLog[]
  leads: GrowthLead[]
  outreach: OutreachRecord[]
  followUps: FollowUpRecord[]
  wechatArticles: WechatArticle[]
}

export interface GeoMetrics {
  total: number
  mentioned: number
  listed: number
  negative: number
  mentionRate: number
  listRate: number
  avgRank: number | null
  negativeRate: number
  citationQuality: number
  exposureScore: number
  tier: string
}

export interface GeoGap {
  questionId: number
  type: string
  priority: string
  text: string
  gapType: string
  detail: string
  platforms: string[]
  suggestForm: string
}

export interface GeoReport {
  project: GeoProject & { brandAliasList: string[] }
  questions: GeoQuestion[]
  batches: Array<GeoBatch & { observationCount: number }>
  current: (GeoBatch & { observationCount: number }) | null
  baseline: GeoBatch | null
  metrics: GeoMetrics | null
  prevMetrics: GeoMetrics | null
  platforms: Array<{
    platform: string
    total: number
    mentioned: number
    listed: number
    avgRank: number | null
    topCitation: string
    tip: string
  }>
  competitors: Array<{
    name: string
    mentionRate: number
    coverGap: number
    listRate: number | null
    avgRank: number | null
    exposureScore: number | null
  }>
  gaps: GeoGap[]
  actions: Array<{
    action: string
    skill: string
    owner: string
    priority: string
    due: string
  }>
  summary: string[]
}

export interface PressPlatform {
  name: string
  url: string
  languages: string[]
  pricing: 'paid' | 'free'
  intro: string
}
