import { describe, expect, it, vi } from 'vitest'
import { MarketingService } from '../src/service.ts'
import { marketingTools } from '../src/tools.ts'

function stubService (): MarketingService {
  const service = Object.create(MarketingService.prototype) as MarketingService
  service.state = vi.fn(async () => ({ meta: { platforms: ['DeepSeek'] }, projects: [{ id: 1 }] }))
  service.skillsState = vi.fn(() => ({ skills: [{ skillKey: 'content-blog' }] }))
  service.growthState = vi.fn(() => ({ leads: [], stats: { total: 0 } }))
  service.navState = vi.fn(() => ({ categories: [{ id: 7, name: '基础设施' }], items: [{ id: 8, categoryId: 7, title: 'Cloudflare' }] }))
  return service
}

describe('marketing agent tools', () => {
  it('exposes the marketing tool set', () => {
    const names = marketingTools(stubService()).map(tool => tool.name)
    expect(names).toEqual([
      'marketing_geo',
      'marketing_skill',
      'marketing_distribute',
      'marketing_leads',
      'marketing_nav',
    ])
  })

  it('routes GEO meta and skill listing through the service', async () => {
    const tools = marketingTools(stubService())
    const geo = tools.find(tool => tool.name === 'marketing_geo')
    const skill = tools.find(tool => tool.name === 'marketing_skill')
    if (!geo || !skill) throw new Error('tools missing')
    const geoResult = await geo.execute({ action: 'meta' }, {} as never) as string
    expect(JSON.parse(geoResult)).toEqual({ meta: { platforms: ['DeepSeek'] }, projects: [{ id: 1 }] })
    const skillResult = await skill.execute({ action: 'list' }, {} as never) as string
    expect(JSON.parse(skillResult)).toEqual({ skills: [{ skillKey: 'content-blog' }] })
  })

  it('routes nav listing and treats a missing parentId as a top-level category', async () => {
    const service = stubService()
    const saved: Array<Record<string, unknown>> = []
    service.saveNavCategory = vi.fn(async (body: Record<string, unknown>) => {
      saved.push(body)
      return body
    })
    const tools = marketingTools(service)
    const nav = tools.find(tool => tool.name === 'marketing_nav')
    if (!nav) throw new Error('nav tool missing')
    const listResult = await nav.execute({ action: 'list' }, {} as never) as string
    expect(JSON.parse(listResult)).toEqual({ categories: [{ id: 7, name: '基础设施' }], items: [{ id: 8, categoryId: 7, title: 'Cloudflare' }] })
    await nav.execute({ action: 'save_category', name: '支付' }, {} as never)
    expect(saved).toEqual([{ name: '支付', parentId: null }])
  })
})
