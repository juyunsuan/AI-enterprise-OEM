/**
 * 问答编排：确保目标对话页 → 检查风控 → 填 → 发 → 轮询直到文本稳定 → 取最后一条回复。
 * 同一站点串行，站点之间靠各自的最小间隔错开；结果未知不自动重发。
 */

import type { Carrier, CarrierTarget } from './carriers.ts'
import type { Recipe } from './recipes.ts'
import type { Step, StepResult } from './step.ts'

export interface AskOptions {
  forceLocal?: boolean | undefined
  signal?: AbortSignal | undefined
}

export interface AskResult {
  text: string
  carrier: 'builtin' | 'local'
  recipeId: string
  elapsedMs: number
}

export interface AskerDeps {
  builtin: Carrier
  local: Carrier
  bridgeInfo?: (() => { url: string; token: string }) | undefined
  logger?: ((message: string) => void) | undefined
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export function createAsker(deps: AskerDeps) {
  const queues = new Map<string, Promise<unknown>>()
  const lastAt = new Map<string, number>()

  function serial<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = queues.get(key) || Promise.resolve()
    const next = previous.catch(() => undefined).then(task)
    queues.set(key, next)
    void next.finally(() => {
      if (queues.get(key) === next) queues.delete(key)
    }).catch(() => undefined)
    return next as Promise<T>
  }

  async function throttle(recipe: Recipe): Promise<void> {
    const min = Math.max(0, recipe.minIntervalMs || 1500)
    const wait = (lastAt.get(recipe.id) || 0) + min + Math.floor(Math.random() * 800) - Date.now()
    if (wait > 0) await sleep(wait)
    lastAt.set(recipe.id, Date.now())
  }

  function bridgeHint(): string {
    const info = deps.bridgeInfo ? deps.bridgeInfo() : { url: '', token: '' }
    return info.url ? `本机 Chrome 桥 ${info.url}，令牌 ${info.token}` : '本机 Chrome 桥未启动'
  }

  async function choose(forceLocal: boolean): Promise<Carrier> {
    if (forceLocal) {
      if (!(await deps.local.available())) throw new Error('本机 Chrome 桥未连接：' + bridgeHint())
      return deps.local
    }
    if (await deps.builtin.available()) return deps.builtin
    if (await deps.local.available()) return deps.local
    return deps.builtin
  }

  async function ensureTarget(carrier: Carrier, recipe: Recipe, forceLocal: boolean): Promise<{ carrier: Carrier; target: CarrierTarget }> {
    try {
      return { carrier, target: await carrier.ensure(recipe) }
    } catch (error) {
      if (forceLocal || carrier.kind !== 'builtin') throw error
      if (!(await deps.local.available())) throw error
      deps.logger?.('内置浏览器不可用，回退本机 Chrome：' + (error as Error).message)
      return { carrier: deps.local, target: await deps.local.ensure(recipe) }
    }
  }

  async function waitReply(
    run: (step: Step) => Promise<StepResult>,
    recipe: Recipe,
    prompt: string,
    baseline: { text: string; count: number },
    signal?: AbortSignal,
  ): Promise<string> {
    const timeoutMs = recipe.timeoutMs || 180000
    const stableMs = recipe.stableMs || 2500
    const startedAt = Date.now()
    let lastText = ''
    let stableSince = 0
    let clickedSend = (recipe.sendMode || 'enter') === 'click'

    for (;;) {
      if (signal && signal.aborted) throw new Error('aborted')
      // last：取文档顺序里的最后一条答案，也就是这一问的回答；再配合 step.ts 的 NOISE
      // 把追问推荐、搜索过程剔掉，就不会抓到上一条（更长的）旧答案。
      const read = await run({ op: 'read', selectors: recipe.reply, mode: 'last' })
      const count = recipe.reply && recipe.reply.length
        ? await run({ op: 'count', selectors: recipe.reply }).catch(() => ({ count: 0 }))
        : { count: 0 }
      const fresh = Number(count.count || 0) > baseline.count || String((read && read.value) || '').trim() !== baseline.text
      const text = fresh ? String((read && read.value) || '').trim() : ''
      const stop = recipe.stop && recipe.stop.length
        ? await run({ op: 'count', selectors: recipe.stop }).catch(() => ({ count: 0 }))
        : { count: 0 }
      const now = Date.now()

      if (text && text !== prompt) {
        if (text !== lastText) {
          lastText = text
          stableSince = now
        }
        if (now - stableSince >= stableMs && !stop.count) return text
      } else {
        lastText = ''
        stableSince = 0
      }

      if (!clickedSend && now - startedAt > 3000) {
        clickedSend = true
        if (recipe.send && recipe.send.length) {
          await run({ op: 'click', selectors: recipe.send }).catch(() => undefined)
        }
      }

      if (now - startedAt >= timeoutMs) {
        if (lastText) return lastText
        throw new Error('等待回复超时且没有抓到新内容：可能未登录、页面改版或被风控')
      }
      await sleep(1000)
    }
  }

  async function askOnce(recipe: Recipe, prompt: string, options: AskOptions): Promise<AskResult> {
    const startedAt = Date.now()
    const picked = await choose(Boolean(options.forceLocal))
    const first = await ensureTarget(picked, recipe, Boolean(options.forceLocal))
    let used = first.carrier
    let target = first.target
    await used.activate(target).catch(() => undefined)

    // 发送后站点常会换成新的对话页 target（新建会话换 URL），失败就重新定位再试一次。
    const run = async (step: Step): Promise<StepResult> => {
      try {
        return await used.step(target, step)
      } catch {
        const again = await ensureTarget(used, recipe, Boolean(options.forceLocal))
        used = again.carrier
        target = again.target
        await used.activate(target).catch(() => undefined)
        return await used.step(target, step)
      }
    }

    if (recipe.captcha && recipe.captcha.length) {
      const guard = await run({ op: 'count', selectors: recipe.captcha }).catch(() => ({ count: 0 }))
      if (guard.count) throw new Error('页面出现验证码，已停下等人工处理')
    }

    await run({ op: 'wait', selectors: recipe.input, timeoutMs: 8000 }).catch(() => undefined)
    // 发送前记下当前最后一条答案：后面只认「比它新」的内容，避免把上一条旧答复当成本次结果。
    const baselineRead = await run({ op: 'read', selectors: recipe.reply, mode: 'last' }).catch(() => ({}) as StepResult)
    const baselineCount = await run({ op: 'count', selectors: recipe.reply }).catch(() => ({ count: 0 }))
    const baseline = {
      text: String((baselineRead && baselineRead.value) || '').trim(),
      count: Number((baselineCount && baselineCount.count) || 0),
    }
    const filled = await run({ op: 'fill', selectors: recipe.input, value: prompt })
    await sleep(300)
    if (!filled || filled.ok === false) {
      const inputCount = await run({ op: 'count', selectors: recipe.input }).catch(() => ({ count: 0 }))
      if (!inputCount.count) {
        throw new Error('找不到输入框：请先在弹出的浏览器窗口里登录该站点（登录态会保存在这个窗口里），登录后再重试')
      }
      throw new Error((filled && filled.error) || '填写失败')
    }

    // 发送是否真的生效，用「输入框被清空」来判定：点了禁用按钮或页面要求登录时，
    // 内容会原样留在输入框，这时换另一种发送方式，仍不行就给出可执行的引导。
    const inputHasText = async (): Promise<boolean> => {
      const value = await run({ op: 'read', selectors: recipe.input, mode: 'attribute', attribute: 'value' }).catch(() => ({}) as StepResult)
      const text = await run({ op: 'read', selectors: recipe.input, mode: 'last', keepLines: true }).catch(() => ({}) as StepResult)
      return Boolean(String((value && value.value) || '').trim() || String((text && text.value) || '').trim())
    }
    const clickSend = () => run({ op: 'click', selectors: recipe.send }).then(() => undefined).catch(() => undefined)
    const enterSend = () => run({ op: 'press', key: 'Enter' }).then(() => undefined).catch(() => undefined)
    const order = (recipe.sendMode || 'enter') === 'click' ? [clickSend, enterSend] : [enterSend, clickSend]

    let sent = false
    for (const attempt of order) {
      await attempt()
      for (let i = 0; i < 6 && !sent; i += 1) {
        await sleep(500)
        if (!(await inputHasText())) sent = true
      }
      if (sent) break
    }
    if (!sent) {
      throw new Error(
        '发送没有生效：输入框里的内容还在。请先在弹出的浏览器窗口里登录该站点（或手动点一次发送确认页面正常），再重试。',
      )
    }

    const text = await waitReply(run, recipe, prompt, baseline, options.signal)
    return { text, carrier: used.kind, recipeId: recipe.id, elapsedMs: Date.now() - startedAt }
  }

  return {
    async ask(recipe: Recipe, prompt: string, options: AskOptions = {}): Promise<AskResult> {
      const key = (options.forceLocal ? 'local:' : 'auto:') + recipe.id
      return serial(key, async () => {
        await throttle(recipe)
        return askOnce(recipe, prompt, options)
      })
    },
  }
}

export type Asker = ReturnType<typeof createAsker>
