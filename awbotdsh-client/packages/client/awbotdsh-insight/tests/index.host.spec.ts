import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { apply, inject, name } from '../src/index.ts'

let home = ''
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'insight-index-'))
  process.env.DSH_HOME = home
})
afterEach(async () => {
  delete process.env.DSH_HOME
  await rm(home, { recursive: true, force: true })
})

function makeCtx(): { ctx: Context, tools: string[], skills: string[], routes: string[] } {
  const ctx = new Context()
  const tools: string[] = []
  const skills: string[] = []
  const routes: string[] = []
  ctx.provide('web', { fetch: async () => ({ statusCode: 200, truncated: false, body: { kind: 'text', content: '' } }), search: async () => ({ sources: [], truncated: false }) } as never)
  ctx.provide('llm', { listProviders: () => [], listModels: async () => [], prepareCall: async () => { throw new Error('no model') } } as never)
  ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'p', model: 'm' }) } as never)
  ctx.provide('credentials', {
    resolve: async () => undefined,
    set: async () => undefined,
    unset: async () => undefined,
    describe: async () => ({ configured: false }),
  } as never)
  ctx.provide('tools', { register: (definition: { name: string }) => { tools.push(definition.name); return () => {} } } as never)
  ctx.provide('skills', { register: (skill: { name: string }) => { skills.push(skill.name); return () => {} } } as never)
  ctx.provide('webServer', { register: (route: { path: string }) => { routes.push(route.path); return () => {} } } as never)
  return { ctx, tools, skills, routes }
}

describe('plugin entry', () => {
  it('declares its name and injections', () => {
    expect(name).toBe('awbotdsh-insight')
    expect(inject).toEqual(expect.arrayContaining(['webServer', 'credentials', 'tools', 'skills']))
  })

  it('registers insight tools, bigdata tools, marketing tools, routes and the skill', async () => {
    const { ctx, tools, skills, routes } = makeCtx()
    await apply(ctx)
    expect(tools).toEqual(expect.arrayContaining(['insight_overview', 'bigdata_datasets', 'insight_bi_ask']))
    expect(skills).toContain('awbotdsh-insight')
    expect(routes).toEqual(expect.arrayContaining(['/insight', '/api/insight', '/api/insight/bigdata', '/insight/mcp']))
    expect(routes).not.toContain('/bigdata/status')
    expect(routes).not.toContain('/bigdata/query')
    await ctx.fiber.dispose()
  })

  it('keeps local insight tools registered when bigdata cannot start', async () => {
    // 让 $DSH_HOME/awbotdsh-insight/bigdata 成为文件，状态库目录无法创建；热点/趋势链路不受影响
    await mkdir(join(home, 'awbotdsh-insight'), { recursive: true })
    await writeFile(join(home, 'awbotdsh-insight', 'bigdata'), 'blocked')
    const { ctx, tools } = makeCtx()
    const warnings: string[] = []
    const originalWarn = ctx.logger.warn.bind(ctx.logger)
    ctx.logger.warn = (message: unknown) => {
      warnings.push(String(message))
      originalWarn(message as never)
      return undefined as never
    }
    await apply(ctx)
    expect(tools).toEqual(expect.arrayContaining(['insight_overview']))
    expect(tools.some(tool => tool.startsWith('bigdata_'))).toBe(false)
    expect(warnings.join(' ')).toContain('大数据模块未启用')
    await ctx.fiber.dispose()
  })
})