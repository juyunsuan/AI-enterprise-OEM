export const NS = 'awbotdsh-insight'

export const zh = {
  'title': '智慧分析',
  'workbench.title': '智慧分析工作台',
  'settings.title': '智慧分析设置',
} satisfies Record<string, string>

export type InsightKey = keyof typeof zh

export const en = {
  'title': 'Insight',
  'workbench.title': 'Insight workspace',
  'settings.title': 'Insight settings',
} satisfies Record<InsightKey, string>

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    'awbotdsh-insight': InsightKey
  }
}
