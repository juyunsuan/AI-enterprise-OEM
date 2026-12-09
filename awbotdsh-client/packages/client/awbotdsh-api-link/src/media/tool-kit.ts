import { defineTool } from '@deepseek-ai/dsh-tools'
import { imageResults, saveGeneratedBase64, taskIdOf, taskStatusOf, type AipddModel } from './api.js'
import { strOf } from '../narrow.js'

export const tool = defineTool
export { abortReason, strOf } from '../narrow.js'

export const output = {
  schema: { type: 'string' } as const,
  render: (_args: unknown, value: string) => [{ type: 'text' as const, text: value }],
}

export function json(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&]/g, character => ({ '<': '\\u003c', '>': '\\u003e', '&': '\\u0026' })[character] ?? character)
}

export function object(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function numberOr(value: unknown, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function waitOf(value: unknown, fallback: number): number {
  return Math.max(0, Math.round(value === undefined ? fallback : numberOr(value, fallback)))
}

export async function responseError(response: Response, path: string): Promise<Error> {
  const text = await response.text().catch(() => '')
  let detail = text.trim().slice(0, 400)
  try {
    const parsed = object(JSON.parse(text))
    detail = (strOf(object(parsed.error).message) || strOf(parsed.message) || strOf(parsed.error) || detail).slice(0, 400)
  } catch {
    /* non-JSON upstream error body keeps its text */
  }
  return new Error(`AIPDD ${path} 失败（HTTP ${response.status}）${detail ? `：${detail}` : ''}`)
}

export function audioExtension(format: string): string {
  const normalized = format.trim().toLowerCase()
  return ['mp3', 'wav', 'opus', 'aac', 'flac', 'pcm'].includes(normalized) ? normalized : 'mp3'
}

export function contentTypeExtension(contentType: string): string {
  if (contentType.includes('wav')) return 'wav'
  if (contentType.includes('ogg')) return 'ogg'
  if (contentType.includes('opus')) return 'opus'
  if (contentType.includes('aac')) return 'aac'
  if (contentType.includes('flac')) return 'flac'
  return 'mp3'
}

/** Copy a Buffer/Uint8Array view into an ArrayBuffer suitable for Blob parts. */
export function arrayBufferOf(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

export function groupedModels(models: readonly AipddModel[]): Record<string, string[]> {
  const groups: Record<string, string[]> = {}
  for (const model of models) {
    groups[model.kind] = [...(groups[model.kind] ?? []), model.id]
  }
  return groups
}

export interface GeneratedImage {
  readonly url?: string
  readonly path?: string
}

export async function materializeImages(body: unknown): Promise<GeneratedImage[]> {
  const images: GeneratedImage[] = []
  for (const image of imageResults(body)) {
    if (image.url !== undefined) images.push({ url: image.url })
    else if (image.b64 !== undefined) images.push({ path: await saveGeneratedBase64(image.b64, 'png') })
  }
  return images
}

export function taskHint(value: unknown): { taskId?: string; status?: string } {
  const taskId = taskIdOf(value)
  const status = taskStatusOf(value)
  return { ...(taskId === undefined ? {} : { taskId }), ...(status ? { status } : {}) }
}
