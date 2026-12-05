import type { ToolExecutor, ToolField } from '../fields.js'
import type { ToolFile, ToolRun } from '../run.js'
import { imageSizeFor, orientationOf } from '../../prompts.js'
import { count, oneOf, text } from './shared.js'

const RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4'] as const
type Ratio = (typeof RATIOS)[number]

/** Even-pixel frame size per aspect ratio; frames are cropped to fill it. */
const FRAME_SIZES: Readonly<Record<Ratio, readonly [number, number]>> = {
  '16:9': [1280, 720],
  '9:16': [720, 1280],
  '1:1': [720, 720],
  '4:3': [960, 720],
  '3:4': [720, 960],
}

const MIN_SHOTS = 3
const MAX_SHOTS = 8
const MIN_SHOT_SECONDS = 3
const MAX_SHOT_SECONDS = 10
const DEFAULT_SHOT_SECONDS = 5
const SECONDS_PER_SHOT = 6
const MAX_CHARACTERS = 4
const MAX_REFERENCE_IMAGES = 2
const OUTPUT_FPS = 30
const DEFAULT_STYLE = 'Cinematic, realistic, film-like.'
const SYSTEM_RULE = '你是资深短视频编剧与分镜师。只输出一个合法 JSON 对象，不要 Markdown 代码块，不要解释。'

interface IdeaCharacter {
  readonly name: string
  readonly appearance: string
}

interface IdeaShotPlan {
  readonly visual: string
  readonly frame_prompt: string
  readonly motion_prompt: string
  readonly duration_sec: number
}

interface IdeaPlan {
  readonly title: string
  readonly story: string
  readonly characters: readonly IdeaCharacter[]
  readonly shots: readonly IdeaShotPlan[]
}

interface IdeaRequest {
  readonly idea: string
  readonly requirement: string
  readonly style: string
  readonly totalSeconds: number
  readonly ratio: Ratio
  readonly shotTarget: number
  readonly model: string
}

interface ShotOutcome {
  readonly index: number
  readonly visual: string
  readonly duration_sec: number
  readonly frame_relative: string
  readonly frame_url: string
  readonly video_relative: string
  readonly video_url: string
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function stripFence(raw: string): string {
  return raw
    .split('\n')
    .filter(line => !line.trim().startsWith('```'))
    .join('\n')
    .trim()
}

function jsonWindow(body: string): string {
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  return start >= 0 && end > start ? body.slice(start, end + 1) : ''
}

/** Parse the first object-shaped JSON candidate found in one model reply. */
function jsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const body = stripFence(trimmed)
  for (const candidate of [trimmed, body, jsonWindow(body)]) {
    if (!candidate) continue
    try {
      const parsed: unknown = JSON.parse(candidate)
      const entry = record(parsed)
      if (entry !== null) return entry
    } catch {
      // A malformed candidate is expected; the next window may still be valid JSON.
    }
  }
  return null
}

function shotSeconds(value: unknown, fallback = DEFAULT_SHOT_SECONDS): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.min(MAX_SHOT_SECONDS, Math.max(MIN_SHOT_SECONDS, Math.round(parsed)))
}

/** Pull characters that actually appear on screen; entries without a name are dropped. */
function parseCharacters(value: unknown): IdeaCharacter[] {
  if (!Array.isArray(value)) return []
  const out: IdeaCharacter[] = []
  for (const item of value) {
    const entry = record(item)
    if (entry === null) continue
    const name = text(entry.name)
    if (!name) continue
    out.push({ name, appearance: text(entry.appearance) })
    if (out.length >= MAX_CHARACTERS) break
  }
  return out
}

function parsePlan(raw: string): IdeaPlan | null {
  const body = jsonObject(raw)
  if (body === null) return null
  const entries = Array.isArray(body.shots) ? body.shots : []
  const shots: IdeaShotPlan[] = []
  for (const item of entries) {
    const shot = record(item)
    if (shot === null) continue
    const visual = text(shot.visual)
    const motion = text(shot.motion_prompt)
    if (!visual || !motion) continue
    shots.push({
      visual,
      frame_prompt: text(shot.frame_prompt) || visual,
      motion_prompt: motion,
      duration_sec: shotSeconds(shot.duration_sec),
    })
    if (shots.length >= MAX_SHOTS) break
  }
  if (shots.length === 0) return null
  const story = text(body.story)
  if (!story) return null
  return {
    title: text(body.title) || '一句话短片',
    story,
    characters: parseCharacters(body.characters),
    shots,
  }
}

/** Scale every shot duration toward the requested total when the plan drifts far from it. */
function fitTotal(plan: IdeaPlan, totalSeconds: number): IdeaPlan {
  const planned = plan.shots.reduce((sum, shot) => sum + shot.duration_sec, 0)
  if (planned <= 0 || Math.abs(planned - totalSeconds) / totalSeconds <= 0.3) return plan
  const factor = totalSeconds / planned
  return {
    ...plan,
    shots: plan.shots.map(shot => ({ ...shot, duration_sec: shotSeconds(shot.duration_sec * factor) })),
  }
}

function planPrompt(request: IdeaRequest, retry: boolean): string {
  const lines = [
    `一句话创意：${request.idea}`,
    `额外要求：${request.requirement || '（无）'}`,
    `整体风格：${request.style}`,
    `成片总时长约 ${request.totalSeconds} 秒，画幅 ${orientationOf(request.ratio)}（${request.ratio}）。`,
    `规划 ${request.shotTarget} 个镜头（${MIN_SHOTS}-${MAX_SHOTS} 个），每个镜头 ${MIN_SHOT_SECONDS}-${MAX_SHOT_SECONDS} 秒，各镜头时长之和尽量接近 ${request.totalSeconds} 秒。`,
    '',
    '要求：',
    '- 第一镜交代整体环境，之后按动作与情绪推进；跨镜头的角色外观、服装、光线保持一致。',
    '- 画面描述必须可拍：写清景别、机位、主体动作、环境与光线，不写抽象情绪。',
    '- frame_prompt 只写静帧（构图、姿态、光线），motion_prompt 只写该镜头内的机位运动与主体动作。',
    `- 角色最多 ${MAX_CHARACTERS} 个，只列会露脸的角色；appearance 写固定外貌与服装。`,
    '- 画面里不出现文字、字幕、水印；不使用暴力、血腥等不安全内容。',
    '',
    '只输出一个 JSON 对象，字段如下：',
    '{"title":"成片标题","story":"150 字以内的故事梗概","characters":[{"name":"角色名","appearance":"固定外貌与服装"}],"shots":[{"visual":"镜头画面","frame_prompt":"首帧静帧提示词","motion_prompt":"镜头运动与主体动作提示词","duration_sec":5}]}',
  ]
  if (retry) lines.push('', '【重试】上一次输出无法解析为 JSON。这次只输出合法的 JSON 对象：不要 Markdown 代码块，不要在任何字段之外写文字。')
  return lines.join('\n')
}

/** Plan story, cast and shots with one text call, plus one JSON-only retry. */
async function planIdea(run: ToolRun, request: IdeaRequest): Promise<IdeaPlan> {
  const ask = async (retry: boolean): Promise<string> => await run.text({
    system: SYSTEM_RULE,
    user: planPrompt(request, retry),
    ...(request.model ? { model: request.model } : {}),
  })
  const first = parsePlan(await ask(false))
  if (first !== null) return fitTotal(first, request.totalSeconds)
  run.log('分镜规划结果不是合法 JSON，要求模型只输出 JSON 重试一次')
  const retried = parsePlan(await ask(true))
  if (retried === null) throw new Error('分镜规划失败：模型两次都没有返回可解析的 JSON')
  return fitTotal(retried, request.totalSeconds)
}

function framePrompt(shot: IdeaShotPlan, characters: readonly IdeaCharacter[], style: string, ratio: Ratio): string {
  const lines = [
    shot.frame_prompt,
    `风格：${style}`,
    `画幅：${orientationOf(ratio)}（${ratio}），单帧构图完整，画面内无可读文字与水印。`,
  ]
  if (characters.length > 0) {
    const cast = characters.map(item => `${item.name}：${item.appearance || '按故事自然呈现'}`).join('；')
    lines.push(`角色外观必须与下列描述一致：${cast}`)
  }
  return lines.join('\n')
}

/** Reuse the first frame as the visual anchor and the newest frame as continuity reference. */
function referenceFrames(frames: readonly ToolFile[]): ToolFile[] {
  const anchor = frames[0]
  if (anchor === undefined) return []
  const last = frames[frames.length - 1]
  if (last === undefined || last.relative === anchor.relative) return [anchor]
  return [anchor, last].slice(0, MAX_REFERENCE_IMAGES)
}

async function referenceInput(run: ToolRun, file: ToolFile): Promise<{ name: string; bytes: Buffer }> {
  return { name: file.relative.split('/').pop() || 'reference.png', bytes: await run.read(file.relative) }
}

/** Render one shot's first frame; a gateway that rejects references falls back to text only. */
async function generateFrame(
  run: ToolRun,
  request: { prompt: string; model: string; size: string; images: Array<{ name: string; bytes: Buffer }> },
): Promise<ToolFile> {
  const call = async (withReferences: boolean): Promise<ToolFile> => {
    const files = await run.image({
      prompt: withReferences ? `${request.prompt}\n参考图只用于保持角色与场景外观一致，不照抄其构图。` : request.prompt,
      size: request.size,
      ...(withReferences ? { images: request.images } : {}),
      ...(request.model ? { model: request.model } : {}),
    })
    const file = files[0]
    if (file === undefined) throw new Error('图片生成没有返回可用产物')
    return file
  }
  if (request.images.length === 0) return await call(false)
  try {
    return await call(true)
  } catch (error) {
    run.signal.throwIfAborted()
    run.log(`带参考图的帧生成失败，改为纯文本重试：${messageOf(error)}`)
    return await call(false)
  }
}

/** Re-encode every clip to one frame size, pixel format and frame rate. */
async function normalizeClips(
  run: ToolRun,
  clips: readonly ToolFile[],
  size: readonly [number, number],
  withAudio: boolean,
  label: string,
): Promise<string[]> {
  const [width, height] = size
  const filter = `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,fps=${OUTPUT_FPS}`
  const outputs: string[] = []
  for (const [index, clip] of clips.entries()) {
    const target = await run.asset(`idea-${withAudio ? 'a' : 'v'}-${index + 1}.mp4`)
    await run.ffmpeg([
      '-y',
      '-i', run.absolute(clip.relative),
      '-vf', filter,
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '20',
      '-pix_fmt', 'yuv420p',
      ...(withAudio ? ['-c:a', 'aac', '-ar', '48000', '-ac', '2'] : ['-an']),
      target.path,
    ], `${label} ${index + 1}/${clips.length}`)
    outputs.push(target.path)
  }
  return outputs
}

async function concatClips(run: ToolRun, paths: readonly string[], finalPath: string, label: string): Promise<void> {
  const list = `${paths.map(path => `file '${path.split('\\').join('/')}'`).join('\n')}\n`
  const listFile = await run.save(`idea-concat-${Date.now().toString(36)}.txt`, Buffer.from(list, 'utf8'))
  await run.ffmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', listFile.path, '-c', 'copy', finalPath], label)
}

async function renderShots(
  run: ToolRun,
  plan: IdeaPlan,
  request: Pick<IdeaRequest, 'style' | 'ratio'> & { readonly imageModel: string; readonly videoModel: string; readonly imageSize: string },
  totalSteps: number,
): Promise<ShotOutcome[]> {
  const frames: ToolFile[] = []
  const outcomes: ShotOutcome[] = []
  const total = plan.shots.length
  for (const [index, shot] of plan.shots.entries()) {
    run.signal.throwIfAborted()
    run.progress(2 + index * 2, totalSteps, `生成第 ${index + 1}/${total} 个镜头首帧`)
    const images: Array<{ name: string; bytes: Buffer }> = []
    for (const file of referenceFrames(frames)) images.push(await referenceInput(run, file))
    const frame = await generateFrame(run, {
      prompt: framePrompt(shot, plan.characters, request.style, request.ratio),
      model: request.imageModel,
      size: request.imageSize,
      images,
    })
    frames.push(frame)

    run.progress(3 + index * 2, totalSteps, `生成第 ${index + 1}/${total} 个镜头视频`)
    const clip = await run.video({
      prompt: `${shot.motion_prompt}\n风格：${request.style}`,
      ratio: request.ratio,
      duration: shot.duration_sec,
      image: { name: frame.relative.split('/').pop() || 'frame.png', bytes: await run.read(frame.relative) },
      ...(request.videoModel ? { model: request.videoModel } : {}),
    })
    outcomes.push({
      index: index + 1,
      visual: shot.visual,
      duration_sec: shot.duration_sec,
      frame_relative: frame.relative,
      frame_url: frame.url,
      video_relative: clip.relative,
      video_url: clip.url,
    })
  }
  return outcomes
}

async function runVideoIdea(input: Record<string, unknown>, run: ToolRun): Promise<Record<string, unknown>> {
  const idea = text(input.idea)
  if (!idea) throw new Error('请先填写一句话创意')
  const totalSeconds = count(input.total_seconds, 60, 5, 300)
  const request: IdeaRequest = {
    idea,
    requirement: text(input.requirement),
    style: text(input.style) || DEFAULT_STYLE,
    totalSeconds,
    ratio: oneOf(input.ratio, RATIOS, '16:9'),
    shotTarget: Math.min(MAX_SHOTS, Math.max(MIN_SHOTS, Math.round(totalSeconds / SECONDS_PER_SHOT))),
    model: text(input.model_text),
  }
  const imageModel = text(input.model_image)
  const videoModel = text(input.model_video)
  const imageSize = imageSizeFor(request.ratio)

  run.progress(1, 1, '规划故事与分镜')
  const plan = await planIdea(run, request)
  run.log(`分镜规划完成：${plan.title}，${plan.shots.length} 个镜头`)
  const totalSteps = 2 + plan.shots.length * 2

  const outcomes = await renderShots(run, plan, {
    style: request.style,
    ratio: request.ratio,
    imageModel,
    videoModel,
    imageSize,
  }, totalSteps)

  run.signal.throwIfAborted()
  run.progress(totalSteps - 1, totalSteps, '统一镜头参数并拼接成片')
  const clips: ToolFile[] = outcomes.map(item => ({
    relative: item.video_relative,
    url: item.video_url,
    path: run.absolute(item.video_relative),
  }))
  const final = await run.asset(`video-idea-${Date.now().toString(36)}.mp4`)
  try {
    const normalized = await normalizeClips(run, clips, FRAME_SIZES[request.ratio], true, '统一镜头参数')
    await concatClips(run, normalized, final.path, '拼接成片')
  } catch (error) {
    run.signal.throwIfAborted()
    // Mixed audio presence across clips breaks the concat demuxer; retry picture-only.
    run.log(`带音轨拼接失败，改为纯画面拼接：${messageOf(error)}`)
    const silent = await normalizeClips(run, clips, FRAME_SIZES[request.ratio], false, '统一镜头参数（纯画面）')
    await concatClips(run, silent, final.path, '拼接成片（纯画面）')
  }
  run.progress(totalSteps, totalSteps, '成片完成')

  const info = await run.probe(final.relative)
  const planned = plan.shots.reduce((sum, shot) => sum + shot.duration_sec, 0)
  return {
    title: plan.title,
    story: plan.story,
    shots: outcomes,
    final_url: final.url,
    final_relative: final.relative,
    duration_sec: info.durationSec > 0 ? info.durationSec : planned,
  }
}

const fields: readonly ToolField[] = [
  {
    key: 'idea',
    type: 'textarea',
    label: { zh: '一句话创意', en: 'One-line idea' },
    hint: { zh: '一句话说清要拍什么，故事、角色与分镜由模型补齐。', en: 'One line about what to shoot; the model expands story, cast and shots.' },
    placeholder: { zh: '如：凌晨四点的早餐摊，老板给最后一个客人多打了一勺豆浆', en: 'e.g. A breakfast stall at 4 a.m.; the owner gives the last customer an extra ladle of soy milk' },
  },
  {
    key: 'requirement',
    type: 'textarea',
    label: { zh: '额外要求', en: 'Extra requirements' },
    placeholder: { zh: '可选：如「不要出现人脸」「结尾落在空镜」', en: 'Optional: e.g. no faces, end on an empty shot' },
  },
  {
    key: 'style',
    type: 'text',
    label: { zh: '风格', en: 'Style' },
    hint: { zh: '同时用于首帧图与视频提示词；留空用电影写实风。', en: 'Applied to both frame and video prompts; empty uses cinematic realism.' },
    placeholder: { zh: 'Cinematic, realistic, film-like.', en: 'Cinematic, realistic, film-like.' },
    defaultValue: DEFAULT_STYLE,
  },
  {
    key: 'total_seconds',
    type: 'number',
    label: { zh: '总时长（秒）', en: 'Total duration (seconds)' },
    hint: { zh: '5–300 秒；镜头数与每镜时长按总时长规划。', en: '5-300 seconds; shot count and shot length follow it.' },
    min: 5,
    max: 300,
    step: 5,
    defaultValue: 60,
  },
  {
    key: 'ratio',
    type: 'select',
    label: { zh: '画幅', en: 'Aspect ratio' },
    defaultValue: '16:9',
    options: [
      { value: '16:9', label: { zh: '横屏 16:9', en: 'Landscape 16:9' } },
      { value: '9:16', label: { zh: '竖屏 9:16', en: 'Portrait 9:16' } },
      { value: '1:1', label: { zh: '方形 1:1', en: 'Square 1:1' } },
      { value: '4:3', label: { zh: '横屏 4:3', en: 'Landscape 4:3' } },
      { value: '3:4', label: { zh: '竖屏 3:4', en: 'Portrait 3:4' } },
    ],
  },
  {
    key: 'model_text',
    type: 'model',
    modelKind: 'text',
    label: { zh: '文本模型', en: 'Text model' },
    hint: { zh: '规划故事与分镜；留空跟随默认模型。', en: 'Plans story and shots; empty follows the default model.' },
  },
  {
    key: 'model_image',
    type: 'model',
    modelKind: 'image',
    label: { zh: '图像模型', en: 'Image model' },
    hint: { zh: '生成每个镜头的首帧；留空跟随网关默认模型。', en: 'Renders each shot first frame; empty uses the gateway default.' },
  },
  {
    key: 'model_video',
    type: 'model',
    modelKind: 'video',
    label: { zh: '视频模型', en: 'Video model' },
    hint: { zh: '把首帧生成为镜头视频；留空跟随网关默认模型。', en: 'Turns each first frame into a clip; empty uses the gateway default.' },
  },
]

/** Native one-line-idea short video: one planning call, per-shot frame and clip, then local ffmpeg assembly. */
export const videoIdeaExecutor: ToolExecutor = { fields, run: runVideoIdea }