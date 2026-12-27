/**
 * AWBotDSH 可打开的文件类型（全局文件关联、「用 AWBotDSH 打开」右键菜单与 macOS CFBundleDocumentTypes 共享的清单）。
 *
 * 清单与智慧生态插件 `src/daily/local-import.ts`、创作插件 `awbotdsh-media` 的
 * `src/app/local-open-service.ts` 保持一致：
 * - 智慧生态：Word（doc/docx/md/markdown/txt/html/htm）、Excel（xlsx/xls/csv/tsv）、
 *   PPT（pptx/ppt）、PDF（pdf）、思维导图（xmind）
 * - 创作插件：AI 图像创作（png/jpg/jpeg/webp/gif/bmp/svg/psd/psb）、3D 导演台（glb/gltf/fbx/blend）
 *
 * 通用数据格式 `.json`（PPT JSON）与 `.zip`（原型包）不注册为全局文件关联，避免抢占
 * 系统和开发工具的默认打开方式；它们仍可通过资源管理器右键「用 AWBotDSH 打开」导入。
 */
export const AWBOTDSH_FILE_ASSOCIATIONS = [
  { ext: ['doc', 'docx'], name: 'AWBotDSH Word Document', description: 'AI Word 文档' },
  { ext: ['xls', 'xlsx'], name: 'AWBotDSH Excel Spreadsheet', description: 'AI Excel 表格' },
  { ext: ['csv', 'tsv'], name: 'AWBotDSH CSV Table', description: 'AI Excel 表格' },
  { ext: ['ppt', 'pptx'], name: 'AWBotDSH Presentation', description: 'AI PPT 演示' },
  { ext: ['pdf'], name: 'AWBotDSH PDF Document', description: 'AI PDF 文档' },
  { ext: ['md', 'markdown', 'txt'], name: 'AWBotDSH Markdown Document', description: 'AI Word / Markdown 文档' },
  { ext: ['html', 'htm'], name: 'AWBotDSH HTML Document', description: 'AI Word HTML 文档' },
  { ext: ['xmind'], name: 'AWBotDSH Mind Map', description: '思维导图' },
  { ext: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg'], name: 'AWBotDSH Image', description: '图片（AI 图像创作）' },
  { ext: ['psd', 'psb'], name: 'AWBotDSH Photoshop Document', description: 'PSD 图层文档（AI 图像创作）' },
  { ext: ['glb', 'gltf', 'fbx', 'blend'], name: 'AWBotDSH 3D Model', description: '3D 模型（3D 导演台）' },
]
