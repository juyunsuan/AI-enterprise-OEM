import type { ToolField } from '../fields.js'
import type { ToolRun } from '../run.js'
import { text, uploads } from './shared.js'

export interface ProductContext {
  /** Manual and vision-derived facts for planning prompts. */
  readonly text: string
  /** First product image, used as an image reference where the renderer supports it. */
  readonly productImage: { name: string; bytes: Buffer } | undefined
  /** Extra reference images uploaded by the user. */
  readonly references: Array<{ name: string; bytes: Buffer }>
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Turn product fields and uploaded images into planning context.
 * Vision failure degrades to the manual fields so line-art and narration still run.
 */
export async function readProductContext(run: ToolRun, input: Record<string, unknown>): Promise<ProductContext> {
  const productFiles = uploads(input.product_images).slice(0, 4)
  const referenceFiles = uploads(input.references).slice(0, 4)
  const productImage = productFiles[0]
    ? { name: productFiles[0].name, bytes: await run.read(productFiles[0].relative) }
    : undefined
  const references: Array<{ name: string; bytes: Buffer }> = []
  for (const file of referenceFiles) {
    references.push({ name: file.name, bytes: await run.read(file.relative) })
  }
  const images = [...(productImage ? [productImage] : []), ...references].slice(0, 6)
  let description = ''
  if (images.length > 0) {
    try {
      description = await run.vision({
        system: '你是产品视觉分析师。只输出客观、可复用的画面描述，不编造参数。',
        prompt: [
          '请描述这些产品图与参考素材：产品外观、结构、材质、颜色、标识、使用场景，以及参考素材的画风、构图和光线。',
          text(input.product_material) ? `已知产品资料：${text(input.product_material)}` : '',
          text(input.product_structure) ? `已知构造描述：${text(input.product_structure)}` : '',
          '输出中文段落，控制在 300 字以内，不要分点。',
        ].filter(Boolean).join('\n'),
        images,
        ...(text(input.model_vision) ? { model: text(input.model_vision) } : {}),
      })
    } catch (error) {
      run.log(`产品图片解析失败，继续使用文字资料：${messageOf(error)}`)
    }
  }
  const facts = [
    text(input.product_material) ? `产品资料：${text(input.product_material)}` : '',
    text(input.product_structure) ? `产品构造：${text(input.product_structure)}` : '',
    text(input.requirements) ? `其他要求：${text(input.requirements)}` : '',
    description ? `图片解析：${description}` : '',
  ].filter(Boolean)
  return {
    text: facts.join('\n'),
    productImage,
    references,
  }
}

/** Shared field copy for the product brief; appended after each tool's own fields. */
export function productFields(): ReadonlyArray<ToolField> {
  return [
    {
      key: 'product_images',
      type: 'upload',
      accept: 'image',
      multiple: true,
      maxFiles: 4,
      label: { zh: '产品图片', en: 'Product images' },
      hint: { zh: '用于识别产品外观与结构，并作为画面参考。', en: 'Used to understand the product and as visual references.' },
    },
    {
      key: 'product_material',
      type: 'textarea',
      label: { zh: '产品资料', en: 'Product material' },
      placeholder: { zh: '产品名称、卖点、参数、目标人群', en: 'Name, selling points, specs and audience' },
    },
    {
      key: 'product_structure',
      type: 'textarea',
      label: { zh: '产品构造描述', en: 'Product structure' },
      placeholder: { zh: '如：可折叠支架 + 双层杯体 + 磁吸盖', en: 'e.g. folding stand, double-layer body, magnetic lid' },
    },
    {
      key: 'requirements',
      type: 'textarea',
      label: { zh: '其他要求', en: 'Other requirements' },
      placeholder: { zh: '如：不要出现人物；结尾强调保修；面向宝妈', en: 'e.g. no people; end with warranty; target new parents' },
    },
    {
      key: 'references',
      type: 'upload',
      accept: 'image',
      multiple: true,
      maxFiles: 4,
      label: { zh: '参考素材', en: 'Reference material' },
      hint: { zh: '参考画风、构图或场景；会与产品图一起解析。', en: 'Style, composition or scene references; parsed with product images.' },
    },
  ]
}
