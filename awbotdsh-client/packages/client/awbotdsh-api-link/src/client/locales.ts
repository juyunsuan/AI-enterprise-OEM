/** 平台接入卡片的统一文案字典：配对与 Key、接口能力、环境与引导都在这一个命名空间。 */
import { en as mediaEn, zh as mediaZh } from './media-api-dict.ts'

export const NS = 'awbotdshApiLink'

const platformZh = {
  'nav.api': 'API 与平台连接',
  'api.title': 'API 聚合设置',
  'api.sectionHint': '一次配置平台配对、AIPDD Key、接口能力与新媒体接口付费通道。',
  'api.desc': '统一填写一次 AIPDD API Key（即 AIworkin API Key）：供需服务、AIPDD 多模态、模型 → AIPDD 与小世界 AIworkin 连接都直接使用它。',
  'api.masked': '当前密钥',
  'api.source': '来源',
  'api.verified': '最近验证',
  'api.platformSites': '平台地址',
  'api.shared': '共用范围',
  'api.notConfigured': '未配置',
  'api.none': '无',
  'api.source.file': '本地凭据文件',
  'api.source.env': '环境变量',
  'api.replace': '填写或替换 AIPDD API Key',
  'api.placeholder': 'sk- 开头的 51 位密钥',
  'api.save': '保存并验证',
  'api.test': '测试连接',
  'api.clear': '清除',
  'api.saved': '已保存并验证',
  'api.tested': '验证通过',
  'api.cleared': '已清除',
  'api.clearConfirm': '清除后供需服务、模型 → AIPDD、小世界等将立即失去授权，确认清除？',
  'api.hint': '与「模型 → AIPDD」共用同一凭据：在任一处保存或清除，另一处即时同步。',
  'welcome.title': '开始使用',
  'welcome.body': '登录平台账号，或添加 API Key，即可开始使用。你的项目和文件保存在本地。',
  'welcome.addKey': '添加 API Key',
  'welcome.device': '设备绑定',
} satisfies Record<string, string>

export type LinkKey = keyof typeof zh

const platformEn = {
  'nav.api': 'API & platform link',
  'api.title': 'API aggregation',
  'api.sectionHint': 'Configure platform pairing, the AIPDD key, interface capabilities and the media API billing channel in one place.',
  'api.desc': 'Enter the AIPDD API key (the AIworkin API key) once: Supply & Demand, AIPDD multimodal, Models → AIPDD and the Small World AIworkin connection all use it.',
  'api.masked': 'Current key',
  'api.source': 'Source',
  'api.verified': 'Last verified',
  'api.platformSites': 'Platform site',
  'api.shared': 'Shared with',
  'api.notConfigured': 'Not configured',
  'api.none': 'None',
  'api.source.file': 'Local credentials file',
  'api.source.env': 'Environment variable',
  'api.replace': 'Enter or replace the AIPDD API key',
  'api.placeholder': '51-character key starting with sk-',
  'api.save': 'Save and verify',
  'api.test': 'Test connection',
  'api.clear': 'Clear',
  'api.saved': 'Saved and verified',
  'api.tested': 'Verification passed',
  'api.cleared': 'Cleared',
  'api.clearConfirm': 'Clearing removes authorization from Supply & Demand, Models → AIPDD, Small World and more. Continue?',
  'api.hint': 'Shares one credential with Models → AIPDD: saving or clearing in either place updates the other immediately.',
  'welcome.title': 'Get started',
  'welcome.body': 'Sign in to your platform account or add an API key to get started. Your projects and files stay on this device.',
  'welcome.addKey': 'Add API key',
  'welcome.device': 'Device binding',
} satisfies Record<keyof typeof platformZh, string>

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'awbotdshApiLink': LinkKey
  }
}

/** 配对/Key/环境字典与接口能力字典并成一个命名空间；两边键位无重叠。 */
export const zh = { ...platformZh, ...mediaZh }

export const en = { ...platformEn, ...mediaEn }
