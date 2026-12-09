import type { ToolExecutor } from '../fields.js'
import type { ToolRun, ToolFile } from '../run.js'
import { parseJsonReply } from '../../llm.js'
import { count, text } from './shared.js'
import { productFields, readProductContext } from './product-context.js'

interface ExplainerSection {
  heading: string
  narration: string
  bullets: string[]
}

interface ExplainerPlan {
  title: string
  sections: ExplainerSection[]
}

/** 模型回包字段是任意 JSON 值：只把字符串与数字当作文本，其余视为空，避免 `[object Object]`。 */
function asText(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

function parsePlan(raw: string): ExplainerPlan {
  const parsed = parseJsonReply(raw)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('模型没有返回讲解结构 JSON')
  const record = parsed as Record<string, unknown>
  const rows = Array.isArray(record.sections) ? record.sections : []
  const sections = rows.flatMap((row) => {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) return []
    const item = row as Record<string, unknown>
    const heading = asText(item.heading ?? item.title).trim()
    const narration = asText(item.narration ?? item.text).trim()
    const bullets = (Array.isArray(item.bullets) ? item.bullets : []).map(value => asText(value).trim()).filter(Boolean).slice(0, 5)
    return narration ? [{ heading: heading || '要点', narration, bullets }] : []
  })
  if (sections.length === 0) throw new Error('模型没有给出可用的讲解章节')
  return { title: asText(record.title) || '科普讲解', sections: sections.slice(0, 8) }
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function canvasFor(ratio: string): { width: number; height: number } {
  if (ratio === '16:9') return { width: 1280, height: 720 }
  if (ratio === '1:1') return { width: 960, height: 960 }
  if (ratio === '4:3') return { width: 1080, height: 810 }
  if (ratio === '3:4') return { width: 810, height: 1080 }
  return { width: 720, height: 1280 }
}

function paletteFor(background: string, style: string): { bg: string; fg: string; muted: string; accent: string } {
  const dark = background !== 'light'
  const accent = style === 'warm' ? (dark ? '#f7b267' : '#c2410c')
    : style === 'tech' ? (dark ? '#67e8f9' : '#0369a1')
      : style === 'animation' ? (dark ? '#4ade80' : '#15803d')
        : style === 'handdrawn' ? (dark ? '#fbbf24' : '#b45309')
          : style === 'minimal' ? (dark ? '#a3a3a3' : '#404040')
            : (dark ? '#5ba0ff' : '#2563eb')
  return dark
    ? { bg: style === 'handdrawn' ? '#1f1b16' : '#0b1020', fg: '#f5f7fa', muted: '#9aa4b2', accent }
    : { bg: style === 'handdrawn' ? '#f7f4ec' : style === 'animation' ? '#f0fdf4' : '#f7f4ec', fg: '#1f2937', muted: '#6b7280', accent }
}

function imageDataUrl(name: string, bytes: Buffer): string {
  const ext = name.split('.').pop()?.toLowerCase() || 'png'
  const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/png'
  return `data:${mime};base64,${bytes.toString('base64')}`
}

function fontFor(style: string): string {
  return style === 'handdrawn'
    ? '"Segoe Print","Bradley Hand","Comic Sans MS","Noto Sans SC",cursive'
    : '"Noto Sans SC","Microsoft YaHei",system-ui,sans-serif'
}

function frameHtml(input: {
  planTitle: string
  section: ExplainerSection
  sectionIndex: number
  sectionCount: number
  progress: number
  width: number
  height: number
  palette: { bg: string; fg: string; muted: string; accent: string }
  style: string
  productImage?: string | undefined
}): string {
  const { width, palette } = input
  const titleSize = Math.round(width * 0.072)
  const kickerSize = Math.round(width * 0.024)
  const bulletSize = Math.round(width * 0.032)
  const active = input.section.bullets.length > 0
    ? Math.min(input.section.bullets.length - 1, Math.floor(input.progress * input.section.bullets.length))
    : -1
  const bullets = input.section.bullets.map((bullet, index) => `
      <li style="opacity:${index <= active ? 1 : 0.35};transform:translateX(${index <= active ? 0 : 18}px)">
        <span class="dot" style="background:${index <= active ? palette.accent : 'transparent'};border-color:${palette.accent}"></span>
        <span>${escapeHtml(bullet)}</span>
      </li>`).join('')
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
  html,body{margin:0;width:100%;height:100%;background:${palette.bg};color:${palette.fg};overflow:hidden;font-family:${fontFor(input.style)}}
  .stage{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:${Math.round(width * 0.08)}px;box-sizing:border-box;gap:${Math.round(width * 0.028)}px;${input.productImage ? `padding-right:${Math.round(width * 0.42)}px` : ''}}
  .product{position:absolute;right:${Math.round(width * 0.06)}px;top:50%;width:${Math.round(width * 0.32)}px;max-height:${Math.round(width * 0.5)}px;object-fit:contain;transform:translateY(-50%);border-radius:${Math.round(width * 0.02)}px;background:#ffffff12;padding:${Math.round(width * 0.012)}px;box-sizing:border-box}
  .kicker{font-size:${kickerSize}px;letter-spacing:.18em;color:${palette.muted};text-transform:uppercase}
  h1{margin:0;font-size:${titleSize}px;line-height:1.18;font-weight:800}
  .rule{width:${Math.round(width * 0.12)}px;height:${Math.max(3, Math.round(width * 0.006))}px;background:${palette.accent};border-radius:999px}
  ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:${Math.round(width * 0.022)}px}
  li{display:flex;align-items:center;gap:${Math.round(width * 0.02)}px;font-size:${bulletSize}px;line-height:1.5;transition:opacity .2s;color:${palette.fg}}
  .dot{flex:none;width:${Math.round(width * 0.018)}px;height:${Math.round(width * 0.018)}px;border-radius:50%;border:2px solid;box-sizing:border-box}
  .footer{position:absolute;left:${Math.round(width * 0.08)}px;right:${Math.round(width * 0.08)}px;bottom:${Math.round(width * 0.06)}px;display:flex;justify-content:space-between;font-size:${Math.round(width * 0.02)}px;color:${palette.muted}}
  .bar{position:absolute;left:0;bottom:0;height:${Math.max(4, Math.round(width * 0.006))}px;width:${Math.round(input.progress * 100)}%;background:${palette.accent};transition:width .2s}
</style></head><body>
  <div class="stage">
    <div class="kicker">${escapeHtml(input.planTitle)}</div>
    <h1>${escapeHtml(input.section.heading)}</h1>
    <div class="rule"></div>
    <ul>${bullets}</ul>
  </div>
  ${input.productImage ? `<img class="product" src="${input.productImage}" alt="">` : ''}
  <div class="footer"><span>${input.sectionIndex + 1} / ${input.sectionCount}</span><span>${Math.round(input.progress * 100)}%</span></div>
  <div class="bar"></div>
</body></html>`
}

function concatList(files: string[], durationPerFile?: number): string {
  const lines: string[] = []
  for (const file of files) {
    const safe = file.split('\\').join('/').replace(/'/g, "'\\''")
    lines.push(`file '${safe}'`)
    if (durationPerFile !== undefined) lines.push(`duration ${durationPerFile.toFixed(4)}`)
  }
  if (durationPerFile !== undefined && files[0] !== undefined) {
    lines.push(`file '${files[0].split('\\').join('/').replace(/'/g, "'\\''")}'`)
  }
  return lines.join('\n') + '\n'
}

async function renderSection(run: ToolRun, input: {
  planTitle: string
  section: ExplainerSection
  sectionIndex: number
  sectionCount: number
  audio: ToolFile
  durationSec: number
  width: number
  height: number
  palette: { bg: string; fg: string; muted: string; accent: string }
  style: string
  productImage?: string | undefined
}): Promise<ToolFile> {
  const fps = 3
  const frames = Math.min(180, Math.max(9, Math.ceil(input.durationSec * fps)))
  const images: ToolFile[] = []
  for (let index = 0; index < frames; index += 1) {
    run.progress(index, frames, `渲染第 ${input.sectionIndex + 1} 章 · ${index + 1}/${frames} 帧`)
    images.push(await run.render(frameHtml({
      planTitle: input.planTitle,
      section: input.section,
      sectionIndex: input.sectionIndex,
      sectionCount: input.sectionCount,
      progress: frames > 1 ? index / (frames - 1) : 1,
      width: input.width,
      height: input.height,
      palette: input.palette,
      style: input.style,
      productImage: input.productImage,
    }), { width: input.width, height: input.height, name: `explainer-${input.sectionIndex}-${index}` }))
  }
  const list = await run.save(`explainer-list-${input.sectionIndex}.txt`, Buffer.from(concatList(images.map(image => image.path), 1 / fps), 'utf8'))
  const silent = await run.asset(`explainer-${input.sectionIndex}-silent.mp4`)
  await run.ffmpeg([
    '-y',
    '-f', 'concat',
    '-safe', '0',
    '-i', list.path,
    '-vsync', 'vfr',
    '-pix_fmt', 'yuv420p',
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '20',
    silent.path,
  ], `编码第 ${input.sectionIndex + 1} 章`)
  const sectionVideo = await run.asset(`explainer-${input.sectionIndex}.mp4`)
  await run.ffmpeg([
    '-y',
    '-i', silent.path,
    '-i', input.audio.path,
    '-map', '0:v:0',
    '-map', '1:a:0',
    '-c:v', 'copy',
    '-c:a', 'aac',
    '-shortest',
    sectionVideo.path,
  ], `合成第 ${input.sectionIndex + 1} 章`)
  return sectionVideo
}

async function runExplainerVideo(input: Record<string, unknown>, run: ToolRun): Promise<Record<string, unknown>> {
  const material = text(input.material)
  if (!material) throw new Error('请粘贴参考资料')
  const target = count(input.duration, 60, 15, 600)
  const modelText = text(input.model_text)
  const modelAudio = text(input.model_audio)
  const voice = text(input.voice)
  const style = text(input.style) || 'clean'
  const background = text(input.background) || 'dark'
  const ratio = text(input.ratio) || '9:16'
  const product = await readProductContext(run, input)
  const productImage = product.productImage ? imageDataUrl(product.productImage.name, product.productImage.bytes) : undefined
  const canvas = canvasFor(ratio)
  const palette = paletteFor(background, style)
  run.progress(0, 6, '规划章节与解说词')
  const raw = await run.text({
    system: '你是科普讲解视频的编剧与分镜师。只输出 JSON，不要解释。',
    user: [
      `请把下面的参考资料改写成一条约 ${target} 秒的科普讲解视频脚本。`,
      '输出严格 JSON：{"title":"视频标题","sections":[{"heading":"章节标题","narration":"可以直接念的解说词","bullets":["屏幕上要展示的2-5个要点"]}]}',
      '要求：3-6 个章节；每章解说词 60-180 字；要点短、可读；章节之间有递进；不要照抄原文长段。',
      product.text ? `产品与素材要求：\n${product.text}` : '',
      `展现风格：${style === 'handdrawn' ? '手绘' : style === 'animation' ? '动画' : style === 'minimal' ? '极简' : style === 'tech' ? '科技' : style === 'warm' ? '暖色' : '简洁'}。`,
      '',
      '参考资料：',
      material,
    ].join('\n'),
    ...(modelText ? { model: modelText } : {}),
  })
  const plan = parsePlan(raw)
  const sections = []
  const videos: string[] = []
  for (const [index, section] of plan.sections.entries()) {
    run.progress(index + 1, plan.sections.length + 1, `配音并渲染第 ${index + 1}/${plan.sections.length} 章`)
    const audio = await run.speech({
      text: section.narration,
      ...(modelAudio ? { model: modelAudio } : {}),
      ...(voice ? { voice } : {}),
      format: 'mp3',
    })
    const info = await run.probe(audio.relative)
    const duration = info.durationSec > 0 ? info.durationSec : Math.max(3, Math.min(30, section.narration.length / 4.5))
    const video = await renderSection(run, {
      planTitle: plan.title,
      section,
      sectionIndex: index,
      sectionCount: plan.sections.length,
      audio,
      durationSec: duration,
      width: canvas.width,
      height: canvas.height,
      palette,
      style,
      productImage,
    })
    videos.push(video.path)
    sections.push({
      heading: section.heading,
      narration: section.narration,
      bullets: section.bullets,
      duration_sec: Math.round(duration * 10) / 10,
      audio,
      video,
    })
  }
  const list = await run.save('explainer-final-list.txt', Buffer.from(concatList(videos), 'utf8'))
  const final = await run.asset(`explainer-${Date.now()}.mp4`)
  await run.ffmpeg([
    '-y',
    '-f', 'concat',
    '-safe', '0',
    '-i', list.path,
    '-c', 'copy',
    final.path,
  ], '拼接讲解成片')
  const info = await run.probe(final.relative)
  run.progress(1, 1, '完成')
  return {
    title: plan.title,
    sections,
    final_url: final.url,
    final_relative: final.relative,
    duration_sec: info.durationSec,
  }
}

/** Native explainer video: chaptered narration, per-chapter TTS, Chromium-rendered frames and ffmpeg join. */
export const explainerVideoExecutor: ToolExecutor = {
  fields: [
    {
      key: 'material',
      type: 'textarea',
      label: { zh: '参考资料', en: 'Reference material' },
      hint: { zh: '主题说明 / 文章 / 文档要点；会先改写成章节解说词。', en: 'A topic brief, article or notes; it is rewritten into chaptered narration first.' },
    },
    { key: 'duration', type: 'number', defaultValue: 60, min: 15, max: 600, label: { zh: '目标时长（秒）', en: 'Target duration (seconds)' } },
    {
      key: 'style',
      type: 'select',
      defaultValue: 'clean',
      label: { zh: '视觉风格', en: 'Visual style' },
      options: [
        { value: 'clean', label: { zh: '简洁', en: 'Clean' } },
        { value: 'animation', label: { zh: '动画', en: 'Animation' } },
        { value: 'handdrawn', label: { zh: '手绘', en: 'Hand-drawn' } },
        { value: 'tech', label: { zh: '科技', en: 'Tech' } },
        { value: 'warm', label: { zh: '暖色', en: 'Warm' } },
        { value: 'minimal', label: { zh: '极简', en: 'Minimal' } },
      ],
    },
    {
      key: 'background',
      type: 'select',
      defaultValue: 'dark',
      label: { zh: '背景', en: 'Background' },
      options: [
        { value: 'dark', label: { zh: '深色', en: 'Dark' } },
        { value: 'light', label: { zh: '浅色', en: 'Light' } },
      ],
    },
    {
      key: 'ratio',
      type: 'select',
      defaultValue: '9:16',
      label: { zh: '画幅', en: 'Aspect ratio' },
      options: ['9:16', '16:9', '1:1', '4:3', '3:4'].map(value => ({ value, label: { zh: value, en: value } })),
    },
    ...productFields(),
    { key: 'voice', type: 'text', label: { zh: '音色', en: 'Voice' }, placeholder: { zh: '声线 ID；留空使用模型默认', en: 'Voice id; empty uses the model default' } },
    { key: 'model_text', type: 'model', modelKind: 'text', label: { zh: '文本模型', en: 'Text model' } },
    { key: 'model_audio', type: 'model', modelKind: 'audio', label: { zh: '语音模型', en: 'Speech model' } },
    { key: 'model_vision', type: 'model', modelKind: 'vision', required: false, label: { zh: '视觉模型', en: 'Vision model' }, hint: { zh: '解析产品图与参考素材；未上传图片时不会调用。', en: 'Reads product and reference images; unused without images.' } },
  ],
  run: runExplainerVideo,
}
