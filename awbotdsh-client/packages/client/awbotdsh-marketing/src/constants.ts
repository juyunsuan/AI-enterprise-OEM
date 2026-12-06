import type {
  GeoCitationGenre,
  GeoGapType,
  GeoQuestionType,
  GeoSentiment,
  MarketingFeature,
} from './types.ts'

/** GEO 监控平台；与原企业平台保持同一口径。 */
export const GEO_PLATFORMS = [
  'DeepSeek',
  '豆包',
  '元宝',
  'Kimi',
  '千问',
  'GLM',
  'MiMo',
  'MiniMax',
  'GPT',
  'Claude',
  'Gemini',
  'Grok',
] as const

export type GeoPlatform = (typeof GEO_PLATFORMS)[number]

export const GEO_QUESTION_TYPES: ReadonlyArray<{ type: GeoQuestionType; target: number; share: number }> = [
  { type: '品类词', target: 12, share: 40 },
  { type: '决策词', target: 8, share: 25 },
  { type: '竞品对比词', target: 8, share: 25 },
  { type: '品牌词', target: 2, share: 10 },
]

export const GEO_SENTIMENTS: readonly GeoSentiment[] = ['正面', '中性', '负面', '未提及']
export const GEO_CITATION_GENRES: readonly GeoCitationGenre[] = ['报告', '官网', '评测', '百科', '社区', '无']
export const GEO_GAP_TYPES: readonly GeoGapType[] = [
  '引用真空点',
  '竞品覆盖点',
  '弱覆盖点',
  '名次缺口',
  '品牌被错误描述点',
]

/** 自动采集窗口：本地时间每周日 02:00–06:00，未跑完顺延到次日同窗口。 */
export const COLLECT_WINDOW_DAY = 0
export const COLLECT_WINDOW_START_HOUR = 2
export const COLLECT_WINDOW_END_HOUR = 6
export const COLLECT_MAX_ATTEMPTS = 3
export const COLLECT_ITEM_GAP_MS = 500
export const COLLECT_ASK_MAX_TOKENS = 3000
export const COLLECT_PARSE_MAX_TOKENS = 1200

/** 营销功能目录：GEO 为第一个可用的功能项，后续营销能力按同一注册表扩展。 */
export const MARKETING_FEATURES: readonly MarketingFeature[] = [
  {
    id: 'geo',
    name: 'GEO-AI引擎优化',
    description: '监控品牌在生成式 AI 回答中的可见度：问题库、采集批次、可见度报告、缺口与选题池。',
    status: 'ready',
    tags: ['AI 搜索', '品牌可见度', '内容增长'],
  },
  {
    id: 'skills',
    name: '营销技能库',
    description: '内容、社媒、邮件、SEO、广告、调研与销售七类营销技能；填参数即用宿主模型生成，结果沉淀为内容资产。',
    status: 'ready',
    tags: ['内容生产', '品牌上下文', '内容资产'],
  },
  {
    id: 'nav',
    name: '出海导航',
    description: '出海常用站点目录：网络与基础设施、跨境电商、支付、广告流量、内容社媒、物流合规与服务商，可自行增删维护。',
    status: 'ready',
    tags: ['出海', '站点目录', '本地可维护'],
  },
  {
    id: 'distribution',
    name: '多平台内容分发',
    description: '一份内容生成多平台文案，按平台打开发布页、复制文案并回写发布结果与效果；账号与登录态留在你自己的浏览器里。',
    status: 'ready',
    tags: ['内容分发', '多平台', '半自动'],
  },
  {
    id: 'wechat-mp',
    name: '公众号内容',
    description: 'AI 创作公众号文章（标题、摘要、HTML 正文），配置 AppID / AppSecret / 封面素材后发送到公众号草稿箱或提交发布。',
    status: 'ready',
    tags: ['公众号', 'AI 创作', '草稿发送'],
  },
  {
    id: 'kol',
    name: '达人建联',
    description: '对接 AIworkin 建联资源：按营销达人 / 社群 / 个人 / 企业（法人）分类搜索与筛选，查看联系方式并一键新增到本地达人库。',
    status: 'ready',
    tags: ['AIworkin', '达人库', '建联话术'],
  },
  {
    id: 'google-leads',
    name: 'Google 潜客数据挖掘',
    description: '配置 SerpAPI Key 后按关键词/场景检索 Google 公开网页，挑选结果沉淀为潜客线索并交给 AI 评分。',
    status: 'ready',
    tags: ['SerpAPI', '网页搜索', '线索沉淀'],
  },
]
