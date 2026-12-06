/**
 * AWBotDSH 平台账号（Host 半）：登录、6 位连接码配对、主机状态与环境监测。
 *
 * 协议与桌面客户端一致：
 *   POST /api/public/awbotdsh/login      账号密码 → 30 天会话令牌
 *   POST /api/public/awbotdsh/pair       申请 6 位码
 *   POST /api/public/awbotdsh/pair/poll  认领后取 bot_ 主机令牌
 * 密码只在登录时使用一次，不落盘；会话令牌与主机令牌存本机 0600 文件。
 * 心跳负责两件事：同步平台下发的模型授权（写入 llm-pi-ai provider）与轮询 RPA 任务；
 * 平台 Agent 指令的执行桥接尚未接入，领到后按失败回执。
 * 环境监测（/api/link/env/*）检查本机运行时、随包音视频后端、渲染服务与凭据是否存在，
 * 不在本页返回密钥值；安装/升级由宿主所有者在设置页显式触发。
 */
import { randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir, hostname } from 'node:os'
import { dirname, join } from 'node:path'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { anyKeyConfigured, awcoinBalance, clearKey, describeKey, saveKey, testKey } from './api-key.ts'
import { EnvironmentMonitor } from './env-monitor.js'
import { OLLAMA_PROVIDER_ID, normalizeOllamaModels, ollamaProviderProfile, writeOllamaManifest } from './ollama.js'
import type { PortReport } from './env-ports.js'
import { prependInstalledTools } from './env-probe.js'
import { envCheckTools } from './env-tools.js'
import type { EnvReport, Ipv6Check, Ipv6Gate } from './env-types.js'

export const name = 'awbotdsh-link'
export const inject = ['webServer', 'settings', 'credentials']

/** Read-only environment reports shared with other Host plugins through Cordis. */
export interface AWBotDSHEnvironmentService {
  scan(force?: boolean): Promise<EnvReport>
  ipv6(force?: boolean): Promise<Ipv6Check>
  ipv6Gate(force?: boolean): Promise<Ipv6Gate>
  ports(): Promise<PortReport>
}


/** 平台「模型设置」渠道同步到本机 DSH 模型配置后的状态。 */
export interface PlatformModelSyncStatus {
  paired: boolean
  syncedAt: string
  providers: Array<{ id: string; key: string; name: string; models: string[] }>
  error: string
}

/** 供营销插件等本机插件按需催同步 / 读状态。 */
export interface PlatformModelService {
  sync(force?: boolean): Promise<PlatformModelSyncStatus>
  status(): PlatformModelSyncStatus
}

type ServerProfile = {
  baseUrl: string
  username: string
  userToken: string
  token: string
  hostId: number
  hostName: string
  siteName: string
  pairedAt: string
}

type State = ServerProfile & {
  /** 按 serverUrl 归档的服务器档案；顶层字段是 active 档案的投影，兼容旧版 link.json。 */
  servers: Record<string, ServerProfile>
  active: string
}

const EMPTY: State = {
  baseUrl: '', username: '', userToken: '', token: '', hostId: 0, hostName: '', siteName: '', pairedAt: '',
  servers: {}, active: '',
}

function emptyState(): State {
  return { ...EMPTY, servers: {} }
}

let rootCtx: any = null

function dshHome(): string {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

function cleanBase(raw: unknown): string {
  const value = String(raw || '').trim().replace(/\/+$/, '')
  if (!value) throw new Error('请填写接口地址')
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('接口地址格式不正确')
  }
  if (!/^https?:$/.test(url.protocol)) throw new Error('接口地址只支持 http/https')
  return value
}

async function browserCaps(): Promise<any> {
  try {
    const raw = JSON.parse(await readFile(join(dshHome(), 'awbotdsh-browser', 'profiles.json'), 'utf8'))
    const list = (Array.isArray(raw.profiles) ? raw.profiles : []).slice(0, 200).map((p: any) => ({
      id: String(p.id || ''),
      name: String(p.name || ''),
      groupName: String(p.groupName || ''),
      kernelVersion: '',
      lastOpenAt: p.lastOpenAt || null,
    })).filter((p: any) => p.id)
    return { windows: list, defaultId: String(raw.agentProfileId || '') }
  } catch {
    return { windows: [], defaultId: '' }
  }
}

let pluginCtx: any = null

function apiRoot(raw: string): string {
  const base = String(raw || '').replace(/\/+$/, '')
  return /\/api\/v1$/i.test(base) ? base : base + '/api/v1'
}

async function ensurePlatformProvider(store: LinkStore, grant?: any): Promise<void> {
  if (!pluginCtx) return
  const status: any = store.status()
  const baseURL = grant && grant.baseUrl ? String(grant.baseUrl) : apiRoot(status.baseUrl)
  if (!baseURL) return
  const model = String((grant && grant.model) || 'deepseek-chat')
  const displayName = String(status.siteName || status.username || '平台')
  try {
    await pluginCtx.settings.mutate('llm-pi-ai', [{
      op: 'set',
      path: ['providers', 'awbotdsh-platform'],
      value: {
        displayName,
        apiKeyEnv: 'AWBOTDSH_PLATFORM_KEY',
        api: 'openai-completions',
        baseURL,
        models: [{ id: model, name: model, contextWindow: 65536, maxTokens: 8192 }],
      },
    }])
  } catch {
    /* 设置尚未就绪时下一次心跳再试 */
  }
  if (grant && grant.apiKey) {
    try {
      await pluginCtx.credentials.set(credentialRef('AWBOTDSH_PLATFORM_KEY'), String(grant.apiKey))
    } catch {
      /* 凭据服务不可用时由用户在模型页手填 */
    }
  }
}

/** 平台「模型设置」渠道注册到 DSH 后的供应商前缀；营销插件也按它识别平台模型。 */
const PLATFORM_MODEL_PROVIDER_PREFIX = 'awbotdsh-platform'
const MODEL_SYNC_MIN_INTERVAL_MS = 5 * 60_000

function modelProvidersFile(): string {
  return join(dshHome(), 'awbotdsh-link', 'model-providers.json')
}

function platformProviderId(channelKey: string): string {
  return `${PLATFORM_MODEL_PROVIDER_PREFIX}-${channelKey}`
}

function platformCredentialRef(channelKey: string): string {
  return `AWBOTDSH_PLATFORM_${channelKey.replace(/[^A-Za-z0-9]/g, '_').toUpperCase()}_KEY`
}

type PlatformModelChannel = {
  key: string
  provider: string
  name: string
  preset: string
  baseUrl: string
  protocol: 'openai' | 'anthropic'
  apiKey: string
  models: string[]
}

async function readModelProviderManifest(): Promise<PlatformModelSyncStatus> {
  try {
    const raw = JSON.parse(await readFile(modelProvidersFile(), 'utf8'))
    const providers = Array.isArray(raw?.providers) ? raw.providers : []
    return {
      paired: false,
      syncedAt: typeof raw?.syncedAt === 'string' ? raw.syncedAt : '',
      providers: providers.flatMap((row: any) => {
        const id = String(row?.id || '').trim()
        const key = String(row?.key || '').trim()
        if (!id || !key) return []
        return [{
          id,
          key,
          name: String(row?.name || key),
          models: Array.isArray(row?.models) ? row.models.map((item: unknown) => String(item || '')) : [],
        }]
      }),
      error: '',
    }
  } catch {
    return { paired: false, syncedAt: '', providers: [], error: '' }
  }
}

async function writeModelProviderManifest(payload: {
  syncedAt: string
  providers: PlatformModelSyncStatus['providers']
}): Promise<void> {
  const file = modelProvidersFile()
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify(payload, null, 2), { mode: 0o600 })
  await chmod(file, 0o600).catch(() => undefined)
}

type PlatformCommand = {
  commandCode: string
  kind?: string
  title?: string
  instruction?: string
  cwd?: string
  mode?: string
  timeoutSec?: number
}

type RunningCommand = {
  controller: AbortController
  canceled: boolean
  timedOut: boolean
  agent?: any
}

function textOf(content: unknown): string {
  return Array.isArray(content)
    ? content.filter((block: any) => block?.type === 'text').map((block: any) => String(block.text || '')).join('')
    : ''
}

class LinkStore {
  private state: State = { ...EMPTY }
  private queue: PlatformCommand[] = []
  private draining = false
  private active = new Map<string, RunningCommand>()
  private get file(): string {
    return join(dshHome(), 'awbotdsh-link', 'link.json')
  }

  async init(): Promise<void> {
    try {
      const raw = JSON.parse(await readFile(this.file, 'utf8'))
      if (raw && typeof raw === 'object') {
        const servers = raw.servers && typeof raw.servers === 'object' ? raw.servers : {}
        this.state = { ...EMPTY, ...raw, servers }
      }
    } catch {
      this.state = emptyState()
    }
    this.state.hostId = Number(this.state.hostId) || 0
    if (!Object.keys(this.state.servers).length && this.state.baseUrl) this.persistProfile()
    if (!this.state.active) this.state.active = this.state.baseUrl || ''
  }

  /** 把顶层字段写回 servers[active]，顶层字段始终是 active 档案的投影。 */
  private persistProfile(): void {
    if (!this.state.baseUrl) return
    const profile: ServerProfile = {
      baseUrl: this.state.baseUrl,
      username: this.state.username,
      userToken: this.state.userToken,
      token: this.state.token,
      hostId: this.state.hostId,
      hostName: this.state.hostName,
      siteName: this.state.siteName,
      pairedAt: this.state.pairedAt,
    }
    this.state.servers = { ...this.state.servers, [profile.baseUrl]: profile }
    this.state.active = profile.baseUrl
  }

  private activateProfile(baseUrl: string): void {
    const profile = this.state.servers[baseUrl]
    if (!profile) throw new Error('服务器档案不存在')
    this.state.baseUrl = profile.baseUrl
    this.state.username = profile.username
    this.state.userToken = profile.userToken
    this.state.token = profile.token
    this.state.hostId = profile.hostId
    this.state.hostName = profile.hostName
    this.state.siteName = profile.siteName
    this.state.pairedAt = profile.pairedAt
    this.state.active = profile.baseUrl
  }

  private async persist(): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true })
    await writeFile(this.file, JSON.stringify(this.state, null, 2), { mode: 0o600 })
    await chmod(this.file, 0o600).catch(() => undefined)
  }

  status() {
    return {
      baseUrl: this.state.baseUrl,
      username: this.state.username,
      loggedIn: Boolean(this.state.userToken),
      paired: Boolean(this.state.token),
      hostId: this.state.hostId,
      hostName: this.state.hostName,
      siteName: this.state.siteName,
      pairedAt: this.state.pairedAt,
      active: this.state.active,
      servers: Object.values(this.state.servers).map((profile) => ({
        baseUrl: profile.baseUrl,
        username: profile.username,
        siteName: profile.siteName,
        paired: Boolean(profile.token),
        active: profile.baseUrl === this.state.active,
      })),
    }
  }

  private async call(pathname: string, init: RequestInit = {}, bearer = true): Promise<any> {
    const base = this.state.baseUrl
    if (!base) throw new Error('还没有填写平台地址')
    const res = await fetch(`${base}${pathname}`, {
      ...init,
      headers: {
        accept: 'application/json',
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(bearer && this.state.userToken ? { authorization: `Bearer ${this.state.userToken}` } : {}),
        ...(init.headers || {}),
      },
      signal: AbortSignal.timeout(20000),
    })
    const data = await res.json().catch(() => null)
    if (res.status === 401) {
      this.state.userToken = ''
      this.state.token = ''
      await this.persist().catch(() => undefined)
      throw new Error('平台登录已失效，请重新登录')
    }
    if (!res.ok || !data || data.ok !== true) {
      throw new Error((data && data.message) || `平台返回 HTTP ${res.status}`)
    }
    return data
  }

  async login(baseUrl: unknown, username: unknown, password: unknown) {
    this.state.baseUrl = cleanBase(baseUrl)
    const user = String(username || '').trim()
    const pass = typeof password === 'string' ? password : ''
    if (!user || !pass) throw new Error('请填写账号和密码')
    const data = await this.call('/api/public/awbotdsh/login', {
      method: 'POST',
      body: JSON.stringify({ username: user, password: pass }),
    }, false)
    if (!data.token) throw new Error('平台没有返回登录令牌')
    this.state.username = user
    this.state.siteName = String(data.site?.name || '')
    this.state.userToken = String(data.token)
    this.persistProfile()
    await this.persist()
    await ensurePlatformProvider(this)
    return this.status()
  }

  async pairOpen() {
    if (!this.state.userToken) throw new Error('请先登录平台账号')
    const data = await this.call('/api/public/awbotdsh/pair', {
      method: 'POST',
      body: JSON.stringify({
        clientKind: 'DESKTOP',
        deviceInfo: { os: process.platform, hostname: hostname(), clientVersion: '0.3.0' },
      }),
    })
    if (!data.code) throw new Error('平台没有返回连接码')
    return { code: String(data.code), expiresAt: String(data.expiresAt || '') }
  }

  /**
   * /AWBot：把后面的指令发到同一账号下已配对的手机，等它执行完再把结果带回 PC。
   * 手机上仍是原有的心跳领取与本地 Agent 执行，平台通道不需要新增方向。
   */
  async sendPhoneTask(
    instruction: unknown,
    signal?: AbortSignal,
  ): Promise<{ hostName: string; text: string }> {
    if (!this.state.userToken) throw new Error('请先在「设置 → 账号与余额」里登录平台账号')
    const text = String(instruction || '').trim()
    if (!text) throw new Error('用法：/AWBot <要手机做的事>')

    const listed = await this.call('/enterprise/bot-hosts?kind=AWBOT', { method: 'GET' })
    const hosts = Array.isArray(listed?.data?.list) ? listed.data.list : []
    if (!hosts.length) {
      throw new Error('还没有配对的 AWBot 手机，请先在「设置 → 账号与余额」里用手机扫码配对')
    }
    const host =
      hosts.find((row: any) => row.online === true || row.status === 'ONLINE') ||
      hosts[0]
    const hostName = String(host.name || 'AWBot 手机')
    const online = host.online === true || host.status === 'ONLINE'

    const sent = await this.call(
      `/enterprise/bot-hosts/${Number(host.id)}/send`,
      { method: 'POST', body: JSON.stringify({ text }) },
    )
    const commandCode = String(sent?.data?.command?.commandCode || '')
    if (!commandCode) return { hostName, text: `已下发到「${hostName}」` }
    if (!online) {
      return { hostName, text: `已排队：手机「${hostName}」上线后会执行这条指令。` }
    }

    const deadline = Date.now() + 10 * 60_000
    while (Date.now() < deadline) {
      if (signal?.aborted) throw new Error('已取消等待手机执行')
      await new Promise((resolve) => setTimeout(resolve, 2000))
      const conversation = await this.call(
        `/enterprise/bot-hosts/${Number(host.id)}/conversation`,
        { method: 'GET' },
      )
      const commands = Array.isArray(conversation?.data?.commands)
        ? conversation.data.commands
        : []
      const row = commands.find((item: any) => item.commandCode === commandCode)
      if (!row) continue
      const status = String(row.status || '')
      if (status === 'DONE') {
        return {
          hostName,
          text: String(row.resultText || row.text || '手机已执行完成'),
        }
      }
      if (status === 'FAILED' || status === 'CANCELED' || status === 'TIMEOUT') {
        throw new Error(
          `手机「${hostName}」${status === 'FAILED' ? '执行失败' : status === 'CANCELED' ? '已取消' : '执行超时'}：${String(row.error || row.resultText || status)}`,
        )
      }
    }
    throw new Error(`等待手机「${hostName}」执行超时（10 分钟）`)
  }

  async pairPoll(code: unknown) {
    if (!this.state.userToken) throw new Error('请先登录平台账号')
    const value = String(code || '').trim()
    if (!/^\d{6}$/.test(value)) throw new Error('请输入 6 位连接码')
    const data = await this.call('/api/public/awbotdsh/pair/poll', {
      method: 'POST',
      body: JSON.stringify({ code: value }),
    })
    if (!data.paired) return { paired: false }
    this.state.token = String(data.token || '')
    this.state.hostId = Number(data.hostId) || 0
    this.state.hostName = String(data.hostName || '')
    this.state.pairedAt = new Date().toISOString()
    this.persistProfile()
    await this.persist()
    void this.syncModelChannels(true)
    return this.status()
  }

  /**
   * 一次绑定：URL + 平台绑定码。Remote 插件在同一 Server 上注册 host/client，
   * 平台内部解析顺带登记 Bot 主机并返回令牌，因此不再需要 6 位连接码。
   */
  async claim(baseUrl: unknown, code: unknown) {
    const url = cleanBase(baseUrl)
    const value = String(code || '').trim().toUpperCase()
    if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(value)) throw new Error('请输入 XXXX-XXXX 格式的绑定码')
    const control = rootCtx?.get?.('dshRemoteControl')
    if (!control || typeof control.claimBinding !== 'function') {
      throw new Error('Remote 插件未就绪，请重启客户端后重试')
    }
    const result = await control.claimBinding({ serverUrl: url, code: value })
    this.state.baseUrl = url
    this.state.username = String(result.account || '')
    this.state.siteName = String(result.siteName || '')
    this.state.userToken = String(result.platformToken || '')
    this.state.token = String(result.bot?.token || '')
    this.state.hostId = Number(result.bot?.hostId) || 0
    this.state.hostName = String(result.bot?.hostName || '')
    this.state.pairedAt = new Date().toISOString()
    this.persistProfile()
    await this.persist()
    await ensurePlatformProvider(this)
    void this.syncModelChannels(true)
    if (this.state.token) void this.startHeartbeat()
    return this.status()
  }

  /** 切换已绑定服务器：恢复该档案并让 Remote 插件切到同一 origin。 */
  async switchServer(baseUrl: unknown) {
    const base = cleanBase(baseUrl)
    this.activateProfile(base)
    await this.persist()
    const control = rootCtx?.get?.('dshRemoteControl')
    if (control && typeof control.activateServer === 'function') await control.activateServer(base)
    this.stopHeartbeat()
    if (this.state.token) {
      void this.syncModelChannels(true)
      void this.startHeartbeat()
    }
    return this.status()
  }

  /** 解绑当前服务器档案；还有其它档案时自动切到第一台。 */
  async unbind() {
    const base = this.state.baseUrl
    if (base) {
      const next = { ...this.state.servers }
      delete next[base]
      this.state.servers = next
    }
    const first = Object.values(this.state.servers)[0]
    await this.clearModelChannels()
    if (first) {
      this.activateProfile(first.baseUrl)
      const control = rootCtx?.get?.('dshRemoteControl')
      if (control && typeof control.activateServer === 'function') await control.activateServer(first.baseUrl)
      void this.syncModelChannels(true)
    } else {
      this.state = emptyState()
      this.stopHeartbeat()
    }
    await this.persist()
    return this.status()
  }

  private modelSync: PlatformModelSyncStatus = { paired: false, syncedAt: '', providers: [], error: '' }
  private lastModelSyncAt = 0

  private async botCall(pathname: string): Promise<any> {
    const base = this.state.baseUrl
    if (!base) throw new Error('还没有填写平台地址')
    const res = await fetch(`${base}${pathname}`, {
      headers: { accept: 'application/json', 'x-bot-token': this.state.token },
      redirect: 'manual',
      signal: AbortSignal.timeout(45_000),
    })
    const data = await res.json().catch(() => null)
    if (res.status === 401) {
      throw new Error('主机令牌已失效，请重新配对')
    }
    if (!res.ok || !data || data.ok !== true) {
      throw new Error((data && data.message) || `平台返回 HTTP ${res.status}`)
    }
    return data
  }

  /**
   * 把平台「模型设置」里的可用渠道注册成本机 DSH 模型供应商：
   * Key 只写本机凭据库，DSH 模型配置里只留凭据引用；渠道被删除 / 停用后
   * 同时撤掉对应的供应商与凭据。营销插件 GEO 从这个模型目录里选模型。
   */
  async syncModelChannels(force = false): Promise<PlatformModelSyncStatus> {
    if (!this.state.token) {
      this.modelSync = { paired: false, syncedAt: '', providers: [], error: '' }
      return this.modelSync
    }
    if (!force && Date.now() - this.lastModelSyncAt < MODEL_SYNC_MIN_INTERVAL_MS) {
      return this.modelSync
    }
    this.lastModelSyncAt = Date.now()
    try {
      if (!pluginCtx) throw new Error('本地模型配置服务未就绪')
      const data = await this.botCall('/api/public/awbotdsh/model-config')
      const raw: unknown[] = Array.isArray(data.channels) ? data.channels : []
      const previous = await readModelProviderManifest()
      const next: PlatformModelSyncStatus['providers'] = []
      const ops: Array<{ op: 'set' | 'unset'; path: string[]; value?: unknown }> = []
      for (const item of raw) {
        const channel = item as Partial<PlatformModelChannel>
        const key = String(channel?.key || '').trim()
        const baseUrl = String(channel?.baseUrl || '').trim()
        const apiKey = String(channel?.apiKey || '').trim()
        const models = Array.isArray(channel?.models)
          ? channel.models.map(model => String(model || '').trim()).filter(Boolean).slice(0, 200)
          : []
        if (!key || !baseUrl || !apiKey || !models.length) continue
        const ref = platformCredentialRef(key)
        try {
          await pluginCtx.credentials.set(credentialRef(ref), apiKey)
        } catch {
          continue
        }
        const id = platformProviderId(key)
        ops.push({
          op: 'set',
          path: ['providers', id],
          value: {
            displayName: `平台 · ${String(channel.name || key)}`,
            apiKeyEnv: ref,
            api: channel.protocol === 'anthropic' ? 'anthropic-messages' : 'openai-completions',
            baseURL: baseUrl,
            models: models.map(model => ({ id: model, name: model })),
          },
        })
        next.push({ id, key, name: String(channel.name || key), models })
      }
      const nextIds = new Set(next.map(row => row.id))
      for (const old of previous.providers) {
        if (!nextIds.has(old.id)) ops.push({ op: 'unset', path: ['providers', old.id] })
      }
      if (ops.length) await pluginCtx.settings.mutate('llm-pi-ai', ops)
      const staleRefs = previous.providers
        .filter(row => !nextIds.has(row.id))
        .map(row => platformCredentialRef(row.key))
      for (const ref of staleRefs) {
        await pluginCtx.credentials.unset(credentialRef(ref)).catch(() => undefined)
      }
      const syncedAt = new Date().toISOString()
      await writeModelProviderManifest({ syncedAt, providers: next })
      this.modelSync = { paired: true, syncedAt, providers: next, error: '' }
    } catch (error: any) {
      this.modelSync = {
        ...this.modelSync,
        paired: true,
        error: String(error?.message || error || '同步失败'),
      }
      pluginCtx?.logger?.warn?.(`平台模型配置同步失败：${this.modelSync.error}`)
    }
    return this.modelSync
  }

  modelSyncStatus(): PlatformModelSyncStatus {
    return structuredClone(this.modelSync)
  }

  /** 解绑 / 退出：撤掉本机已注册的平台模型供应商与凭据。 */
  async clearModelChannels(): Promise<void> {
    const previous = await readModelProviderManifest()
    if (pluginCtx && previous.providers.length) {
      const ops = previous.providers.map(row => ({ op: 'unset' as const, path: ['providers', row.id] }))
      await pluginCtx.settings.mutate('llm-pi-ai', ops).catch(() => undefined)
      for (const row of previous.providers) {
        await pluginCtx.credentials.unset(credentialRef(platformCredentialRef(row.key))).catch(() => undefined)
      }
    }
    await writeModelProviderManifest({ syncedAt: '', providers: [] }).catch(() => undefined)
    this.modelSync = { paired: false, syncedAt: '', providers: [], error: '' }
    this.lastModelSyncAt = 0
  }

  private heartbeatTimer: any = null
  async startHeartbeat(): Promise<void> {
    if (this.heartbeatTimer) return
    this.heartbeatTimer = setInterval(() => void this.heartbeat(), 5000)
    void this.heartbeat()
  }
  async heartbeat(): Promise<void> {
    if (!this.state.token) return
    void this.syncModelChannels(false)
    try {
      const data = await this.call('/api/public/awbotdsh/heartbeat', {
        method: 'POST',
        headers: { 'x-bot-token': this.state.token },
        body: JSON.stringify({
          clientVersion: '0.3.0',
          platform: process.platform,
          caps: { client: { channel: 'awbotdsh', version: '0.3.0' }, agent: { fingerprint: await browserCaps() } },
        }),
      }, false)
      if (data.modelGrant || data.grantUnchanged === false) {
        const grant = data.modelGrant
        if (grant && grant.baseUrl && grant.model) {
          await mkdir(dirname(join(dshHome(), 'awbotdsh-link', 'model.json')), { recursive: true })
          await writeFile(join(dshHome(), 'awbotdsh-link', 'model.json'), JSON.stringify(grant, null, 2), { mode: 0o600 })
          await ensurePlatformProvider(this, grant)
        }
        // 平台模型设置变化时（授权指纹变了）立即重同步全部渠道
        if (data.grantUnchanged === false) void this.syncModelChannels(true)
      }
      const commands = Array.isArray(data.commands) ? data.commands : []
      if (commands.length) this.enqueue(commands as PlatformCommand[])
      if (Array.isArray(data.stop)) this.cancel(data.stop.map(String))
    } catch (error: any) {
      if (String(error.message || '').includes('登录已失效')) {
        if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
        this.heartbeatTimer = null
      }
    }
  }

  private enqueue(commands: PlatformCommand[]): void {
    for (const command of commands) {
      if (!command?.commandCode) continue
      if (this.active.has(command.commandCode) || this.queue.some(row => row.commandCode === command.commandCode)) continue
      this.queue.push(command)
    }
    void this.drain()
  }

  private cancel(codes: string[]): void {
    for (const code of codes) {
      const index = this.queue.findIndex(row => row.commandCode === code)
      if (index >= 0) {
        const [command] = this.queue.splice(index, 1)
        if (command) void this.finish(command, { ok: false, canceled: true, errorMessage: '已取消' })
        continue
      }
      const entry = this.active.get(code)
      if (!entry || entry.canceled) continue
      entry.canceled = true
      try {
        entry.agent?.cancel?.({ kind: 'user' })
      } catch {
        /* 已结束的 Agent 不需要再取消 */
      }
      entry.controller.abort()
    }
  }

  private async drain(): Promise<void> {
    if (this.draining) return
    this.draining = true
    try {
      while (this.queue.length) {
        const command = this.queue.shift() as PlatformCommand
        await this.execute(command)
      }
    } finally {
      this.draining = false
      if (this.queue.length) void this.drain()
    }
  }

  private async readGrant(): Promise<any> {
    try {
      return JSON.parse(await readFile(join(dshHome(), 'awbotdsh-link', 'model.json'), 'utf8'))
    } catch {
      return null
    }
  }

  private async sendProgress(commandCode: string, text: string, sessionId: string): Promise<boolean> {
    if (!text) return false
    try {
      const data = await this.call('/api/public/awbotdsh/progress', {
        method: 'POST',
        headers: { 'x-bot-token': this.state.token },
        body: JSON.stringify({ commandCode, text: text.slice(0, 4000), acpSessionId: sessionId }),
      }, false)
      return data?.cancelRequested === true
    } catch {
      return false
    }
  }

  private async finish(command: PlatformCommand, outcome: {
    ok: boolean
    canceled?: boolean
    text?: string
    errorMessage?: string
    failReason?: string
    workspace?: string
    sessionId?: string
  }): Promise<void> {
    await this.call('/api/public/awbotdsh/result', {
      method: 'POST',
      headers: { 'x-bot-token': this.state.token },
      body: JSON.stringify({
        commandCode: command.commandCode,
        ok: outcome.ok,
        canceled: outcome.canceled === true,
        text: String(outcome.text || '').slice(0, 20000),
        errorMessage: String(outcome.errorMessage || '').slice(0, 500),
        failReason: String(outcome.failReason || '').slice(0, 64),
        acpSessionId: String(outcome.sessionId || '').slice(0, 80),
        effectiveWorkspace: String(outcome.workspace || '').slice(0, 300),
      }),
    }, false).catch(() => undefined)
  }

  /**
   * 用 DSH 原生 Agent 执行一条平台指令：新会话、平台模型授权、无人工审批，
   * 文本增量转成 /progress，回合结束把最终回复写回 /result。
   */
  private async execute(command: PlatformCommand): Promise<void> {
    const ctx = pluginCtx
    const entry: RunningCommand = { controller: new AbortController(), canceled: false, timedOut: false }
    this.active.set(command.commandCode, entry)
    const cleanups: Array<() => void> = []
    let timer: any = null
    let flushTimer: any = null
    let sessionId = ''
    let workspace = String(command.cwd || '')
    let progress = ''
    let finalText = ''
    let turnReason: any = null
    try {
      if (!ctx) throw new Error('DSH 宿主上下文不可用')
      const agents = ctx.get?.('agents')
      if (!agents || typeof agents.create !== 'function') throw new Error('当前 DSH 没有可用的 Agent 服务')
      const grant = await this.readGrant()
      let selection: any
      if (grant?.model) selection = { provider: 'awbotdsh-platform', model: String(grant.model) }
      else {
        try {
          selection = ctx.get?.('agentDefaultModel')?.currentSelection?.()
        } catch {
          selection = undefined
        }
      }
      const agentOptions = selection?.provider && selection?.model
        ? { provider: selection.provider, model: selection.model }
        : undefined
      const create = (cwd: string | undefined, withModel: boolean) => agents.create({
        sessionId: `session-${randomUUID()}`,
        ...(cwd ? { meta: { cwd } } : {}),
        ...(withModel && agentOptions ? { agentOptions } : {}),
        signal: entry.controller.signal,
        setup: (_agentCtx: any, agent: any) => {
          try {
            if (withModel && agentOptions) agent.model.select(agentOptions)
          } catch {
            /* 平台 provider 尚未写入时沿用默认模型 */
          }
        },
      })
      sessionId = `session-${randomUUID()}`
      let handle: any
      const attempts: Array<{ cwd?: string; withModel: boolean }> = [
        ...(workspace ? [{ cwd: workspace, withModel: Boolean(agentOptions) }] : []),
        { withModel: Boolean(agentOptions) },
        ...(agentOptions ? [{ withModel: false }] : []),
      ]
      let lastError: any
      for (const attempt of attempts) {
        try {
          handle = await create(attempt.cwd, attempt.withModel)
          break
        } catch (error) {
          lastError = error
        }
      }
      if (!handle) throw lastError || new Error('无法创建 Agent 会话')
      sessionId = String(handle?.agent?.session?.id || handle?.sessionId || sessionId)
      const agent = handle.agent
      entry.agent = agent
      workspace = workspace || String(agent?.session?.meta?.cwd || agent?.session?.header?.cwd || '')
      try {
        const presets = ctx.get?.('permissionPresets')
        const preset = command.mode === 'allow-all' ? 'danger-full-access'
          : command.mode === 'deny' ? 'read-only' : 'workspace-write'
        presets?.set?.(agent.session, preset)
        // 平台指令无人值守，审批开着会永远等不到人：一律 never，靠沙箱边界兜底。
        agent.session?.append?.('approval/policy', { policy: 'never' })
      } catch {
        /* 权限服务不可用时沿用会话默认 */
      }
      const timeoutSec = Math.max(10, Number(command.timeoutSec) || 600)
      timer = setTimeout(() => {
        entry.timedOut = true
        try {
          agent.cancel?.({ kind: 'user' })
        } catch {
          /* 已结束 */
        }
      }, timeoutSec * 1000)
      const flush = async (force = false): Promise<void> => {
        const chunk = progress
        if (!chunk) return
        progress = ''
        const cancelRequested = await this.sendProgress(command.commandCode, chunk, sessionId)
        if (cancelRequested && !entry.canceled) {
          entry.canceled = true
          try {
            agent.cancel?.({ kind: 'user' })
          } catch {
            /* 已结束 */
          }
        }
        if (force) await Promise.resolve()
      }
      const schedule = (): void => {
        if (flushTimer) return
        flushTimer = setTimeout(() => {
          flushTimer = null
          void flush()
        }, 700)
      }
      const offStream = ctx.on?.('agent/assistant-stream', (payload: any) => {
        if (payload?.agent !== agent || payload?.frame?.type !== 'chunk') return
        const chunk = payload.frame.chunk
        if (chunk?.type === 'text-delta' && chunk.text) {
          progress += String(chunk.text)
          schedule()
        }
      })
      if (typeof offStream === 'function') cleanups.push(offStream)
      const offSession = ctx.on?.('session/event', (session: any, event: any) => {
        if (session !== agent.session) return
        if (event?.type === 'assistant/message') {
          finalText = textOf(event.data?.message?.content) || finalText
        } else if (event?.type === 'tool/call') {
          progress += `\n• ${String(event.data?.name || '工具')}\n`
          schedule()
        } else if (event?.type === 'turn/end') {
          turnReason = event.data?.reason || null
        }
      })
      if (typeof offSession === 'function') cleanups.push(offSession)
      if (await this.sendProgress(command.commandCode, `${command.title || '平台指令'}：开始执行\n`, sessionId)) {
        entry.canceled = true
        try {
          agent.cancel?.({ kind: 'user' })
        } catch {
          /* 已结束 */
        }
      }
      agent.followup({
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text: String(command.instruction || '') }],
        source: { kind: 'user' },
      })
      const subagents = ctx.get?.('subagents')
      for (;;) {
        await agent.whenIdle()
        const idleSeq = agent.session.seq
        if (!(await subagents?.waitForTreeWork?.(agent))
          && agent.status === 'idle' && agent.session.seq === idleSeq) break
      }
      if (flushTimer) {
        clearTimeout(flushTimer)
        flushTimer = null
      }
      await flush()
      try {
        await ctx.get?.('sessions')?.flush?.(agent.session)
      } catch {
        /* 落盘失败不影响本次回执 */
      }
      const canceled = !entry.timedOut && (entry.canceled || turnReason?.kind === 'aborted')
      const ok = !canceled && turnReason?.kind === 'completed'
      let errorMessage = ''
      if (!ok && !canceled) {
        errorMessage = entry.timedOut
          ? `执行超时（${timeoutSec} 秒）`
          : turnReason?.kind === 'error'
            ? String(turnReason.error?.message || '执行失败')
            : turnReason?.kind
              ? `执行未完成：${String(turnReason.kind)}`
              : '执行未返回结果'
      }
      await this.finish(command, {
        ok,
        canceled,
        text: finalText || progress,
        errorMessage,
        failReason: entry.timedOut ? 'TIMEOUT' : canceled ? 'CANCELED' : turnReason?.kind === 'error' ? String(turnReason.error?.code || '') : '',
        workspace,
        sessionId,
      })
    } catch (error: any) {
      await this.finish(command, {
        ok: false,
        canceled: entry.canceled,
        text: finalText,
        errorMessage: String(error?.message || error || '执行失败'),
        failReason: entry.timedOut ? 'TIMEOUT' : entry.canceled ? 'CANCELED' : '',
        workspace,
        sessionId,
      })
    } finally {
      if (timer) clearTimeout(timer)
      if (flushTimer) clearTimeout(flushTimer)
      for (const off of cleanups) {
        try {
          off()
        } catch {
          /* 订阅已释放 */
        }
      }
      entry.agent = undefined
      this.active.delete(command.commandCode)
    }
  }

  stopAll(): void {
    this.stopHeartbeat()
    this.cancel([...this.active.keys(), ...this.queue.map(row => row.commandCode)])
  }

  async createQr(): Promise<any> {
    if (!this.state.token) throw new Error('请先完成设备绑定')
    return this.call('/api/public/awbotdsh/pair/qr/create', {
      method: 'POST',
      headers: { 'x-bot-token': this.state.token },
      body: JSON.stringify({ siteUrl: this.state.baseUrl }),
    }, false)
  }

  async phones(): Promise<any> {
    if (!this.state.token) throw new Error('请先完成设备绑定')
    return this.call('/api/public/awbotdsh/peers/phones', {
      method: 'GET',
      headers: { 'x-bot-token': this.state.token },
    }, false)
  }

  async sendPhone(hostId: unknown, text: unknown): Promise<any> {
    if (!this.state.token) throw new Error('请先完成设备绑定')
    return this.call('/api/public/awbotdsh/peers/phones/send', {
      method: 'POST',
      headers: { 'x-bot-token': this.state.token },
      body: JSON.stringify({ hostId: Number(hostId) || 0, text: String(text || '') }),
    }, false)
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    this.heartbeatTimer = null
  }

  async logout() {
    this.cancel([...this.active.keys(), ...this.queue.map(row => row.commandCode)])
    this.stopHeartbeat()
    await this.clearModelChannels()
    this.state = emptyState()
    await this.persist()
    return this.status()
  }
}

async function readBody(req: any): Promise<Record<string, any>> {
  return new Promise((resolveBody) => {
    let raw = ''
    req.on('data', (chunk: Buffer) => {
      raw += chunk.toString('utf8')
      if (raw.length > 1024 * 1024) req.destroy()
    })
    req.on('end', () => {
      try {
        const value = JSON.parse(raw || '{}')
        resolveBody(value && typeof value === 'object' ? value : {})
      } catch {
        resolveBody({})
      }
    })
    req.on('error', () => resolveBody({}))
  })
}

function sendJson(res: any, status: number, body: unknown) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}

export async function apply(ctx: any): Promise<void> {
  rootCtx = ctx
  const store = new LinkStore()
  await store.init()
  prependInstalledTools()
  const envMonitor = new EnvironmentMonitor(ctx)
  ctx.effect(() => ctx.provide('awbotdshEnv', {
    scan: (force = false) => envMonitor.scan(force),
    ipv6: (force = false) => envMonitor.ipv6(force),
    ipv6Gate: (force = false) => envMonitor.ipv6Gate(force),
    ports: () => envMonitor.ports(),
  }))
  // 本机其它插件（营销工具 GEO 等）按需催同步平台「模型设置」渠道。
  ctx.effect(() => ctx.provide('awbotdshPlatformModel', {
    sync: (force = true) => store.syncModelChannels(force !== false),
    status: () => store.modelSyncStatus(),
  }))
  ctx.inject(['settings', 'credentials'], (child: any) => { pluginCtx = child })
  ctx.inject(['tools'], (child: any) => {
    for (const definition of envCheckTools(envMonitor)) {
      child.effect(() => child.tools.register(definition))
    }
  })
  if (store.status().paired) void store.startHeartbeat()

  ctx.inject(['webServer'], (child: any) => {
    // 统一前缀为主，旧路径保留兼容。
    for (const routePath of ['/api/platform/link', '/api/link']) child.webServer.register({
      kind: 'prefix',
      path: routePath,
      auth: 'required',
      handler: async (req: any, res: any, peer?: any) => {
        try {
          const url = new URL(req.url || '/', 'http://local')
          const action = url.pathname.slice(routePath.length + 1)
          if ((action.startsWith('env/') || action.startsWith('key-') || action === 'awcoin-balance')
            && peer?.principal?.kind !== 'owner') {
            return sendJson(res, 403, { error: '仅宿主所有者可访问该接口' })
          }
          const data = req.method === 'POST' ? await readBody(req) : {}
          let result: any
          if (action === 'status') result = store.status()
          else if (action === 'login') result = await store.login(data.baseUrl, data.username, data.password)
          else if (action === 'pair') result = await store.pairOpen()
          else if (action === 'poll') { result = await store.pairPoll(data.code); if (result.paired) void store.startHeartbeat() }
          else if (action === 'claim') result = await store.claim(data.baseUrl, data.code)
          else if (action === 'switch') result = await store.switchServer(data.baseUrl)
          else if (action === 'unbind') result = await store.unbind()
          else if (action === 'logout') result = await store.logout()
          else if (action === 'qr') result = await store.createQr()
          else if (action === 'phones') result = await store.phones()
          else if (action === 'phone-send') result = await store.sendPhone(data.hostId, data.text)
          else if (action === 'env/state') result = await envMonitor.scan(false)
          else if (action === 'env/scan') result = await envMonitor.scan(true)
          else if (action === 'env/ports') result = await envMonitor.ports()
          else if (action === 'env/ipv6') result = await envMonitor.ipv6(url.searchParams.get('fresh') === '1')
          else if (action === 'env/ipv6-gate') result = await envMonitor.ipv6Gate(url.searchParams.get('fresh') === '1')
          else if (action === 'env/ipv6-enable') result = await envMonitor.enableIpv6()
          else if (action === 'key-status') result = await describeKey(ctx)
          else if (action === 'key-save') result = await saveKey(ctx, data.key)
          else if (action === 'key-test') result = await testKey(ctx)
          else if (action === 'key-clear') result = await clearKey(ctx)
          else if (action === 'awcoin-balance') result = await awcoinBalance(ctx)
          else if (action === 'env/install') {
            const id = String(data.id || '').trim()
            if (!id) throw new Error('缺少安装项 id')
            result = { ok: true, ...(await envMonitor.install(id, AbortSignal.timeout(15 * 60_000))) }
          }
          else if (action === 'env/ollama') result = await envMonitor.ollama()
          else if (action === 'env/ollama/start') result = await envMonitor.startOllama()
          else if (action === 'env/ollama/pull') {
            const model = String(data.model || '').trim()
            if (!model) throw new Error('请填写要拉取的模型名，例如 qwen2.5:7b')
            result = await envMonitor.pullOllama(model)
          }
          else if (action === 'env/ollama/connect') {
            if (!pluginCtx) throw new Error('本地模型配置服务未就绪')
            const models = normalizeOllamaModels(data.models ?? data.model)
            if (!models.length) throw new Error('至少选择一个已下载的本地模型')
            await pluginCtx.settings.mutate('llm-pi-ai', [{
              op: 'set',
              path: ['providers', OLLAMA_PROVIDER_ID],
              value: ollamaProviderProfile(models),
            }])
            await writeOllamaManifest(models)
            result = { ok: true, state: await envMonitor.ollama() }
          }
          else if (action === 'env/ollama/disconnect') {
            if (pluginCtx) {
              await pluginCtx.settings.mutate('llm-pi-ai', [{
                op: 'unset',
                path: ['providers', OLLAMA_PROVIDER_ID],
              }]).catch(() => undefined)
            }
            await writeOllamaManifest([])
            result = { ok: true, state: await envMonitor.ollama() }
          }
          else return sendJson(res, 404, { error: '接口不存在' })
          return sendJson(res, 200, result)
        } catch (error: any) {
          return sendJson(res, 400, { error: error.message || '请求失败' })
        }
      },
    })
    child.effect(() => child.webServer.register({
      kind: 'exact',
      path: '/api/awbotdsh/welcome',
      auth: 'required',
      handler: async (_req: any, res: any, peer?: any) => {
        if (peer?.principal?.kind !== 'owner') return sendJson(res, 403, { ok: false })
        let keyConfigured = false
        try {
          keyConfigured = await anyKeyConfigured(ctx)
        } catch {
          /* 查询失败按未配置返回，前端会继续重试 */
        }
        return sendJson(res, 200, { ok: true, keyConfigured })
      },
    }))
  })
  // “+”菜单 → 指令：手机任务。选中后输入 /AWBot <指令>，由 Host 半转发给手机，
  // 手机执行完再把结果作为这条命令的输出带回 PC。
  ctx.inject(['commands'], (child: any) => child.effect(() => {
    if (typeof child.commands?.register !== 'function') return
    const dispose = child.commands.register({
      definitionId: 'awbotdsh:phone-task',
      name: 'AWBot',
      description: '手机任务：把后面的指令同步到已配对的 AWBot 手机执行',
      input: { hint: '要手机做的事' },
      recordInput: true,
      handler: async (invocation: any) => {
        try {
          const result = await store.sendPhoneTask(
            invocation?.rawInput,
            invocation?.signal,
          )
          return { kind: 'success', text: result.text }
        } catch (error: any) {
          return { kind: 'error', text: String(error?.message || error) }
        }
      },
    })
    return () => dispose?.()
  }))

  ctx.effect(() => () => store.stopAll())
}