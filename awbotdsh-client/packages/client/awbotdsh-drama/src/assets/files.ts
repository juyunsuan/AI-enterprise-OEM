import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { IncomingMessage } from 'node:http'

const EXT_ALLOW = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4', '.mov', '.webm', '.mp3', '.wav', '.m4a', '.opus', '.ogg', '.srt', '.txt', '.md', '.json'])

export interface SavedUpload {
  name: string
  relative: string
  path: string
  bytes: number
}

export function safeUploadName(raw: string): { name: string; ext: string } {
  const base = String(raw || 'upload').replace(/[\\/]+/g, '-').replace(/[<>:"|?*\u0000-\u001f]/g, '-').trim().slice(0, 120) || 'upload'
  const ext = extname(base).toLowerCase()
  if (!EXT_ALLOW.has(ext)) return { name: base + '.bin', ext: '.bin' }
  return { name: base, ext }
}

export async function saveUploadStream(
  req: IncomingMessage,
  dir: string,
  relativeDir: string,
  rawName: string,
  maxBytes: number,
): Promise<SavedUpload> {
  const { name, ext } = safeUploadName(rawName)
  const stored = `${randomUUID()}${ext}`
  await mkdir(dir, { recursive: true })
  const target = join(dir, stored)
  const out = createWriteStream(target)
  let bytes = 0
  try {
    for await (const chunk of req) {
      const piece: Buffer = typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk as Uint8Array)
      bytes += piece.byteLength
      if (bytes > maxBytes) throw new Error(`上传文件超过 ${Math.round(maxBytes / 1024 / 1024)}MB`)
      if (!out.write(piece)) await new Promise<void>(resolve => out.once('drain', resolve))
    }
  } catch (error) {
    out.destroy()
    throw error
  } finally {
    await new Promise<void>(resolve => out.end(resolve))
  }
  if (bytes === 0) throw new Error('上传文件为空')
  return { name, relative: `${relativeDir}/${stored}`.replace(/\/+/g, '/'), path: target, bytes }
}