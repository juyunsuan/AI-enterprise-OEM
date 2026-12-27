/**
 * 「用 AWBotDSH 打开」智慧生态处理器（Client 半）。
 *
 * 桌面端把本机文件路径交给基座（awbotdsh-api-link 的 ctx.openWithAwbotdsh），
 * 基座按扩展名分发给本处理器。本处理器把路径提交给宿主路由
 * `POST /api/intelligent-work/daily/import-local` 导入为目标格式的新文档，
 * 再把 `{ kind, id }` 交给日常工作面板打开对应编辑器。
 *
 * 支持的类型与宿主侧 `src/daily/local-import.ts` 的 `LOCAL_IMPORT_FORMATS` 保持一致；
 * 图片 / PSD / 3D 由创作插件（awbotdsh-media）的处理器负责，不在这里登记。
 */

/** 智慧生态支持的本地打开扩展名（小写、无点）；图片与 PSD / 3D 由创作插件的处理器负责。 */
export const ECOSYSTEM_OPEN_EXTENSIONS: readonly string[] = [
  'md', 'markdown', 'txt', 'html', 'htm', 'docx', 'doc',
  'xlsx', 'xls', 'csv', 'tsv',
  'pptx', 'ppt', 'json',
  'pdf',
  'xmind',
  'zip',
]

/** 宿主导入接口返回的结果。 */
export interface ImportedLocalDocument {
  kind: string
  id: string | number
  summary?: { title?: string }
}

/**
 * 调用宿主路由把本机文件导入为新文档。
 * @param path - 本机绝对路径。
 * @param fetcher - 默认真实 fetch，测试可注入。
 * @returns 导入结果：产物类型与新文档 id。
 */
export async function importLocalDocument(
  path: string,
  fetcher: typeof fetch = fetch,
): Promise<ImportedLocalDocument> {
  const response = await fetcher('/api/intelligent-work/daily/import-local', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path }),
  })
  const data: unknown = await response.json().catch((): null => null)
  const record = typeof data === 'object' && data !== null ? data as Record<string, unknown> : {}
  if (!response.ok || typeof record.error === 'string') {
    throw new Error(typeof record.error === 'string' && record.error ? record.error : `导入失败：${path}`)
  }
  const kind = typeof record.kind === 'string' ? record.kind : ''
  const rawId = record.id
  const id = typeof rawId === 'number' || typeof rawId === 'string' ? rawId : null
  if (kind === '' || id === null || id === '') throw new Error(`导入结果无效：${path}`)
  const summary = typeof record.summary === 'object' && record.summary !== null
    ? record.summary as { title?: string }
    : undefined
  return { kind, id, ...(summary === undefined ? {} : { summary }) }
}

/**
 * 依次导入本机文件；返回全部成功导入的文档。
 * 单个文件失败不阻断其余文件，失败原因集中抛出。
 * @param paths - 本机绝对路径列表。
 * @param fetcher - 默认 fetch。
 */
export async function importLocalDocuments(
  paths: readonly string[],
  fetcher: typeof fetch = fetch,
): Promise<ImportedLocalDocument[]> {
  const imported: ImportedLocalDocument[] = []
  const failures: string[] = []
  for (const path of paths) {
    try {
      imported.push(await importLocalDocument(path, fetcher))
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error))
    }
  }
  if (failures.length > 0) throw new Error(failures.join('\n'))
  return imported
}
