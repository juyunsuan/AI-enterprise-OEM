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
const { staticFiles: STATIC_FILES } = host
// sendJson 不依赖 this；用箭头包装保留原有调用行为，同时避免方法脱离接收者。
const send: typeof host.sendJson = (res, status, body) => { host.sendJson(res, status, body) }

function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return readJsonBody(req, MAX_BODY)
}

/** 请求体是 JSON，字段可能是任意值；只把字符串与数字当作文本，其余一律视为空，避免 `[object Object]`。 */
function text(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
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
  const match = /^bytes=(\d*)-(\d*)$/.exec((raw || '').trim())
  if (!match) return null
  const start = match[1] === '' ? Math.max(0, size - Number(match[2] || 0)) : Number(match[1])
  const end = match[1] === '' || match[2] === '' ? size - 1 : Math.min(size - 1, Number(match[2]))
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end) return null
  return { start, end }
}


async function serveStoredFile(req: IncomingMessage, res: import('node:http').ServerResponse, file: string, cacheControl: string): Promise<void> {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const info = await handle.stat()
    const type = mediaType(file)
    const range = req.headers.range ? parseRange(req.headers.range, info.size) : null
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
    if (!host.isOwner(peer)) {  send(res, 403, { error: '仅宿主所有者可访问「创作」' }); return }
    if (req.method !== 'GET' && req.method !== 'HEAD') {  send(res, 405, { error: '不支持的方法' }); return }
    await host.sendPanel(res, req.method === 'HEAD')
  }

  const staticRoutes: WebRoute[] = STATIC_FILES.map(name => ({
    kind: 'exact',
    path: `/drama/${name}`,
    auth: 'required',
    handler: async (req, res, peer) => {
      if (!host.isOwner(peer)) {  send(res, 403, { error: '仅宿主所有者可访问「创作」' }); return }
      if (req.method !== 'GET' && req.method !== 'HEAD') {  send(res, 405, { error: '不支持的方法' }); return }
      if (!await host.sendStatic(res, name, req.method === 'HEAD')) {  send(res, 404, { error: '资源不存在' }); return }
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
          if (!host.isOwner(peer)) {  send(res, 403, { error: '仅宿主所有者可访问「创作」' }); return }
          if (req.method !== 'GET' && req.method !== 'HEAD') {  send(res, 405, { error: '不支持的方法' }); return }
          const url = new URL(req.url || '/', 'http://local')
          const parts = url.pathname.slice('/drama-media/'.length).split('/').filter(Boolean).map(part => decodeURIComponent(part))
          const projectId = parts.shift() || ''
          const rel = parts.join('/')
          if (!projectId || !rel) {  send(res, 404, { error: '媒体文件不存在' }); return }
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
          if (req.method !== 'GET' && req.method !== 'HEAD') {  send(res, 405, { error: '不支持的方法' }); return }
          const url = new URL(req.url || '/', 'http://local')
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
          if (!host.isOwner(peer)) {  send(res, 403, { error: '仅宿主所有者可访问「创作」' }); return }
          const url = new URL(req.url || '/', 'http://local')
          const action = url.pathname.slice('/api/drama'.length).replace(/^\/+/, '')
          if (req.method === 'GET') {
            if (action === '' || action === 'state') {  send(res, 200, await service.state()); return }
            if (action === 'models') {  send(res, 200, await service.modelCatalog()); return }
            if (action === 'project') {  send(res, 200, await service.projectDetail(url.searchParams.get('id') || '')); return }
            if (action === 'source') {  send(res, 200, await service.sourceOf(url.searchParams.get('id') || '')); return }
            if (action === 'canvas') {  send(res, 200, await service.canvasOf(url.searchParams.get('id') || '')); return }
            if (action === 'configs') {  send(res, 200, await service.configsOf(url.searchParams.get('id') || '')); return }
            if (action === 'prompt-presets') {  send(res, 200, await service.promptPresets(url.searchParams.get('id') || '')); return }
            if (action === 'assets') {  send(res, 200, await service.assetsOf(url.searchParams.get('id') || '')); return }
            if (action === 'media-models') {  send(res, 200, await service.mediaModels()); return }
            if (action === 'tos') {  send(res, 200, await service.tosStatus()); return }
            if (action === 'asset-channel') {  send(res, 200, await service.assetChannel()); return }
            if (action === 'tools/catalog') {  send(res, 200, service.toolboxCatalog()); return }
            if (action === 'tools/models') {  send(res, 200, await service.toolboxModels()); return }
            if (action === 'tools/tasks') {  send(res, 200, service.toolboxTasks(url.searchParams.get('projectId') || undefined)); return }
            if (action === 'tools/task') {  send(res, 200, service.toolboxTask(url.searchParams.get('id') || '')); return }
            if (action === 'status') {  send(res, 200, service.status(url.searchParams.get('projectId') || undefined, url.searchParams.get('jobId') || undefined)); return }
            send(res, 404, { error: '接口不存在' }); return
          }
          if (req.method !== 'POST') {  send(res, 405, { error: '不支持的方法' }); return }
          if (action === 'tools/upload') {
            const header = req.headers['x-file-name']
            const rawName = Array.isArray(header) ? header[0] : header
            send(res, 200, await service.toolboxUpload(req, url.searchParams.get('projectId') || '', rawName ? decodeURIComponent(rawName) : 'upload')); return
          }
          if (action === 'asset-upload' || action === 'reference-upload') {
            const header = req.headers['x-file-name']
            const rawName = Array.isArray(header) ? header[0] : header
            const projectId = url.searchParams.get('projectId') || ''
            const name = rawName ? decodeURIComponent(rawName) : 'upload'
            if (action === 'reference-upload') {  send(res, 200, await service.uploadReference(req, projectId, name)); return }
            send(res, 200, await service.uploadAsset(req, projectId, name, url.searchParams.get('folder') || '')); return
          }
          const body = await readBody(req)
          if (action === 'settings') {  send(res, 200, { settings: await service.updateSettings(body) }); return }
          if (action === 'prompt-presets') {  send(res, 200, await service.savePromptPreset(
            text(body.projectId),
            body.key,
            body.value,
            body.reset === true,
          )); return }
          if (action === 'create') {  send(res, 200, { project: await service.create(body) }); return }
          if (action === 'import') {  send(res, 200, { project: await service.importFromPath(body) }); return }
          if (action === 'saveSource') {  send(res, 200, await service.saveSourceOf(text(body.projectId), text(body.text))); return }
          if (action === 'canvas') {  send(res, 200, await service.saveCanvasOf(text(body.projectId), body.positions, body.layoutVersion)); return }
          if (action === 'configs') {  send(res, 200, await service.saveConfigsOf(text(body.projectId), body.configs)); return }
          if (action === 'ingest') {  send(res, 200, { job: await service.startIngest(text(body.projectId)) }); return }
          if (action === 'episodes') {  send(res, 200, { job: await service.startEpisodes(text(body.projectId), Number(body.count) || undefined) }); return }
          if (action === 'story') {  send(res, 200, { job: await service.startStory(text(body.projectId), Number(body.episode) || undefined, text(body.notes) || undefined) }); return }
          if (action === 'saveStory') {  send(res, 200, await service.saveStoryText(text(body.projectId), Number(body.episode) || 0, text(body.story))); return }
          if (action === 'script') {  send(res, 200, { job: await service.startScript(text(body.projectId), Number(body.episode) || undefined, Number(body.beats) || undefined) }); return }
          if (action === 'plan') {
            const kind = text(body.kind) || 'characters'
            if (kind !== 'characters' && kind !== 'scenes' && kind !== 'props') throw new Error('kind 只能是 characters / scenes / props')
            send(res, 200, { job: await service.startPlan(text(body.projectId), kind) }); return
          }
          if (action === 'prompts') {  send(res, 200, { job: await service.startPrompts(text(body.projectId)) }); return }
          if (action === 'media') {  send(res, 200, {
            job: await service.startMedia(text(body.projectId), text(body.kind), {
              ...(Number(body.episode) ? { episode: Number(body.episode) } : {}),
              ...(body.force === true ? { force: true } : {}),
              ...(typeof body.resolution === 'string' && body.resolution.trim() ? { resolution: body.resolution.trim() } : {}),
              ...(body.engine === 'auto' || body.engine === 'volc' || body.engine === 'local' ? { engine: body.engine } : {}),
              ...(body.params && typeof body.params === 'object' ? { params: body.params as Record<string, unknown> } : {}),
            }),
          }); return }
          if (action === 'run') {
            const through = text(body.through) || 'text'
            if (through !== 'text' && through !== 'media' && through !== 'final') throw new Error('through 只能是 text / media / final')
            send(res, 200, {
              job: await service.startRun(text(body.projectId), {
                through,
                ...(body.force === true ? { force: true } : {}),
                ...(Number(body.targetEpisodes) ? { targetEpisodes: Number(body.targetEpisodes) } : {}),
                ...(Number(body.targetBeats) ? { targetBeats: Number(body.targetBeats) } : {}),
              }),
            }); return
          }
          if (action === 'tos') {  send(res, 200, await service.saveTos(body)); return }
          if (action === 'asset-channel') {  send(res, 200, await service.saveAssetChannel(body)); return }
          if (action === 'asset-channel-test') {  send(res, 200, await service.assetChannelTest()); return }
          if (action === 'asset-folders') {  send(res, 200, { folder: await service.createAssetFolder(text(body.projectId), text(body.name)) }); return }
          if (action === 'asset-folders/delete') {  send(res, 200, await service.deleteAssetFolder(text(body.projectId), text(body.id))); return }
          if (action === 'asset-remove') {  send(res, 200, await service.removeAsset(text(body.projectId), text(body.id))); return }
          if (action === 'asset-sync') {  send(res, 200, await service.syncAssets(text(body.projectId))); return }
          if (action === 'asset-link') {  send(res, 200, await service.assetLink(body)); return }
          if (action === 'saveMediaKit') {  send(res, 200, { mediakit: await service.saveMediaKit(body) }); return }
          if (action === 'clearMediaKit') {  send(res, 200, { mediakit: await service.clearMediaKit() }); return }
          if (action === 'tos-test') {  send(res, 200, await service.tosTest()); return }
          if (action === 'tos-upload') {  send(res, 200, await service.tosUpload(body)); return }
          if (action === 'tools/submit') {  send(res, 200, service.toolboxSubmit(
            text(body.projectId),
            body.kind,
            body.input,
          )); return }
          if (action === 'tools/cancel') {  send(res, 200, service.toolboxCancel(text(body.id))); return }
          if (action === 'export') {  send(res, 200, await service.exportProject(text(body.projectId))); return }
          if (action === 'delete') {  send(res, 200, await service.deleteProject(text(body.projectId), body.confirm === true)); return }
          if (action === 'cancel') {  send(res, 200, service.cancelJob(text(body.jobId))); return }
          send(res, 404, { error: '接口不存在' }); return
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
