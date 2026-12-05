import type { ToolExecutor } from '../fields.js'
import type { ToolRun } from '../run.js'
import { text, uploads } from './shared.js'

const DEFAULT_PROMPT = '去除图片中的水印与台标，保持画面其余部分不变'

async function runImageWatermark(input: Record<string, unknown>, run: ToolRun): Promise<Record<string, unknown>> {
  const images = uploads(input.images)
  if (images.length === 0) throw new Error('请至少上传一张图片')
  const prompt = text(input.prompt) || DEFAULT_PROMPT
  const model = text(input.model)
  const outputs = []
  for (const [index, image] of images.entries()) {
    run.progress(index, images.length, `处理第 ${index + 1}/${images.length} 张`)
    const bytes = await run.read(image.relative)
    const files = await run.image({
      prompt,
      ...(model ? { model } : {}),
      images: [{ name: image.name, bytes }],
    })
    outputs.push(...files)
  }
  run.progress(images.length, images.length, '完成')
  return { prompt, images: outputs, count: outputs.length }
}

/** Native image-watermark removal: one image-edit call per uploaded image. */
export const imageWatermarkExecutor: ToolExecutor = {
  fields: [
    {
      key: 'images',
      type: 'upload',
      accept: 'image',
      multiple: true,
      maxFiles: 20,
      label: { zh: '图片', en: 'Images' },
      hint: { zh: '支持批量；每张图片单独走一次图生图。', en: 'Batch supported; each image runs one image-edit call.' },
    },
    { key: 'model', type: 'model', modelKind: 'image', label: { zh: '图像模型', en: 'Image model' }, hint: { zh: '建议选择支持图生图的模型；留空自动选择。', en: 'Prefer an image-to-image model; leave empty to auto-select.' } },
    {
      key: 'prompt',
      type: 'textarea',
      label: { zh: '处理指令', en: 'Instruction' },
      placeholder: { zh: DEFAULT_PROMPT, en: 'Remove watermarks and logos, keep the rest of the image unchanged' },
    },
  ],
  run: runImageWatermark,
}