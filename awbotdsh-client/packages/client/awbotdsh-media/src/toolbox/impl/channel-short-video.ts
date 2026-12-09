import type { ToolExecutor } from '../fields.js'
import type { ToolRun, ToolFile } from '../run.js'
import { parseJsonReply } from '../../llm.js'
import { count, oneOf, text } from './shared.js'

interface ChannelPlan {
  title: string
  narration: string
  bullets: string[]
  coverText: string
  caption: string
}

/** 模型回包字段是任意 JSON 值：只把字符串与数字当作文本，其余视为空，避免 `[object Object]`。 */
function asText(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

function parsePlan(raw: string): ChannelPlan {
  const parsed = parseJsonReply(raw)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('模型没有返回渠道短视频 JSON')
  const record = parsed as Record<string, unknown>
  const narration = asText(record.narration ?? record.script).trim()
  if (!narration) throw new Error('模型没有给出解说词')
  return {
    title: asText(record.title),
    narration,
    bullets: (Array.isArray(record.bullets) ? record.bullets : []).map(value => asText(value).trim()).filter(Boolean).slice(0, 5),
    coverText: asText(record.cover_text ?? record.coverText ?? record.title),
    caption: asText(record.caption ?? record.description),
  }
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

const CHANNEL_LABEL: Record<string, string> = {
  douyin: '抖音',
  wechat: '视频号',
  xiaohongshu: '小红书',
  bilibili: 'B站',
}

function frameHtml(input: { plan: ChannelPlan; channel: string; progress: number; width: number; height: number }): string {
  const { width, progress, plan } = input
  const accent = input.channel === 'xiaohongshu' ? '#ff2442' : input.channel === 'wechat' ? '#07c160' : input.channel === 'bilibili' ? '#00aeec' : '#fe2c55'
  const active = plan.bullets.length > 0 ? Math.min(plan.bullets.length - 1, Math.floor(progress * plan.bullets.length)) : -1
  const bullets = plan.bullets.map((bullet, index) => `<li style="opacity:${index <= active ? 1 : 0.3}">${escapeHtml(bullet)}</li>`).join('')
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;width:100%;height:100%;background:#0b0d12;color:#f7f8fa;overflow:hidden;font-family:"Noto Sans SC","Microsoft YaHei",system-ui,sans-serif}
  .stage{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:${Math.round(width * 0.08)}px;gap:${Math.round(width * 0.03)}px;box-sizing:border-box}
  .badge{align-self:flex-start;border:2px solid ${accent};color:${accent};border-radius:999px;padding:${Math.round(width * 0.008)}px ${Math.round(width * 0.024)}px;font-size:${Math.round(width * 0.022)}px;letter-spacing:.08em}
  h1{margin:0;font-size:${Math.round(width * 0.075)}px;line-height:1.2;font-weight:900;letter-spacing:-.01em}
  .rule{width:${Math.round(width * 0.16)}px;height:${Math.max(3, Math.round(width * 0.007))}px;background:${accent};border-radius:999px}
  ul{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:${Math.round(width * 0.02)}px}
  li{font-size:${Math.round(width * 0.032)}px;line-height:1.5;color:#dfe3ea}
  .caption{position:absolute;left:${Math.round(width * 0.08)}px;right:${Math.round(width * 0.08)}px;bottom:${Math.round(width * 0.06)}px;font-size:${Math.round(width * 0.022)}px;color:#9aa4b2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .bar{position:absolute;left:0;bottom:0;height:${Math.max(4, Math.round(width * 0.006))}px;width:${Math.round(progress * 100)}%;background:${accent}}
</style></head><body><div class="stage">
  <div class="badge">${escapeHtml(CHANNEL_LABEL[input.channel] || input.channel)}</div>
  <h1>${escapeHtml(plan.title)}</h1><div class="rule"></div><ul>${bullets}</ul>
</div><div class="caption">${escapeHtml(plan.caption)}</div><div class="bar"></div></body></html>`
}

function concatList(files: string[], durationPerFile: number): string {
  const lines: string[] = []
  for (const file of files) {
    const safe = file.split('\\').join('/').replace(/'/g, "'\\''")
    lines.push(`file '${safe}'`, `duration ${durationPerFile.toFixed(4)}`)
  }
  const first = files[0]
  if (first !== undefined) lines.push(`file '${first.split('\\').join('/').replace(/'/g, "'\\''")}'`)
  return lines.join('\n') + '\n'
}

async function runChannelShort(input: Record<string, unknown>, run: ToolRun): Promise<Record<string, unknown>> {
  const material = text(input.material)
  if (!material) throw new Error('请填写文章或素材')
  const channel = oneOf(input.channel, ['douyin', 'wechat', 'xiaohongshu', 'bilibili'] as const, 'douyin')
  const duration = count(input.duration, 45, 10, 180)
  const ratio = text(input.ratio) || '9:16'
  const canvas = canvasFor(ratio)
  const modelText = text(input.model_text)
  const modelAudio = text(input.model_audio)
  const voice = text(input.voice)
  run.progress(0, 4, '改写渠道文案')
  const raw = await run.text({
    system: '你是短视频编导。只输出 JSON，不要解释。',
    user: [
      `把下面的素材改成一条约 ${duration} 秒、适合「${CHANNEL_LABEL[channel] ?? channel}」的竖屏短视频脚本。`,
      '输出严格 JSON：{"title":"视频标题","narration":"可以直接念的解说词","bullets":["画面上要出现的3-5个短句"],"cover_text":"封面大字","caption":"发布文案/话题"}',
      '要求：开头 2 秒抓住人；中段给具体事实或步骤；结尾收住，不求关注；不要编造数据。',
      '',
      '素材：',
      material,
    ].join('\n'),
    ...(modelText ? { model: modelText } : {}),
  })
  const plan = parsePlan(raw)
  run.progress(1, 4, '合成配音')
  const audio = await run.speech({ text: plan.narration, format: 'mp3', ...(modelAudio ? { model: modelAudio } : {}), ...(voice ? { voice } : {}) })
  const info = await run.probe(audio.relative)
  const seconds = info.durationSec > 0 ? info.durationSec : Math.max(5, Math.min(duration, plan.narration.length / 4.8))
  const fps = 3
  const frames = Math.min(240, Math.max(12, Math.ceil(seconds * fps)))
  const images: ToolFile[] = []
  for (let index = 0; index < frames; index += 1) {
    run.progress(2, 4, `渲染渠道成片 ${index + 1}/${frames} 帧`)
    const frame = frameHtml({ plan, channel, progress: frames > 1 ? index / (frames - 1) : 1, width: canvas.width, height: canvas.height })
    images.push(await run.render(frame, {
      width: canvas.width,
      height: canvas.height,
      name: `channel-${index}`,
    }))
  }
  const list = await run.save('channel-list.txt', Buffer.from(concatList(images.map(image => image.path), 1 / fps), 'utf8'))
  const silent = await run.asset(`channel-${Date.now()}-silent.mp4`)
  await run.ffmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', list.path, '-vsync', 'vfr', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', silent.path], '编码渠道成片')
  run.progress(3, 4, '混入配音')
  const final = await run.asset(`channel-${Date.now()}.mp4`)
  await run.ffmpeg(['-y', '-i', silent.path, '-i', audio.path, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-shortest', final.path], '混入配音')
  const cover = images[0]
  const finalInfo = await run.probe(final.relative)
  run.progress(4, 4, '完成')
  return {
    channel,
    title: plan.title,
    narration: plan.narration,
    caption: plan.caption,
    cover_text: plan.coverText,
    final_url: final.url,
    final_relative: final.relative,
    ...(cover === undefined ? {} : { cover_url: cover.url, cover_relative: cover.relative }),
    duration_sec: finalInfo.durationSec,
  }
}

/** Native channel short video: channel-shaped script, TTS, Chromium-rendered frames and ffmpeg mux. */
export const channelShortVideoExecutor: ToolExecutor = {
  fields: [
    {
      key: 'material',
      type: 'textarea',
      label: { zh: '素材 / 文章', en: 'Material / article' },
      hint: { zh: '给主题、原文或要点；会改写成渠道脚本。', en: 'A topic, source text or notes; it is rewritten into a channel script.' },
    },
    {
      key: 'channel',
      type: 'select',
      defaultValue: 'douyin',
      label: { zh: '渠道', en: 'Channel' },
      options: [
        { value: 'douyin', label: { zh: '抖音', en: 'Douyin' } },
        { value: 'wechat', label: { zh: '视频号', en: 'WeChat Channels' } },
        { value: 'xiaohongshu', label: { zh: '小红书', en: 'Xiaohongshu' } },
        { value: 'bilibili', label: { zh: 'B站', en: 'Bilibili' } },
      ],
    },
    { key: 'duration', type: 'number', defaultValue: 45, min: 10, max: 180, label: { zh: '时长（秒）', en: 'Duration (seconds)' } },
    {
      key: 'ratio',
      type: 'select',
      defaultValue: '9:16',
      label: { zh: '画幅', en: 'Aspect ratio' },
      options: ['9:16', '16:9', '1:1', '4:3', '3:4'].map(value => ({ value, label: { zh: value, en: value } })),
    },
    { key: 'voice', type: 'text', label: { zh: '音色', en: 'Voice' }, placeholder: { zh: '声线 ID；留空使用模型默认', en: 'Voice id; empty uses the model default' } },
    { key: 'model_text', type: 'model', modelKind: 'text', label: { zh: '文本模型', en: 'Text model' } },
    { key: 'model_audio', type: 'model', modelKind: 'audio', label: { zh: '语音模型', en: 'Speech model' } },
  ],
  run: runChannelShort,
}
