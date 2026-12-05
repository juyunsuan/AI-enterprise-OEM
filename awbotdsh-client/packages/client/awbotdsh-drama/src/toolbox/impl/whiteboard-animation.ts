import type { ToolExecutor } from '../fields.js'
import type { ToolRun, ToolFile } from '../run.js'
import { parseJsonReply } from '../../llm.js'
import { count, text } from './shared.js'

interface BoardScene {
  narration: string
  title: string
  visual: string
}

interface BoardPlan {
  title: string
  scenes: BoardScene[]
}

function parsePlan(raw: string): BoardPlan {
  const parsed = parseJsonReply<unknown>(raw)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('模型没有返回白板分镜 JSON')
  const record = parsed as Record<string, unknown>
  const rows = Array.isArray(record.scenes) ? record.scenes : []
  const scenes = rows.flatMap(row => {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) return []
    const item = row as Record<string, unknown>
    const narration = String(item.narration ?? item.text ?? '').trim()
    if (!narration) return []
    return [{
      narration,
      title: String(item.title ?? item.heading ?? '').trim(),
      visual: String(item.visual ?? item.description ?? item.image_prompt ?? '').trim(),
    }]
  })
  if (scenes.length === 0) throw new Error('模型没有给出可用的白板分镜')
  return { title: String(record.title || '白板动画'), scenes: scenes.slice(0, 8) }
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

function boardHtml(input: {
  scene: BoardScene
  sceneIndex: number
  sceneCount: number
  progress: number
  width: number
  height: number
  sketch: string
}): string {
  const { width, progress, sketch } = input
  const titleSize = Math.round(width * 0.05)
  const footerSize = Math.round(width * 0.02)
  const reveal = Math.max(0, Math.min(100, progress * 100))
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
  html,body{margin:0;width:100%;height:100%;background:#f4eddc;overflow:hidden;font-family:"Segoe Print","Bradley Hand","Comic Sans MS","Noto Sans SC",cursive}
  .paper{position:absolute;inset:0;background:radial-gradient(circle at 30% 20%,#fbf6ea,#efe5cf 70%)}
  .grain{position:absolute;inset:0;opacity:.35;background-image:radial-gradient(#00000010 1px,transparent 1px);background-size:7px 7px}
  .stage{position:absolute;inset:${Math.round(width * 0.06)}px;display:flex;flex-direction:column;gap:${Math.round(width * 0.025)}px}
  h1{margin:0;font-size:${titleSize}px;color:#2f2a24;font-weight:600;letter-spacing:.02em}
  .frame{position:relative;flex:1;border:4px solid #3a332b;border-radius:18px;box-sizing:border-box;overflow:hidden;background:#fffaf0}
  .frame img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;clip-path:inset(0 ${100 - reveal}% 0 0)}
  .pen{position:absolute;top:${20 + Math.sin(progress * Math.PI * 6) * 8}%;left:${Math.max(4, reveal)}%;font-size:${Math.round(width * 0.05)}px;transform:translate(-70%,-50%) rotate(-12deg);filter:drop-shadow(0 4px 6px #0002)}
  .footer{display:flex;justify-content:space-between;font-size:${footerSize}px;color:#7a6f60}
</style></head><body>
  <div class="paper"></div><div class="grain"></div>
  <div class="stage">
    <h1>${escapeHtml(input.scene.title || input.scene.narration.slice(0, 18))}</h1>
    <div class="frame">
      <img src="${sketch}" alt="">
      <div class="pen">✎</div>
    </div>
    <div class="footer"><span>${input.sceneIndex + 1} / ${input.sceneCount}</span><span>${Math.round(progress * 100)}%</span></div>
  </div>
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

async function renderScene(run: ToolRun, input: {
  scene: BoardScene
  sceneIndex: number
  sceneCount: number
  width: number
  height: number
  audio: ToolFile
  durationSec: number
}): Promise<ToolFile> {
  const imagePrompt = [
    'Whiteboard sketch illustration on warm beige paper, hand-drawn black ink line art, rounded friendly shapes, simple composition.',
    'No text, no letters, no watermark. Clean margins, centered subject.',
    input.scene.visual || input.scene.narration,
  ].filter(Boolean).join(' ')
  const image = await run.image({ prompt: imagePrompt })
  const first = image[0]
  if (first === undefined) throw new Error('白板线稿生成失败')
  const bytes = await run.read(first.relative)
  const sketch = `data:image/png;base64,${bytes.toString('base64')}`
  const fps = 3
  const frames = Math.min(180, Math.max(9, Math.ceil(input.durationSec * fps)))
  const rendered: ToolFile[] = []
  for (let index = 0; index < frames; index += 1) {
    run.progress(index, frames, `绘制第 ${input.sceneIndex + 1} 幕 · ${index + 1}/${frames} 帧`)
    rendered.push(await run.render(boardHtml({
      scene: input.scene,
      sceneIndex: input.sceneIndex,
      sceneCount: input.sceneCount,
      progress: frames > 1 ? index / (frames - 1) : 1,
      width: input.width,
      height: input.height,
      sketch,
    }), { width: input.width, height: input.height, name: `board-${input.sceneIndex}-${index}` }))
  }
  const list = await run.save(`board-list-${input.sceneIndex}.txt`, Buffer.from(concatList(rendered.map(frame => frame.path), 1 / fps), 'utf8'))
  const silent = await run.asset(`board-${input.sceneIndex}-silent.mp4`)
  await run.ffmpeg([
    '-y', '-f', 'concat', '-safe', '0', '-i', list.path,
    '-vsync', 'vfr', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
    silent.path,
  ], `编码第 ${input.sceneIndex + 1} 幕`)
  const sceneVideo = await run.asset(`board-${input.sceneIndex}.mp4`)
  await run.ffmpeg([
    '-y', '-i', silent.path, '-i', input.audio.path,
    '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-shortest',
    sceneVideo.path,
  ], `合成第 ${input.sceneIndex + 1} 幕`)
  return sceneVideo
}

async function runWhiteboard(input: Record<string, unknown>, run: ToolRun): Promise<Record<string, unknown>> {
  const narration = text(input.narration)
  if (!narration) throw new Error('请粘贴口播文案')
  const sceneCount = count(input.scenes, 4, 2, 8)
  const modelText = text(input.model_text)
  const modelAudio = text(input.model_audio)
  const voice = text(input.voice)
  const ratio = text(input.ratio) || '9:16'
  const canvas = canvasFor(ratio)
  run.progress(0, 5, '规划白板分镜')
  const raw = await run.text({
    system: '你是白板动画的分镜师。只输出 JSON，不要解释。',
    user: [
      `把下面的口播文案拆成 ${sceneCount} 个左右的连续画面。`,
      '输出严格 JSON：{"title":"标题","scenes":[{"narration":"这一幕要念的原文句子","title":"这一幕的短标题","visual":"给线稿生成用的画面描述，明确主体、动作、物体、构图，不要文字"}]}',
      '要求：每个画面只讲一件事；画面描述里不要出现任何文字、字幕、logo；按 narration 顺序推进。',
      '',
      '口播文案：',
      narration,
    ].join('\n'),
    ...(modelText ? { model: modelText } : {}),
  })
  const plan = parsePlan(raw)
  const scenes = []
  const videos: string[] = []
  for (const [index, scene] of plan.scenes.entries()) {
    run.progress(index, plan.scenes.length, `配音第 ${index + 1}/${plan.scenes.length} 幕`)
    const audio = await run.speech({
      text: scene.narration,
      ...(modelAudio ? { model: modelAudio } : {}),
      ...(voice ? { voice } : {}),
      format: 'mp3',
    })
    const info = await run.probe(audio.relative)
    const duration = info.durationSec > 0 ? info.durationSec : Math.max(3, Math.min(30, scene.narration.length / 4.5))
    const video = await renderScene(run, { scene, sceneIndex: index, sceneCount: plan.scenes.length, width: canvas.width, height: canvas.height, audio, durationSec: duration })
    videos.push(video.path)
    scenes.push({ ...scene, duration_sec: Math.round(duration * 10) / 10, audio, video })
  }
  const list = await run.save('board-final-list.txt', Buffer.from(concatList(videos), 'utf8'))
  const final = await run.asset(`whiteboard-${Date.now()}.mp4`)
  await run.ffmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', list.path, '-c', 'copy', final.path], '拼接白板成片')
  const info = await run.probe(final.relative)
  run.progress(1, 1, '完成')
  return {
    title: plan.title,
    scenes,
    final_url: final.url,
    final_relative: final.relative,
    duration_sec: info.durationSec,
  }
}

/** Native whiteboard animation: shot plan, AI line art, Chromium reveal frames, ffmpeg join. */
export const whiteboardAnimationExecutor: ToolExecutor = {
  fields: [
    {
      key: 'narration',
      type: 'textarea',
      label: { zh: '口播文案', en: 'Narration' },
      hint: { zh: '按句拆幕，逐幕生成线稿并逐笔揭示。', en: 'Split into scenes; each scene gets a sketch revealed stroke by stroke.' },
    },
    { key: 'scenes', type: 'number', defaultValue: 4, min: 2, max: 8, label: { zh: '幕数', en: 'Scenes' } },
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
  run: runWhiteboard,
}