import { describe, expect, it, vi } from 'vitest'
import { MarketingService } from '../src/service.ts'
import { marketingTools } from '../src/tools.ts'

function stubService (): MarketingService {
  const service = Object.create(MarketingService.prototype) as MarketingService
  service.state = vi.fn(async () => ({ meta: { platforms: ['DeepSeek'] }, projects: [{ id: 1 }] }))
  service.skillsState = vi.fn(() => ({ skills: [{ skillKey: 'content-blog' }] }))
  service.growthState = vi.fn(() => ({ leads: [], stats: { total: 0 } }))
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
})
