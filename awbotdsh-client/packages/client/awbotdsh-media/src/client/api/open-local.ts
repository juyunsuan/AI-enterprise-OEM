/**
 * 「用 AWBotDSH 打开」的浏览器侧接口：向宿主请求读取本机图片 / PSD / 3D 文件的字节，
 * 并还原成浏览器 `File` 交给 ImageEditor 或 DirectorDesk。
 *
 * 唯一网络出口是 `../http.js`；本文件只拼路径和校验响应形状。
 */
import { isRecord, postJson } from '../http.js'
import { API_PATHS } from './paths.js'

/** 本地打开的类别：图片 / PSD 进 AI 图像创作，3D 进 3D 导演台。 */
export type MediaLocalOpenKind = 'image' | 'model'

/** 宿主读取结果。 */
export interface MediaLocalReadResult {
  readonly name: string
  readonly extension: string
  readonly kind: MediaLocalOpenKind
  readonly mime: string
  readonly bytes: number
  readonly base64: string
  /** 源文件绝对路径（`.blend` 需要路径交给 Blender 转换，界面不展示它）。 */
  readonly path: string
}

/** 判断一个扩展名（小写无点）是否由创作插件打开。 */
export const MEDIA_OPEN_EXTENSIONS: readonly string[] = [
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'psd', 'psb',
  'glb', 'gltf', 'fbx', 'blend',
]

function parseReadResult(value: unknown): MediaLocalReadResult {
  if (!isRecord(value)) throw new Error('读取本机文件失败：返回结果无效')
  const kind = value.kind === 'image' || value.kind === 'model' ? value.kind : null
  const name = typeof value.name === 'string' ? value.name : ''
  const extension = typeof value.extension === 'string' ? value.extension : ''
  const mime = typeof value.mime === 'string' ? value.mime : ''
  const base64 = typeof value.base64 === 'string' ? value.base64 : ''
  const bytes = typeof value.bytes === 'number' ? value.bytes : 0
  const path = typeof value.path === 'string' ? value.path : ''
  if (kind === null || name === '' || extension === '' || mime === '' || base64 === '') {
    throw new Error('读取本机文件失败：返回结果缺少文件内容')
  }
  return { name, extension, kind, mime, bytes, base64, path }
}

/** 读取一个本机绝对路径的图片 / PSD / 3D 文件。 */
export async function readMediaLocalFile(path: string): Promise<MediaLocalReadResult> {
  const data = await postJson<unknown>(API_PATHS.openLocalRead, { path })
  return parseReadResult(data)
}

/** 把 base64 结果还原成浏览器 `File`（名称与 MIME 保留）。 */
export function toFileOfMediaRead(result: MediaLocalReadResult): File {
  const binary = atob(result.base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return new File([bytes], result.name, { type: result.mime })
}
