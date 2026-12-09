import type { ToolExecutor } from '../fields.js'
import type { ToolRun } from '../run.js'
import { oneOf, text, uploads } from './shared.js'

const TARGET_PROMPTS: Readonly<Record<string, string>> = {
  watermark: '去除图片中的水印与台标，保持画面其余部分不变',
  text: '去除图片中所有文字、字幕、数字、标签与排版文字，保持主体、背景、纹理和光影自然，涂抹痕迹不可见',
  icons: '去除图片中的图标、logo、贴纸、角标和装饰符号，保持主体、背景、纹理和光影自然',
  all: '去除图片中所有文字、字幕、图标、logo、水印、角标和贴纸，保持主体、背景、纹理与光影自然，修复痕迹不可见',
}

async function runImageWatermark(input: Record<string, unknown>, run: ToolRun): Promise<Record<string, unknown>> {
  const images = uploads(input.images)
  if (images.length === 0) throw new Error('请至少上传一张图片')
  const target = oneOf(input.target, ['watermark', 'text', 'icons', 'all', 'custom'] as const, 'watermark')
  const custom = text(input.prompt)
  if (target === 'custom' && !custom) throw new Error('选择「自定义」时请填写处理指令')
  const prompt = [TARGET_PROMPTS[target], custom].filter(Boolean).join('；') || custom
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
      key: 'target',
      type: 'select',
      defaultValue: 'watermark',
      label: { zh: '去除内容', en: 'Remove' },
      hint: { zh: '可选择只去水印，或去除全部文字、图标。', en: 'Remove watermarks only, or all text and icons.' },
      options: [
        { value: 'watermark', label: { zh: '水印 / 台标', en: 'Watermark / logo' } },
        { value: 'text', label: { zh: '全部文字', en: 'All text' } },
        { value: 'icons', label: { zh: '图标 / 贴纸', en: 'Icons / stickers' } },
        { value: 'all', label: { zh: '文字 + 图标 + 水印', en: 'Text + icons + watermark' } },
        { value: 'custom', label: { zh: '自定义', en: 'Custom' } },
      ],
    },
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
      label: { zh: '补充指令', en: 'Extra instruction' },
      placeholder: { zh: '可选：如「保留右下角品牌名」「重点清理顶部标题栏」', en: 'Optional: keep the brand mark, clean the top title bar first' },
    },
  ],
  run: runImageWatermark,
}
