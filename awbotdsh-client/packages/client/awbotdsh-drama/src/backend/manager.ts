import { spawn, type ChildProcess } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, stat } from 'node:fs/promises'
import { homedir, platform } from 'node:os'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { DramaSettings, ProjectState } from '../types.js'
import { backendEnvironment, terminateChildTree } from './process.js'

const KEY_REF = 'AIPDD_DRAMA_API_KEY'
const KEY = credentialRef(KEY_REF)

export interface BackendConfig {
  enabled: boolean
  repo: string
  url: string
  autoStart: boolean
  prefix: string
  frontendDist: string
  logFile: string
}

function existsDir(path: string): Promise<boolean> {
  return stat(path).then(info => info.isDirectory()).catch(() => false)
}

async function existsFile(path: string): Promise<boolean> {
  return stat(path).then(info => info.isFile()).catch(() => false)
}

export async function resolveBackendConfig(settings: DramaSettings): Promise<BackendConfig> {
  const candidates = [
    settings.backendRepo,
    process.env.AIPDD_DRAMA_REPO || '',
    process.cwd(),
    join(homedir(), 'aipdd-drama-agent-main'),
  ].filter(Boolean)
  let repo = ''
  for (const candidate of candidates) {
    if (await existsDir(join(candidate, 'src', 'novelvideo'))) {
      repo = candidate
      break
    }
  }
  const url = (settings.backendUrl || 'http://127.0.0.1:8780').replace(/\/+$/, '')
  const frontendDist = settings.backendFrontendDist || (repo ? join(repo, 'frontend', 'dist') : '')
  return {
    enabled: settings.backendEnabled,
    repo,
    url,
    autoStart: settings.backendAutoStart !== false,
    prefix: settings.backendProjectPrefix || 'dsh_',
    frontendDist,
    logFile: join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'awbotdsh-drama', 'logs', 'backend.log'),
  }
}

async function apiKey(ctx: Context): Promise<string> {
  try {
    const hit = await ctx.credentials.resolve(KEY)
    const value = String(hit?.value || '').trim()
    if (value) return value
  } catch {
    // 凭据服务不可用时回退环境变量
  }
  return String(process.env.AIPDD_DRAMA_AGENT_TOKEN || process.env.DRAMACLAW_AGENT_TOKEN || '').trim()
}

export async function backendApiKey(ctx: Context): Promise<string> {
  return apiKey(ctx)
}

async function health(url: string): Promise<boolean> {
  try {
    const response = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(2500) })
    return response.ok
  } catch {
    return false
  }
}

function portOf(url: string): number {
  try {
    return Number(new URL(url).port || 80)
  } catch {
    return 8780
  }
}

function backendName(settings: DramaSettings, project: ProjectState): string {
  const raw = `${settings.backendProjectPrefix || 'dsh_'}${project.id}`
    .replace(/[^A-Za-z0-9_\u4e00-\u9fff]/g, '_')
    .slice(0, 64)
  return raw || 'dsh_drama'
}

interface BackendStartup {
  generation: number
  promise: Promise<Record<string, unknown>>
}

export class DramaBackendManager {
  private child: ChildProcess | null = null
  private starting: BackendStartup | null = null
  private startedByUs = false
  private disposed = false
  private generation = 0

  constructor(
    private readonly ctx: Context,
    private readonly getSettings: () => DramaSettings,
  ) {}

  async status(): Promise<Record<string, unknown>> {
    const config = await resolveBackendConfig(this.getSettings())
    const running = await health(config.url)
    const repoExists = Boolean(config.repo) && await existsDir(join(config.repo, 'src', 'novelvideo'))
    const frontendExists = Boolean(config.frontendDist) && await existsFile(join(config.frontendDist, 'index.html'))
    const key = await apiKey(this.ctx)
    return {
      enabled: config.enabled,
      running,
      startedByUs: this.startedByUs,
      url: config.url,
      homeUrl: `${config.url}/`,
      repo: config.repo,
      repoExists,
      frontendDist: config.frontendDist,
      frontendExists,
      autoStart: config.autoStart,
      prefix: config.prefix,
      hasApiKey: Boolean(key),
      logFile: config.logFile,
      detail: !config.enabled
        ? '当前系统工具页未启用：到「设置 → 视频/短剧 → 当前系统工具页」开启。'
        : !repoExists
          ? '没有找到当前系统源码目录：请填写仓库路径（包含 src/novelvideo）。'
          : !running
            ? '当前系统后端未运行：可在设置或工具页启动（uv / .venv）。'
            : !key
              ? '后端已运行；未填 API Key 时按当前系统本地免登录模式访问。如果当前系统要求登录，请填写 API Key 或直接在工具页登录。'
              : '当前系统后端已运行，工具页可原样嵌入。',
    }
  }

  start(): Promise<Record<string, unknown>> {
    if (this.disposed) return Promise.reject(new Error('插件已卸载，不能启动当前系统后端'))
    if (this.starting?.generation === this.generation) return this.starting.promise
    const generation = ++this.generation
    const startup: BackendStartup = { generation, promise: this.spawnBackend(generation) }
    this.starting = startup
    const clear = (): void => {
      if (this.starting === startup) this.starting = null
    }
    void startup.promise.then(clear, clear)
    return startup.promise
  }

  async stop(): Promise<Record<string, unknown>> {
    this.generation += 1
    const child = this.child
    this.child = null
    this.startedByUs = false
    if (child) await terminateChildTree(child)
    return this.status()
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.generation += 1
    if (this.starting) await this.starting.promise.catch(() => undefined)
    await this.stop()
  }

  async listProjects(): Promise<Array<Record<string, unknown>>> {
    const data = await this.request('GET', '/projects')
    return Array.isArray(data) ? data : []
  }

  async ensureProject(project: ProjectState): Promise<Record<string, unknown>> {
    const config = await resolveBackendConfig(this.getSettings())
    if (project.backendProjectId) {
      try {
        const data = await this.request('GET', `/projects/${encodeURIComponent(project.backendProjectId)}`)
        return { backendProjectId: project.backendProjectId, created: false, toolsUrl: `${config.url}/projects/${encodeURIComponent(project.backendProjectId)}/tools`, project: data }
      } catch {
        // 映射失效时重新创建/匹配
      }
    }
    const name = backendName(this.getSettings(), project)
    const rows = await this.listProjects()
    const existing = rows.find(row => String(row.name || '') === name || String(row.id || '') === project.backendProjectId)
    if (existing) {
      const id = String(existing.id || existing.name || name)
      return { backendProjectId: id, created: false, toolsUrl: `${config.url}/projects/${encodeURIComponent(id)}/tools`, project: existing }
    }
    const data = await this.request('POST', '/projects', { name }) as Record<string, unknown>
    const id = String((data && (data.id || data.project_id)) || name)
    return { backendProjectId: id, created: true, toolsUrl: `${config.url}/projects/${encodeURIComponent(id)}/tools`, project: data }
  }

  async toolsUrl(project: ProjectState): Promise<string | null> {
    if (!project.backendProjectId) return null
    const config = await resolveBackendConfig(this.getSettings())
    return `${config.url}/projects/${encodeURIComponent(project.backendProjectId)}/tools`
  }

  private async spawnBackend(generation: number): Promise<Record<string, unknown>> {
    const assertStarting = (): void => {
      if (this.disposed || generation !== this.generation) throw new Error('当前系统后端启动已取消')
    }
    const config = await resolveBackendConfig(this.getSettings())
    assertStarting()
    if (!config.enabled) throw new Error('当前系统工具页未启用：先到设置里开启')
    if (await health(config.url)) return this.status()
    assertStarting()
    if (!config.repo) throw new Error('没有找到当前系统源码目录：请在设置里填写包含 src/novelvideo 的仓库路径')
    const port = portOf(config.url)
    const logFile = config.logFile
    await mkdir(dirname(logFile), { recursive: true })
    assertStarting()
    const venvCli = platform() === 'win32'
      ? join(config.repo, '.venv', 'Scripts', 'novelvideo.exe')
      : join(config.repo, '.venv', 'bin', 'novelvideo')
    const hasVenvCli = await existsFile(venvCli)
    assertStarting()
    const command = hasVenvCli ? venvCli : 'uv'
    const args = hasVenvCli ? ['api', '--port', String(port)] : ['run', 'novelvideo', 'api', '--port', String(port)]
    const key = await apiKey(this.ctx)
    assertStarting()
    const env = backendEnvironment({
      AIPDD_DRAMA_FRONTEND_DIST: config.frontendDist,
      AIPDD_DRAMA_AGENT_TOKEN: key,
      DRAMACLAW_AGENT_TOKEN: key,
    })
    const stream = createWriteStream(logFile, { flags: 'a' })
    const child = spawn(command, args, {
      cwd: config.repo,
      env,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    this.child = child
    this.startedByUs = true
    child.stdout?.pipe(stream)
    child.stderr?.pipe(stream)
    child.on('error', () => {
      if (this.child === child) this.child = null
      stream.end()
    })
    child.on('close', () => {
      stream.end()
      if (this.child === child) {
        this.child = null
        this.startedByUs = false
      }
    })
    const deadline = Date.now() + 120_000
    while (Date.now() < deadline) {
      assertStarting()
      if (await health(config.url)) {
        assertStarting()
        return this.status()
      }
      if (this.child !== child) break
      await new Promise(resolve => setTimeout(resolve, 1200))
    }
    assertStarting()
    const tail = await readFile(logFile, 'utf8').then(text => text.slice(-1200)).catch(() => '')
    throw new Error(`当前系统后端启动超时或退出。日志：${logFile}${tail ? `\n${tail}` : ''}`)
  }

  private async request(method: string, path: string, body?: unknown): Promise<unknown> {
    const config = await resolveBackendConfig(this.getSettings())
    const key = await apiKey(this.ctx)
    const headers: Record<string, string> = { accept: 'application/json' }
    if (key) headers.authorization = `Bearer ${key}`
    if (body !== undefined) headers['content-type'] = 'application/json'
    const init: RequestInit = {
      method,
      headers,
      signal: AbortSignal.timeout(60_000),
    }
    if (body !== undefined) init.body = JSON.stringify(body)
    const response = await fetch(`${config.url}/api/v1${path}`, init)
    const text = await response.text()
    let data: any = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      throw new Error(`当前系统返回的不是 JSON（HTTP ${response.status}）：${text.slice(0, 300)}`)
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error('当前系统要求登录：请在「设置 → 视频/短剧 → 当前系统工具页」填写 API Key，或直接在工具页里登录')
    }
    if (!response.ok || data?.ok === false) {
      const detail = typeof data?.detail === 'string'
        ? data.detail
        : typeof data?.error === 'string'
          ? data.error
          : typeof data?.message === 'string' ? data.message : `HTTP ${response.status}`
      throw new Error(`当前系统接口失败：${detail}`)
    }
    return data?.data ?? data
  }
}
