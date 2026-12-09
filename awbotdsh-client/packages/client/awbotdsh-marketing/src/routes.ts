/* oxlint-disable typescript/no-confusing-void-expression -- 路由处理器以 return 提前结束；send 写响应并返回 void */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { createPanelHost, readJsonBody } from '@aipdd/dsh-awbotdsh-host-kit'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import type { MarketingService } from './service.ts'

const MAX_BODY = 2 * 1024 * 1024
type Handler = WebRoute['handler']

const host = createPanelHost({
  packageRoot: new URL('../', import.meta.url),
  staticFiles: ['panel.css', 'locales.js', 'app.js', 'icon.svg'],
  csp: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'self'",
})
const STATIC_FILES = host.staticFiles
const send = (res: ServerResponse, status: number, body: unknown): void => host.sendJson(res, status, body)

async function readBody (req: IncomingMessage): Promise<Record<string, unknown>> {
  return readJsonBody(req, MAX_BODY)
}

function num (value: string | null): number {
  const parsed = Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

export function registerRoutes (ctx: Context, service: MarketingService): void {
  const panel: Handler = async (req, res, peer) => {
    if (!host.isOwner(peer)) {
      send(res, 403, { error: '仅宿主所有者可访问「营销工具」' })
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(res, 405, { error: '不支持的方法' })
      return
    }
    await host.sendPanel(res, req.method === 'HEAD')
  }

  const statics: WebRoute[] = STATIC_FILES.map(name => ({
    kind: 'exact',
    path: `/marketing/${name}`,
    auth: 'required',
    handler: async (req, res, peer) => {
      if (!host.isOwner(peer)) {
        send(res, 403, { error: '仅宿主所有者可访问「营销工具」' })
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        send(res, 405, { error: '不支持的方法' })
        return
      }
      if (!await host.sendStatic(res, name, req.method === 'HEAD')) {
        send(res, 404, { error: '资源不存在' })
      }
    },
  }))

  const api: WebRoute = {
    kind: 'prefix',
    path: '/api/marketing',
    auth: 'required',
    handler: async (req, res, peer) => {
      const reply = (status: number, body: unknown): void => { send(res, status, body) }
      try {
        if (!host.isOwner(peer)) {
          reply(403, { error: '仅宿主所有者可访问「营销工具」' })
          return
        }
        const url = new URL(req.url ?? '/', 'http://local')
        const action = url.pathname.slice('/api/marketing'.length).replace(/^\/+/, '')
        if (req.method === 'GET') {
          if (action === '' || action === 'state') return reply(200, await service.state())
          if (action === 'models') return reply(200, await service.models())
          if (action === 'project') return reply(200, await service.projectDetail(num(url.searchParams.get('id'))))
          if (action === 'report') {
            return reply(200, service.report(
              num(url.searchParams.get('projectId')),
              num(url.searchParams.get('batchId')),
            ))
          }
          if (action === 'observations') return reply(200, service.observations(num(url.searchParams.get('batchId'))))
          if (action === 'auto') return reply(200, service.autoStatus(num(url.searchParams.get('projectId'))))
          if (action === 'skills') return reply(200, service.skillsState())
          if (action === 'nav') return reply(200, service.navState())
          if (action === 'distribution') return reply(200, service.distributionState())
          if (action === 'distribution/detail') return reply(200, service.distributionDetail(num(url.searchParams.get('id'))))
          if (action === 'wechat') return reply(200, await service.wechatState())
          if (action === 'growth') {
            const type = url.searchParams.get('type')
            return reply(200, service.growthState(type === 'GOOGLE' ? type : 'KOL'))
          }
          if (action === 'connections/meta') return reply(200, await service.connectionsMeta())
          if (action === 'connections') {
            const query: Record<string, string | string[]> = {}
            for (const [key, value] of url.searchParams.entries()) {
              const existing = query[key]
              if (Array.isArray(existing)) existing.push(value)
              else if (typeof existing === 'string') query[key] = [existing, value]
              else query[key] = value
            }
            return reply(200, await service.connectionsResources(query))
          }
          if (action === 'connections/contact') {
            return reply(200, await service.connectionsContact(
              url.searchParams.get('sourceType') ?? '',
              url.searchParams.get('resourceId') ?? '',
            ))
          }
          return reply(404, { error: '接口不存在' })
        }
        if (req.method !== 'POST') {
          reply(405, { error: '不支持的方法' })
          return
        }
        const body = await readBody(req)
        if (action === 'settings') return reply(200, await service.updateSettings(body))
        if (action === 'serp/key') return reply(200, await service.updateSerpKey(body))
        if (action === 'connections/add') {
          return reply(200, await service.addConnectionCreator(body))
        }
        if (action === 'models/sync') return reply(200, await service.syncPlatformModels())
        if (action === 'project/create') return reply(200, await service.createProject(body))
        if (action === 'project/update') return reply(200, await service.updateProject(Number(body.id || 0), body))
        if (action === 'project/delete') return reply(200, await service.removeProject(Number(body.id || 0)))
        if (action === 'project/auto') {
          return reply(200, await service.setAutoCollect(Number(body.id || 0), body.enabled === true))
        }
        if (action === 'project/collect') return reply(200, await service.collectNow(Number(body.id || 0)))
        if (action === 'collect/cancel') return reply(200, await service.cancelCollect(Number(body.runId || 0)))
        if (action === 'question/create') {
          return reply(200, await service.createQuestion(Number(body.projectId || 0), body))
        }
        if (action === 'question/update') return reply(200, await service.updateQuestion(Number(body.id || 0), body))
        if (action === 'question/delete') return reply(200, await service.removeQuestion(Number(body.id || 0)))
        if (action === 'batch/create') return reply(200, await service.createBatch(Number(body.projectId || 0), body))
        if (action === 'batch/update') return reply(200, await service.updateBatch(Number(body.id || 0), body))
        if (action === 'batch/delete') return reply(200, await service.removeBatch(Number(body.id || 0)))
        if (action === 'observation/create') return reply(200, await service.createObservation(Number(body.batchId || 0), body))
        if (action === 'observation/update') return reply(200, await service.updateObservation(Number(body.id || 0), body))
        if (action === 'observation/delete') return reply(200, await service.removeObservation(Number(body.id || 0)))
        if (action === 'topic/create') return reply(200, await service.createTopic(Number(body.projectId || 0), body))
        if (action === 'topic/update') return reply(200, await service.updateTopic(Number(body.id || 0), body))
        if (action === 'topic/delete') return reply(200, await service.removeTopic(Number(body.id || 0)))
        if (action === 'skill/run') {
          const inputs = body.inputs && typeof body.inputs === 'object' && !Array.isArray(body.inputs)
            ? body.inputs as Record<string, unknown>
            : {}
          return reply(200, await service.runSkill(
            typeof body.skillKey === 'string' ? body.skillKey : '',
            inputs,
            typeof body.model === 'string' ? body.model : undefined,
          ))
        }
        if (action === 'skill/save') return reply(200, await service.saveSkill(body))
        if (action === 'skill/delete') return reply(200, await service.removeSkill(Number(body.id || 0)))
        if (action === 'skill/context') return reply(200, await service.saveContext(body))
        if (action === 'artifact/delete') return reply(200, await service.removeArtifact(Number(body.id || 0)))
        if (action === 'nav/category') return reply(200, await service.saveNavCategory(body))
        if (action === 'nav/category/delete') return reply(200, await service.removeNavCategory(Number(body.id || 0)))
        if (action === 'nav/item') return reply(200, await service.saveNavItem(body))
        if (action === 'nav/item/delete') return reply(200, await service.removeNavItem(Number(body.id || 0)))
        if (action === 'nav/import') return reply(200, await service.importNav(body))
        if (action === 'distribution/save') return reply(200, await service.saveDistribution(body))
        if (action === 'distribution/delete') return reply(200, await service.removeDistribution(Number(body.id || 0)))
        if (action === 'distribution/mark') return reply(200, await service.markDistribution(Number(body.id || 0)))
        if (action === 'distribution/log') {
          return reply(200, await service.saveDistributionLog(Number(body.contentId || 0), body))
        }
        if (action === 'distribution/log/delete') {
          return reply(200, await service.removeDistributionLog(Number(body.id || 0)))
        }
        if (action === 'wechat/config') return reply(200, await service.saveWechatConfig(body))
        if (action === 'wechat/test') return reply(200, await service.testWechat())
        if (action === 'wechat/create') return reply(200, await service.createWechatArticle(body))
        if (action === 'wechat/article') return reply(200, await service.saveWechatArticle(body))
        if (action === 'wechat/article/delete') {
          return reply(200, await service.removeWechatArticle(Number(body.id || 0)))
        }
        if (action === 'wechat/send') {
          return reply(200, await service.sendWechatArticle(Number(body.id || 0), body.publish === true))
        }
        if (action === 'distribution/refresh') {
          return reply(200, await service.refreshDistributionPerformance(
            Number(body.contentId || 0),
            typeof body.platformCode === 'string' ? body.platformCode : '',
          ))
        }
        if (action === 'distribution/variants') {
          const codes = Array.isArray(body.platformCodes)
            ? body.platformCodes.flatMap(item => typeof item === 'string' ? [item] : [])
            : []
          return reply(200, await service.generateDistributionVariants(
            Number(body.id || 0),
            codes,
            typeof body.model === 'string' ? body.model : undefined,
          ))
        }
        if (action === 'lead/save') return reply(200, await service.saveLead(body))
        if (action === 'lead/delete') return reply(200, await service.removeLead(Number(body.id || 0)))
        if (action === 'lead/score') return reply(200, await service.scoreLead(
          Number(body.id || 0),
          typeof body.model === 'string' ? body.model : undefined,
        ))
        if (action === 'lead/import') return reply(200, await service.importLeads(body))
        if (action === 'outreach/generate') {
          return reply(200, await service.generateOutreach(
            Number(body.leadId || 0),
            typeof body.channel === 'string' ? body.channel : '',
            typeof body.goal === 'string' ? body.goal : '',
            typeof body.model === 'string' ? body.model : undefined,
          ))
        }
        if (action === 'outreach/save') return reply(200, await service.saveOutreach(body))
        if (action === 'outreach/delete') return reply(200, await service.removeOutreach(Number(body.id || 0)))
        if (action === 'followup/save') return reply(200, await service.saveFollowUp(body))
        if (action === 'followup/delete') return reply(200, await service.removeFollowUp(Number(body.id || 0)))
        if (action === 'google/prospect') {
          return reply(200, await service.googleProspect(
            typeof body.query === 'string' ? body.query : '',
            Number(body.maxResults || 10),
            typeof body.model === 'string' ? body.model : undefined,
          ))
        }
        return reply(404, { error: '接口不存在' })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (res.headersSent) {
          res.destroy()
          return
        }
        reply(400, { error: message })
      }
    },
  }

  const routes: WebRoute[] = [
    { kind: 'exact', path: '/marketing', auth: 'required', handler: panel },
    { kind: 'exact', path: '/marketing/settings', auth: 'required', handler: panel },
    ...statics,
    api,
  ]
  for (const route of routes) ctx.effect(() => ctx.webServer.register(route))
}
