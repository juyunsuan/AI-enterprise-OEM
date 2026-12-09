import type { ToolExecutor } from '../fields.js'
import type { ToolRun } from '../run.js'
import { text, uploads } from './shared.js'

async function runImageEdit(input: Record<string, unknown>, run: ToolRun): Promise<Record<string, unknown>> {
  const images = uploads(input.images).slice(0, 4)
  if (images.length === 0) throw new Error('请至少上传一张参考图')
  const prompt = text(input.prompt)
  if (!prompt) throw new Error('请填写编辑提示词')
  const model = text(input.model)
  const size = text(input.size)
  run.progress(0, 1, '正在生成图片')
  const files = await run.image({
    prompt,
    ...(model ? { model } : {}),
    ...(size ? { size } : {}),
    images: await Promise.all(images.map(async image => ({ name: image.name, bytes: await run.read(image.relative) }))),
  })
  run.progress(1, 1, '完成')
  return { prompt, images: files, count: files.length }
}

/** Native image-to-image / reference editing through the AIPDD image gateway. */
export const imageEditExecutor: ToolExecutor = {
  fields: [
    {
      key: 'images',
      type: 'upload',
      accept: 'image',
      multiple: true,
      maxFiles: 4,
      label: { zh: '参考图', en: 'Reference images' },
      hint: { zh: '最多 4 张，用于改风格、换背景或局部修改。', en: 'Up to 4 images for style, background or local edits.' },
    },
    {
      key: 'prompt',
      type: 'textarea',
      label: { zh: '编辑提示词', en: 'Edit prompt' },
      placeholder: { zh: '描述要保留什么、要改变什么', en: 'Describe what to keep and what to change' },
    },
    { key: 'model', type: 'model', modelKind: 'image', label: { zh: '图像模型', en: 'Image model' }, hint: { zh: '建议选择支持图生图的模型；留空自动选择。', en: 'Prefer an image-to-image model; leave empty to auto-select.' } },
    {
      key: 'size',
      type: 'select',
      label: { zh: '尺寸', en: 'Size' },
      options: ['1024x1024', '1024x1536', '1536x1024', 'auto'].map(value => ({ value, label: { zh: value, en: value } })),
      defaultValue: '1024x1024',
    },
  ],
  run: runImageEdit,
}
