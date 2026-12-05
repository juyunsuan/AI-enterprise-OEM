import type { ToolExecutor, ToolField } from '../fields.js'
import type { ToolRun } from '../run.js'
import { oneOf, text, uploads } from './shared.js'

function engineBase(): string {
  return String(process.env.AWBOTDSH_FACESWAP_URL || 'http://127.0.0.1:18999').replace(/\/+$/, '')
}

async function request(path: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const response = await fetch(`${engineBase()}${path}`, {
    ...init,
    signal: AbortSignal.timeout(30_000),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`换脸引擎返回 HTTP ${response.status}：${text.trim().slice(0, 300)}`)
  if (!text.trim()) return { ok: true }
  try {
    return JSON.parse(text) as Record<string, unknown>
  } catch {
    return { ok: true, text: text.trim() }
  }
}

async function runFaceSwap(input: Record<string, unknown>, run: ToolRun): Promise<Record<string, unknown>> {
  const action = oneOf(input.action, ['status', 'start', 'stop', 'configure', 'face'] as const, 'status')
  run.progress(0, 2, `换脸引擎：${action}`)
  try {
    if (action === 'status') return await request('/state')
    if (action === 'start') return await request('/start', { method: 'POST' })
    if (action === 'stop') return await request('/stop', { method: 'POST' })
    if (action === 'configure') {
      const config: Record<string, unknown> = {}
      for (const key of ['many_faces', 'mouth_mask', 'nsfw_filter', 'face_enhancer', 'live_mirror'] as const) {
        if (typeof input[key] === 'boolean') config[key] = input[key]
      }
      if (input.det_size !== undefined) config.det_size = Number(input.det_size)
      if (text(input.provider)) config.provider = text(input.provider)
      return await request('/config', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(config),
      })
    }
    const face = uploads(input.face)[0]
    if (face === undefined) throw new Error('请上传人脸图')
    const bytes = await run.read(face.relative)
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), face.name)
    return await request('/face', { method: 'POST', body: form })
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`换脸引擎不可用：${detail}。请先到 设置 → 环境检测 检查「换脸直播引擎」，或在设置里启动引擎（默认 ${engineBase()}）`)
  } finally {
    run.progress(2, 2, '完成')
  }
}

const ACTION_FIELD: ToolField = {
  key: 'action',
  type: 'select',
  defaultValue: 'status',
  label: { zh: '操作', en: 'Action' },
  options: [
    { value: 'status', label: { zh: '查看状态', en: 'Status' } },
    { value: 'start', label: { zh: '启动引擎', en: 'Start engine' } },
    { value: 'stop', label: { zh: '停止引擎', en: 'Stop engine' } },
    { value: 'configure', label: { zh: '修改参数', en: 'Configure' } },
    { value: 'face', label: { zh: '上传人脸', en: 'Upload face' } },
  ],
}

function switchField(key: string, zh: string, en: string): ToolField {
  return { key, type: 'switch', label: { zh, en }, when: { key: 'action', equals: 'configure' } }
}

/** Native control plane for the bundled face-swap engine; video never passes through the page. */
export const faceSwapLiveExecutor: ToolExecutor = {
  fields: [
    ACTION_FIELD,
    {
      key: 'face',
      type: 'upload',
      accept: 'image',
      when: { key: 'action', equals: 'face' },
      label: { zh: '人脸图', en: 'Face image' },
      hint: { zh: '会上传到本机换脸引擎；视频流不经过浏览器。', en: 'Uploaded to the local engine; the video stream never passes through the browser.' },
    },
    switchField('many_faces', '多人脸', 'Many faces'),
    switchField('mouth_mask', '嘴部遮罩', 'Mouth mask'),
    switchField('nsfw_filter', 'NSFW 过滤', 'NSFW filter'),
    switchField('face_enhancer', '人脸增强', 'Face enhancer'),
    switchField('live_mirror', '镜像', 'Mirror'),
    { key: 'det_size', type: 'number', min: 64, max: 640, label: { zh: '检测尺寸', en: 'Detection size' }, when: { key: 'action', equals: 'configure' } },
    {
      key: 'provider',
      type: 'select',
      label: { zh: '执行设备', en: 'Execution provider' },
      when: { key: 'action', equals: 'configure' },
      options: [
        { value: 'cpu', label: { zh: 'CPU', en: 'CPU' } },
        { value: 'cuda', label: { zh: 'CUDA', en: 'CUDA' } },
      ],
    },
  ],
  run: runFaceSwap,
}