/* oxlint-disable typescript/no-confusing-void-expression -- 路由处理器以 return 提前结束；send 写响应并返回 void */
import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import type { MarketingService } from './service.ts'

const MAX_BODY = 2 * 1024 * 1024
type Handler = WebRoute['handler']
type Peer = Parameters<Handler>[2]

function send (res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}

function sendFile (res: ServerResponse, status: number, type: string, body: string | Buffer): void {
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(body)
}

async function readBody (req: IncomingMessage): Promise<Record<string, unknown>> {
  req.setEncoding('utf8')
  let raw = ''
  let bytes = 0
  for await (const chunk of req) {
    const piece: string = typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString('utf8')
    bytes += Buffer.byteLength(piece)
    if (bytes > MAX_BODY) throw new Error('请求内容超过 2MB')
    raw += piece
  }
  try {
    const parsed: unknown = JSON.parse(raw || '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, unknown>
  } catch {
    throw new Error('请求 JSON 无效')
  }
}

function ownerOnly (peer: Peer): boolean {
  return peer?.principal.kind === 'owner'
}

async function panelHtml (): Promise<string> {
  return readFile(new URL('../panel/panel.html', import.meta.url), 'utf8')
}

async function staticFile (name: string): Promise<{ body: Buffer; type: string } | null> {
  if (!['panel.css', 'locales.js', 'app.js', 'icon.svg'].includes(name)) return null
  const target = name === 'icon.svg'
    ? new URL('../icon.svg', import.meta.url)
    : new URL(`../panel/${name}`, import.meta.url)
  const body = await readFile(target)
  const type = name.endsWith('.js')
    ? 'text/javascript; charset=utf-8'
    : name.endsWith('.css')
      ? 'text/css; charset=utf-8'
      : 'image/svg+xml'
  return { body, type }
}

function num (value: string | null): number {
  const parsed = Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

export function registerRoutes (ctx: Context, service: MarketingService): void {
  const panel: Handler = async (req, res, peer) => {
    if (!ownerOnly(peer)) {
      send(res, 403, { error: '仅宿主所有者可访问「营销工具」' })
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(res, 405, { error: '不支持的方法' })
      return
    }
    const html = await panelHtml()
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'same-origin',
      'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'self'",
    })
    res.end(req.method === 'HEAD' ? '' : html)
  }

  const statics: WebRoute[] = ['panel.css', 'locales.js', 'app.js', 'icon.svg'].map(name => ({
    kind: 'exact',
    path: `/marketing/${name}`,
    auth: 'required',
    handler: async (req, res, peer) => {
      if (!ownerOnly(peer)) {
        send(res, 403, { error: '仅宿主所有者可访问「营销工具」' })
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        send(res, 405, { error: '不支持的方法' })
        return
      }
      const file = await staticFile(name)
      if (!file) {
        send(res, 404, { error: '资源不存在' })
        return
      }
      sendFile(res, 200, file.type, file.body)
    },
  }))

  const api: WebRoute = {
    kind: 'prefix',
    path: '/api/marketing',
    auth: 'required',
    handler: async (req, res, peer) => {
      const reply = (status: number, body: unknown): void => { send(res, status, body) }
      try {
        if (!ownerOnly(peer)) {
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
          if (action === 'growth') {
            const type = url.searchParams.get('type')
            return reply(200, service.growthState(type === 'KOL' || type === 'GOOGLE' ? type : 'ACQ'))
          }
          return reply(404, { error: '接口不存在' })
        }
        if (req.method !== 'POST') {
          reply(405, { error: '不支持的方法' })
          return
        }
        const body = await readBody(req)
        if (action === 'settings') return reply(200, await service.updateSettings(body))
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
          return reply(200, await service.runSkill(typeof body.skillKey === 'string' ? body.skillKey : '', inputs))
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
        if (action === 'distribution/variants') {
          const codes = Array.isArray(body.platformCodes)
            ? body.platformCodes.flatMap(item => typeof item === 'string' ? [item] : [])
            : []
          return reply(200, await service.generateDistributionVariants(Number(body.id || 0), codes))
        }
        if (action === 'lead/save') return reply(200, await service.saveLead(body))
        if (action === 'lead/delete') return reply(200, await service.removeLead(Number(body.id || 0)))
        if (action === 'lead/score') return reply(200, await service.scoreLead(Number(body.id || 0)))
        if (action === 'lead/import') return reply(200, await service.importLeads(body))
        if (action === 'outreach/generate') {
          return reply(200, await service.generateOutreach(
            Number(body.leadId || 0),
            typeof body.channel === 'string' ? body.channel : '',
            typeof body.goal === 'string' ? body.goal : '',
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
          ))
        }
        if (action === 'kol/prospect') {
          return reply(200, await service.kolProspect(
            typeof body.query === 'string' ? body.query : '',
            Number(body.maxResults || 10),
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
