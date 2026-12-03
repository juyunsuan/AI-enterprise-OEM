// @vitest-environment jsdom
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = {
  features: [
    {
      id: 'geo',
      name: 'GEO-AI引擎优化',
      description: '监控品牌在生成式 AI 回答中的可见度。',
      status: 'ready',
      tags: ['AI 搜索'],
    },
    {
      id: 'skills',
      name: '营销技能库',
      description: '内容、社媒、邮件等营销技能。',
      status: 'ready',
      tags: ['内容生产'],
    },
    {
      id: 'nav',
      name: '出海导航',
      description: '出海常用站点目录。',
      status: 'ready',
      tags: ['出海'],
    },
    {
      id: 'distribution',
      name: '多平台内容分发',
      description: '一份内容分发到多个平台。',
      status: 'ready',
      tags: ['内容分发'],
    },
    {
      id: 'acquisition',
      name: 'AI 获客',
      description: '本地线索池与触达。',
      status: 'ready',
      tags: ['线索'],
    },
    {
      id: 'kol',
      name: '达人建联',
      description: '达人目录与建联。',
      status: 'ready',
      tags: ['达人'],
    },
    {
      id: 'google-leads',
      name: 'Google 潜客线索挖掘',
      description: '搜索网页并沉淀线索。',
      status: 'ready',
      tags: ['搜索'],
    },
  ],
  settings: { parserSelection: null, modelBindings: {} },
  meta: {
    platforms: ['DeepSeek', '豆包'],
    availablePlatforms: [],
    questionTypes: [{ type: '品类词', target: 12, share: 40 }],
    sentiments: ['正面', '中性', '负面', '未提及'],
    citationGenres: ['报告', '官网', '评测', '百科', '社区', '无'],
    gapTypes: ['引用真空点', '竞品覆盖点', '弱覆盖点', '名次缺口', '品牌被错误描述点'],
    pressLanguages: [{ value: 'zh', label: '中文' }],
    pressPricing: [{ value: 'paid', label: '付费发稿' }, { value: 'free', label: '免费渠道' }],
    pressPlatforms: [{ name: '投媒网', url: 'https://toumeiw.cn/', languages: ['zh'], pricing: 'paid', intro: '软文发稿' }],
    dataDir: '/tmp/awbotdsh-marketing',
  },
  projects: [{ id: 1, brand: '星链传媒', industry: '本地生活服务', competitors: [], platforms: ['DeepSeek'], brandAliasList: [] }],
  modelCatalog: { providers: [], defaultSelection: null },
}

const projectDetail = {
  project: state.projects[0],
  questions: [],
  batches: [],
  topics: [],
  auto: {
    enabled: false,
    updatedBy: '',
    updatedAt: null,
    weekStart: '2026-11-29T00:00:00.000Z',
    weekLabel: '2026-W48',
    windowStart: null,
    windowEnd: null,
    inWindow: false,
    questionCount: 0,
    usablePlatforms: [],
    skippedPlatforms: ['DeepSeek（未绑定模型）'],
    plannedPerRun: 0,
    currentRun: null,
    recentRuns: [],
  },
}

const report = {
  project: state.projects[0],
  questions: [],
  batches: [],
  current: null,
  baseline: null,
  metrics: null,
  prevMetrics: null,
  platforms: [],
  competitors: [],
  gaps: [],
  actions: [],
  summary: [],
}

const skillsState = {
  skills: [{
    id: -1,
    skillKey: 'content-blog',
    name: '长文 / 博客创作',
    category: 'CONTENT',
    description: '按主题与受众产出结构化长文。',
    channel: '官网 / 公众号',
    promptTemplate: '围绕「{{topic}}」写作。',
    inputs: [],
    outputFormat: 'MARKDOWN',
    builtin: true,
    enabled: true,
    runCount: 0,
    createdAt: '',
    updatedAt: '',
  }],
  categories: [{ key: 'CONTENT', label: '内容' }],
  context: null,
  runs: [],
  artifacts: [],
}

const navState = {
  categories: [{ id: 1, name: '网络与基础设施', parentId: null, sortOrder: 0, visible: true }],
  items: [{ id: 1, categoryId: 1, title: 'Cloudflare', description: 'CDN 与 DNS。', url: 'https://www.cloudflare.com/', logoUrl: '', sortOrder: 0, visible: true }],
}

const growthState = {
  meta: {
    statuses: [{ value: 'NEW', label: '新线索' }],
    levels: [{ value: 'WARM', label: '中意向' }],
    channels: [{ value: 'WECHAT', label: '微信' }],
    outreachStatuses: [{ value: 'DRAFT', label: '草稿' }],
    types: [],
  },
  leads: [{
    id: 1,
    type: 'ACQ',
    name: '测试线索',
    company: '测试公司',
    title: '',
    platform: '',
    profileUrl: '',
    contact: '',
    email: '',
    phone: '',
    category: '',
    followers: 0,
    tags: [],
    score: 60,
    level: 'WARM',
    scoreReason: '',
    opening: '',
    risk: '',
    status: 'NEW',
    notes: '',
    source: 'AI 获客',
    evidence: [],
    createdAt: '2026-12-02T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
  }],
  outreach: [],
  followUps: [],
  stats: { total: 1, hot: 0, contacted: 0, qualified: 0, pendingFollowUps: 0 },
}

const distributionState = {
  meta: {
    platforms: [
      { code: 'weibo', name: '微博', mediaType: 'MOMENT', publishUrl: 'https://weibo.com/', homepage: 'https://weibo.com/' },
      { code: 'zhihu', name: '知乎', mediaType: 'ARTICLE', publishUrl: 'https://zhuanlan.zhihu.com/write', homepage: 'https://www.zhihu.com/' },
    ],
    mediaTypes: [{ value: 'MOMENT', label: '动态/图文' }, { value: 'ARTICLE', label: '文章' }],
    logStatuses: [],
    contentStatuses: [{ value: 'DRAFT', label: '未分发' }, { value: 'DISTRIBUTED', label: '已分发' }],
  },
  contents: [{
    id: 1,
    title: '测试内容',
    content: '正文',
    mediaType: 'MOMENT',
    images: [],
    platformCodes: ['weibo'],
    platformNames: ['微博'],
    autoPublish: false,
    status: 'DRAFT',
    tags: '',
    lastDistributedAt: null,
    variants: {},
    totalViews: 0,
    totalLikes: 0,
    totalComments: 0,
    createdAt: '2026-12-02T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
  }],
}

function json (data: unknown): { ok: boolean; json: () => Promise<unknown> } {
  return { ok: true, json: async () => data }
}

async function flush (): Promise<void> {
  for (let index = 0; index < 20; index += 1) await new Promise(resolve => setTimeout(resolve, 0))
}

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div><div id="modal-root"></div><div id="toast-root"></div>'
  const interval = window.setInterval
  window.setInterval = (() => 0) as never
  ;(window as Window & { __restoreInterval?: () => void }).__restoreInterval = () => { window.setInterval = interval }
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    if (input.startsWith('/api/marketing/state')) return json(state)
    if (input.startsWith('/api/marketing/project?')) return json(projectDetail)
    if (input.startsWith('/api/marketing/report?')) return json(report)
    if (input.startsWith('/api/marketing/skills')) return json(skillsState)
    if (input.startsWith('/api/marketing/nav')) return json(navState)
    if (input.startsWith('/api/marketing/distribution')) return json(distributionState)
    if (input.startsWith('/api/marketing/growth')) return json(growthState)
    return json({ error: 'not found' })
  }))
})

afterEach(() => {
  ;(window as Window & { __restoreInterval?: () => void }).__restoreInterval?.()
  vi.unstubAllGlobals()
})

describe('marketing panel', () => {
  it('renders the overview and switches into the GEO workspace', async () => {
    // 面板是浏览器脚本，测试按浏览器方式装载同一份源码；vitest 的模块 URL 不是 file 协议，因此按工作目录定位。
    const panelDir = [resolve(process.cwd(), 'panel'), resolve(process.cwd(), 'packages/client/awbotdsh-marketing/panel')]
      .find(candidate => existsSync(join(candidate, 'app.js')))
    if (!panelDir) throw new Error('panel directory not found for the panel suite')
    const locales = await readFile(join(panelDir, 'locales.js'), 'utf8')
    const app = await readFile(join(panelDir, 'app.js'), 'utf8')
    window.eval(locales)
    window.eval(app)
    await flush()

    expect(document.body.textContent).toContain('营销工具')
    expect(document.body.textContent).toContain('GEO-AI引擎优化')
    expect(document.body.textContent).toContain('独立启动')

    const geoNav = Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'GEO-AI引擎优化')
    if (!geoNav) throw new Error('GEO nav is missing')
    geoNav.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flush()

    expect(document.body.textContent).toContain('星链传媒')
    expect(document.body.textContent).toContain('可见度报告')
    expect(document.body.textContent).toContain('监控问题库')

    const batches = Array.from(document.querySelectorAll('button')).find(button => button.textContent === '采集批次')
    if (!batches) throw new Error('batch tab is missing')
    batches.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flush()
    expect(document.body.textContent).toContain('自动采集')

    const settings = Array.from(document.querySelectorAll('button')).find(button => button.textContent === '模型绑定')
    if (!settings) throw new Error('settings tab is missing')
    settings.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flush()
    expect(document.body.textContent).toContain('GEO 模型绑定')
    expect(document.body.textContent).toContain('监控平台绑定')

    const skillsNav = Array.from(document.querySelectorAll('button')).find(button => button.textContent === '营销技能库')
    if (!skillsNav) throw new Error('skills nav is missing')
    skillsNav.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flush()
    expect(document.body.textContent).toContain('长文 / 博客创作')
    expect(document.body.textContent).toContain('内容资产')

    const navNav = Array.from(document.querySelectorAll('button')).find(button => button.textContent === '出海导航')
    if (!navNav) throw new Error('nav nav is missing')
    navNav.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flush()
    expect(document.body.textContent).toContain('Cloudflare')
    expect(document.body.textContent).toContain('网络与基础设施')

    const distNav = Array.from(document.querySelectorAll('button')).find(button => button.textContent === '多平台内容分发')
    if (!distNav) throw new Error('distribution nav is missing')
    distNav.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flush()
    expect(document.body.textContent).toContain('测试内容')
    expect(document.body.textContent).toContain('微博')

    const acqNav = Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'AI 获客')
    if (!acqNav) throw new Error('acquisition nav is missing')
    acqNav.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flush()
    expect(document.body.textContent).toContain('测试线索')
    expect(document.body.textContent).toContain('待跟进')

    const kolNav = Array.from(document.querySelectorAll('button')).find(button => button.textContent === '达人建联')
    if (!kolNav) throw new Error('kol nav is missing')
    kolNav.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flush()
    expect(document.body.textContent).toContain('达人搜索')

    const googleNav = Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Google 潜客线索挖掘')
    if (!googleNav) throw new Error('google nav is missing')
    googleNav.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flush()
    expect(document.body.textContent).toContain('搜索关键词')
  })
})
