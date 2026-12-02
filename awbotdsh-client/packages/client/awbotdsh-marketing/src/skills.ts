import { asText } from './geo.ts'
import type { BrandContext, MktSkill, SkillInput } from './types.ts'

/** 营销技能分类：与技能库页签和筛选保持一致。 */
export const SKILL_CATEGORIES: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'CONTENT', label: '内容' },
  { key: 'SOCIAL', label: '社媒' },
  { key: 'EMAIL', label: '邮件' },
  { key: 'SEO', label: 'SEO' },
  { key: 'ADS', label: '广告' },
  { key: 'RESEARCH', label: '调研' },
  { key: 'SALES', label: '销售' },
]

type BuiltinSkill = Pick<MktSkill, 'skillKey' | 'name' | 'category' | 'description' | 'channel' | 'promptTemplate' | 'inputs' | 'outputFormat'>

const input = (
  key: string,
  label: string,
  type: SkillInput['type'],
  required: boolean,
  placeholder = '',
  options: string[] = [],
): SkillInput => ({ key, label, type, required, placeholder, options })

/**
 * 插件内置营销技能：不依赖平台技能表，首次打开即可用。
 * SEO 体检解读与词库机会两个编排技能需要 SEO 项目数据，随 SEO 模块二期接入。
 */
export const BUILTIN_SKILLS: readonly BuiltinSkill[] = [
  {
    skillKey: 'content-blog',
    name: '长文 / 博客创作',
    category: 'CONTENT',
    description: '按主题与受众产出结构化长文，含标题、大纲与正文要点。',
    channel: '官网 / 公众号',
    promptTemplate:
      '你是资深内容策划。围绕主题「{{topic}}」，面向「{{audience}}」，品牌定位「{{positioning}}」，语气「{{tone}}」。'
      + '产出结构：1 个主标题 + 3 个备选标题、5 段大纲、每段 2~3 句正文要点，结尾给行动号召。',
    inputs: [
      input('topic', '文章主题', 'TEXT', true, '例如：中小企业如何做年度内容规划'),
      input('audience', '目标读者', 'TEXT', true, '例如：市场负责人'),
      input('positioning', '品牌定位', 'TEXTAREA', false),
      input('tone', '语气风格', 'SELECT', false, '', ['专业理性', '亲切口语', '犀利观点', '故事化']),
    ],
    outputFormat: 'MARKDOWN',
  },
  {
    skillKey: 'social-post',
    name: '社媒多平台帖文',
    category: 'SOCIAL',
    description: '为同一活动生成公众号 / 小红书 / 微博等不同平台调性的帖文。',
    channel: '小红书 / 微博 / 公众号',
    promptTemplate:
      '你是社媒运营。活动/产品「{{topic}}」，平台「{{platform}}」，目标人群「{{audience}}」。'
      + '输出 3 条备选帖文：每条包含钩子首句、正文、3~5 个话题标签，并说明适配该平台的原因。',
    inputs: [
      input('topic', '活动 / 产品', 'TEXT', true),
      input('platform', '发布平台', 'SELECT', true, '', ['小红书', '微博', '公众号', '抖音', '视频号']),
      input('audience', '目标人群', 'TEXT', false),
    ],
    outputFormat: 'MARKDOWN',
  },
  {
    skillKey: 'email-campaign',
    name: '邮件营销序列',
    category: 'EMAIL',
    description: '生成 3 封渐进式营销邮件：钩子、价值、转化。',
    channel: 'EDM',
    promptTemplate:
      '你是邮件营销专家。主题「{{topic}}」，受众「{{audience}}」，目标「{{goal}}」。输出 3 封邮件：'
      + '第 1 封建立认知、第 2 封给价值与案例、第 3 封转化行动；每封含主题行 A/B、正文与 CTA。',
    inputs: [
      input('topic', '邮件主题', 'TEXT', true),
      input('audience', '收件人画像', 'TEXTAREA', true),
      input('goal', '转化目标', 'SELECT', false, '', ['预约演示', '下载资料', '直接购买', '活动报名']),
    ],
    outputFormat: 'MARKDOWN',
  },
  {
    skillKey: 'seo-brief',
    name: 'SEO 落地页简报',
    category: 'SEO',
    description: '根据关键词生成落地页 brief：搜索意图、结构、标题与内链建议。',
    channel: '官网',
    promptTemplate:
      '你是 SEO 顾问。目标关键词「{{keyword}}」，页面类型「{{pageType}}」。输出：搜索意图判断、H1/H2 结构、'
      + '标题与 meta 描述、需覆盖的长尾词 10 个、内链与外链建议、结构化数据建议。',
    inputs: [
      input('keyword', '目标关键词', 'TEXT', true),
      input('pageType', '页面类型', 'SELECT', false, '', ['产品页', '专题页', '博客', '落地页']),
    ],
    outputFormat: 'BRIEF',
  },
  {
    skillKey: 'ads-copy',
    name: '广告投放文案 A/B',
    category: 'ADS',
    description: '产出 3 组广告标题与描述，给出差异化假设。',
    channel: '信息流 / 搜索',
    promptTemplate:
      '你是效果广告文案。产品卖点「{{sellingPoint}}」，投放渠道「{{channel}}」，预算敏感度「{{budget}}」。'
      + '输出 3 组 A/B 文案（标题 ≤30 字、描述 ≤60 字），每组标注假设与适配人群。',
    inputs: [
      input('sellingPoint', '核心卖点', 'TEXTAREA', true),
      input('channel', '投放渠道', 'SELECT', false, '', ['信息流', '搜索', '朋友圈', '开屏']),
      input('budget', '预算水平', 'SELECT', false, '', ['低', '中', '高']),
    ],
    outputFormat: 'MARKDOWN',
  },
  {
    skillKey: 'market-research',
    name: '竞品调研提纲',
    category: 'RESEARCH',
    description: '围绕竞品与目标客群生成调研提纲与访谈问题。',
    channel: '调研',
    promptTemplate:
      '你是市场研究员。研究主题「{{topic}}」，已知竞品「{{competitors}}」。输出：研究目标、桌面研究清单、'
      + '竞品对比维度表建议、10 个用户访谈问题（分认知/决策/流失三组）。',
    inputs: [
      input('topic', '研究主题', 'TEXT', true),
      input('competitors', '已知竞品', 'TEXT', false, '逗号分隔'),
    ],
    outputFormat: 'BRIEF',
  },
  {
    skillKey: 'sales-pitch',
    name: '销售异议应对话术',
    category: 'SALES',
    description: '针对常见客户异议，生成可复用的应对话术与证据清单。',
    channel: '销售',
    promptTemplate:
      '你是销售赋能顾问。客户异议「{{objection}}」，产品「{{product}}」。输出：异议背后的真实顾虑、'
      + '3 段应对话术（共情-证据-推进）、需要准备的证据材料清单、后续跟进动作。',
    inputs: [
      input('objection', '客户异议', 'TEXTAREA', true),
      input('product', '产品 / 方案', 'TEXT', false),
    ],
    outputFormat: 'MARKDOWN',
  },
]

function contextLines (context: BrandContext | null): string[] {
  if (!context) return []
  const lines: string[] = []
  if (context.brandName) lines.push(`品牌：${context.brandName}`)
  if (context.industry) lines.push(`行业：${context.industry}`)
  if (context.positioning) lines.push(`定位：${context.positioning}`)
  if (context.tone) lines.push(`语气：${context.tone}`)
  if (context.audiences.length) lines.push(`目标人群：${context.audiences.join('、')}`)
  if (context.keywords.length) lines.push(`关键词：${context.keywords.join('、')}`)
  if (context.competitors.length) lines.push(`竞品：${context.competitors.join('、')}`)
  return lines
}

/** 用输入值与品牌上下文渲染技能提示词。 */
export function renderSkillPrompt (
  skill: Pick<MktSkill, 'promptTemplate'>,
  values: Record<string, unknown>,
  context: BrandContext | null,
): string {
  let prompt = skill.promptTemplate.replace(/\{\{([A-Za-z0-9_]+)\}\}/g, (_match, key: string) => {
    const value = values[key]
    return asText(value)
  })
  const lines = contextLines(context)
  if (lines.length) prompt += `\n\n品牌上下文（请保持一致，不要与输入冲突）：\n${lines.join('\n')}`
  return prompt
}

/** 产出资产标题：技能名 + 第一个非空输入。 */
export function artifactTitle (skill: Pick<MktSkill, 'name'>, values: Record<string, unknown>): string {
  const first = Object.values(values).find(value => typeof value === 'string' && value.trim())
  const suffix = typeof first === 'string' ? first.trim().slice(0, 40) : ''
  return suffix ? `${skill.name} · ${suffix}` : skill.name
}
