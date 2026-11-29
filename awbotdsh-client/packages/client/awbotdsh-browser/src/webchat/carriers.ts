/**
 * 两种浏览器载体，对问答编排暴露同一组 ensure / activate / step：
 *   builtin —— AWBotDSH 内置指纹窗口，走 CDP（launch + ws-client）；
 *   local   —— 本机 Chrome 兜底，走 chrome-bridge-extension 的长轮询桥。
 */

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

interface BridgeLike {
  call(action: string, params: Record<string, unknown>): Promise<any>
  status(): { running?: boolean; connected?: boolean; port?: number; token?: string; extension?: unknown }
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export class BuiltinCarrier implements Carrier {
  readonly kind = 'builtin' as const

  constructor(
    private readonly deps: {
      launch: any
      wsClient: any
      profileId: () => string
    },
  ) {}

  async available(): Promise<boolean> {
    return Boolean(this.deps.profileId())
  }

  private async pages(cdpPort: number): Promise<any[]> {
    const list = await this.deps.wsClient.listPages(cdpPort)
    return Array.isArray(list) ? list : []
  }

  private matches(page: any, recipe: Recipe): boolean {
    const url = String((page && page.url) || '')
    return (recipe.hosts || []).some(host => url.includes(host))
  }

  async ensure(recipe: Recipe): Promise<CarrierTarget> {
    const profileId = this.deps.profileId()
    if (!profileId) throw new Error('本机没有可用的指纹窗口：先到「设置 → 浏览器设置」新建一个')
    const state = await this.deps.launch.open(profileId)
    const cdpPort = Number(state && state.cdpPort)
    if (!cdpPort) throw new Error('指纹窗口没有就绪')

    let page = (await this.pages(cdpPort)).find(item => this.matches(item, recipe))
    if (!page) {
      const before = new Set((await this.pages(cdpPort)).map(item => String(item.id || '')))
      await this.deps.launch.navigateAgent(profileId, recipe.startUrl)
      // 站点会跳转（例如 yiyan.baidu.com → wenxin.baidu.com），所以既认配方域名，
      // 也认「导航后新出现的页面」，最后才退回窗口里第一个 http 页面。
      let latest: any[] = []
      for (let waited = 0; waited < 15000; waited += 500) {
        await sleep(500)
        latest = await this.pages(cdpPort)
        page = latest.find(item => this.matches(item, recipe))
        if (page) break
        page = latest.find(item => !before.has(String(item.id || '')) && /^https?:/i.test(String(item.url || '')))
        if (page) break
        page = latest.find(item => /^https?:/i.test(String(item.url || '')))
        if (page) break
      }
      if (!page) {
        const seen = (latest.length ? latest : await this.pages(cdpPort)).map(item => String(item.url || '')).filter(Boolean)
        throw new Error(
          '对话页没有打开：' + recipe.startUrl +
            (seen.length ? '；窗口里当前页面是 ' + seen.join(' | ') + '（可能被登录墙或安全页拦下，请先在指纹窗口里登录该站点）' : '；窗口里没有可用电页面'),
        )
      }
    }
    return { kind: 'builtin', cdpPort, targetId: String(page.id || page.targetId || ''), url: page.url }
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
      if (result && result.exceptionDetails) {
        throw new Error(result.exceptionDetails.text || '页面执行异常')
      }
      return (result && result.result ? result.result.value : {}) as StepResult
    } finally {
      session.close()
    }
  }
}

export class BridgeCarrier implements Carrier {
  readonly kind = 'local' as const

  constructor(private readonly bridge: BridgeLike) {}

  async available(): Promise<boolean> {
    const status = this.bridge.status()
    return Boolean(status && status.running && status.connected)
  }

  async ensure(recipe: Recipe): Promise<CarrierTarget> {
    const tabs = (await this.bridge.call('tabs.list', {})) as Array<{ id: number; url: string }>
    const matched = (tabs || []).find(tab =>
      (recipe.hosts || []).some(host => String(tab.url || '').includes(host)),
    )
    if (matched) return { kind: 'local', tabId: matched.id, url: matched.url }
    const opened = await this.bridge.call('tab.open', { url: recipe.startUrl })
    await sleep(1500)
    return { kind: 'local', tabId: Number(opened && opened.id), url: String((opened && opened.url) || recipe.startUrl) }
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
