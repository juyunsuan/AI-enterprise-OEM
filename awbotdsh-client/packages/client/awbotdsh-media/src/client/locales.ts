import { toolboxEn, toolboxZh } from './toolbox/locales.js'

export const NS = 'awbotdsh-media'

export const zh = {
  ...toolboxZh,
  'title': '创作',
  'sidebar.title': '创作',
  'workbench.title': '创作工作台',
  'workbench.back': '返回工作台',
  'settings.title': '创作设置',
  'directoryRow.label': '创作项目目录',
  'directoryRow.default': '默认：$DSH_HOME/awbotdsh-media/projects',
  'directoryRow.save': '保存',
  'directoryRow.reset': '恢复默认',
  'directoryRow.browse': '选择目录',
  'directoryRow.saved': '已保存',
  'directoryRow.failed': '保存失败，请重试',
} satisfies Record<string, string>

export type DramaKey = keyof typeof zh

export const en = {
  ...toolboxEn,
  'title': 'Create',
  'sidebar.title': 'Create',
  'workbench.title': 'Create workspace',
  'workbench.back': 'Back to workspace',
  'settings.title': 'Create settings',
  'directoryRow.label': 'Create project directory',
  'directoryRow.default': 'Default: $DSH_HOME/awbotdsh-media/projects',
  'directoryRow.save': 'Save',
  'directoryRow.reset': 'Reset to default',
  'directoryRow.browse': 'Choose directory',
  'directoryRow.saved': 'Saved',
  'directoryRow.failed': 'Save failed, please retry',
} satisfies Record<DramaKey, string>

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    'awbotdsh-media': DramaKey
  }
}
