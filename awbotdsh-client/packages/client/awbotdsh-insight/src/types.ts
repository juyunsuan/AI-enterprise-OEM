/** 智慧分析插件的本地数据类型；所有数据按本机 DSH 用户归属，不经过企业平台。 */

export type InsightScope = 'hotspot' | 'trend'
export type InsightPurpose = 'hotspot' | 'trend-element' | 'trend-color' | 'trend-commercial'
export type InsightSourceKind =
  | 'platformSearch'
  | 'topic'
  | 'creator'
  | 'ecomList'
  | 'shopPage'
  | 'customSite'
export type InsightSourceStatus = 'active' | 'paused'
export type InsightRunMode = 'manual' | 'auto' | 'import'
export type InsightRunStatus = 'RUNNING' | 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'SKIPPED'
export type InsightFrequency = 'manual' | 'daily' | 'weekly'
export type InsightStage = '萌芽' | '上升' | '峰值' | '衰退' | '平稳'

export interface TextSelection {
  provider: string
  model: string
}

export interface InsightSettings {
  parserSelection: TextSelection | null
  collectionEnabled: boolean
  autoCollectEnabled: boolean
  maxItemsPerRun: number
}

export interface InsightSource {
  id: number
  name: string
  scope: InsightScope
  purpose: InsightPurpose
  kind: InsightSourceKind
  platform: string
  keyword: string
  urlTemplate: string
  siteUrl: string
  pageObject: string
  loginRequired: boolean
  status: InsightSourceStatus
  note: string
  createdAt: string
  updatedAt: string
}

export interface InsightSubscription {
  id: number
  name: string
  scope: InsightScope
  purpose: InsightPurpose
  sourceIds: number[]
  frequency: InsightFrequency
  status: InsightSourceStatus
  lastRunAt: string | null
  createdAt: string
  updatedAt: string
}

export interface InsightRun {
  id: number
  scope: InsightScope
  purpose: InsightPurpose
  sourceId: number
  subscriptionId: number
  mode: InsightRunMode
  status: InsightRunStatus
  startedAt: string
  finishedAt: string | null
  itemCount: number
  inserted: number
  skipped: number
  error: string
  query: string
  url: string
}

/** 热点内容行：公开内容的标题、摘要与互动展示值；不存正文原文件。 */
export interface InsightContent {
  id: number
  kind: 'content'
  sourceId: number
  runId: number
  subscriptionId: number
  purpose: InsightPurpose
  title: string
  url: string
  platform: string
  author: string
  summary: string
  keywords: string[]
  tags: string[]
  sentiment: string
  likes: number
  comments: number
  shares: number
  views: number
  publishedAt: string
  collectedAt: string
}

/** 电商选品观测行：价格与销量均为页面公开展示值。 */
export interface InsightProduct {
  id: number
  kind: 'product'
  sourceId: number
  runId: number
  subscriptionId: number
  purpose: InsightPurpose
  title: string
  url: string
  platform: string
  shop: string
  price: number | null
  sales: number | null
  reviews: number | null
  imageUrl: string
  elementTags: string[]
  colors: string[]
  listedAt: string
  collectedAt: string
}

export interface InsightReport {
  id: number
  scope: InsightScope
  title: string
  periodDays: number
  content: string
  model: string
  createdAt: string
}

/** 电商情报的本地收藏；内容 id 为内容行 id，达人 id 为 `平台:作者`。 */
export interface InsightFavorite {
  kind: 'content' | 'creator'
  id: string
  createdAt: string
}

export interface InsightCounters {
  sources: number
  subscriptions: number
  runs: number
  contents: number
  products: number
  reports: number
}

export type InsightCounterKey = keyof InsightCounters

export interface InsightDatabase {
  version: 1
  counters: InsightCounters
  sources: InsightSource[]
  subscriptions: InsightSubscription[]
  runs: InsightRun[]
  contents: InsightContent[]
  products: InsightProduct[]
  reports: InsightReport[]
  favorites: InsightFavorite[]
}

export interface InsightHotspotMember {
  id: number
  title: string
  url: string
  platform: string
  author: string
  likes: number
  comments: number
  shares: number
  views: number
  publishedAt: string
}

export interface InsightHotspot {
  name: string
  keywords: string[]
  platforms: string[]
  contentCount: number
  interaction: number
  growthRate: number
  crossPlatform: number
  hotScore: number
  stage: InsightStage
  firstPublishAt: string
  sentiment: Record<string, number>
  members: InsightHotspotMember[]
}

export interface InsightElementMetric {
  tag: string
  count: number
  growthRate: number
}

export interface InsightColorMetric {
  hex: string
  count: number
  share: number
  growthRate: number
}

export interface InsightPriceBand {
  band: string
  min: number
  max: number | null
  count: number
  share: number
  avgPrice: number
  avgSales: number
  newRatio: number
  hotScore: number
}

export interface InsightQuadrantPoint {
  concept: string
  interaction: number
  commercial: number
  contentCount: number
  productCount: number
}

export interface InsightAnalysis {
  scope: InsightScope
  days: number
  generatedAt: string
  contents: number
  products: number
  hotspots: InsightHotspot[]
  elements: InsightElementMetric[]
  colors: InsightColorMetric[]
  priceBands: InsightPriceBand[]
  quadrant: InsightQuadrantPoint[]
  platformDistribution: Array<{ platform: string; count: number }>
  stageDistribution: Array<{ stage: InsightStage; count: number }>
  newContent24h: number
  avgPrice: number
  topProducts: InsightProduct[]
}
