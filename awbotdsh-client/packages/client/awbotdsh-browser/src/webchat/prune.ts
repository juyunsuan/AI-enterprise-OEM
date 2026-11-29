/**
 * 送给网页前的载荷剪枝——口径抄 harness 自己的工具结果剪枝服务
 * （packages/compaction/compaction-tool-result-pruner）：
 *   留头 + 固定省略标记 + 留尾，按 Unicode 码点切片（不把代理对切坏），
 *   结果必须严格更小且不超阈值，预算组合 thresholdChars / headChars / tailChars 先校验。
 *
 * 和它的两点差别，都是这一路的硬约束决定的：
 *   1) 阈值超限时按比例缩头尾而不是抛错——站点预算写在 webchat-recipes.json 里，
 *      一个站点配错不该把整个插件装配打死；
 *   2) 省略标记用中文，网页模型看得懂自己在读一段被剪过的正文。
 */

import type { Recipe } from './recipes.ts'

/** 每个被剪掉的中间段都换成同一段固定标记（剪枝是可复现的，不掺模型）。 */
export const PRUNE_MARKER = '\n\n[…粘贴正文过长，中间已省略，只保留开头与结尾…]\n\n'

/** 默认预算：网页输入框的承受力，不是模型的上下文窗口。 */
export const DEFAULTS = {
  thresholdChars: 8000,
  headChars: 2000,
  tailChars: 5500,
}

export interface PruneConfig {
  /** 关掉就整段原样送出，由站点自己截断（配 maxInputChars=0 或 pruneInput=false）。 */
  enabled: boolean
  thresholdChars: number
  headChars: number
  tailChars: number
}

const CONFIG_KEYS: ReadonlySet<string> = new Set(['enabled', 'thresholdChars', 'headChars', 'tailChars'])

/** 按 Unicode 码点计数，和 harness 的 codePointLength 同一实现，避免切坏 emoji。 */
export function codePointLength(text: string): number {
  return Array.from(text).length
}

/** 校验并归一预算；头 + 标记 + 尾 必须容得进阈值，容不进就按默认比例缩。 */
export function resolvePruneConfig(config: Partial<PruneConfig> = {}): PruneConfig {
  for (const key of Object.keys(config)) {
    if (!CONFIG_KEYS.has(key)) {
      throw new Error(`PruneConfig: 未知配置项 "${key}"（可用：enabled, thresholdChars, headChars, tailChars）`)
    }
  }
  const enabled = config.enabled ?? true
  const thresholdChars = config.thresholdChars ?? DEFAULTS.thresholdChars
  assertInteger('thresholdChars', thresholdChars)
  if (!enabled) return { enabled: false, thresholdChars: 1, headChars: 0, tailChars: 0 }
  if (thresholdChars <= 0) throw new Error('PruneConfig: thresholdChars 必须为正整数')

  const markerChars = codePointLength(PRUNE_MARKER)
  const body = thresholdChars - markerChars
  if (body < 16) throw new Error(`PruneConfig: thresholdChars (${thresholdChars}) 连省略标记都放不下`)

  let headChars = config.headChars ?? DEFAULTS.headChars
  let tailChars = config.tailChars ?? DEFAULTS.tailChars
  assertInteger('headChars', headChars)
  assertInteger('tailChars', tailChars)
  if (headChars + tailChars > body) {
    const ratio = DEFAULTS.headChars / (DEFAULTS.headChars + DEFAULTS.tailChars)
    headChars = Math.floor(body * ratio)
    tailChars = body - headChars
  }
  return Object.freeze({ enabled: true, thresholdChars, headChars, tailChars })
}

/** 站点预算：maxInputChars 覆盖阈值，pruneInput=false 或 maxInputChars=0 表示不剪枝。 */
export function budgetFor(recipe: Recipe | undefined): PruneConfig {
  const max = recipe?.maxInputChars
  if (recipe?.pruneInput === false || max === 0) return resolvePruneConfig({ enabled: false })
  return resolvePruneConfig(max === undefined ? {} : { thresholdChars: max })
}

/**
 * 剪掉超出预算的中间段；在预算内原样返回。
 * 切点尽量落在整行边界上（日志/正文被拦腰截断最难读），找不到换行就按码点硬切。
 */
export function pruneText(text: string, config: PruneConfig): string {
  const points = Array.from(text)
  const totalChars = points.length
  if (!config.enabled || totalChars <= config.thresholdChars) return text

  const removedEnd = totalChars - config.tailChars
  const head = alignEnd(points.slice(0, Math.min(config.headChars, removedEnd)).join(''))
  const tail = alignStart(points.slice(removedEnd).join(''))
  const out = head + PRUNE_MARKER + tail
  const charsAfter = codePointLength(out)
  // 剪枝必须严格变小且不超阈值；做不到就退回按码点截断，也绝不整段送出。
  if (charsAfter >= totalChars || charsAfter > config.thresholdChars) {
    const note = '\n…（超出输入框长度，已截断）'
    return points.slice(0, Math.max(0, config.thresholdChars - codePointLength(note))).join('') + note
  }
  return out
}

function alignEnd(chunk: string): string {
  const cut = chunk.lastIndexOf('\n')
  return cut > 0 ? chunk.slice(0, cut) : chunk
}

function alignStart(chunk: string): string {
  const cut = chunk.indexOf('\n')
  return cut >= 0 && cut < chunk.length - 1 ? chunk.slice(cut + 1) : chunk
}

function assertInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`PruneConfig: ${name} (${value}) 必须是非负整数`)
  }
}
