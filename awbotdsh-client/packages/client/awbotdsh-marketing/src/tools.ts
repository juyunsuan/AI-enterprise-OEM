import { defineTool } from '@deepseek-ai/dsh-tools'
import type { MarketingService } from './service.ts'
import type { GrowthLeadType } from './types.ts'

const output = {
  schema: { type: 'string' as const },
  render: (_args: unknown, value: string) => [{ type: 'text' as const, text: value }],
}

function json (value: unknown): string {
  return JSON.stringify(value).replace(/[<>&]/g, character => ({ '<': '\\u003c', '>': '\\u003e', '&': '\\u0026' })[character] ?? character)
}

function objectOf (args: unknown): Record<string, unknown> {
  return args && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {}
}

function text (args: Record<string, unknown>, key: string): string {
  const value = args[key]
  return typeof value === 'string' ? value.trim() : ''
}

function num (args: Record<string, unknown>, key: string): number {
  const value = Number(args[key])
  return Number.isFinite(value) ? value : 0
}

function list (args: Record<string, unknown>, key: string): string[] {
  if (Array.isArray(args[key])) return args[key].flatMap(item => typeof item === 'string' ? [item] : [])
  return text(args, key).split(/[,，]/).map(item => item.trim()).filter(Boolean)
}

function growthType (value: string): GrowthLeadType {
  return value === 'KOL' || value === 'GOOGLE' ? value : 'ACQ'
}

/** Agent 工具：所有操作都落在插件本地数据；发布与发送保持半自动。 */
export function marketingTools (service: MarketingService): ReturnType<typeof defineTool>[] {
  return [
    defineTool({
      name: 'marketing_geo',
      description: 'GEO 可见度：查看项目/问题/报告，创建项目，立即采集或开关每周自动采集。采集与解析使用平台「模型设置」同步到本机的模型渠道。',
      parameters: {
        action: { type: 'string', enum: ['meta', 'projects', 'create_project', 'questions', 'report', 'collect_now', 'set_auto'], description: '操作，默认 meta' },
        projectId: { type: 'number', description: 'GEO 项目 id' },
        batchId: { type: 'number', description: '报告批次 id，0 表示最新有观测批次' },
        brand: { type: 'string', description: '创建项目时的品牌名称' },
        industry: { type: 'string', description: '行业' },
        competitors: { type: 'string', description: '竞品，逗号分隔' },
        platforms: { type: 'string', description: '监控平台，逗号分隔' },
        enabled: { type: 'boolean', description: 'set_auto 是否开启' },
      },
      output,
      async execute (raw: unknown) {
        const args = objectOf(raw)
        const action = text(args, 'action') || 'meta'
        if (action === 'meta') {
          const state = await service.state() as Record<string, unknown>
          return json({ meta: state.meta, projects: state.projects })
        }
        if (action === 'projects') {
          const state = await service.state() as Record<string, unknown>
          return json({ projects: state.projects })
        }
        if (action === 'create_project') {
          return json(await service.createProject({
            brand: text(args, 'brand'),
            industry: text(args, 'industry'),
            competitors: list(args, 'competitors'),
            platforms: list(args, 'platforms'),
          }))
        }
        const projectId = num(args, 'projectId')
        if (action === 'questions') return json(await service.projectDetail(projectId))
        if (action === 'report') return json(service.report(projectId, num(args, 'batchId')))
        if (action === 'collect_now') return json(await service.collectNow(projectId))
        if (action === 'set_auto') return json(await service.setAutoCollect(projectId, args.enabled === true))
        throw new Error('未知 GEO 操作')
      },
    }),
    defineTool({
      name: 'marketing_skill',
      description: '营销技能库：列出或运行内置/自定义技能。inputsJson 是 JSON 对象字符串；运行结果自动进入内容资产。',
      parameters: {
        action: { type: 'string', enum: ['list', 'run'], description: '操作，默认 list' },
        skillKey: { type: 'string', description: '技能 key' },
        inputsJson: { type: 'string', description: '运行技能的输入 JSON 对象字符串' },
      },
      output,
      async execute (raw: unknown) {
        const args = objectOf(raw)
        if ((text(args, 'action') || 'list') === 'list') {
          const state = service.skillsState() as { skills?: Array<Record<string, unknown>> }
          return json({ skills: state.skills || [] })
        }
        const skillKey = text(args, 'skillKey')
        if (!skillKey) throw new Error('请提供 skillKey')
        let inputs: Record<string, unknown> = {}
        if (text(args, 'inputsJson')) {
          const parsed: unknown = JSON.parse(text(args, 'inputsJson'))
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('inputsJson 必须是 JSON 对象')
          inputs = parsed as Record<string, unknown>
        }
        return json(await service.runSkill(skillKey, inputs))
      },
    }),
    defineTool({
      name: 'marketing_distribute',
      description: '多平台内容分发：内容台账、生成各平台文案、回写发布结果。发布是半自动，需用户到平台确认。',
      parameters: {
        action: { type: 'string', enum: ['list', 'detail', 'create', 'generate', 'log'], description: '操作，默认 list' },
        id: { type: 'number', description: '内容 id' },
        title: { type: 'string', description: '标题' },
        content: { type: 'string', description: '正文' },
        mediaType: { type: 'string', enum: ['MOMENT', 'ARTICLE'], description: '内容形态' },
        platformCodes: { type: 'string', description: '平台编码，逗号分隔' },
        tags: { type: 'string', description: '标签' },
        platformCode: { type: 'string', description: 'log 操作的平台编码' },
        status: { type: 'string', enum: ['FILLED', 'SUCCESS', 'FAILED'], description: '发布结果' },
        publishedUrl: { type: 'string', description: '发布链接' },
        views: { type: 'number', description: '阅读/播放' },
        likes: { type: 'number', description: '点赞' },
        comments: { type: 'number', description: '评论' },
      },
      output,
      async execute (raw: unknown) {
        const args = objectOf(raw)
        const action = text(args, 'action') || 'list'
        if (action === 'list') return json(service.distributionState())
        const id = num(args, 'id')
        if (action === 'detail') return json(service.distributionDetail(id))
        if (action === 'create') {
          return json(await service.saveDistribution({
            title: text(args, 'title'),
            content: text(args, 'content'),
            mediaType: text(args, 'mediaType') || 'MOMENT',
            platformCodes: list(args, 'platformCodes'),
            tags: text(args, 'tags'),
          }))
        }
        if (action === 'generate') return json(await service.generateDistributionVariants(id, list(args, 'platformCodes')))
        if (action === 'log') {
          return json(await service.saveDistributionLog(id, {
            platformCode: text(args, 'platformCode'),
            status: text(args, 'status') || 'FILLED',
            publishedUrl: text(args, 'publishedUrl'),
            views: num(args, 'views'),
            likes: num(args, 'likes'),
            comments: num(args, 'comments'),
          }))
        }
        throw new Error('未知分发操作')
      },
    }),
    defineTool({
      name: 'marketing_leads',
      description: '线索工作台：AI 获客/达人建联/Google 潜客共用。支持保存、评分、触达话术、跟进、网页潜客与达人搜索、批量导入；发送由用户确认。',
      parameters: {
        action: {
          type: 'string',
          enum: ['list', 'save', 'delete', 'score', 'outreach', 'outreach_save', 'followup', 'followup_save', 'google_prospect', 'kol_prospect', 'import'],
          description: '操作，默认 list',
        },
        type: { type: 'string', enum: ['ACQ', 'KOL', 'GOOGLE'], description: '线索类型' },
        leadId: { type: 'number', description: '线索 id' },
        outreachId: { type: 'number', description: '触达记录 id' },
        followUpId: { type: 'number', description: '跟进记录 id' },
        name: { type: 'string', description: '名称' },
        company: { type: 'string', description: '公司/品牌' },
        title: { type: 'string', description: '职位' },
        platform: { type: 'string', description: '平台' },
        profileUrl: { type: 'string', description: '主页/来源链接' },
        contact: { type: 'string', description: '联系方式' },
        email: { type: 'string', description: '邮箱' },
        phone: { type: 'string', description: '电话' },
        category: { type: 'string', description: '类目' },
        followers: { type: 'number', description: '粉丝数' },
        tags: { type: 'string', description: '标签，逗号分隔' },
        notes: { type: 'string', description: '备注' },
        channel: { type: 'string', description: '触达渠道' },
        goal: { type: 'string', description: '触达目标' },
        text: { type: 'string', description: '触达正文' },
        status: { type: 'string', description: '状态' },
        dueAt: { type: 'string', description: '跟进时间 ISO' },
        note: { type: 'string', description: '跟进内容' },
        query: { type: 'string', description: 'Google 潜客搜索词' },
        maxResults: { type: 'number', description: '搜索结果数量 1-20' },
        leadsJson: { type: 'string', description: 'import 的线索数组 JSON 字符串' },
      },
      output,
      async execute (raw: unknown) {
        const args = objectOf(raw)
        const action = text(args, 'action') || 'list'
        const type = growthType(text(args, 'type'))
        if (action === 'list') return json(service.growthState(type))
        const leadId = num(args, 'leadId')
        if (action === 'delete') return json(await service.removeLead(leadId))
        if (action === 'score') return json(await service.scoreLead(leadId))
        if (action === 'outreach') return json(await service.generateOutreach(leadId, text(args, 'channel'), text(args, 'goal')))
        if (action === 'outreach_save') {
          return json(await service.saveOutreach({
            id: num(args, 'outreachId'),
            leadId,
            channel: text(args, 'channel'),
            draft: text(args, 'text'),
            finalText: text(args, 'text'),
            status: text(args, 'status') || 'DRAFT',
          }))
        }
        if (action === 'followup_save') {
          return json(await service.saveFollowUp({
            id: num(args, 'followUpId'),
            leadId,
            dueAt: text(args, 'dueAt'),
            note: text(args, 'note'),
            status: text(args, 'status') || 'PENDING',
          }))
        }
        if (action === 'followup') return json(await service.saveFollowUp({
          leadId,
          dueAt: text(args, 'dueAt') || new Date(Date.now() + 86_400_000).toISOString(),
          note: text(args, 'note'),
          status: 'PENDING',
        }))
        if (action === 'google_prospect') {
          return json(await service.googleProspect(text(args, 'query'), num(args, 'maxResults') || 10))
        }
        if (action === 'kol_prospect') {
          return json(await service.kolProspect(text(args, 'query'), num(args, 'maxResults') || 10))
        }
        if (action === 'import') {
          const parsed: unknown = JSON.parse(text(args, 'leadsJson') || '[]')
          if (!Array.isArray(parsed)) throw new Error('leadsJson 必须是数组')
          return json(await service.importLeads({ type, leads: parsed }))
        }
        return json(await service.saveLead({
          id: leadId,
          type,
          name: text(args, 'name'),
          company: text(args, 'company'),
          title: text(args, 'title'),
          platform: text(args, 'platform'),
          profileUrl: text(args, 'profileUrl'),
          contact: text(args, 'contact'),
          email: text(args, 'email'),
          phone: text(args, 'phone'),
          category: text(args, 'category'),
          followers: num(args, 'followers'),
          tags: list(args, 'tags'),
          notes: text(args, 'notes'),
          status: text(args, 'status') || 'NEW',
        }))
      },
    }),
    defineTool({
      name: 'marketing_nav',
      description: '出海导航目录：查看/新增/删除分类与站点，导入导出的 JSON 目录。只改本机插件数据，不访问任何平台。',
      parameters: {
        action: { type: 'string', enum: ['list', 'save_category', 'delete_category', 'save_item', 'delete_item', 'import'], description: '操作，默认 list' },
        id: { type: 'number', description: '分类或站点 id，0 表示新建' },
        name: { type: 'string', description: 'save_category 的分类名称' },
        parentId: { type: 'number', description: '父分类 id，0 或不传表示一级分类' },
        categoryId: { type: 'number', description: 'save_item 所属分类 id' },
        title: { type: 'string', description: '站点名称' },
        url: { type: 'string', description: '站点地址（http/https）' },
        description: { type: 'string', description: '站点说明' },
        logoUrl: { type: 'string', description: '站点图标地址' },
        sortOrder: { type: 'number', description: '排序，不传则自动追加' },
        visible: { type: 'boolean', description: '是否显示，默认 true' },
        dataJson: { type: 'string', description: 'import 的目录 JSON 字符串：{"categories":[],"items":[]}' },
      },
      output,
      async execute (raw: unknown) {
        const args = objectOf(raw)
        const action = text(args, 'action') || 'list'
        if (action === 'list') return json(service.navState())
        if (action === 'save_category') {
          const body: Record<string, unknown> = { name: text(args, 'name') }
          if (num(args, 'id')) body.id = num(args, 'id')
          body.parentId = num(args, 'parentId') || null
          if (args.sortOrder !== undefined) body.sortOrder = num(args, 'sortOrder')
          if (args.visible !== undefined) body.visible = args.visible === true
          return json(await service.saveNavCategory(body))
        }
        if (action === 'delete_category') return json(await service.removeNavCategory(num(args, 'id')))
        if (action === 'save_item') {
          const body: Record<string, unknown> = {
            categoryId: num(args, 'categoryId'),
            title: text(args, 'title'),
            url: text(args, 'url'),
          }
          if (num(args, 'id')) body.id = num(args, 'id')
          if (text(args, 'description')) body.description = text(args, 'description')
          if (text(args, 'logoUrl')) body.logoUrl = text(args, 'logoUrl')
          if (args.sortOrder !== undefined) body.sortOrder = num(args, 'sortOrder')
          if (args.visible !== undefined) body.visible = args.visible === true
          return json(await service.saveNavItem(body))
        }
        if (action === 'delete_item') return json(await service.removeNavItem(num(args, 'id')))
        if (action === 'import') {
          const parsed: unknown = JSON.parse(text(args, 'dataJson') || '{}')
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('dataJson 必须是 {"categories":[],"items":[]} 形式的 JSON 对象')
          return json(await service.importNav(parsed as Record<string, unknown>))
        }
        throw new Error('未知导航操作')
      },
    }),
  ]
}
