/**
 * 本地文件导入：把磁盘上的一个文件按扩展名导入为目标格式的**新文档**，
 * 供「右键用 AWBotDSH 打开」与数字资产里的产物工作台使用。
 *
 * 支持的类型与对应功能卡：
 * - Word（`.md/.markdown/.txt/.html/.htm/.docx/.doc`）→ AI Word
 * - Excel（`.xlsx/.xls/.csv/.tsv`）→ AI Excel
 * - PPT（`.pptx/.ppt/.json`）→ AI PPT（`.json` 为 PPT v2 JSON）
 * - PDF（`.pdf`）→ AI PDF
 * - 思维导图（`.xmind`）→ 思维导图
 * - 原型（`.zip` 原型包）→ 原型设计
 * - 图片（`.png/.jpg/.jpeg/.webp/.gif/.bmp/.svg`）→ 图片产物库（产物工作台）
 *
 * 图片与 PSD/PSB、GLB/GLTF/FBX/BLEND 等由「创作」插件（awbotdsh-media）的
 * AI 图像创作与 3D 导演台打开，不在本模块处理，会给出可行动提示。
 * @module @aipdd/dsh-awbotdsh-intelligent-ecosystem/daily/local-import
 */
import { readFile, stat } from 'node:fs/promises'
import { basename, extname, isAbsolute } from 'node:path'
import type { DailyService } from './service.ts'
import { getArtifact, imageStore, type ArtifactSummary } from './artifacts.ts'

/** 本地文件导入的种类：生态里能导入的产物类型。 */
export type LocalImportKind =
  | 'word' | 'excel' | 'ppt' | 'pdf' | 'mindmap' | 'prototype' | 'image'

/** 一种受支持格式的说明：扩展名 → 产物类型与提示名。 */
export interface LocalImportFormat {
  /** 小写、无点的扩展名。 */
  extension: string
  /** 导入后的产物类型。 */
  kind: LocalImportKind
  /** 对应功能卡的中文名（英文界面用 kind 自行翻译时也用它做兜底提示）。 */
  feature: string
}

/** 本地导入支持的格式表（顺序即文档展示顺序）。 */
export const LOCAL_IMPORT_FORMATS: readonly LocalImportFormat[] = [
  { extension: 'md', kind: 'word', feature: 'AI Word' },
  { extension: 'markdown', kind: 'word', feature: 'AI Word' },
  { extension: 'txt', kind: 'word', feature: 'AI Word' },
  { extension: 'html', kind: 'word', feature: 'AI Word' },
  { extension: 'htm', kind: 'word', feature: 'AI Word' },
  { extension: 'docx', kind: 'word', feature: 'AI Word' },
  { extension: 'doc', kind: 'word', feature: 'AI Word' },
  { extension: 'xlsx', kind: 'excel', feature: 'AI Excel' },
  { extension: 'xls', kind: 'excel', feature: 'AI Excel' },
  { extension: 'csv', kind: 'excel', feature: 'AI Excel' },
  { extension: 'tsv', kind: 'excel', feature: 'AI Excel' },
  { extension: 'pptx', kind: 'ppt', feature: 'AI PPT' },
  { extension: 'ppt', kind: 'ppt', feature: 'AI PPT' },
  { extension: 'json', kind: 'ppt', feature: 'AI PPT' },
  { extension: 'pdf', kind: 'pdf', feature: 'AI PDF' },
  { extension: 'xmind', kind: 'mindmap', feature: '思维导图' },
  { extension: 'zip', kind: 'prototype', feature: '原型设计' },
  { extension: 'png', kind: 'image', feature: '产物与文件（图片）' },
  { extension: 'jpg', kind: 'image', feature: '产物与文件（图片）' },
  { extension: 'jpeg', kind: 'image', feature: '产物与文件（图片）' },
  { extension: 'webp', kind: 'image', feature: '产物与文件（图片）' },
  { extension: 'gif', kind: 'image', feature: '产物与文件（图片）' },
  { extension: 'bmp', kind: 'image', feature: '产物与文件（图片）' },
  { extension: 'svg', kind: 'image', feature: '产物与文件（图片）' },
]

/** 由「创作」插件（awbotdsh-media）打开、不在生态里导入的扩展名。 */
export const MEDIA_OPEN_EXTENSIONS: readonly string[] = [
  'psd', 'psb', 'glb', 'gltf', 'fbx', 'blend',
]

/** 单个本地文件导入上限（与工作区导入上限一致）。 */
export const MAX_LOCAL_IMPORT_BYTES = 64 * 1024 * 1024

/** 把扩展名转成小写无点形式。 */
export function extensionOf (name: string): string {
  const dot = name.lastIndexOf('.')
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase()
}

/**
 * 查一个扩展名在本地导入表里的条目。
 * @param extension - 扩展名（带不带点均可）。
 * @returns 命中的格式说明；不支持时返回 null。
 */
export function localImportFormat (extension: string): LocalImportFormat | null {
  const key = extension.replace(/^\./, '').toLowerCase()
  return LOCAL_IMPORT_FORMATS.find(item => item.extension === key) ?? null
}

/** 一个本地文件是否可以由生态导入（扩展名在白名单里）。 */
export function canImportLocal (path: string): boolean {
  return localImportFormat(extensionOf(path)) !== null
}

/**
 * 把一条本机文件路径导入为新文档。
 *
 * 每次都新建文档，不复用已有文档（导入为目标格式的新文档）。
 * @param service - 日常工作域服务。
 * @param rawPath - 本机绝对路径。
 * @returns 产物类型、新文档 id 与产物摘要。
 * @throws 路径非法、文件不存在、类型不支持或导入失败时给出可行动错误。
 */
export async function importLocalArtifact (
  service: DailyService, rawPath: unknown,
): Promise<{ kind: LocalImportKind; id: string | number; summary: ArtifactSummary }> {
  const path = typeof rawPath === 'string' ? rawPath.trim() : ''
  if (!path) throw new Error('缺少文件路径')
  if (!isAbsolute(path)) throw new Error(`请提供本机绝对路径：${path}`)
  const info = await stat(path).catch(() => null)
  if (!info?.isFile()) throw new Error(`文件不存在或不是普通文件：${path}`)
  if (info.size > MAX_LOCAL_IMPORT_BYTES) {
    throw new Error(`文件超过 ${String(MAX_LOCAL_IMPORT_BYTES / 1024 / 1024)}MB 导入上限，请先拆分或压缩`)
  }
  const extension = extensionOf(path)
  const format = localImportFormat(extension)
  if (!format) {
    if (MEDIA_OPEN_EXTENSIONS.includes(extension)) {
      throw new Error(`.${extension} 请用「创作」插件打开：图片 / PSD 用「AI 图像创作」，3D 文件用「3D」`)
    }
    throw new Error(unsupportedMessage(extension))
  }
  const title = basename(path, extname(path)).slice(0, 200) || '未命名'
  const bytes = await readFile(path)
  const id = await importBytes(service, format.kind, extension, { bytes, title, filename: basename(path) })
  const summary = await summaryOf(service, format.kind, id)
  return { kind: format.kind, id, summary }
}

/** 不支持扩展名时的可行动错误：列出支持的类型。 */
export function unsupportedMessage (extension: string): string {
  const suffix = extension ? '.' + extension : '无扩展名'
  const supported = LOCAL_IMPORT_FORMATS.map(item => '.' + item.extension).join(' ')
  return `暂不支持用 AWBotDSH 打开 ${suffix}：支持 ${supported}`
}

interface LocalImportInput {
  bytes: Buffer
  title: string
  filename: string
}

/** 按类型把字节导入为新文档，返回新文档 id。 */
async function importBytes (
  service: DailyService, kind: LocalImportKind, extension: string, input: LocalImportInput,
): Promise<string | number> {
  if (kind === 'word') {
    const doc = await service.word.create({ title: input.title })
    if (extension === 'docx' || extension === 'doc') {
      const result = await service.word.importDocx(doc.id, { bytes: input.bytes, filename: input.filename })
      return result.id
    }
    if (extension === 'html' || extension === 'htm') {
      const result = await service.word.importText(doc.id, { text: input.bytes.toString('utf8'), format: 'html' })
      return result.id
    }
    const result = await service.word.importText(doc.id, {
      text: input.bytes.toString('utf8'),
      format: extension === 'txt' ? 'text' : 'markdown',
    })
    return result.id
  }
  if (kind === 'excel') {
    if (extension === 'csv' || extension === 'tsv') {
      const result = await service.excel.importCsv({ bytes: input.bytes, filename: input.filename, title: input.title })
      return result.id
    }
    const result = await service.excel.importXlsx({ bytes: input.bytes, filename: input.filename, title: input.title })
    return result.id
  }
  if (kind === 'ppt') {
    if (extension === 'json') {
      const result = await service.ppt.importJson(input.bytes.toString('utf8'))
      return result.id
    }
    const result = await service.ppt.importPptx({ bytes: input.bytes, title: input.title, filename: input.filename })
    return result.id
  }
  if (kind === 'pdf') {
    const result = await service.pdf.import({ name: input.filename, bytes: input.bytes })
    return result.id
  }
  if (kind === 'mindmap') {
    const result = await service.mindmap.importXmindBytes(input.bytes, input.title)
    return result.id
  }
  if (kind === 'prototype') {
    const result = await service.prototype.importPackage(input.bytes, { title: input.title })
    return result.id
  }
  // 图片：写入统一图片产物库，来源标记为 local。
  const store = await imageStore()
  const record = await store.save({ name: input.filename, bytes: input.bytes, source: 'local' })
  return record.id
}

/** 读取新导入文档的统一摘要：复用产物聚合，保持与产物工作台一致。 */
async function summaryOf (service: DailyService, kind: LocalImportKind, id: string | number): Promise<ArtifactSummary> {
  const summary = await getArtifact(service, kind, id)
  if (summary === null) throw new Error(`导入后的 ${kind} 文档不存在：${String(id)}`)
  return summary
}
