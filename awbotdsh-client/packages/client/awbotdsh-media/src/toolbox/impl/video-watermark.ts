import type { ToolExecutor } from '../fields.js'
import type { ToolRun } from '../run.js'
import { uploads } from './shared.js'

interface Box {
  x: number
  y: number
  width: number
  height: number
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function parseBox(value: unknown): Box | null {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>
    const x = Number(record.x)
    const y = Number(record.y)
    const width = Number(record.width ?? record.w)
    const height = Number(record.height ?? record.h)
    if ([x, y, width, height].every(Number.isFinite)) return normalizeBox({ x, y, width, height })
  }
  if (typeof value === 'string') {
    const parts = value.split(/[,，\s]+/).map(part => Number(part)).filter(Number.isFinite)
    if (parts.length === 4) return normalizeBox({ x: parts[0] ?? 0, y: parts[1] ?? 0, width: parts[2] ?? 0, height: parts[3] ?? 0 })
  }
  return null
}

function normalizeBox(box: Box): Box {
  const x = clamp01(box.x)
  const y = clamp01(box.y)
  const width = Math.min(1 - x, clamp01(box.width))
  const height = Math.min(1 - y, clamp01(box.height))
  return { x, y, width, height }
}

async function runVideoWatermark(input: Record<string, unknown>, run: ToolRun): Promise<Record<string, unknown>> {
  const videos = uploads(input.videos)
  if (videos.length === 0) throw new Error('请至少上传一个视频')
  const box = parseBox(input.box)
  if (box === null) throw new Error('请填写要擦除的区域：x,y,width,height（0–1 归一化）')
  const outputs = []
  for (const [index, video] of videos.entries()) {
    run.progress(index, videos.length, `擦除第 ${index + 1}/${videos.length} 个视频`)
    const info = await run.probe(video.relative)
    if (info.width <= 0 || info.height <= 0) throw new Error(`无法读取视频尺寸：${video.name}`)
    const x = Math.max(0, Math.round(box.x * info.width))
    const y = Math.max(0, Math.round(box.y * info.height))
    const w = Math.max(2, Math.round(box.width * info.width))
    const h = Math.max(2, Math.round(box.height * info.height))
    const target = await run.asset(`watermark-${Date.now().toString(36)}-${index}.mp4`)
    await run.ffmpeg([
      '-y',
      '-i', run.absolute(video.relative),
      '-vf', `delogo=x=${x}:y=${y}:w=${w}:h=${h}:show=0`,
      '-c:a', 'copy',
      target.path,
    ], `去水印 ${index + 1}/${videos.length}`)
    outputs.push(target)
  }
  run.progress(videos.length, videos.length, '完成')
  return { box, videos: outputs, count: outputs.length }
}

/** Native local watermark removal: ffmpeg delogo over one normalized box per video. */
export const videoWatermarkExecutor: ToolExecutor = {
  fields: [
    {
      key: 'videos',
      type: 'upload',
      accept: 'video',
      multiple: true,
      maxFiles: 20,
      label: { zh: '视频', en: 'Videos' },
      hint: { zh: '支持批量；每个视频套用同一个框选区域。', en: 'Batch supported; the same box applies to every video.' },
    },
    {
      key: 'box',
      type: 'box',
      label: { zh: '擦除区域', en: 'Erase region' },
      hint: { zh: '归一化坐标 x,y,width,height（0–1），例如 0.7,0.85,0.25,0.12 表示右下角水印。', en: 'Normalized x,y,width,height in 0–1, e.g. 0.7,0.85,0.25,0.12 for a bottom-right watermark.' },
    },
  ],
  run: runVideoWatermark,
}
