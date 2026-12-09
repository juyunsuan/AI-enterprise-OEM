import type { Context } from '@deepseek-ai/cordis'
import { credentialRef, resolveCredentialRef } from '@deepseek-ai/dsh-credentials'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { DeviceTokenVault } from './vault.js'
import { ipv6GateFailure, type SmallWorldIpv6Gate } from './ipv6-gate.js'
import { createPetAdapter } from './pet-adapter.js'
import { createMailWiring, startMailTimer, type MailWiring } from './mail-wiring.js'
import * as p2pCore from '@deepseek-ai/dsh-p2p-core'

export interface SmallWorldRuntime {
  init(): Promise<SmallWorldRuntime>
  status(): unknown
  pair(code: string, name: string): Promise<unknown>
  open(): Promise<unknown>
  close(): Promise<unknown>
  setVisibility(value: string): Promise<unknown>
  backup(destination: string, password: string): Promise<unknown>
  restoreInspect(filename: string, password: string): Promise<unknown>
  restore(filename: string, password: string, confirmation: string): Promise<unknown>
  network(): Promise<unknown>
  listChats(input: Record<string, unknown>): unknown
  drive(action: string, input?: Record<string, unknown>): unknown
  social(action: string, input?: Record<string, unknown>): Promise<unknown>
  themes(): unknown
  setTheme(id: string): unknown
  importTheme(content: string): unknown
  themeTemplate(): unknown
  mailbox(action: string, input?: Record<string, unknown>): Promise<unknown>
  startLive(options?: Record<string, unknown>): Promise<unknown>
  stopLive(sessionId?: string): Promise<unknown>
  liveAccess(): Promise<{ token: string; port: number }>
  obsSetup(input?: { host?: string }): unknown
  whipState(): unknown
  whipStop(): unknown
  exportSource(destination: string): Promise<unknown>
  shutdown(): Promise<void>
}

export interface SmallWorldContent {
  id: string
  kind: string
  title: string
  body: string
  visibility: string
  updated_at: number
}

export interface SmallWorldFile {
  id: string
  size: number
  mime: string
  created_at: number
}

export interface SmallWorldChannel {
  id: string
  name: string
  icon: string | null
  custom: number
}

export interface SmallWorldChatThread {
  id: string
  kind: string
  message_count: number
  last_message_at: number | null
}

export interface SmallWorldHome {
  name: string
  visibility: string
  contents: SmallWorldContent[]
  gallery: SmallWorldContent[]
  files: SmallWorldFile[]
  driveTotal: number
  channels: SmallWorldChannel[]
  chats: SmallWorldChatThread[]
  live: { active?: boolean; mode?: string | null; supported?: boolean; message?: string }
}

type RuntimeStore = {
  setting(key: string, fallback?: string): string | null
  setSetting(key: string, value: string): void
  list(kind: string): SmallWorldContent[]
  db: { prepare(sql: string): { all(): unknown[]; get(): unknown } }
}

type NetworkReport = {
  globalAddresses?: unknown
  preferredAddress?: unknown
}

type RuntimeWithStore = SmallWorldRuntime & {
  store: RuntimeStore
  room?: { status?: SmallWorldHome['live'] }
  live?: { status?: SmallWorldHome['live'] }
}

const RUNTIME_ROOT = new URL('../runtime/', import.meta.url)
const DATA_DIR = process.env.AWBOT_SMALL_WORLD_DATA_DIR || path.join(process.env.APPDATA || process.env.HOME || process.cwd(), 'AWBotDSH', 'data', 'plugins', 'xiaoshijie')

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

async function diagnoseRuntimeAddress(runtime: SmallWorldRuntime): Promise<unknown> {
  const report = await runtime.network() as NetworkReport
  const addresses = Array.isArray(report.globalAddresses)
    ? report.globalAddresses.filter((value): value is string => typeof value === 'string')
    : []
  const store = (runtime as RuntimeWithStore).store
  const configured = store.setting('ipv6')
  if (configured && addresses.includes(configured)) return report
  const preferred = report.preferredAddress
  if (typeof preferred === 'string' && addresses.includes(preferred)) store.setSetting('ipv6', preferred)
  return report
}

async function openRuntime(runtime: SmallWorldRuntime): Promise<unknown> {
  await diagnoseRuntimeAddress(runtime)
  // Upstream stores its open flag on the instance, shadowing the prototype method.
  const open = (Object.getPrototypeOf(runtime) as { open?: (this: SmallWorldRuntime) => Promise<unknown> }).open
  return typeof open === 'function' ? open.call(runtime) : runtime.open()
}

async function readHome(runtime: SmallWorldRuntime): Promise<SmallWorldHome> {
  const target = runtime as RuntimeWithStore
  const chats = await runtime.listChats({}) as { threads?: SmallWorldChatThread[] }
  let driveTotal = 0
  try {
    const row = target.store.db.prepare('SELECT COUNT(*) AS count FROM drive_items WHERE trashed_at IS NULL').get() as { count?: number } | undefined
    driveTotal = row?.count ?? 0
  } catch {
    driveTotal = 0
  }
  return {
    name: target.store.setting('name', '小世界') || '小世界',
    visibility: target.store.setting('visibility', 'PUBLIC') || 'PUBLIC',
    contents: [...target.store.list('blog'), ...target.store.list('page')],
    gallery: [...target.store.list('gallery'), ...target.store.list('video')],
    files: target.store.db.prepare('SELECT id,size,mime,created_at FROM files ORDER BY created_at DESC').all() as SmallWorldFile[],
    driveTotal,
    channels: target.store.db.prepare('SELECT id,name,icon,custom FROM channels ORDER BY position').all() as SmallWorldChannel[],
    chats: chats.threads || [],
    live: target.live?.status || target.room?.status || { active: false, supported: false },
  }
}

export class SmallWorldSession {
  readonly runtime: Promise<SmallWorldRuntime>
  readonly initialization: Promise<SmallWorldRuntime>
  private readonly context: Context
  private readonly vault: DeviceTokenVault
  private mail?: MailWiring
  private disposed = false
  private disposal?: Promise<void>

  constructor(ctx: Context) {
    this.context = ctx
    const moduleUrl = new URL('lib/runtime.js', RUNTIME_ROOT).href
    const loaded = import(moduleUrl) as Promise<{ Runtime: new (options: Record<string, unknown>) => SmallWorldRuntime }>
    const vault = new DeviceTokenVault(DATA_DIR)
    this.vault = vault
    const pet = createPetAdapter(ctx, {
      sky: {
        baseUrl: process.env.AIWORKIN_BASE_URL?.trim() || 'https://api.aiworkin.com',
        token: () => vault.get('aiworkin-owner-token'),
        mcpKey: () => Promise.resolve(process.env.AIWORKIN_MCP_KEY?.trim() || null),
      },
    })
    this.runtime = loaded.then(({ Runtime }) => new Runtime({
      ctx,
      dataDir: vault.dataDir,
      baseUrl: process.env.AIWORKIN_BASE_URL?.trim() || 'https://api.aiworkin.com',
      sourceDir: fileURLToPath(RUNTIME_ROOT),
      p2pCore,
      capabilities: {
        services: ['awbotdsh-small-world'], panel: false, menu: true, camera: false,
        electron: !!process.versions.electron, mediaAdapter: false, structuredRepair: false,
        petHost: pet.seams,
      },
      adapter: {
        getCredential: async (name: string) => {
          if (name === 'small-world-aiworkin-token') {
            const unified = await resolveCredentialRef(ctx, credentialRef('AIPDD_API_KEY')).catch(() => undefined)
            return (unified || '').trim() || null
          }
          return vault.get(name)
        },
        setCredential: async (name: string, value: string) => {
          if (name === 'small-world-aiworkin-token') return
          await vault.set(value, name)
        },
        pet,
      },
    }))
    this.initialization = this.runtime.then(runtime => runtime.init()).then(() => this.runtime)
  }

  get available(): boolean {
    return !this.disposed
  }

  /**
   * 本地邮箱：账号、口令与处理记录都在插件数据目录里，不需要平台配对。
   * 模型走宿主 `llm`，分身与知识条目走知识库对外服务；两者缺席时仍能收信，只是不生成内容。
   */
  private mailbox(): MailWiring {
    if (this.mail !== undefined) return this.mail
    const knowledge = this.context.get('awbotdshKnowledge') as {
      personas?: () => Promise<Array<{ id: string; name: string; prompt: string }>>
      knowledge?: (query: string) => string
    } | undefined
    this.mail = createMailWiring({
      dataDir: this.vault.dataDir,
      vault: this.vault,
      llm: () => this.context.get('llm') as never,
      ...(knowledge === undefined ? {} : { knowledge: {
        personas: () => knowledge.personas?.() ?? Promise.resolve([]),
        knowledge: (query: string) => Promise.resolve(knowledge.knowledge?.(query) ?? ''),
      } }),
    })
    return this.mail
  }

  /** 到点收信的定时器；由插件生命周期持有。 */
  startMailLoop(): () => void {
    const wiring = this.mailbox()
    return startMailTimer(wiring.engine, (message) => {
      this.context.logger.warn(`小世界邮箱定时处理失败：${message}`)
    })
  }

  /** 面板的邮箱动作入口。 */
  mailboxAction(action: string, input: Record<string, unknown>): Promise<unknown> {
    return this.mailbox().engine.handle(action, input)
  }

  private async ipv6Gate(): Promise<SmallWorldIpv6Gate | null> {
    const env = this.context.get('awbotdshEnv') as { ipv6Gate?: (fresh?: boolean) => Promise<SmallWorldIpv6Gate> } | undefined
    if (!env || typeof env.ipv6Gate !== 'function') return null
    try {
      return await env.ipv6Gate(true)
    } catch {
      return null
    }
  }

  /** Public access needs IPv6. Without the link service the runtime keeps its own check. */
  private async requireIpv6(): Promise<void> {
    const error = ipv6GateFailure(await this.ipv6Gate())
    if (error) throw error
  }

  async invoke(id: string, input: Record<string, unknown>): Promise<unknown> {
    const runtime = await this.initialization
    switch (id) {
      case 'small-world:pair': return runtime.pair(text(input.code), text(input.name, 'AWBotDSH'))
      case 'small-world:open': {
        await this.requireIpv6()
        return openRuntime(runtime)
      }
      case 'small-world:close': return runtime.close()
      case 'small-world:visibility': return runtime.setVisibility(text(input.visibility))
      case 'small-world:backup': return runtime.backup(text(input.destination), text(input.password))
      case 'small-world:restore-inspect': return runtime.restoreInspect(text(input.filename), text(input.password))
      case 'small-world:restore': return runtime.restore(text(input.filename), text(input.password), text(input.confirmation))
      case 'small-world:ipv6': {
        const report = await diagnoseRuntimeAddress(runtime)
        const gate = await this.ipv6Gate()
        return gate ? { gate, runtime: report } : report
      }
      case 'small-world:home': return readHome(runtime)
      case 'small-world:drive': return runtime.drive(text(input.driveAction), input)
      case 'small-world:social': return runtime.social(text(input.socialAction), input)
      case 'small-world:themes': return runtime.themes()
      case 'small-world:theme-set': return runtime.setTheme(text(input.id))
      case 'small-world:theme-import': return runtime.importTheme(text(input.content))
      case 'small-world:theme-template': return runtime.themeTemplate()
      case 'small-world:mailbox': return this.mailboxAction(text(input.mailAction), input)
      case 'small-world:live-start': {
        await this.requireIpv6()
        return runtime.startLive(input)
      }
      case 'small-world:live-stop': return runtime.stopLive(text(input.sessionId) || undefined)
      case 'small-world:live-access': return runtime.liveAccess()
      case 'small-world:live-obs': return runtime.obsSetup(typeof input.host === 'string' ? { host: input.host } : {})
      case 'small-world:whip-state': return runtime.whipState()
      case 'small-world:whip-stop': return runtime.whipStop()
      case 'small-world:source-state': {
        const { sourceState } = await import(new URL('lib/source.js', RUNTIME_ROOT).href) as { sourceState: (directory: string) => Promise<unknown> }
        return sourceState(fileURLToPath(RUNTIME_ROOT))
      }
      case 'small-world:source-export': return runtime.exportSource(text(input.destination))
      default: throw new Error('unknown small-world action')
    }
  }

  dispose(): Promise<void> {
    if (this.disposal) return this.disposal
    this.disposed = true
    this.disposal = (async () => {
      await this.initialization.catch(() => undefined)
      const runtime = await this.runtime.catch(() => undefined)
      await runtime?.shutdown()
    })()
    return this.disposal
  }
}
