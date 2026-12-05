import { defineTool } from '@deepseek-ai/dsh-tools'
import type { DramaService } from '../service.js'
import type { ToolField } from './fields.js'
import { EXECUTORS } from './registry.js'
import { TOOLS, type ToolKind } from './spec.js'

const tool: any = defineTool

const output = {
  schema: { type: 'string' },
  render: (_args: unknown, value: string) => [{ type: 'text', text: String(value) }],
}

const DESCRIPTION: Record<ToolKind, string> = {
  'oral-script': '短视频口播稿：处境 + 素材 → 可直接念的逐字稿（含标题候选、净台词 txt）。',
  'article-video': '公众号文章：主题/素材 → Markdown → 公众号合规 HTML（span leaf），返回 HTML 与警告。',
  'channel-short-video': '渠道短视频：素材 → 渠道脚本 + 配音 + 竖屏成片 + 封面。',
  'media-copywrite': '音视频提取文案：链接/上传视频/上传音频 → ASR 文案 txt。链接下载需要 yt-dlp。',
  'video-clone': '视频复刻：参考视频 → 关键帧拆镜 → 逐镜生成 → 拼接成片。',
  'video-mix': '混剪短视频：素材池 + 口播文案 → 配音/字幕/混剪成片。',
  'narration-smart-edit': '口播智能剪辑：静音剪、口误剪、字幕、B-roll、垫音与成片。',
  'video-idea': '一句话生成短视频：创意 → 故事/角色/分镜 → 逐镜生成并拼接。',
  'voice-clone': '人声复刻：按行文本批量合成语音。',
  'video-dubbing': '视频配音：识别原台词 → 新音色重说 → 替换整条音轨。',
  'lip-sync': '对口型视频：驱动音频 + 底图/视频 → 对口型视频（需要 TOS 与支持参考的模型）。',
  'replace-person': '替换视频人物：原视频 + 人物参考图 → 替换人物（需要 TOS 与支持参考的模型）。',
  'replace-product': '替换视频产品：原视频 + 产品参考图 → 替换产品（需要 TOS 与支持参考的模型）。',
  'video-watermark': '视频去水印：按归一化框选区域用 ffmpeg 本地擦除。',
  'image-watermark': '图片去水印：批量图生图擦除水印。',
  'video-reverse-script': '视频反推剧本：关键帧 → 视觉模型 → 分镜 txt。',
  'face-swap-live': '换脸直播控制：查看/启停本机换脸引擎、上传人脸、修改参数。',
  'motion-blockbuster': '动效大片：文本写 MG 页面 → 随包 Chromium 逐帧 → ffmpeg 成片。',
  'whiteboard-animation': '白板动画：口播文案 → 分镜线稿 → 逐幕揭示 + 配音成片。',
  'explainer-video': '科普讲解：参考资料 → 章节解说词 → 逐帧 MG + 配音成片。',
  'music-create': '音乐创作：一句话/歌词/纯音乐/翻唱/哼唱，经 DSH 算力网关生成。',
}

function parameterFor(field: ToolField): Record<string, unknown> {
  const range = field.min === undefined && field.max === undefined
    ? ''
    : `（范围 ${field.min === undefined ? '' : String(field.min)}–${field.max === undefined ? '' : String(field.max)}）`
  const base: Record<string, unknown> = { description: range === '' ? field.label.zh : `${field.label.zh}${range}` }
  // The value-schema DSL accepts only type/enum/const on scalars; bounds stay in the description
  // and the executor clamps them.
  if (field.type === 'number') return { ...base, type: 'number' }
  if (field.type === 'switch') return { ...base, type: 'boolean' }
  if (field.type === 'select') return { ...base, type: 'string', enum: field.options?.map(option => option.value) ?? [] }
  if (field.type === 'upload') {
    return field.multiple
      ? { ...base, type: 'array', items: { type: 'string' }, description: `${field.label.zh}：本机文件绝对路径，可多个` }
      : { ...base, type: 'string', description: `${field.label.zh}：本机文件绝对路径` }
  }
  return { ...base, type: 'string' }
}

function toolName(kind: ToolKind): string {
  return `aipdd_drama_${kind.split('-').join('_')}`
}

function safeJson(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&]/g, character => ({ '<': '\\u003c', '>': '\\u003e', '&': '\\u0026' })[character] ?? character)
}

/** Native Agent tools: one per toolbox executor, sharing the page's DSH implementation. */
export function toolboxTools(service: DramaService): any[] {
  return TOOLS.flatMap(spec => {
    const executor = EXECUTORS[spec.kind]
    if (executor === undefined) return []
    const parameters: Record<string, unknown> = {
      projectId: { type: 'string', description: '插件项目 id（必填）' },
    }
    for (const field of executor.fields) parameters[field.key] = parameterFor(field)
    return [tool({
      name: toolName(spec.kind),
      description: `${DESCRIPTION[spec.kind]}（原生实现；文本走 DSH 模型网关，媒体走 AIPDD/算力网关）。`,
      parameters,
      output,
      async execute(args: Record<string, unknown>, exec: { signal: AbortSignal }) {
        const projectId = typeof args.projectId === 'string' ? args.projectId.trim() : ''
        if (!projectId) throw new Error('请提供 projectId')
        const input: Record<string, unknown> = {}
        for (const field of executor.fields) {
          const value = args[field.key]
          if (value === undefined || value === null || value === '') continue
          if (field.type !== 'upload') {
            input[field.key] = value
            continue
          }
          const paths = (Array.isArray(value) ? value : [value]).map(item => String(item || '').trim()).filter(Boolean)
          const uploaded = []
          for (const path of paths) uploaded.push(await service.toolboxImport(projectId, path))
          if (field.multiple) input[field.key] = uploaded
          else if (uploaded[0] !== undefined) input[field.key] = uploaded[0]
        }
        return safeJson(await service.toolboxRunNow(projectId, spec.kind, input, exec.signal))
      },
    })]
  })
}