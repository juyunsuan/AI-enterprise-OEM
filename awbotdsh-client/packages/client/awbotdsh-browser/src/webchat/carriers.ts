/**
 * 两种浏览器载体，对问答编排暴露同一组 ensure / activate / step：
 *   builtin —— AWBotDSH 内置指纹窗口，走 CDP（launch + ws-client）；
 *   local   —— 本机 Chrome 兜底，走 chrome-bridge-extension 的长轮询桥。
 */

import type { VendorLaunch, VendorPage, VendorWsClient } from '../vendor-loader.ts'
import type { Recipe } from './recipes.ts'
import { stepExpression, type Step, type StepResult } from './step.ts'

export interface CarrierTarget {
  kind: 'builtin' | 'local'
  url?: string
  cdpPort?: number
  targetId?: string
  tabId?: number
}

export interface Carrier {
  readonly kind: 'builtin' | 'local'
  available(): Promise<boolean>
  ensure(recipe: Recipe): Promise<CarrierTarget>
  activate(target: CarrierTarget): Promise<void>
  step(target: CarrierTarget, step: Step): Promise<StepResult>
}

/** 本机 Chrome 桥的最小面：动作调用返回扩展给的任意结果，由调用方收窄。 */
interface BridgeLike {
  call(action: string, params: Record<string, unknown>): Promise<unknown>
  status(): { running?: boolean; connected?: boolean; port?: number; token?: string; extension?: unknown }
}

/** 外部/扩展 JSON 只按用到的字段取值。 */
function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

/** 记录里的字符串字段：非字符串按空串处理。 */
function textField(value: Record<string, unknown>, key: string): string {
  const field = value[key]
  return typeof field === 'string' ? field : ''
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export class BuiltinCarrier implements Carrier {
  readonly kind = 'builtin' as const

  constructor(
    private readonly deps: {
      launch: Pick<VendorLaunch, 'open' | 'navigateAgent'>
      wsClient: Pick<VendorWsClient, 'listPages' | 'browserSession'>
      profileId: () => string
    },
  ) {}

  available(): Promise<boolean> {
    return Promise.resolve(Boolean(this.deps.profileId()))
  }

  private async pages(cdpPort: number): Promise<VendorPage[]> {
    return this.deps.wsClient.listPages(cdpPort)
  }

  private matches(page: VendorPage, recipe: Recipe): boolean {
    const url = page.url || ''
    return recipe.hosts.some(host => url.includes(host))
  }

  async ensure(recipe: Recipe): Promise<CarrierTarget> {
    const profileId = this.deps.profileId()
    if (!profileId) throw new Error('本机没有可用的指纹窗口：先到「设置 → 浏览器设置」新建一个')
    const state = await this.deps.launch.open(profileId)
    const cdpPort = state.cdpPort
    if (!cdpPort) throw new Error('指纹窗口没有就绪')

    let page = (await this.pages(cdpPort)).find(item => this.matches(item, recipe))
    if (!page) {
      const before = new Set((await this.pages(cdpPort)).map(item => item.id))
      await this.deps.launch.navigateAgent(profileId, recipe.startUrl)
      // 站点会跳转（例如 yiyan.baidu.com → wenxin.baidu.com），所以既认配方域名，
      // 也认「导航后新出现的页面」，最后才退回窗口里第一个 http 页面。
      let latest: VendorPage[] = []
      for (let waited = 0; waited < 15000; waited += 500) {
        await sleep(500)
        latest = await this.pages(cdpPort)
        page = latest.find(item => this.matches(item, recipe))
        if (page) break
        page = latest.find(item => !before.has(item.id) && /^https?:/i.test(item.url || ''))
        if (page) break
        page = latest.find(item => /^https?:/i.test(item.url || ''))
        if (page) break
      }
      if (!page) {
        const seen = (latest.length ? latest : await this.pages(cdpPort)).map(item => item.url || '').filter(Boolean)
        throw new Error(
          '对话页没有打开：' + recipe.startUrl +
            (seen.length ? '；窗口里当前页面是 ' + seen.join(' | ') + '（可能被登录墙或安全页拦下，请先在指纹窗口里登录该站点）' : '；窗口里没有可用电页面'),
        )
      }
    }
    return { kind: 'builtin', cdpPort, targetId: page.id || page.targetId || '', ...(page.url === undefined ? {} : { url: page.url }) }
  }

  async activate(target: CarrierTarget): Promise<void> {
    if (!target.cdpPort || !target.targetId) return
    const session = await this.deps.wsClient.browserSession(target.cdpPort, 8000, target.targetId)
    try {
      await session.call('Page.bringToFront', {}, 5000)
    } catch {
      /* 窗口不可聚焦时忽略 */
    } finally {
      session.close()
    }
  }

  async step(target: CarrierTarget, step: Step): Promise<StepResult> {
    if (!target.cdpPort || !target.targetId) throw new Error('内置浏览器目标缺失')
    const session = await this.deps.wsClient.browserSession(target.cdpPort, 10000, target.targetId)
    try {
      const result = await session.call(
        'Runtime.evaluate',
        { expression: stepExpression(step), awaitPromise: true, returnByValue: true },
        25000,
      )
      if (result.exceptionDetails) {
        throw new Error(textField(record(result.exceptionDetails), 'text') || '页面执行异常')
      }
      const evaluated = result.result === undefined || result.result === null ? {} : record(result.result).value
      return evaluated as StepResult
    } finally {
      session.close()
    }
  }
}

export class BridgeCarrier implements Carrier {
  readonly kind = 'local' as const

  constructor(private readonly bridge: BridgeLike) {}

  available(): Promise<boolean> {
    const status = this.bridge.status()
    return Promise.resolve(Boolean(status.running && status.connected))
  }

  async ensure(recipe: Recipe): Promise<CarrierTarget> {
    const rawTabs = await this.bridge.call('tabs.list', {})
    const tabs: Array<{ id: number; url: string }> = Array.isArray(rawTabs) ? rawTabs as Array<{ id: number; url: string }> : []
    const matched = tabs.find(tab =>
      recipe.hosts.some(host => tab.url.includes(host)),
    )
    if (matched) return { kind: 'local', tabId: matched.id, url: matched.url }
    const opened = await this.bridge.call('tab.open', { url: recipe.startUrl })
    await sleep(1500)
    const row = record(opened)
    return { kind: 'local', tabId: Number(row.id), url: textField(row, 'url') || recipe.startUrl }
  }

  async activate(target: CarrierTarget): Promise<void> {
    if (!target.tabId) return
    await this.bridge.call('tab.activate', { tabId: target.tabId }).catch(() => undefined)
  }

  async step(target: CarrierTarget, step: Step): Promise<StepResult> {
    if (!target.tabId) throw new Error('本机 Chrome 目标标签缺失')
    return (await this.bridge.call('page.step', { tabId: target.tabId, step })) as StepResult
  }
}
