import type { ToolExecutor } from '../fields.js'
import type { ToolRun } from '../run.js'
import { oneOf, text, uploads } from './shared.js'

async function runMediaCopywrite(input: Record<string, unknown>, run: ToolRun): Promise<Record<string, unknown>> {
  const source = oneOf(input.source, ['link', 'upload_video', 'upload_audio'] as const, 'upload_video')
  const model = text(input.model)
  const language = text(input.language)
  let name = ''
  let bytes: Buffer
  if (source === 'link') {
    const url = text(input.url)
    if (!url) throw new Error('请粘贴视频分享链接')
    run.progress(1, 3, '下载媒体')
    const downloaded = await run.fetchMedia(url, 'source.mp4')
    name = downloaded.relative.split('/').pop() || 'source.mp4'
    bytes = await run.read(downloaded.relative)
  } else {
    const files = uploads(input[source === 'upload_video' ? 'video' : 'audio'])
    const first = files[0]
    if (first === undefined) throw new Error(source === 'upload_video' ? '请先上传视频' : '请先上传音频')
    name = first.name
    bytes = await run.read(first.relative)
  }
  run.progress(2, 3, 'ASR 转写')
  const transcript = await run.transcribe({
    name,
    bytes,
    ...(model ? { model } : {}),
    ...(language ? { language } : {}),
    format: 'text',
  })
  if (!transcript.text) throw new Error('ASR 没有返回有效文案')
  run.progress(3, 3, '保存文案')
  const txt = await run.save(`copywrite-${Date.now()}.txt`, Buffer.from(transcript.text, 'utf8'))
  return {
    text: transcript.text,
    source,
    model,
    txt_relative: txt.relative,
    txt_url: txt.url,
    chars: transcript.text.length,
  }
}

/** Native media script extraction: download or accept a media file, transcribe it, save a txt. */
export const mediaCopywriteExecutor: ToolExecutor = {
  fields: [
    {
      key: 'source',
      type: 'select',
      defaultValue: 'upload_video',
      label: { zh: '来源', en: 'Source' },
      options: [
        { value: 'upload_video', label: { zh: '上传视频', en: 'Upload video' } },
        { value: 'upload_audio', label: { zh: '上传音频', en: 'Upload audio' } },
        { value: 'link', label: { zh: '粘贴链接', en: 'Paste a link' } },
      ],
    },
    {
      key: 'url',
      type: 'text',
      when: { key: 'source', equals: 'link' },
      label: { zh: '视频链接', en: 'Video link' },
      placeholder: { zh: '粘贴视频分享链接或整段分享文案', en: 'Paste a video share link or the full share text' },
      hint: { zh: '使用本机 yt-dlp 下载；需要先在 设置 → 环境检测 安装 yt-dlp。', en: 'Downloads with local yt-dlp; install it under Settings → Environment first.' },
    },
    {
      key: 'video',
      type: 'upload',
      accept: 'video',
      when: { key: 'source', equals: 'upload_video' },
      label: { zh: '视频', en: 'Video' },
      hint: { zh: '上限 100MB；直接交给 ASR 转写。', en: 'Up to 100MB; sent directly to ASR.' },
    },
    {
      key: 'audio',
      type: 'upload',
      accept: 'audio',
      when: { key: 'source', equals: 'upload_audio' },
      label: { zh: '音频', en: 'Audio' },
      hint: { zh: '上限 100MB；直接交给 ASR 转写。', en: 'Up to 100MB; sent directly to ASR.' },
    },
    { key: 'language', type: 'text', label: { zh: '语言提示', en: 'Language hint' }, placeholder: { zh: '如 zh、en；留空自动判断', en: 'e.g. zh, en; empty auto-detects' } },
    { key: 'model', type: 'model', modelKind: 'asr', label: { zh: 'ASR 模型', en: 'ASR model' }, hint: { zh: '留空由网关自动选择可用 ASR 模型。', en: 'Leave empty to let the gateway choose an ASR model.' } },
  ],
  run: runMediaCopywrite,
}