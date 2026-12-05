import type { ToolExecutor } from '../fields.js'
import type { ToolRun } from '../run.js'
import { oneOf, text } from './shared.js'

async function runVoiceClone(input: Record<string, unknown>, run: ToolRun): Promise<Record<string, unknown>> {
  const raw = text(input.lines)
  const lines = raw.split('\n').map(line => line.trim()).filter(Boolean)
  if (lines.length === 0) throw new Error('请至少输入一行文本')
  const model = text(input.model)
  const voice = text(input.voice)
  const format = oneOf(input.format, ['mp3', 'wav', 'opus', 'aac', 'flac'] as const, 'mp3')
  const files = []
  for (const [index, line] of lines.entries()) {
    run.progress(index, lines.length, `合成第 ${index + 1}/${lines.length} 条`)
    files.push(await run.speech({
      text: line,
      format,
      ...(model ? { model } : {}),
      ...(voice ? { voice } : {}),
    }))
  }
  run.progress(lines.length, lines.length, '完成')
  return { lines, files, count: files.length }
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
    { key: 'voice', type: 'text', label: { zh: '声线', en: 'Voice' }, placeholder: { zh: '声线 ID，如 alloy；留空使用模型默认', en: 'Voice id, e.g. alloy; empty uses the model default' } },
    { key: 'model', type: 'model', modelKind: 'audio', label: { zh: '语音模型', en: 'Speech model' }, hint: { zh: '留空自动选择可用语音模型。', en: 'Leave empty to auto-select an available speech model.' } },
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