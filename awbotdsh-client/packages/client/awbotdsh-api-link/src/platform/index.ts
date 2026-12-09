/**
 * AWBotDSH 平台账号（Host 半）：平台配对码绑定、主机状态与环境监测。
 *
 * 协议与桌面客户端一致：
 *   POST /api/public/awbotdsh/login      账号密码 → 30 天会话令牌
 *   POST /enterprise/bot-hosts/pair      会话令牌 → 桌面 Bot 主机与 bot_ 令牌（同名主机轮换令牌）
 *   POST /api/v1/bind/claim              平台生成的 XXXX-XXXX 配对码 → 平台会话 + bot_ 主机令牌
 * 密码只在登录时使用一次，不落盘；会话令牌与主机令牌存本机 0600 文件。
 * 心跳负责两件事：同步平台下发的模型授权（写入 llm-pi-ai provider）与轮询 RPA 任务；
 * 平台 Agent 指令的执行桥接尚未接入，领到后按失败回执。
 * 环境监测（/api/link/env/*）检查本机运行时、随包音视频后端、渲染服务与凭据是否存在，
 * 不在本页返回密钥值；安装/升级由宿主所有者在设置页显式触发。
 */
import { randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir, hostname as osHostname } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'

/** 路由处理器收到的 Peer 作用域（由 WebServer 路由签名派生，不另外引入依赖）。 */
type Peer = Parameters<NonNullable<WebRoute['handler']>>[2]
import type {} from '@deepseek-ai/dsh-host-webserver'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { SettingsPathOp } from '@deepseek-ai/dsh-settings'
import { anyKeyConfigured, awcoinBalance, clearKey, describeKey, saveKey, testKey } from './api-key.ts'
import { EnvironmentMonitor } from './env-monitor.js'
import { markAllMessagesRead, markMessageRead, readMessageCenter } from './message-center.ts'
import { OLLAMA_PROVIDER_ID, normalizeOllamaModels, ollamaProviderProfile, writeOllamaManifest } from './ollama.js'
import { P2PEnvService, readP2PState, updateP2PState } from './p2p.js'
import { loadP2PEnvSettings } from '@deepseek-ai/dsh-p2p-core'
import type { PortReport } from './env-ports.js'
import { prependInstalledTools } from './env-probe.js'
import { envCheckTools } from './env-tools.js'
import type { EnvReport, Ipv6Check, Ipv6Gate } from './env-types.js'
import { strOf } from '../narrow.js'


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
export type PlatformModelDefaults = Partial<Record<'text' | 'vision' | 'image' | 'video' | 'asr' | 'audio', string>>

export interface PlatformModelSyncStatus {
  paired: boolean
  syncedAt: string
  providers: Array<{ id: string; key: string; name: string; models: string[] }>
  /** 平台「模型设置」按能力配置的默认模型 key。 */
  defaults: PlatformModelDefaults
  error: string
}

/** 供营销插件等本机插件按需催同步 / 读状态。 */
export interface PlatformModelService {
  sync(force?: boolean): Promise<PlatformModelSyncStatus>
  status(): PlatformModelSyncStatus
  /** 平台按能力配置的默认模型 key（未配置的能力为空）。 */
  defaults(): PlatformModelDefaults
}

/** 把本机文件放进平台数字资产，拿到可直接给模型使用的公网地址。 */
export interface PlatformAssetService {
  upload(input: { path: string; filename?: string; name?: string; type?: string }): Promise<{ id: number; url: string }>
}

type ServerProfile = {
  baseUrl: string
  username: string
  avatar: string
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
  baseUrl: '', username: '', avatar: '', userToken: '', token: '', hostId: 0, hostName: '', siteName: '', pairedAt: '',
  servers: {}, active: '',
}

function emptyState(): State {
  return { ...EMPTY, servers: {} }
}

/**
 * 平台 / 远程控件的应答：字段都按 unknown 读，用 stringOf / isRecord 收口。
 * 外部 HTTP JSON 与可选的 Remote 服务都在这个记录类型后，不让 any 进入业务分支。
 */
type JsonRecord = Record<string, unknown>

function recordOf(value: unknown): JsonRecord {
  return isRecord(value) ? value : {}
}

/** 服务器档案的字段校验：档案文件是外部输入，逐字段收口为 ServerProfile。 */
function profileOf(value: unknown): ServerProfile {
  const row = recordOf(value)
  return {
    baseUrl: stringOf(row.baseUrl),
    username: stringOf(row.username),
    avatar: stringOf(row.avatar),
    userToken: stringOf(row.userToken),
    token: stringOf(row.token),
    hostId: Number(row.hostId) || 0,
    hostName: stringOf(row.hostName),
    siteName: stringOf(row.siteName),
    pairedAt: stringOf(row.pairedAt),
  }
}

function modelDefaultsOf(value: unknown): PlatformModelDefaults {
  const raw = isRecord(value) ? value : {}
  const out: PlatformModelDefaults = {}
  for (const key of ['text', 'vision', 'image', 'video', 'asr', 'audio'] as const) {
    const model = stringOf(raw[key]).trim()
    if (model) out[key] = model
  }
  return out
}

function assetKindOf(filename: string): 'image' | 'video' | 'audio' | 'file' {
  const ext = extname(filename).toLowerCase()
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'].includes(ext)) return 'image'
  if (['.mp4', '.mov', '.webm', '.mkv', '.avi'].includes(ext)) return 'video'
  if (['.mp3', '.wav', '.m4a', '.aac', '.flac', '.opus', '.ogg'].includes(ext)) return 'audio'
  return 'file'
}

/**
 * JSON 对象判定：外部响应与档案文件都先按 unknown 收口，再经此守卫进入字段读取，
 * 不让 any 流进业务分支。
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * 把外部值写成文本。字符串原样返回，数字/布尔沿用 String 语义，
 * 对象等其它类型回退为默认值，避免 "[object Object]" 落进地址或文案。
 */
function stringOf(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  return fallback
}

/**
 * 取记录里一个可调用成员。
 * `typeof row.x === 'function'` 只把成员收窄成无签名的 `Function`，调用它仍然没有类型；
 * 这里把收窄换成显式签名，入参与返回继续按 unknown 传递。
 * @param record - 已收口的记录。
 * @param name - 成员名。
 * @returns 可调用形式；成员不是函数时为 undefined。
 */
function methodOf(record: JsonRecord, name: string): ((...args: unknown[]) => unknown) | undefined {
  const value = record[name]
  return typeof value === 'function' ? value as (...args: unknown[]) => unknown : undefined
}

let rootCtx: Context | null = null

/**
 * Remote 插件挂在根上下文上的控件面。实现来自外部包，这里只声明本文件用到的成员；
 * 成员全部可选，因为插件未就绪或版本较旧时可能缺项。
 */
interface RemoteControl {
  readonly claimBinding?: (input: { serverUrl: string; code: string }) => Promise<JsonRecord>
  readonly configure?: (input: { role: string; serverUrl: string; email: string; password: string }) => Promise<void>
  readonly activateServer?: (serverUrl: string) => Promise<void>
}

/** 读根上下文上的 Remote 控件；未提供时返回 undefined。 */
function remoteControl(): RemoteControl | undefined {
  const value: unknown = rootCtx?.get('dshRemoteControl')
  return isRecord(value) ? value : undefined
}

function dshHome(): string {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

function cleanBase(raw: unknown): string {
  const value = stringOf(raw).trim().replace(/\/+$/, '')
  if (!value) throw new Error('请填写平台地址')
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('平台地址格式不正确')
  }
  if (!/^https?:$/.test(url.protocol)) throw new Error('平台地址只支持 http/https')
  return value
}

async function browserCaps(): Promise<{ windows: Array<Record<string, unknown>>; defaultId: string }> {
  try {
    const raw: unknown = JSON.parse(await readFile(join(dshHome(), 'awbotdsh-browser', 'profiles.json'), 'utf8'))
    const record = recordOf(raw)
    const rows: unknown[] = Array.isArray(record.profiles) ? record.profiles : []
    const list = rows.slice(0, 200).map((p) => {
      const row = recordOf(p)
      return {
        id: stringOf(row.id),
        name: stringOf(row.name),
        groupName: stringOf(row.groupName),
        kernelVersion: '',
        lastOpenAt: row.lastOpenAt || null,
      }
    }).filter(p => p.id)
    return { windows: list, defaultId: stringOf(record.agentProfileId) }
  } catch {
    return { windows: [], defaultId: '' }
  }
}

let pluginCtx: Context | null = null

function apiRoot(raw: string): string {
  const base = raw.replace(/\/+$/, '')
  return /\/api\/v1$/i.test(base) ? base : base + '/api/v1'
}

async function ensurePlatformProvider(store: LinkStore, grant?: Record<string, unknown>): Promise<void> {
  const host = pluginCtx
  if (!host) return
  const status = store.status()
  const baseURL = stringOf(grant?.baseUrl) || apiRoot(status.baseUrl)
  if (!baseURL) return
  const model = stringOf(grant?.model) || 'deepseek-chat'
  const displayName = status.siteName || status.username || '平台'
  try {
    await host.settings.mutate('llm-pi-ai', [{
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
  const apiKey = stringOf(grant?.apiKey)
  if (apiKey) {
    try {
      await host.credentials.set(credentialRef('AWBOTDSH_PLATFORM_KEY'), apiKey)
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

async function readModelProviderManifest(): Promise<PlatformModelSyncStatus> {
  try {
    const parsed: unknown = JSON.parse(await readFile(modelProvidersFile(), 'utf8'))
    const raw = isRecord(parsed) ? parsed : {}
    const providers = Array.isArray(raw.providers) ? raw.providers : []
    return {
      paired: false,
      syncedAt: stringOf(raw.syncedAt),
      providers: providers.flatMap((item) => {
        const row = isRecord(item) ? item : {}
        const id = stringOf(row.id).trim()
        const key = stringOf(row.key).trim()
        if (!id || !key) return []
        return [{
          id,
          key,
          name: stringOf(row.name) || key,
          models: Array.isArray(row.models) ? row.models.map(model => stringOf(model)) : [],
        }]
      }),
      defaults: modelDefaultsOf(raw.defaults),
      error: '',
    }
  } catch {
    return { paired: false, syncedAt: '', providers: [], defaults: {}, error: '' }
  }
}

async function writeModelProviderManifest(payload: {
  syncedAt: string
  providers: PlatformModelSyncStatus['providers']
  defaults?: PlatformModelDefaults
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
  agent?: AgentInstance | undefined
}

type AgentInstance = {
  model?: { select?: (options: { provider: string; model: string }) => void }
  session?: {
    id?: unknown
    seq?: number
    meta?: { cwd?: unknown }
    header?: { cwd?: unknown }
    append?: (type: string, data: unknown) => void
  }
  status?: string
  cancel?: (reason: { kind: string }) => void
  whenIdle?: () => Promise<void>
  followup?: (message: {
    id: string
    role: string
    content: Array<{ type: string; text: string }>
    source: { kind: string }
  }) => void
}

/** 平台指令回执里的 turn/end 原因；只认本项目用到的字段。 */
interface TurnReason {
  kind?: string
  error?: { message?: unknown; code?: unknown }
}

/**
 * 把 turn/end 事件的原因收口成 TurnReason。
 * @param value - 事件里的原始 reason 成员。
 * @returns 带 kind 与 error 成员的原因；非对象应答为 null。
 */
function turnReasonOf (value: unknown): TurnReason | null {
  if (!isRecord(value)) return null
  const kind = strOf(value.kind)
  const error = recordOf(value.error)
  return {
    ...(kind ? { kind } : {}),
    error: { message: error.message, code: error.code },
  }
}

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return ''
  return content
    .filter((block): block is Record<string, unknown> => isRecord(block) && block.type === 'text')
    .map(block => stringOf(block.text))
    .join('')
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
      const raw: unknown = JSON.parse(await readFile(this.file, 'utf8'))
      if (isRecord(raw)) {
        const servers: Record<string, ServerProfile> = {}
        for (const [key, value] of Object.entries(recordOf(raw.servers))) servers[key] = profileOf(value)
        this.state = { ...EMPTY, ...profileOf(raw), servers, active: stringOf(raw.active) }
      }
    } catch {
      this.state = emptyState()
    }
    this.state.hostId = this.state.hostId || 0
    this.state.avatar = strOf(this.state.avatar)
    if (!Object.keys(this.state.servers).length && this.state.baseUrl) this.persistProfile()
    if (!this.state.active) this.state.active = this.state.baseUrl || ''
    if (this.state.userToken) void this.refreshProfile()
  }

  /** 把顶层字段写回 servers[active]，顶层字段始终是 active 档案的投影。 */
  private persistProfile(): void {
    if (!this.state.baseUrl) return
    const profile: ServerProfile = {
      baseUrl: this.state.baseUrl,
      username: this.state.username,
      avatar: this.state.avatar,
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
    this.state.avatar = profile.avatar || ''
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
      avatar: this.state.avatar,
      loggedIn: Boolean(this.state.userToken),
      paired: Boolean(this.state.token),
      hostId: this.state.hostId,
      hostName: this.state.hostName,
      siteName: this.state.siteName,
      pairedAt: this.state.pairedAt,
      active: this.state.active,
      servers: Object.values(this.state.servers).map(profile => ({
        baseUrl: profile.baseUrl,
        username: profile.username,
        siteName: profile.siteName,
        paired: Boolean(profile.token),
        active: profile.baseUrl === this.state.active,
      })),
    }
  }

  /** 平台 JSON 应答：只保证是对象，字段由调用方按需收口。 */
  private async call(pathname: string, init: RequestInit = {}, bearer = true): Promise<JsonRecord> {
    const base = this.state.baseUrl
    if (!base) throw new Error('还没有填写平台地址')
    const headers = new Headers()
    headers.set('accept', 'application/json')
    if (init.body) headers.set('content-type', 'application/json')
    if (bearer && this.state.userToken) headers.set('authorization', `Bearer ${this.state.userToken}`)
    // 调用方自带的头最后生效，与原先的对象展开顺序一致。
    for (const [key, value] of new Headers(init.headers)) headers.set(key, value)
    const res = await fetch(`${base}${pathname}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(20000),
    })
    const data: unknown = await res.json().catch((): null => null)
    if (res.status === 401) {
      this.state.userToken = ''
      this.state.token = ''
      await this.persist().catch(() => undefined)
      throw new Error('平台配对已失效，请重新完成设备绑定')
    }
    const payload = recordOf(data)
    if (!res.ok || payload.ok !== true) {
      throw new Error(stringOf(payload.message) || `平台返回 HTTP ${res.status}`)
    }
    return payload
  }

  /**
   * /AWBot：把后面的指令发到同一账号下已配对的手机，等它执行完再把结果带回 PC。
   * 手机上仍是原有的心跳领取与本地 Agent 执行，平台通道不需要新增方向。
   */
  async sendPhoneTask(
    instruction: unknown,
    signal?: AbortSignal,
  ): Promise<{ hostName: string; text: string }> {
    if (!this.state.userToken) throw new Error('请先在「设置 → 账号与余额」完成设备绑定')
    const text = stringOf(instruction).trim()
    if (!text) throw new Error('用法：/AWBot <要手机做的事>')

    const listed = await this.call('/enterprise/bot-hosts?kind=AWBOT', { method: 'GET' })
    const listedData = recordOf(listed.data)
    const hosts: unknown[] = Array.isArray(listedData.list) ? listedData.list : []
    if (!hosts.length) {
      throw new Error('还没有配对的 AWBot 手机，请先在「设置 → 账号与余额」里用手机扫码配对')
    }
    const rows = hosts.map(host => recordOf(host))
    const isOnline = (row: JsonRecord): boolean => row.online === true || row.status === 'ONLINE'
    const host = rows.find(isOnline) ?? rows[0] ?? {}
    const hostName = stringOf(host.name) || 'AWBot 手机'
    const online = isOnline(host)

    const sent = await this.call(
      `/enterprise/bot-hosts/${Number(host.id)}/send`,
      { method: 'POST', body: JSON.stringify({ text }) },
    )
    const commandCode = stringOf(recordOf(recordOf(sent.data).command).commandCode)
    if (!commandCode) return { hostName, text: `已下发到「${hostName}」` }
    if (!online) {
      return { hostName, text: `已排队：手机「${hostName}」上线后会执行这条指令。` }
    }

    const deadline = Date.now() + 10 * 60_000
    while (Date.now() < deadline) {
      if (signal?.aborted) throw new Error('已取消等待手机执行')
      await new Promise(resolve => setTimeout(resolve, 2000))
      const conversation = await this.call(
        `/enterprise/bot-hosts/${Number(host.id)}/conversation`,
        { method: 'GET' },
      )
      const conversationData = recordOf(conversation.data)
      const commands: unknown[] = Array.isArray(conversationData.commands) ? conversationData.commands : []
      const row = commands.map(item => recordOf(item)).find(item => item.commandCode === commandCode)
      if (!row) continue
      const status = stringOf(row.status)
      if (status === 'DONE') {
        return {
          hostName,
          text: stringOf(row.resultText) || stringOf(row.text) || '手机已执行完成',
        }
      }
      if (status === 'FAILED' || status === 'CANCELED' || status === 'TIMEOUT') {
        throw new Error(
          `手机「${hostName}」${status === 'FAILED' ? '执行失败' : status === 'CANCELED' ? '已取消' : '执行超时'}：${stringOf(row.error) || stringOf(row.resultText) || status}`,
        )
      }
    }
    throw new Error(`等待手机「${hostName}」执行超时（10 分钟）`)
  }

  /**
   * 一次绑定：URL + 平台配对码。Remote 插件在同一 Server 上注册 host/client，
   * 平台内部解析顺带登记 Bot 主机并返回令牌；配对码由平台生成，客户端只负责输入。
   */
  async claim(baseUrl: unknown, code: unknown) {
    const url = cleanBase(baseUrl)
    const value = stringOf(code).trim().toUpperCase()
    if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(value)) throw new Error('请输入 XXXX-XXXX 格式的绑定码')
    const control = remoteControl()
    if (typeof control?.claimBinding !== 'function') {
      throw new Error('Remote 插件未就绪，请重启客户端后重试')
    }
    const result = await control.claimBinding({ serverUrl: url, code: value })
    const bot = recordOf(result.bot)
    this.state.baseUrl = url
    this.state.username = stringOf(result.displayName) || stringOf(result.account)
    this.state.siteName = stringOf(result.siteName)
    this.state.userToken = stringOf(result.platformToken)
    this.state.token = stringOf(bot.token)
    this.state.hostId = Number(bot.hostId) || 0
    this.state.hostName = stringOf(bot.hostName)
    this.state.pairedAt = new Date().toISOString()
    this.persistProfile()
    await this.persist()
    await ensurePlatformProvider(this)
    void this.refreshProfile()
    void this.syncModelChannels(true)
    if (this.state.token) this.startHeartbeat()
    return this.status()
  }

  /**
   * 平台账号密码登录：平台会话令牌 + 桌面 Bot 主机令牌一次拿到。
   * Remote 主机授权属于附加能力，失败不阻断平台绑定。
   */
  async login(baseUrl: unknown, username: unknown, password: unknown) {
    const url = cleanBase(baseUrl)
    const account = stringOf(username).trim()
    const secret = typeof password === 'string' ? password : ''
    if (!account) throw new Error('请填写平台账号')
    if (!secret) throw new Error('请填写平台密码')
    const response = await fetch(`${url}/api/public/awbotdsh/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ username: account, password: secret }),
      signal: AbortSignal.timeout(20000),
    })
    const payload = recordOf(await response.json().catch((): null => null))
    const platformToken = stringOf(payload.token)
    if (!response.ok || payload.ok !== true || !platformToken) {
      throw new Error(stringOf(payload.message) || '平台账号或密码不正确')
    }
    const control = remoteControl()
    if (typeof control?.configure === 'function') {
      try {
        await control.configure({ role: 'host', serverUrl: url, email: account, password: secret })
      } catch {
        /* 平台登录已成功：远程主机通道未授权时仍可用平台功能 */
      }
    }
    const host = await this.attachLoginHost(url, platformToken)
    const hostRow = recordOf(host.host)
    this.state.baseUrl = url
    this.state.username = stringOf(recordOf(payload.user).username) || account
    this.state.avatar = stringOf(recordOf(payload.user).avatar)
    this.state.userToken = platformToken
    this.state.token = host.token
    this.state.hostId = Number(hostRow.id) || 0
    this.state.hostName = stringOf(hostRow.name)
    this.state.siteName = stringOf(recordOf(payload.site).name)
    this.state.pairedAt = new Date().toISOString()
    this.persistProfile()
    await this.persist()
    await ensurePlatformProvider(this)
    void this.syncModelChannels(true)
    if (this.state.token) this.startHeartbeat()
    return this.status()
  }

  /** 同名桌面主机复用并轮换令牌，避免重复登录触发唯一键冲突。 */
  private async attachLoginHost(baseUrl: string, platformToken: string): Promise<{ host: JsonRecord; token: string }> {
    const name = `${osHostname()} · AWBotDSH`
    const auth = { authorization: `Bearer ${platformToken}` }
    const paired = await fetch(`${baseUrl}/enterprise/bot-hosts/pair`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        name,
        platform: process.platform,
        clientKind: 'DESKTOP',
        deviceInfo: { hostname: osHostname(), platform: process.platform },
      }),
      signal: AbortSignal.timeout(20000),
    })
    const payload = recordOf(await paired.json().catch((): null => null))
    const pairedData = recordOf(payload.data)
    if (paired.ok && payload.code === 0 && pairedData.token) {
      return { host: recordOf(pairedData.host), token: stringOf(pairedData.token) }
    }
    const listed = await fetch(`${baseUrl}/enterprise/bot-hosts?kind=DESKTOP`, {
      headers: { ...auth, accept: 'application/json' },
      signal: AbortSignal.timeout(20000),
    })
    const listPayload = recordOf(await listed.json().catch((): null => null))
    const listData = recordOf(listPayload.data)
    const rows: unknown[] = Array.isArray(listData.list) ? listData.list : []
    const existing = rows.map(row => recordOf(row)).find(row => stringOf(row.name) === name)
    if (!existing) throw new Error(stringOf(payload.message) || '平台主机创建失败')
    const rotated = await fetch(`${baseUrl}/enterprise/bot-hosts/${Number(existing.id)}/rotate-token`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json', accept: 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(20000),
    })
    const rotatedPayload = recordOf(await rotated.json().catch((): null => null))
    const rotatedData = recordOf(rotatedPayload.data)
    if (!rotated.ok || rotatedPayload.code !== 0 || !stringOf(rotatedData.token)) {
      throw new Error(stringOf(rotatedPayload.message) || '平台主机令牌获取失败')
    }
    return { host: existing, token: stringOf(rotatedData.token) }
  }

  /** 上传本机文件到平台数字资产，返回模型可直接读取的公网地址。 */
  async uploadAsset(input: { path: string; filename?: string; name?: string; type?: string }): Promise<{ id: number; url: string }> {
    const base = this.state.baseUrl
    if (!base) throw new Error('还没有绑定平台：请先在「设置 → 账号与余额」完成设备绑定')
    if (!this.state.userToken) throw new Error('平台登录已失效：请重新登录或完成设备绑定后再上传素材')
    const filePath = stringOf(input.path).trim()
    if (!filePath) throw new Error('缺少要上传的本机文件')
    const filename = stringOf(input.filename) || basename(filePath)
    const bytes = await readFile(filePath)
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(bytes)]), filename)
    form.append('type', input.type || assetKindOf(filename))
    if (input.name) form.append('name', input.name)
    const response = await fetch(`${base}/enterprise/content/digital-assets/upload`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.state.userToken}`, accept: 'application/json' },
      body: form,
      signal: AbortSignal.timeout(120_000),
    })
    const payload = recordOf(await response.json().catch((): null => null))
    const assetData = recordOf(payload.data)
    const assetUrl = stringOf(assetData.url)
    if (!response.ok || payload.code !== 0 || !assetUrl) {
      throw new Error(stringOf(payload.message) || '数字资产上传失败：请确认平台数字资产存储已启用，或在「应用设置 → API 与平台连接」重新配对')
    }
    return { id: Number(assetData.id) || 0, url: assetUrl }
  }

  /** 用平台会话读取昵称、头像与站点名，补充旧档案缺失的资料。 */
  async refreshProfile(): Promise<void> {
    if (!this.state.baseUrl || !this.state.userToken) return
    try {
      const response = await fetch(`${this.state.baseUrl}/api/public/awbotdsh/session`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.state.userToken}`, accept: 'application/json' },
        signal: AbortSignal.timeout(15000),
      })
      const payload = recordOf(await response.json().catch((): null => null))
      if (!response.ok || payload.ok !== true) return
      const username = stringOf(recordOf(payload.user).username)
      const avatar = stringOf(recordOf(payload.user).avatar)
      const siteName = stringOf(recordOf(payload.site).name)
      if (username === this.state.username && avatar === this.state.avatar && siteName === this.state.siteName) return
      if (username) this.state.username = username
      this.state.avatar = avatar
      if (siteName) this.state.siteName = siteName
      this.persistProfile()
      await this.persist()
    } catch {
      /* 平台离线时保留旧资料 */
    }
  }

  /**
   * 提交 AWBotDSH 建议：平台保存后投递到管理员 AI 客服，本机只转发。
   * @param module - 建议功能模块。
   * @param content - 建议内容。
   * @param clientRequestId - 同一次提交的重试键，避免重复建会话消息。
   */
  async suggest(module: unknown, content: unknown, clientRequestId: unknown): Promise<unknown> {
    const moduleValue = stringOf(module).trim().slice(0, 80)
    const contentValue = stringOf(content).trim().slice(0, 4000)
    if (!this.state.baseUrl || !this.state.userToken) {
      throw new Error('请先在「设置 → 账号与余额」完成设备绑定后再提建议')
    }
    if (!moduleValue) throw new Error('请填写建议功能模块')
    if (!contentValue) throw new Error('请填写建议内容')
    const requestId = typeof clientRequestId === 'string' ? clientRequestId.trim().slice(0, 64) : ''
    const response = await fetch(`${this.state.baseUrl}/enterprise/feedback/suggestions`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: `Bearer ${this.state.userToken}`,
      },
      body: JSON.stringify({
        module: moduleValue,
        content: contentValue,
        ...(requestId ? { clientRequestId: requestId } : {}),
      }),
      signal: AbortSignal.timeout(20_000),
    })
    const payload = recordOf(await response.json().catch((): null => null))
    if (response.status === 401) {
      this.state.userToken = ''
      this.state.token = ''
      await this.persist().catch(() => undefined)
      throw new Error('平台配对已失效，请重新完成设备绑定')
    }
    if (!response.ok || payload.code !== 0) {
      throw new Error(stringOf(payload.message) || `平台返回 HTTP ${response.status}`)
    }
    return payload.data
  }

  /** 切换已绑定服务器：恢复该档案并让 Remote 插件切到同一 origin。 */
  async switchServer(baseUrl: unknown) {
    const base = cleanBase(baseUrl)
    this.activateProfile(base)
    await this.persist()
    const control = remoteControl()
    if (typeof control?.activateServer === 'function') await control.activateServer(base)
    this.stopHeartbeat()
    if (this.state.token) {
      void this.syncModelChannels(true)
      this.startHeartbeat()
    }
    return this.status()
  }

  /** 解绑当前服务器档案；还有其它档案时自动切到第一台。 */
  async unbind() {
    const base = this.state.baseUrl
    if (base) {
      const next = { ...this.state.servers }
      // 键是运行时拿到的服务器地址，只能动态删除。
      // oxlint-disable-next-line typescript/no-dynamic-delete -- 档案键来自用户输入的服务器地址。
      delete next[base]
      this.state.servers = next
    }
    const first = Object.values(this.state.servers)[0]
    await this.clearModelChannels()
    if (first) {
      this.activateProfile(first.baseUrl)
      const control = remoteControl()
      if (typeof control?.activateServer === 'function') await control.activateServer(first.baseUrl)
      void this.syncModelChannels(true)
    } else {
      this.state = emptyState()
      this.stopHeartbeat()
    }
    await this.persist()
    return this.status()
  }

  private modelSync: PlatformModelSyncStatus = { paired: false, syncedAt: '', providers: [], defaults: {}, error: '' }
  private lastModelSyncAt = 0

  private async botCall(pathname: string): Promise<JsonRecord> {
    const base = this.state.baseUrl
    if (!base) throw new Error('还没有填写平台地址')
    const res = await fetch(`${base}${pathname}`, {
      headers: { accept: 'application/json', 'x-bot-token': this.state.token },
      redirect: 'manual',
      signal: AbortSignal.timeout(45_000),
    })
    const data = recordOf(await res.json().catch((): null => null))
    if (res.status === 401) {
      throw new Error('主机令牌已失效，请重新配对')
    }
    if (!res.ok || data.ok !== true) {
      throw new Error(stringOf(data.message) || `平台返回 HTTP ${res.status}`)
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
      this.modelSync = { paired: false, syncedAt: '', providers: [], defaults: {}, error: '' }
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
      const ops: SettingsPathOp[] = []
      for (const item of raw) {
        const channel = recordOf(item)
        const key = stringOf(channel.key).trim()
        const baseUrl = stringOf(channel.baseUrl).trim()
        const apiKey = stringOf(channel.apiKey).trim()
        const models: string[] = Array.isArray(channel.models)
          ? channel.models.map(model => stringOf(model).trim()).filter(Boolean).slice(0, 200)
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
            displayName: `平台 · ${stringOf(channel.name) || key}`,
            apiKeyEnv: ref,
            api: channel.protocol === 'anthropic' ? 'anthropic-messages' : 'openai-completions',
            baseURL: baseUrl,
            models: models.map(model => ({ id: model, name: model })),
          },
        })
        next.push({ id, key, name: stringOf(channel.name) || key, models })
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
      const defaults = modelDefaultsOf(data.defaults)
      await writeModelProviderManifest({ syncedAt, providers: next, defaults })
      this.modelSync = { paired: true, syncedAt, providers: next, defaults, error: '' }
    } catch (error: unknown) {
      this.modelSync = {
        ...this.modelSync,
        paired: true,
        error: stringOf(error instanceof Error ? error.message : error) || '同步失败',
      }
      pluginCtx?.logger.warn(`平台模型配置同步失败：${this.modelSync.error}`)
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
    await writeModelProviderManifest({ syncedAt: '', providers: [], defaults: {} }).catch(() => undefined)
    this.modelSync = { paired: false, syncedAt: '', providers: [], defaults: {}, error: '' }
    this.lastModelSyncAt = 0
  }

  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  startHeartbeat(): void {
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
        const grant = recordOf(data.modelGrant)
        if (grant.baseUrl && grant.model) {
          await mkdir(dirname(join(dshHome(), 'awbotdsh-link', 'model.json')), { recursive: true })
          await writeFile(join(dshHome(), 'awbotdsh-link', 'model.json'), JSON.stringify(grant, null, 2), { mode: 0o600 })
          await ensurePlatformProvider(this, grant)
        }
        // 平台模型设置变化时（授权指纹变了）立即重同步全部渠道
        if (data.grantUnchanged === false) void this.syncModelChannels(true)
      }
      const commands: unknown[] = Array.isArray(data.commands) ? data.commands : []
      if (commands.length) this.enqueue(commands.map(command => recordOf(command) as PlatformCommand))
      if (Array.isArray(data.stop)) this.cancel(data.stop.map(code => stringOf(code)))
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : ''
      if (message.includes('配对已失效')) this.stopHeartbeat()
    }
  }

  private enqueue(commands: PlatformCommand[]): void {
    for (const command of commands) {
      if (!command.commandCode) continue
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
        const command = this.queue.shift()
        if (!command) continue
        await this.execute(command)
      }
    } finally {
      this.draining = false
      if (this.queue.length) void this.drain()
    }
  }

  private async readGrant(): Promise<JsonRecord | null> {
    try {
      const parsed: unknown = JSON.parse(await readFile(join(dshHome(), 'awbotdsh-link', 'model.json'), 'utf8'))
      return isRecord(parsed) ? parsed : null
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
      return data.cancelRequested === true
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
        text: stringOf(outcome.text).slice(0, 20000),
        errorMessage: stringOf(outcome.errorMessage).slice(0, 500),
        failReason: stringOf(outcome.failReason).slice(0, 64),
        acpSessionId: stringOf(outcome.sessionId).slice(0, 80),
        effectiveWorkspace: stringOf(outcome.workspace).slice(0, 300),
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
    let timer: ReturnType<typeof setTimeout> | null = null
    let flushTimer: ReturnType<typeof setTimeout> | null = null
    let sessionId = ''
    let workspace = stringOf(command.cwd)
    let progress = ''
    let finalText = ''
    let turnReason: TurnReason | null = null
    // 只在事件回调里赋值：用函数读取，避免 TypeScript 把变量在回调外收窄成 null。
    const reason = (): TurnReason | null => turnReason
    // flushTimer 只在 schedule 的回调里赋值：同样用函数读取，避免收窄成 null。
    const pendingFlush = (): ReturnType<typeof setTimeout> | null => flushTimer
    try {
      if (!ctx) throw new Error('DSH 宿主上下文不可用')
      const agents: unknown = ctx.get('agents')
      if (!isRecord(agents) || typeof agents.create !== 'function') throw new Error('当前 DSH 没有可用的 Agent 服务')
      const grant = await this.readGrant()
      let selection: { provider?: string; model?: string } | undefined
      if (grant?.model) selection = { provider: 'awbotdsh-platform', model: stringOf(grant.model) }
      else {
        try {
          const defaults: unknown = ctx.get('agentDefaultModel')
          const currentSelection = isRecord(defaults) ? methodOf(defaults, 'currentSelection') : undefined
          if (currentSelection) {
            const raw = recordOf(currentSelection())
            const provider = strOf(raw.provider)
            const model = strOf(raw.model)
            selection = { ...(provider ? { provider } : {}), ...(model ? { model } : {}) }
          }
        } catch {
          selection = undefined
        }
      }
      const agentOptions = selection?.provider && selection.model
        ? { provider: selection.provider, model: selection.model }
        : undefined
      const createAgent = agents.create as (options: Record<string, unknown>) => Promise<unknown>
      const create = (cwd: string | undefined, withModel: boolean): Promise<unknown> => createAgent({
        sessionId: `session-${randomUUID()}`,
        ...(cwd ? { meta: { cwd } } : {}),
        ...(withModel && agentOptions ? { agentOptions } : {}),
        signal: entry.controller.signal,
        setup: (_agentCtx: unknown, raw: unknown) => {
          try {
            const agent = recordOf(raw)
            const model = recordOf(agent.model)
            const select = methodOf(model, 'select')
            if (withModel && agentOptions && select) select(agentOptions)
          } catch {
            /* 平台 provider 尚未写入时沿用默认模型 */
          }
        },
      })
      sessionId = `session-${randomUUID()}`
      let handle: unknown
      const attempts: Array<{ cwd?: string; withModel: boolean }> = [
        ...(workspace ? [{ cwd: workspace, withModel: Boolean(agentOptions) }] : []),
        { withModel: Boolean(agentOptions) },
        ...(agentOptions ? [{ withModel: false }] : []),
      ]
      let lastError: unknown
      for (const attempt of attempts) {
        try {
          handle = await create(attempt.cwd, attempt.withModel)
          break
        } catch (error: unknown) {
          lastError = error
        }
      }
      if (!handle) throw lastError instanceof Error ? lastError : new Error(stringOf(lastError) || '无法创建 Agent 会话')
      const handleRow = recordOf(handle)
      const agent = recordOf(handleRow.agent)
      const agentSession = recordOf(agent.session)
      sessionId = stringOf(agentSession.id) || stringOf(handleRow.sessionId) || sessionId
      entry.agent = agent
      workspace = workspace || stringOf(recordOf(agentSession.meta).cwd) || stringOf(recordOf(agentSession.header).cwd)
      try {
        const presets: unknown = ctx.get('permissionPresets')
        const preset = command.mode === 'allow-all' ? 'danger-full-access'
          : command.mode === 'deny' ? 'read-only' : 'workspace-write'
        if (isRecord(presets)) methodOf(presets, 'set')?.(agent.session, preset)
        // 平台指令无人值守，审批开着会永远等不到人：一律 never，靠沙箱边界兜底。
        methodOf(agentSession, 'append')?.('approval/policy', { policy: 'never' })
      } catch {
        /* 权限服务不可用时沿用会话默认 */
      }
      const cancelAgent = (): void => {
        try {
          methodOf(agent, 'cancel')?.({ kind: 'user' })
        } catch {
          /* 已结束 */
        }
      }
      const timeoutSec = Math.max(10, Number(command.timeoutSec) || 600)
      timer = setTimeout(() => {
        entry.timedOut = true
        cancelAgent()
      }, timeoutSec * 1000)
      const flush = async (force = false): Promise<void> => {
        const chunk = progress
        if (!chunk) return
        progress = ''
        const cancelRequested = await this.sendProgress(command.commandCode, chunk, sessionId)
        if (cancelRequested && !entry.canceled) {
          entry.canceled = true
          cancelAgent()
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
      const offStream = ctx.on('agent/assistant-stream', (payload: unknown) => {
        const row = recordOf(payload)
        if (row.agent !== agent.session || recordOf(row.frame).type !== 'chunk') return
        const chunk = recordOf(recordOf(row.frame).chunk)
        if (chunk.type === 'text-delta' && chunk.text) {
          progress += stringOf(chunk.text)
          schedule()
        }
      })
      if (typeof offStream === 'function') cleanups.push(() => { (offStream as () => void)() })
      const offSession = ctx.on('session/event', (session: unknown, event: unknown) => {
        if (session !== agent.session) return
        const row = recordOf(event)
        const data = recordOf(row.data)
        if (row.type === 'assistant/message') {
          finalText = textOf(recordOf(data.message).content) || finalText
        } else if (row.type === 'tool/call') {
          progress += `\n• ${stringOf(data.name) || '工具'}\n`
          schedule()
        } else if (row.type === 'turn/end') {
          turnReason = turnReasonOf(data.reason)
        }
      })
      if (typeof offSession === 'function') cleanups.push(() => { (offSession as () => void)() })
      if (await this.sendProgress(command.commandCode, `${stringOf(command.title) || '平台指令'}：开始执行\n`, sessionId)) {
        entry.canceled = true
        cancelAgent()
      }
      const followup = methodOf(agent, 'followup')
      if (!followup) throw new Error('当前 DSH 的 Agent 不支持追加消息')
      followup({
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text: stringOf(command.instruction) }],
        source: { kind: 'user' },
      })
      const subagents: unknown = ctx.get('subagents')
      const waitForTreeWork = isRecord(subagents) ? methodOf(subagents, 'waitForTreeWork') : undefined
      for (;;) {
        const whenIdle = methodOf(agent, 'whenIdle')
        if (!whenIdle) break
        await whenIdle()
        const idleSeq = agentSession.seq
        const treeBusy = waitForTreeWork ? Boolean(await waitForTreeWork(agent)) : false
        if (!treeBusy && agent.status === 'idle' && agentSession.seq === idleSeq) break
      }
      const pending = pendingFlush()
      if (pending) {
        clearTimeout(pending)
        flushTimer = null
      }
      await flush()
      try {
        const sessions: unknown = ctx.get('sessions')
        if (isRecord(sessions) && typeof sessions.flush === 'function') await (sessions.flush as (target: unknown) => Promise<void>)(agent.session)
      } catch {
        /* 落盘失败不影响本次回执 */
      }
      const canceled = !entry.timedOut && (entry.canceled || reason()?.kind === 'aborted')
      const ok = !canceled && reason()?.kind === 'completed'
      let errorMessage = ''
      if (!ok && !canceled) {
        errorMessage = entry.timedOut
          ? `执行超时（${timeoutSec} 秒）`
          : reason()?.kind === 'error'
            ? stringOf(reason()?.error?.message) || '执行失败'
            : reason()?.kind
              ? `执行未完成：${reason()?.kind}`
              : '执行未返回结果'
      }
      await this.finish(command, {
        ok,
        canceled,
        text: finalText || progress,
        errorMessage,
        failReason: entry.timedOut
          ? 'TIMEOUT'
          : canceled
            ? 'CANCELED'
            : reason()?.kind === 'error' ? stringOf(reason()?.error?.code) : '',
        workspace,
        sessionId,
      })
    } catch (error: unknown) {
      await this.finish(command, {
        ok: false,
        canceled: entry.canceled,
        text: finalText,
        errorMessage: stringOf(error instanceof Error ? error.message : error) || '执行失败',
        failReason: entry.timedOut ? 'TIMEOUT' : entry.canceled ? 'CANCELED' : '',
        workspace,
        sessionId,
      })
    } finally {
      if (timer) clearTimeout(timer)
      const tailFlush = pendingFlush()
      if (tailFlush) clearTimeout(tailFlush)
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

  async createQr(): Promise<JsonRecord> {
    if (!this.state.token) throw new Error('请先完成设备绑定')
    return this.call('/api/public/awbotdsh/pair/qr/create', {
      method: 'POST',
      headers: { 'x-bot-token': this.state.token },
      body: JSON.stringify({ siteUrl: this.state.baseUrl }),
    }, false)
  }

  async phones(): Promise<JsonRecord> {
    if (!this.state.token) throw new Error('请先完成设备绑定')
    return this.call('/api/public/awbotdsh/peers/phones', {
      method: 'GET',
      headers: { 'x-bot-token': this.state.token },
    }, false)
  }

  async sendPhone(hostId: unknown, text: unknown): Promise<JsonRecord> {
    if (!this.state.token) throw new Error('请先完成设备绑定')
    return this.call('/api/public/awbotdsh/peers/phones/send', {
      method: 'POST',
      headers: { 'x-bot-token': this.state.token },
      body: JSON.stringify({ hostId: Number(hostId) || 0, text: strOf(text) }),
    }, false)
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    this.heartbeatTimer = null
  }

  async logout() {
    this.cancel([...this.active.keys(), ...this.queue.map(row => row.commandCode)])
    this.stopHeartbeat()
    await this.goPlatformOffline()
    await this.clearModelChannels()
    this.state = emptyState()
    await this.persist()
    return this.status()
  }

  /** 退出前把本机主机置为离线，免得平台台账停在在线；平台不可达不阻断本机退出。 */
  private async goPlatformOffline(): Promise<void> {
    if (!this.state.baseUrl || !this.state.token) return
    await this.call('/api/public/awbotdsh/logout', {
      method: 'POST',
      headers: { 'x-bot-token': this.state.token },
      body: '{}',
    }).catch(() => undefined)
  }
}

async function readBody(req: IncomingMessage): Promise<JsonRecord> {
  return new Promise((resolveBody) => {
    let raw = ''
    req.on('data', (chunk: Buffer) => {
      raw += chunk.toString('utf8')
      if (raw.length > 1024 * 1024) req.destroy()
    })
    req.on('end', () => {
      try {
        const value: unknown = JSON.parse(raw || '{}')
        resolveBody(isRecord(value) ? value : {})
      } catch {
        resolveBody({})
      }
    })
    req.on('error', () => { resolveBody({}) })
  })
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}

export async function apply(ctx: Context): Promise<void> {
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
    sync: (force = true) => store.syncModelChannels(force),
    status: () => store.modelSyncStatus(),
    defaults: () => store.modelSyncStatus().defaults,
  }))
  // 音视频创作需要给模型一个公网地址时，直接放平台数字资产，不再要求用户配置 TOS。
  ctx.effect(() => ctx.provide('awbotdshPlatformAssets', {
    upload: (input: { path: string; filename?: string; name?: string; type?: string }) => store.uploadAsset(input),
  }))
  ctx.inject(['settings', 'credentials'], (child: Context) => { pluginCtx = child })
  // 环境级 P2P 配置：一份共享配置，供其它插件与技能发现和调用。
  void loadP2PEnvSettings().then((initial) => {
    ctx.plugin(P2PEnvService, initial)
  }).catch(() => undefined)
  ctx.inject(['tools'], (child: Context) => {
    for (const definition of envCheckTools(envMonitor)) {
      child.effect(() => child.tools.register(definition))
    }
  })
  if (store.status().paired) store.startHeartbeat()

  ctx.inject(['webServer'], (child: Context) => {
    // 统一前缀为主，旧路径保留兼容。
    for (const routePath of ['/api/platform/link', '/api/link']) child.webServer.register({
      kind: 'prefix',
      path: routePath,
      auth: 'required',
      handler: async (req: IncomingMessage, res: ServerResponse, peer?: Peer) => {
        try {
          const url = new URL(req.url || '/', 'http://local')
          const action = url.pathname.slice(routePath.length + 1)
          if ((action.startsWith('env/') || action.startsWith('key-') || action === 'awcoin-balance' || action === 'feedback-send'
              || action === 'messages' || action.startsWith('messages/'))
            && peer?.principal.kind !== 'owner') {
            sendJson(res, 403, { error: '仅宿主所有者可访问该接口' }); return
          }
          const data: JsonRecord = req.method === 'POST' ? await readBody(req) : {}
          let result: unknown
          if (action === 'status') result = store.status()
          else if (action === 'login') result = await store.login(data.baseUrl, data.username, data.password)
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
          else if (action === 'feedback-send') result = await store.suggest(data.module, data.content, data.clientRequestId)
          else if (action === 'messages') result = await readMessageCenter(ctx)
          else if (action === 'messages/read') result = await markMessageRead(ctx, stringOf(data.id)).then(() => ({ read: true }))
          else if (action === 'messages/read-all') result = await markAllMessagesRead(ctx)
          else if (action === 'awcoin-balance') result = await awcoinBalance(ctx)
          else if (action === 'env/install') {
            const id = stringOf(data.id).trim()
            if (!id) throw new Error('缺少安装项 id')
            result = { ok: true, ...(await envMonitor.install(id, AbortSignal.timeout(15 * 60_000))) }
          }
          else if (action === 'env/ollama') result = await envMonitor.ollama()
          else if (action === 'env/p2p') result = await readP2PState(ctx)
          else if (action === 'env/p2p/save') result = await updateP2PState(ctx, data)
          else if (action === 'env/ollama/start') result = await envMonitor.startOllama()
          else if (action === 'env/ollama/pull') {
            const model = stringOf(data.model).trim()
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
          else { sendJson(res, 404, { error: '接口不存在' }); return }
          sendJson(res, 200, result); return
        } catch (error: unknown) {
          sendJson(res, 400, { error: stringOf(error instanceof Error ? error.message : error) || '请求失败' }); return
        }
      },
    })
    child.effect(() => child.webServer.register({
      kind: 'exact',
      path: '/api/awbotdsh/welcome',
      auth: 'required',
      handler: async (_req: IncomingMessage, res: ServerResponse, peer?: Peer) => {
        if (peer?.principal.kind !== 'owner') { sendJson(res, 403, { ok: false }); return }
        let keyConfigured = false
        try {
          keyConfigured = await anyKeyConfigured(ctx)
        } catch {
          /* 查询失败按未配置返回，前端会继续重试 */
        }
        sendJson(res, 200, { ok: true, keyConfigured })
      },
    }))
  })
  // “+”菜单 → 指令：手机任务。选中后输入 /AWBot <指令>，由 Host 半转发给手机，
  // 手机执行完再把结果作为这条命令的输出带回 PC。
  ctx.inject(['commands'], (child: Context) => child.effect(() => {
    const commands: unknown = child.get('commands')
    if (!isRecord(commands) || typeof commands.register !== 'function') return () => undefined
    const register = commands.register as (definition: Record<string, unknown>) => (() => void) | undefined
    const dispose = register({
      definitionId: 'awbotdsh:phone-task',
      name: 'AWBot',
      description: '手机任务：把后面的指令同步到已配对的 AWBot 手机执行',
      input: { hint: '要手机做的事' },
      recordInput: true,
      handler: async (invocation: unknown) => {
        const row = recordOf(invocation)
        const signal = row.signal instanceof AbortSignal ? row.signal : undefined
        try {
          const result = await store.sendPhoneTask(row.rawInput, signal)
          return { kind: 'success', text: result.text }
        } catch (error: unknown) {
          return { kind: 'error', text: stringOf(error instanceof Error ? error.message : error) }
        }
      },
    })
    return () => dispose?.()
  }))

  ctx.effect(() => () => { store.stopAll() })
}
