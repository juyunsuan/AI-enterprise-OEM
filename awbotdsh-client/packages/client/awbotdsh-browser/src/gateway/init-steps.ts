import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 装配兜底：插件启动时每一步都可能因为环境问题失败（配方文件半截、端口被占、内核缺失），
 * 但"聊天里没有网页模型"绝不该是其中任何一步的后果。
 *
 * 这里的口径是：一步失败只记账、不中断后续步骤；结果随状态接口与设置面板原样呈现，
 * 失败必须看得见，也必须有下一步动作。
 */

/** 一步装配的结果。`error` 为空串表示成功。 */
export interface StepReport {
  readonly name: string
  readonly label: string
  readonly ok: boolean
  readonly error: string
}

export const INIT_REPORT_FILE = 'webchat-init.json'

/**
 * 把装配报告写到插件数据目录：出问题时不用打开界面、不用猜，读这一个文件就知道哪一步坏了。
 * 写盘失败只记日志——诊断通道本身不该把插件带崩。
 * @param dir - 插件数据目录。
 * @param reports - 当前报告。
 */
export function writeInitReport(dir: string, reports: readonly StepReport[]): void {
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, INIT_REPORT_FILE), JSON.stringify({
      updatedAt: new Date().toISOString(),
      summary: stepSummary(reports),
      reports,
    }, null, 2) + String.fromCharCode(10), 'utf8')
  } catch (error: unknown) {
    console.warn('装配报告写入失败：' + (error instanceof Error ? error.message : String(error)))
  }
}

/** 追加一条报告（用于 registerWebChat 之外、比如插件启动本身失败）。 */
export function appendInitReport(dir: string, report: StepReport): void {
  let reports: StepReport[] = []
  try {
    const parsed = JSON.parse(readFileSync(join(dir, INIT_REPORT_FILE), 'utf8')) as { reports?: StepReport[] }
    if (Array.isArray(parsed.reports)) reports = parsed.reports.filter(item => item.name !== report.name)
  } catch {
    reports = []
  }
  writeInitReport(dir, [...reports, report])
}

/** 可变版本：同一份报告会随重试结果就地更新，状态接口读到的始终是最新值。 */
export interface MutableStep {
  name: string
  label: string
  ok: boolean
  error: string
}

/** 装配步骤定义。 */
export interface StepDef {
  readonly name: string
  readonly label: string
  readonly run: () => unknown
}

/**
 * 顺序执行装配步骤，逐步隔离异常。
 * @param steps - 步骤列表；前一步失败不影响后一步。
 * @param logger - 失败也要留日志，否则降级只存在于返回值里、运行期无从发现。
 * @returns 每步的结果报告。
 */
export async function runSteps(steps: readonly StepDef[], logger?: (message: string) => void): Promise<StepReport[]> {
  const reports: StepReport[] = []
  for (const step of steps) {
    try {
      await step.run()
      reports.push({ name: step.name, label: step.label, ok: true, error: '' })
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      reports.push({ name: step.name, label: step.label, ok: false, error: message })
      logger?.('装配降级 ' + step.label + '：' + message)
    }
  }
  return reports
}

/** 报告摘要：全好就一句"全部就绪"，否则列出降级项与原因。 */
export function stepSummary(reports: readonly StepReport[]): string {
  const failed = reports.filter(report => !report.ok)
  if (failed.length === 0) return '全部就绪'
  return failed.map(report => report.label + '（' + report.error + '）').join('；')
}
