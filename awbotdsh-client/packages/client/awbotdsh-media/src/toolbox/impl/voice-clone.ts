import type { ToolExecutor } from '../fields.js'
import type { ToolRun } from '../run.js'
import { oneOf, text, uploads } from './shared.js'

async function runVoiceClone(input: Record<string, unknown>, run: ToolRun): Promise<Record<string, unknown>> {
  const raw = text(input.lines)
  const lines = raw.split('\n').map(line => line.trim()).filter(Boolean)
  if (lines.length === 0) throw new Error('请至少输入一行文本')
  const model = text(input.model)
  const reference = uploads(input.reference)[0]
  if (reference === undefined) throw new Error('请上传一段参考音频：用于复刻声线')
  const voice = await run.publicUrl(reference.relative)
  const format = oneOf(input.format, ['mp3', 'wav', 'opus', 'aac', 'flac'] as const, 'mp3')
  const speak = async (line: string): Promise<Awaited<ReturnType<typeof run.speech>>> => {
    try {
      return await run.speech({ text: line, format, ...(model ? { model } : {}), referenceAudioUrl: voice })
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      throw new Error(`参考音频声线不可用：当前语音模型可能不支持参考音频复刻。请到「应用设置 → 创作」把语音模型换成支持参考音频的模型（如 IndexTTS），或配置平台声音克隆渠道后重试。${detail ? `（${detail}）` : ''}`)
    }
  }
  const files = []
  for (const [index, line] of lines.entries()) {
    run.progress(index, lines.length, `合成第 ${index + 1}/${lines.length} 条`)
    files.push(await speak(line))
  }
  run.progress(lines.length, lines.length, '完成')
  return { lines, files, count: files.length, voice_reference: voice }
}

/** Native batch TTS for the voice-clone text mode. */
export const voiceCloneExecutor: ToolExecutor = {
  fields: [
    {
      key: 'lines',
      type: 'textarea',
      label: { zh: '文本（每行一条）', en: 'Text (one per line)' },
      hint: { zh: '每一行会生成一条语音。', en: 'Each line generates one clip.' },
      placeholder: { zh: '每一行会生成一条语音', en: 'Each line generates one clip' },
    },
    { key: 'reference', type: 'upload', accept: 'audio', multiple: false, label: { zh: '参考音频', en: 'Reference audio' }, hint: { zh: '上传一段清晰人声；需要选择支持参考音频的语音模型（如 IndexTTS）。', en: 'Upload a clean voice sample; choose a model that supports reference audio (e.g. IndexTTS).' } },
    { key: 'model', type: 'model', modelKind: 'audio', label: { zh: '语音模型', en: 'Speech model' }, hint: { zh: '选择支持参考音频/声音复刻的模型（如 IndexTTS）；打开功能时预选已配置模型。', en: 'Choose a model that supports reference audio or voice cloning (e.g. IndexTTS); the configured model is preselected.' } },
    {
      key: 'format',
      type: 'select',
      defaultValue: 'mp3',
      label: { zh: '格式', en: 'Format' },
      options: [
        { value: 'mp3', label: { zh: 'MP3', en: 'MP3' } },
        { value: 'wav', label: { zh: 'WAV', en: 'WAV' } },
        { value: 'opus', label: { zh: 'OPUS', en: 'OPUS' } },
        { value: 'aac', label: { zh: 'AAC', en: 'AAC' } },
        { value: 'flac', label: { zh: 'FLAC', en: 'FLAC' } },
      ],
    },
  ],
  run: runVoiceClone,
}
