/**
 * 网关服务生命周期：端口、令牌、站点表与账本的组装，以及随插件启停。
 *
 * 令牌落盘复用：DSH 的模型渠道里填一次 key 就长期有效，重启客户端不需要改渠道。
 * 令牌只在本机回环接口上出现（设置面板需要复制它），不得进入任何对外响应或日志。
 * 端口尽量稳定（默认 35921，占用则 +3 顺延），与本机 Chrome 桥同一套避让思路。
 */
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createFileLedgerStore } from './ledger-store.ts'
import { sitesFor, unwiredSites } from './sites.ts'
import { startGateway, type GatewayModel, type GatewayRunner } from './server.ts'
import { createCdpPageFactory } from './cdp-page.ts'
import { createWebRunner } from './web-runner.ts'
import { createRoundLogger } from './round-log.ts'

/** 配方里我们需要的字段（避免依赖整个 Recipe 类型）。 */
export interface GatewayRecipe {
  readonly id: string
  readonly name: string
  readonly startUrl: string
  readonly hosts: readonly string[]
  readonly input: readonly string[]
  readonly send: readonly string[]
  readonly maxInputChars?: number
}

/** 服务依赖：由插件注入，便于测试替换。 */
export interface GatewayServiceDeps {
  readonly dataDir: string
  readonly recipes: readonly GatewayRecipe[]
  /** 指纹档案 id：网页轮次必须跑在代理档案上。 */
  readonly profileId: () => string
  /** 已运行的内核调试端口；返回 0 表示由本进程自行开窗。 */
  readonly cdpPort?: (() => number) | undefined
  readonly defaultPort?: number | undefined
  /** 监听函数，测试可注入。 */
  readonly listen?: ((port: number, runner: GatewayRunner) => Promise<{ port: number; close: () => Promise<void> }>) | undefined
  readonly logger?: ((message: string) => void) | undefined
}

interface GatewayRecord {
  readonly token: string
  readonly port: number
}

const GATEWAY_FILE = 'web-model-gateway.json'
const PORT_ATTEMPTS = 4

function mask(token: string): string {
  return token.length <= 6 ? '***' : token.slice(0, 4) + '***' + token.slice(-2)
}

/**
 * 建立网关服务。
 * @param deps - 插件注入的依赖。
 * @returns 启停与状态查询。
 */
export function createGatewayService(deps: GatewayServiceDeps): {
  readonly start: () => Promise<GatewayRecord | undefined>
  /** 与 `start` 同一实现：已在监听就直接返回，用于"启动期失败、请求时自愈"。 */
  readonly ensureStarted: () => Promise<GatewayRecord | undefined>
  readonly stop: () => Promise<void>
  readonly status: () => GatewayRecord & {
    readonly running: boolean
    readonly baseUrl: string
    readonly models: readonly string[]
    readonly catalog: readonly GatewayModel[]
    readonly unwired: { readonly id: string; readonly name: string; readonly reason: string }[]
    readonly pending: { readonly id: string; readonly reason: string }[]
    readonly lastRound: {
      readonly at: string
      readonly model: string
      readonly chars: number
      readonly sawRound: boolean
      readonly error: string
    } | null
  }
  readonly token: () => string
} {
  const file = join(deps.dataDir, GATEWAY_FILE)
  const defaultPort = deps.defaultPort ?? 35921
  const listen = deps.listen ?? (async (port: number, runner: GatewayRunner) => startGateway({
    apiKeys: [record().token],
    runner,
    store: createFileLedgerStore(join(deps.dataDir, 'gateway')),
    port,
  }))
  // 目录默认包含全部配方站点；未接入项靠 ready=false 在调用时给出下一步动作。
  const sites = sitesFor(deps.recipes)
  const readySites = sites.filter(site => site.ready !== false)

  let recordValue: GatewayRecord | undefined
  let running: { port: number; close: () => Promise<void> } | undefined
  // 上一轮的过程性结论：面板要能直接说"刚才那轮为什么没成"，而不是让用户去翻 rounds.log。
  const progress: { lastRound?: { at: string; model: string; chars: number; sawRound: boolean; error: string } } = {}

  function record(): GatewayRecord {
    if (recordValue !== undefined) return recordValue
    const existing = existsSync(file)
      ? JSON.parse(readFileSync(file, 'utf8')) as Partial<GatewayRecord>
      : {}
    recordValue = {
      // 令牌复用：换 key 会让 DSH 渠道立即失效，除非人为轮换。
      token: typeof existing.token === 'string' && existing.token.length >= 24
        ? existing.token
        : randomBytes(24).toString('hex'),
      port: Number.isInteger(existing.port) && existing.port !== undefined ? existing.port : defaultPort,
    }
    return recordValue
  }

  function persist(current: GatewayRecord): void {
    mkdirSync(deps.dataDir, { recursive: true })
    writeFileSync(file, JSON.stringify(current, null, 2) + '\n', 'utf8')
    recordValue = current
  }

  function runner(): GatewayRunner {
    const factory = createCdpPageFactory({
      profileId: deps.profileId(),
      startUrlFor: (model) => {
        const recipe = deps.recipes.find(item => 'web-' + item.id === model.id)
        if (recipe === undefined) throw new Error('站点配方缺失：' + model.id)
        return recipe.startUrl
      },
      ...(deps.cdpPort === undefined ? {} : { cdpPort: deps.cdpPort() || undefined }),
    })
    const rounds = createRoundLogger(join(deps.dataDir, 'gateway'))
    return createWebRunner(sites, factory, {
      pollMs: 200,
      observe: (observation) => { rounds.event({ kind: 'drain', model: 'site', ...observation }) },
      onRoundEnd: (info) => {
        rounds.event({ kind: 'round', ...info })
        progress.lastRound = { at: new Date().toISOString(), ...info }
      },
    })
  }

  // 启动失败不是绝症：端口被占、站点还没登录，下一次请求前都应该能自愈。
  async function startNow(): Promise<GatewayRecord | undefined> {
    if (running !== undefined) return record()
    if (readySites.length === 0) {
      deps.logger?.('网关未启动：本机还没有已取证可接入的站点')
      return undefined
    }
    const current = record()
    for (let attempt = 0; attempt < PORT_ATTEMPTS; attempt += 1) {
      const port = current.port + attempt * 3
      try {
        running = await listen(port, runner())
        const saved = { token: current.token, port: running.port }
        persist(saved)
        deps.logger?.('网页模型网关 127.0.0.1:' + String(running.port) + '（key ' + mask(saved.token) + '）')
        return saved
      } catch (error: unknown) {
        const code = (error as { code?: string } | null)?.code
        if (code !== 'EADDRINUSE') throw error
      }
    }
    deps.logger?.('网页模型网关启动失败：连续 ' + String(PORT_ATTEMPTS) + ' 个端口都被占用')
    return undefined
  }

  return {
    start: startNow,
    ensureStarted: startNow,
    stop: async () => {
      if (running === undefined) return
      const closing = running
      running = undefined
      await closing.close()
    },
    status: () => {
      const current = record()
      const port = running?.port ?? 0
      return {
        running: running !== undefined,
        port,
        baseUrl: port === 0 ? '' : 'http://127.0.0.1:' + String(port) + '/v1',
        token: current.token,
        models: sites.map(site => site.model.id),
        catalog: sites.map(site => site.model),
        unwired: unwiredSites(deps.recipes),
        pending: sites.filter(site => site.ready === false).map(site => ({ id: site.model.id, reason: site.blockedReason ?? '' })),
        lastRound: progress.lastRound ?? null,
      }
    },
    token: () => record().token,
  }
}
