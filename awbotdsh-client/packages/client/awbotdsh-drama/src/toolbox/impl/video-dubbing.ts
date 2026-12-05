import type { ToolExecutor } from '../fields.js'
import type { ToolRun } from '../run.js'
import { text, uploads } from './shared.js'

async function runVideoDubbing(input: Record<string, unknown>, run: ToolRun): Promise<Record<string, unknown>> {
  const videos = uploads(input.video)
  const video = videos[0]
  if (video === undefined) throw new Error('请先上传要配音的视频')
  const model = text(input.model)
  const voice = text(input.voice)
  const language = text(input.language)
  run.progress(1, 4, '识别原台词')
  const bytes = await run.read(video.relative)
  const transcript = await run.transcribe({
    name: video.name,
    bytes,
    ...(language ? { language } : {}),
    format: 'text',
  })
  if (!transcript.text) throw new Error('未能识别原始台词：ASR 未返回有效内容')
  run.progress(2, 4, '合成配音')
  const speech = await run.speech({
    text: transcript.text,
    ...(model ? { model } : {}),
    ...(voice ? { voice } : {}),
  })
  run.progress(3, 4, '回填音轨')
  const target = await run.asset(`dubbing-${Date.now()}.mp4`)
  await run.ffmpeg([
    '-y',
    '-i', run.absolute(video.relative),
    '-i', speech.path,
    '-map', '0:v:0',
    '-map', '1:a:0',
    '-c:v', 'copy',
    '-c:a', 'aac',
    '-shortest',
    target.path,
  ], '回填音轨')
  run.progress(4, 4, '完成')
  return {
    text: transcript.text,
    video: target,
    speech,
    model,
    language,
  }
}

/** Native video dubbing: transcribe the source, synthesize the new voice, replace the audio track. */
export const videoDubbingExecutor: ToolExecutor = {
  fields: [
    {
      key: 'video',
      type: 'upload',
      accept: 'video',
      multiple: false,
      label: { zh: '源视频', en: 'Source video' },
      hint: { zh: '先识别原台词，再用新音色重说并替换整条音轨。', en: 'The original lines are transcribed, re-voiced and the whole audio track is replaced.' },
    },
    { key: 'voice', type: 'text', label: { zh: '音色 / 声线 ID', en: 'Voice id' }, placeholder: { zh: '如 alloy；留空使用模型默认', en: 'e.g. alloy; empty uses the model default' } },
    { key: 'language', type: 'text', label: { zh: '语种提示', en: 'Language hint' }, placeholder: { zh: '如 zh、en；原台词不翻译', en: 'e.g. zh, en; lines are not translated' } },
    { key: 'model', type: 'model', modelKind: 'audio', label: { zh: '语音模型', en: 'Speech model' }, hint: { zh: '留空自动选择可用语音模型。', en: 'Leave empty to auto-select a speech model.' } },
  ],
  run: runVideoDubbing,
}