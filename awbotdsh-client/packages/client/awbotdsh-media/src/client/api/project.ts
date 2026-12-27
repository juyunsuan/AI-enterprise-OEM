/**
 * 项目列表（Project 上下文，只读）。
 *
 * 编辑器保存资产、工具页选择项目都只读项目 id 与标题；其它字段不解释。
 */
import { toApiError } from './errors.js'
import { fetchState } from './state.js'
import { isRecord, postJson } from '../http.js'
import { API_PATHS } from './paths.js'
import type { ProjectOption } from './dto.js'

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * 从状态载荷里读项目行，丢弃畸形条目并按 id 去重。
 * @param state - `/api/drama/state` 的响应体。
 * @returns 可选择的项目，保持宿主顺序。
 */
export function parseProjectOptions(state: unknown): ProjectOption[] {
  if (!isRecord(state)) return []
  const rows = Array.isArray(state.projects) ? state.projects : []
  const seen = new Set<string>()
  const options: ProjectOption[] = []
  for (const row of rows) {
    if (!isRecord(row)) continue
    const id = text(row.id)
    if (!id || seen.has(id)) continue
    seen.add(id)
    options.push({ id, title: text(row.title) || id })
  }
  return options
}

/**
 * 读取可保存的目标项目。
 * @throws ApiError 状态接口不可用时。
 */
export async function fetchProjectOptions(): Promise<ProjectOption[]> {
  try {
    return parseProjectOptions(await fetchState())
  } catch (error) {
    throw toApiError(error)
  }
}

/**
 * 取一个可用于 3D 导演台的项目 id：已有项目用第一个，没有就新建一个。
 * @returns 项目 id。
 */
export async function ensureCreationProject(): Promise<string> {
  const options = parseProjectOptions(await fetchState())
  const first = options[0]
  if (first !== undefined) return first.id
  const data = await postJson<unknown>(API_PATHS.create, { title: 'AWBotDSH 打开的文件' })
  const project = isRecord(data) && isRecord(data.project) ? data.project : null
  const id = project !== null && typeof project.id === 'string' ? project.id : ''
  if (id === '') throw new Error('新建创作项目失败：返回结果缺少项目 id')
  return id
}
