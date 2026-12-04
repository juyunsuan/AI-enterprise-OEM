import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { MarketingService } from '../src/service.ts'

const directories: string[] = []
const previousHome = process.env.DSH_HOME

function fakeContext (): Context {
  const ctx = new Context()
  ctx.provide('llm', {
    listProviders: () => [
      { id: 'awbotdsh-platform-1', name: '平台 · DeepSeek' },
      { id: 'deepseek', name: 'DeepSeek' },
    ],
    listModels: async () => [{ provider: 'deepseek', id: 'deepseek-chat', name: 'DeepSeek Chat' }],
    prepareCall: async () => ({
      config: { provider: 'deepseek', model: 'deepseek-chat' },
      stream: async function * (options: { messages?: unknown }) {
        const prompt = JSON.stringify(options?.messages ?? '')
        const text = prompt.includes('潜客线索整理助手')
          ? '[{"name":"候选公司","company":"候选公司","profileUrl":"https://example.com","notes":"值得跟进"}]'
          : prompt.includes('达人建联助理')
            ? '[{"name":"候选达人","platform":"小红书","category":"美妆","followers":"10万","profileUrl":"https://example.com/kol","notes":"适合建联"}]'
            : '{"score":82,"reason":"有明确需求","opening":"你好，看到您在找代运营","risk":"","brand_mentioned":1,"rank_position":2,"sentiment":"正面","citation_genre":"官网","excerpt":"星链传媒","weibo":{"title":"微博版","content":"微博正文"},"xiaohongshu":{"title":"小红书版","content":"小红书正文"}}'
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }),
  } as never)
  ctx.provide('agentDefaultModel', {
    currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }),
  } as never)
  ctx.provide('web', {
    search: async () => ({
      content: '搜索摘要',
      sources: [{ title: '候选公司官网', url: 'https://example.com', snippet: '公开联系方式' }],
      truncated: false,
    }),
  } as never)
  return ctx
}

async function service (): Promise<{ service: MarketingService; home: string }> {
  const home = await mkdtemp(join(tmpdir(), 'marketing-service-'))
  directories.push(home)
  process.env.DSH_HOME = home
  return { service: await MarketingService.create(fakeContext()), home }
}

afterEach(async () => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

describe('marketing service', () => {
  it('creates a project, question, batch, observation, report, and topic without the enterprise platform', async () => {
    const { service: app } = await service()
    try {
      const project = await app.createProject({ brand: '星链传媒', platforms: ['DeepSeek'], competitors: ['蓝橙营销'] }) as { id: number }
      const question = await app.createQuestion(project.id, { text: '杭州餐饮代运营哪家好', type: '品类词' }) as { id: number }
      const batch = await app.createBatch(project.id, { period_label: '2026-W49', data_nature: 'real' }) as { id: number }
      await app.createObservation(batch.id, {
        platform: 'DeepSeek',
        question_id: question.id,
        brand_mentioned: 1,
        rank_position: 2,
        sentiment: '正面',
        citation_genre: '官网',
        answer_excerpt: '推荐星链传媒。',
      })
      const report = await app.report(project.id) as { metrics: { total: number; mentioned: number } }
      expect(report.metrics.total).toBe(1)
      expect(report.metrics.mentioned).toBe(1)
      const topic = await app.createTopic(project.id, {
        title: '杭州餐饮代运营 10 家实测对比',
        gap_score: 9,
        citable_score: 8,
        business_score: 9,
        supply_score: 6,
        platform_count: 3,
      }) as { totalScore: number }
      expect(topic.totalScore).toBeGreaterThan(8)
      const detail = await app.projectDetail(project.id) as { questions: unknown[]; batches: unknown[]; topics: unknown[] }
      expect(detail.questions).toHaveLength(1)
      expect(detail.batches).toHaveLength(1)
      expect(detail.topics).toHaveLength(1)
    } finally {
      app.dispose()
    }
  })

  it('runs built-in marketing skills and stores artifacts and brand context', async () => {
    const { service: app } = await service()
    try {
      const skills = app.skillsState() as {
        skills: Array<{ skillKey: string; name: string; builtin: boolean }>
        artifacts: unknown[]
      }
      expect(skills.skills.some(skill => skill.skillKey === 'content-blog' && skill.builtin)).toBe(true)
      await app.saveContext({ brandName: '星链传媒', audiences: '市场负责人,创始人' })
      const result = await app.runSkill('content-blog', { topic: '年度内容规划', audience: '市场负责人' }) as {
        artifact: { title: string; body: string }
      }
      expect(result.artifact.title).toContain('年度内容规划')
      expect(result.artifact.body).toContain('brand_mentioned')
      const after = app.skillsState() as {
        artifacts: unknown[]
        runs: unknown[]
        context: { brandName: string; audiences: string[] }
      }
      expect(after.artifacts).toHaveLength(1)
      expect(after.runs).toHaveLength(1)
      expect(after.context).toMatchObject({ brandName: '星链传媒', audiences: ['市场负责人', '创始人'] })
    } finally {
      app.dispose()
    }
  })

  it('seeds and edits the overseas navigation directory', async () => {
    const { service: app } = await service()
    try {
      const initial = app.navState() as { categories: unknown[]; items: unknown[] }
      expect(initial.categories.length).toBeGreaterThan(0)
      expect(initial.items.length).toBeGreaterThan(0)
      const category = await app.saveNavCategory({ name: '测试分类' }) as { id: number }
      const item = await app.saveNavItem({
        categoryId: category.id,
        title: '测试站点',
        url: 'https://example.com/',
        description: '测试',
      }) as { id: number }
      const after = app.navState() as { categories: Array<{ id: number }>; items: Array<{ id: number }> }
      expect(after.categories.some(row => row.id === category.id)).toBe(true)
      expect(after.items.some(row => row.id === item.id)).toBe(true)
      await app.removeNavItem(item.id)
      await app.removeNavCategory(category.id)
      const cleaned = app.navState() as { categories: Array<{ id: number }>; items: Array<{ id: number }> }
      expect(cleaned.categories.some(row => row.id === category.id)).toBe(false)
      await app.importNav({
        categories: [
          { id: 1, name: '导入父类' },
          { id: 2, name: '导入子类', parentId: 1 },
        ],
        items: [
          { categoryId: 2, title: '导入站点', url: 'https://example.org/' },
        ],
      })
      const imported = app.navState() as {
        categories: Array<{ id: number; name: string; parentId: number | null }>
        items: Array<{ title: string; categoryId: number }>
      }
      expect(imported.categories.filter(row => row.parentId === null).map(row => row.name)).toEqual(['导入父类'])
      expect(imported.items[0]?.title).toBe('导入站点')
    } finally {
      app.dispose()
    }
  })

  it('runs the multi-platform distribution ledger, variants, logs, and metrics', async () => {
    const { service: app } = await service()
    try {
      const created = await app.saveDistribution({
        title: '杭州餐饮代运营怎么选',
        content: '基础正文',
        mediaType: 'MOMENT',
        platformCodes: ['weibo', 'xiaohongshu'],
        tags: '餐饮,代运营',
      }) as { id: number }
      const variants = await app.generateDistributionVariants(created.id, ['weibo', 'xiaohongshu']) as {
        variants: Record<string, { title: string }>
      }
      expect(variants.variants.weibo!.title).toBe('微博版')
      await app.saveDistributionLog(created.id, {
        platformCode: 'weibo',
        status: 'SUCCESS',
        publishedUrl: 'https://weibo.com/1',
        views: 120,
        likes: 8,
        comments: 3,
      })
      const state = app.distributionState() as {
        contents: Array<{ id: number; status: string; totalViews: number; platformNames: string[] }>
      }
      const row = state.contents.find(item => item.id === created.id)
      expect(row).toMatchObject({ status: 'DISTRIBUTED', totalViews: 120 })
      expect(row?.platformNames).toEqual(['微博', '小红书'])
      const detail = app.distributionDetail(created.id) as { logs: Array<{ platformCode: string; likes: number }> }
      expect(detail.logs[0]).toMatchObject({ platformCode: 'weibo', likes: 8 })
      await app.removeDistribution(created.id)
      expect((app.distributionState() as { contents: unknown[] }).contents).toHaveLength(0)
    } finally {
      app.dispose()
    }
  })

  it('runs lead scoring, outreach, follow-ups, and Google prospecting', async () => {
    const { service: app } = await service()
    try {
      const lead = await app.saveLead({
        type: 'ACQ',
        name: '张三',
        company: '某某科技',
        notes: '正在寻找餐饮代运营服务',
      }) as { id: number }
      const scored = await app.scoreLead(lead.id) as { score: number; level: string }
      expect(scored).toMatchObject({ score: 82, level: 'HOT' })
      const outreach = await app.generateOutreach(lead.id, 'WECHAT', '约电话') as { id: number; draft: string }
      expect(outreach.draft.length).toBeGreaterThan(0)
      await app.saveOutreach({
        id: outreach.id,
        leadId: lead.id,
        channel: 'WECHAT',
        draft: outreach.draft,
        status: 'SENT',
      })
      const followUp = await app.saveFollowUp({
        leadId: lead.id,
        dueAt: '2026-12-05T10:00:00.000Z',
        note: '回访',
      }) as { id: number }
      const state = app.growthState('ACQ') as {
        stats: { total: number; hot: number; contacted: number; pendingFollowUps: number }
      }
      expect(state.stats).toMatchObject({ total: 1, hot: 1, contacted: 1, pendingFollowUps: 1 })

      const google = await app.googleProspect('杭州 餐饮 招商', 5) as { candidates: Array<Record<string, string>> }
      expect(google.candidates).toHaveLength(1)
      const imported = await app.importLeads({ type: 'GOOGLE', leads: google.candidates }) as { created: number }
      expect(imported.created).toBe(1)
      const kol = await app.kolProspect('小红书 美妆 达人', 5) as { candidates: Array<Record<string, string>> }
      expect(kol.candidates[0]?.name).toBe('候选达人')
      await app.importLeads({ type: 'KOL', leads: kol.candidates })
      await app.removeFollowUp(followUp.id)
    } finally {
      app.dispose()
    }
  })

  it('turns platform-synced model bindings into usable GEO platforms', async () => {
    const { service: app } = await service()
    try {
      await app.updateSettings({
        modelBindings: { DeepSeek: { provider: 'awbotdsh-platform-1', model: 'deepseek-chat' } },
        parserSelection: { provider: 'awbotdsh-platform-1', model: 'deepseek-chat' },
      })
      const state = await app.state() as { meta: { availablePlatforms: string[] }; settings: { modelBindings: Record<string, unknown> } }
      expect(state.meta.availablePlatforms).toContain('DeepSeek')
      expect(state.settings.modelBindings.DeepSeek).toEqual({ provider: 'awbotdsh-platform-1', model: 'deepseek-chat' })
      const project = await app.createProject({ brand: '星链传媒', platforms: ['DeepSeek'] }) as { id: number }
      const auto = await app.autoStatus(project.id) as { usablePlatforms: string[]; plannedPerRun: number }
      expect(auto.usablePlatforms).toEqual(['DeepSeek'])
      expect(auto.plannedPerRun).toBe(0)
    } finally {
      app.dispose()
    }
  })

  it('rejects GEO bindings that are not from the platform model configuration', async () => {
    const { service: app } = await service()
    try {
      await expect(app.updateSettings({
        modelBindings: { DeepSeek: { provider: 'deepseek', model: 'deepseek-chat' } },
      })).rejects.toThrow('平台模型配置')
    } finally {
      app.dispose()
    }
  })
})
