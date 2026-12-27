/**
 * 「用 AWBotDSH 打开」创作插件的宿主侧读取器：把本机的图片 / PSD / 3D 文件读成字节交给浏览器端编辑器。
 *
 * 只接受本文件白名单里的扩展名，只读普通文件，并有大小上限；路径必须是绝对路径。
 * 客户端经 `ctx.openWithAwbotdsh`（awbotdsh-api-link 提供）收到系统右键 / 文件关联送来的路径，
 * 再调用 `POST /api/drama/open-local-read` 取回 `{ name, extension, kind, mime, base64, bytes }`：
 * - `kind: 'image'`：交给 AI 图像创作（ImageEditor）的 `loadFiles`；
 * - `kind: 'model'`：交给 3D 导演台（DirectorDesk）的模型导入。
 */
import { readFile, stat } from 'node:fs/promises'
import { basename, extname, isAbsolute } from 'node:path'

/** 图像创作（AI 图像创作）能打开的扩展名。 */
export const MEDIA_IMAGE_OPEN_EXTENSIONS: readonly string[] = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'psd', 'psb']

/** 3D 导演台能打开的模型扩展名。 */
export const MEDIA_MODEL_OPEN_EXTENSIONS: readonly string[] = ['glb', 'gltf', 'fbx', 'blend']

/** 创作插件支持的全部本地打开扩展名。 */
export const MEDIA_OPEN_EXTENSIONS: readonly string[] = [
  ...MEDIA_IMAGE_OPEN_EXTENSIONS,
  ...MEDIA_MODEL_OPEN_EXTENSIONS,
]

/** 单个本地文件读取上限（与智慧生态本地导入上限一致）。 */
export const MAX_MEDIA_OPEN_BYTES = 64 * 1024 * 1024

/** 本地打开文件的类别：图片 / PSD 进图像创作，3D 进导演台。 */
export type MediaOpenKind = 'image' | 'model'

/** 读取结果：浏览器端据此构造 File 交给对应编辑器。 */
export interface MediaLocalFile {
  readonly name: string
  readonly extension: string
  readonly kind: MediaOpenKind
  readonly mime: string
  readonly bytes: number
  readonly base64: string
  /** 源文件绝对路径（`.blend` 需要路径交给 Blender 转换，浏览器端不会展示它）。 */
  readonly path: string
}

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  psd: 'image/vnd.adobe.photoshop',
  psb: 'image/vnd.adobe.photoshop',
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  fbx: 'application/octet-stream',
  blend: 'application/octet-stream',
}

/** 取小写无点扩展名。 */
export function mediaOpenExtensionOf (name: string): string {
  const dot = name.lastIndexOf('.')
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase()
}

/** 扩展名对应的本地打开类别；不支持时返回 null。 */
export function mediaOpenKindOf (extension: string): MediaOpenKind | null {
  const key = extension.replace(/^\./u, '').toLowerCase()
  if (MEDIA_IMAGE_OPEN_EXTENSIONS.includes(key)) return 'image'
  if (MEDIA_MODEL_OPEN_EXTENSIONS.includes(key)) return 'model'
  return null
}

/** 扩展名对应的 MIME；未知时报错，不让浏览器猜。 */
export function mediaOpenMimeOf (extension: string): string {
  const mime = MIME_BY_EXTENSION[extension.replace(/^\./u, '').toLowerCase()]
  if (mime === undefined) throw new Error(`不支持的媒体类型：.${extension}`)
  return mime
}

/**
 * 读取一个本机文件为 base64。
 * @param rawPath - 本机绝对路径。
 * @returns 名称、扩展名、类别、MIME、字节数与 base64 内容。
 * @throws 路径非绝对、文件不存在、超过上限或扩展名不支持时抛可行动错误。
 */
export async function readMediaLocalFile (rawPath: unknown): Promise<MediaLocalFile> {
  const path = typeof rawPath === 'string' ? rawPath.trim() : ''
  if (!path) throw new Error('缺少文件路径')
  if (!isAbsolute(path)) throw new Error(`请提供本机绝对路径：${path}`)
  const info = await stat(path).catch(() => null)
  if (!info?.isFile()) throw new Error(`文件不存在或不是普通文件：${path}`)
  if (info.size > MAX_MEDIA_OPEN_BYTES) {
    throw new Error(`文件超过 ${String(MAX_MEDIA_OPEN_BYTES / 1024 / 1024)}MB 打开上限，请先压缩或拆分`)
  }
  const name = basename(path)
  const extension = mediaOpenExtensionOf(name || extname(path))
  const kind = mediaOpenKindOf(extension)
  if (kind === null) {
    throw new Error(`暂不支持用 AWBotDSH 打开 .${extension || '无扩展名'}：支持 ${MEDIA_OPEN_EXTENSIONS.map(ext => '.' + ext).join(' ')}`)
  }
  const bytes = await readFile(path)
  return {
    name,
    extension,
    kind,
    mime: mediaOpenMimeOf(extension),
    bytes: bytes.byteLength,
    base64: bytes.toString('base64'),
    path,
  }
}
