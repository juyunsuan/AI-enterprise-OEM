import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { extname } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { Context } from '@deepseek-ai/cordis'
import { createPanelHost, readJsonBody } from '@aipdd/dsh-awbotdsh-host-kit'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import type { DramaService } from './service.js'
import { verifyAssetToken } from './assets/link.js'

const MAX_BODY = 12 * 1024 * 1024

type DramaHandler = WebRoute['handler']

const host = createPanelHost({
  packageRoot: new URL('../', import.meta.url),
  staticFiles: ['panel.css', 'locales.js', 'core.js', 'canvas.js', 'config.js', 'app.js', 'events.js', 'icon.svg'],
  csp: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-src http: https:; connect-src 'self'; frame-ancestors 'self'",
})
const { staticFiles: STATIC_FILES, sendJson: send } = host

function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return readJsonBody(req, MAX_BODY)
}

function mediaType(file: string): string {
  const ext = extname(file).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.webp') return 'image/webp'
  if (ext === '.gif') return 'image/gif'
  if (ext === '.mp4') return 'video/mp4'
  if (ext === '.webm') return 'video/webm'
  if (ext === '.mp3') return 'audio/mpeg'
  if (ext === '.wav') return 'audio/wav'
  if (ext === '.opus' || ext === '.ogg') return 'audio/ogg'
  if (ext === '.srt' || ext === '.md' || ext === '.txt') return 'text/plain; charset=utf-8'
  if (ext === '.json') return 'application/json; charset=utf-8'
  return 'application/octet-stream'
}

function parseRange(raw: string, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(raw || '').trim())
  if (!match) return null
  const start = match[1] === '' ? Math.max(0, size - Number(match[2] || 0)) : Number(match[1])
  const end = match[1] === '' || match[2] === '' ? size - 1 : Math.min(size - 1, Number(match[2]))
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end) return null
  return { start, end }
}


async function serveStoredFile(req: IncomingMessage, res: import('node:http').ServerResponse, file: string, cacheControl: string): Promise<void> {
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const info = await handle.stat()
    const type = mediaType(file)
    const range = req.headers.range ? parseRange(String(req.headers.range), info.size) : null
    if (req.headers.range && !range) {
      res.writeHead(416, { 'content-range': `bytes */${info.size}` })
      res.end()
      return
    }
    if (range) {
      res.writeHead(206, {
        'content-type': type,
        'content-length': range.end - range.start + 1,
        'content-range': `bytes ${range.start}-${range.end}/${info.size}`,
        'accept-ranges': 'bytes',
        'cache-control': cacheControl,
        'x-content-type-options': 'nosniff',
      })
      if (req.method === 'HEAD') res.end()
      else await pipeline(handle.createReadStream({ start: range.start, end: range.end }), res)
      return
    }
    res.writeHead(200, {
      'content-type': type,
      'content-length': info.size,
      'accept-ranges': 'bytes',
      'cache-control': cacheControl,
      'x-content-type-options': 'nosniff',
    })
    if (req.method === 'HEAD') res.end()
    else await pipeline(handle.createReadStream(), res)
  } finally {
    await handle.close().catch(() => undefined)
  }
}

export function registerRoutes(ctx: Context, service: DramaService): void {
  const panel: DramaHandler = async (req, res, peer) => {
    if (!host.isOwner(peer)) return send(res, 403, { error: '仅宿主所有者可访问「音视频」' })
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: '不支持的方法' })
    await host.sendPanel(res, req.method === 'HEAD')
  }

  const staticRoutes: WebRoute[] = STATIC_FILES.map(name => ({
    kind: 'exact',
    path: `/drama/${name}`,
    auth: 'required',
    handler: async (req, res, peer) => {
      if (!host.isOwner(peer)) return send(res, 403, { error: '仅宿主所有者可访问「音视频」' })
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: '不支持的方法' })
      if (!await host.sendStatic(res, name, req.method === 'HEAD')) return send(res, 404, { error: '资源不存在' })
    },
  }))

  const routes: WebRoute[] = [
    { kind: 'exact', path: '/drama', auth: 'required', handler: panel },
    { kind: 'exact', path: '/drama/settings', auth: 'required', handler: panel },
    ...staticRoutes,
    {
      kind: 'prefix',
      path: '/drama-media',
      auth: 'required',
      handler: async (req, res, peer) => {
        try {
          if (!host.isOwner(peer)) return send(res, 403, { error: '仅宿主所有者可访问「音视频」' })
          if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: '不支持的方法' })
          const url = new URL(String(req.url || '/'), 'http://local')
          const parts = url.pathname.slice('/drama-media/'.length).split('/').filter(Boolean).map(part => decodeURIComponent(part))
          const projectId = parts.shift() || ''
          const rel = parts.join('/')
          if (!projectId || !rel) return send(res, 404, { error: '媒体文件不存在' })
          const file = await service.mediaFilePath(projectId, rel)
          await serveStoredFile(req, res, file, 'private, max-age=60')
        } catch (error) {
          if (res.headersSent) {
            res.destroy()
            return
          }
          send(res, 404, { error: error instanceof Error ? error.message : '媒体文件不存在' })
        }
      },
    },
    {
      kind: 'prefix',
      path: '/drama-asset',
      auth: 'anonymous',
      handler: async (req, res) => {
        try {
          if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: '不支持的方法' })
          const url = new URL(String(req.url || '/'), 'http://local')
          const token = decodeURIComponent(url.pathname.slice('/drama-asset/'.length))
          const link = await verifyAssetToken(token)
          const file = await service.mediaFilePath(link.projectId, link.relative)
          await serveStoredFile(req, res, file, 'public, max-age=60')
        } catch (error) {
          if (res.headersSent) {
            res.destroy()
            return
          }
          send(res, 403, { error: error instanceof Error ? error.message : '资产外链无效' })
        }
      },
    },
    {
      kind: 'prefix',
      path: '/api/drama',
      auth: 'required',
      handler: async (req, res, peer) => {
        try {
          if (!host.isOwner(peer)) return send(res, 403, { error: '仅宿主所有者可访问「音视频」' })
          const url = new URL(String(req.url || '/'), 'http://local')
          const action = url.pathname.slice('/api/drama'.length).replace(/^\/+/, '')
          if (req.method === 'GET') {
            if (action === '' || action === 'state') return send(res, 200, await service.state())
            if (action === 'models') return send(res, 200, await service.modelCatalog())
            if (action === 'project') return send(res, 200, await service.projectDetail(url.searchParams.get('id') || ''))
            if (action === 'source') return send(res, 200, await service.sourceOf(url.searchParams.get('id') || ''))
            if (action === 'canvas') return send(res, 200, await service.canvasOf(url.searchParams.get('id') || ''))
            if (action === 'configs') return send(res, 200, await service.configsOf(url.searchParams.get('id') || ''))
            if (action === 'prompt-presets') return send(res, 200, await service.promptPresets(url.searchParams.get('id') || ''))
            if (action === 'assets') return send(res, 200, await service.assetsOf(url.searchParams.get('id') || ''))
            if (action === 'media-models') return send(res, 200, await service.mediaModels())
            if (action === 'tos') return send(res, 200, await service.tosStatus())
            if (action === 'asset-channel') return send(res, 200, await service.assetChannel())
            if (action === 'tools/catalog') return send(res, 200, service.toolboxCatalog())
            if (action === 'tools/models') return send(res, 200, await service.toolboxModels())
            if (action === 'tools/tasks') return send(res, 200, service.toolboxTasks(url.searchParams.get('projectId') || undefined))
            if (action === 'tools/task') return send(res, 200, service.toolboxTask(url.searchParams.get('id') || ''))
            if (action === 'status') return send(res, 200, service.status(url.searchParams.get('projectId') || undefined, url.searchParams.get('jobId') || undefined))
            return send(res, 404, { error: '接口不存在' })
          }
          if (req.method !== 'POST') return send(res, 405, { error: '不支持的方法' })
          if (action === 'tools/upload') {
            const header = req.headers['x-file-name']
            const rawName = Array.isArray(header) ? header[0] : header
            return send(res, 200, await service.toolboxUpload(req, url.searchParams.get('projectId') || '', rawName ? decodeURIComponent(rawName) : 'upload'))
          }
          if (action === 'asset-upload' || action === 'reference-upload') {
            const header = req.headers['x-file-name']
            const rawName = Array.isArray(header) ? header[0] : header
            const projectId = url.searchParams.get('projectId') || ''
            const name = rawName ? decodeURIComponent(rawName) : 'upload'
            if (action === 'reference-upload') return send(res, 200, await service.uploadReference(req, projectId, name))
            return send(res, 200, await service.uploadAsset(req, projectId, name, url.searchParams.get('folder') || ''))
          }
          const body = await readBody(req)
          if (action === 'settings') return send(res, 200, { settings: await service.updateSettings(body) })
          if (action === 'prompt-presets') return send(res, 200, await service.savePromptPreset(
            String(body.projectId || ''),
            body.key,
            body.value,
            body.reset === true,
          ))
          if (action === 'create') return send(res, 200, { project: await service.create(body) })
          if (action === 'import') return send(res, 200, { project: await service.importFromPath(body) })
          if (action === 'saveSource') return send(res, 200, await service.saveSourceOf(String(body.projectId || ''), String(body.text || '')))
          if (action === 'canvas') return send(res, 200, await service.saveCanvasOf(String(body.projectId || ''), body.positions, body.layoutVersion))
          if (action === 'configs') return send(res, 200, await service.saveConfigsOf(String(body.projectId || ''), body.configs))
          if (action === 'ingest') return send(res, 200, { job: await service.startIngest(String(body.projectId || '')) })
          if (action === 'episodes') return send(res, 200, { job: await service.startEpisodes(String(body.projectId || ''), Number(body.count) || undefined) })
          if (action === 'story') return send(res, 200, { job: await service.startStory(String(body.projectId || ''), Number(body.episode) || undefined, String(body.notes || '') || undefined) })
          if (action === 'saveStory') return send(res, 200, await service.saveStoryText(String(body.projectId || ''), Number(body.episode) || 0, String(body.story || '')))
          if (action === 'script') return send(res, 200, { job: await service.startScript(String(body.projectId || ''), Number(body.episode) || undefined, Number(body.beats) || undefined) })
          if (action === 'plan') {
            const kind = String(body.kind || 'characters')
            if (kind !== 'characters' && kind !== 'scenes' && kind !== 'props') throw new Error('kind 只能是 characters / scenes / props')
            return send(res, 200, { job: await service.startPlan(String(body.projectId || ''), kind) })
          }
          if (action === 'prompts') return send(res, 200, { job: await service.startPrompts(String(body.projectId || '')) })
          if (action === 'media') return send(res, 200, {
            job: await service.startMedia(String(body.projectId || ''), String(body.kind || ''), {
              ...(Number(body.episode) ? { episode: Number(body.episode) } : {}),
              ...(body.force === true ? { force: true } : {}),
              ...(typeof body.resolution === 'string' && body.resolution.trim() ? { resolution: body.resolution.trim() } : {}),
              ...(body.engine === 'auto' || body.engine === 'volc' || body.engine === 'local' ? { engine: body.engine } : {}),
              ...(body.params && typeof body.params === 'object' ? { params: body.params as Record<string, unknown> } : {}),
            }),
          })
          if (action === 'run') {
            const through = String(body.through || 'text')
            if (through !== 'text' && through !== 'media' && through !== 'final') throw new Error('through 只能是 text / media / final')
            return send(res, 200, {
              job: await service.startRun(String(body.projectId || ''), {
                through,
                ...(body.force === true ? { force: true } : {}),
                ...(Number(body.targetEpisodes) ? { targetEpisodes: Number(body.targetEpisodes) } : {}),
                ...(Number(body.targetBeats) ? { targetBeats: Number(body.targetBeats) } : {}),
              }),
            })
          }
          if (action === 'tos') return send(res, 200, await service.saveTos(body))
          if (action === 'asset-channel') return send(res, 200, await service.saveAssetChannel(body))
          if (action === 'asset-channel-test') return send(res, 200, await service.assetChannelTest())
          if (action === 'asset-folders') return send(res, 200, { folder: await service.createAssetFolder(String(body.projectId || ''), String(body.name || '')) })
          if (action === 'asset-folders/delete') return send(res, 200, await service.deleteAssetFolder(String(body.projectId || ''), String(body.id || '')))
          if (action === 'asset-remove') return send(res, 200, await service.removeAsset(String(body.projectId || ''), String(body.id || '')))
          if (action === 'asset-sync') return send(res, 200, await service.syncAssets(String(body.projectId || '')))
          if (action === 'asset-link') return send(res, 200, await service.assetLink(body))
          if (action === 'saveMediaKit') return send(res, 200, { mediakit: await service.saveMediaKit(body) })
          if (action === 'clearMediaKit') return send(res, 200, { mediakit: await service.clearMediaKit() })
          if (action === 'tos-test') return send(res, 200, await service.tosTest())
          if (action === 'tos-upload') return send(res, 200, await service.tosUpload(body))
          if (action === 'tools/submit') return send(res, 200, service.toolboxSubmit(
            String(body.projectId || ''),
            body.kind,
            body.input,
          ))
          if (action === 'tools/cancel') return send(res, 200, service.toolboxCancel(String(body.id || '')))
          if (action === 'export') return send(res, 200, await service.exportProject(String(body.projectId || '')))
          if (action === 'delete') return send(res, 200, await service.deleteProject(String(body.projectId || ''), body.confirm === true))
          if (action === 'cancel') return send(res, 200, service.cancelJob(String(body.jobId || '')))
          return send(res, 404, { error: '接口不存在' })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          if (res.headersSent) {
            res.destroy()
            return
          }
          send(res, 400, { error: message })
        }
      },
    },
  ]
  for (const route of routes) ctx.effect(() => ctx.webServer.register(route))
}
