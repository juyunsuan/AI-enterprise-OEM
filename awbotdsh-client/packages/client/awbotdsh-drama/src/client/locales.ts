import { toolboxEn, toolboxZh } from './toolbox/locales.js'

export const NS = 'awbotdsh-drama'

export const zh = {
  ...toolboxZh,
  'title': '音视频',
  'workbench.title': '音视频工作台',
  'workbench.back': '返回工作台',
  'settings.title': '音视频设置',
} satisfies Record<string, string>

export type DramaKey = keyof typeof zh

export const en = {
  ...toolboxEn,
  'title': 'Audio / video',
  'workbench.title': 'Audio / video workspace',
  'workbench.back': 'Back to workspace',
  'settings.title': 'Audio / video settings',
} satisfies Record<DramaKey, string>

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'awbotdsh-drama': DramaKey
  }
}