export const NS = 'awbotdsh-marketing'

export const zh = {
  'title': '营销工具',
  'workbench.title': '营销工具工作台',
  'settings.title': '营销工具设置',
} satisfies Record<string, string>

export type MarketingKey = keyof typeof zh

export const en = {
  'title': 'Marketing tools',
  'workbench.title': 'Marketing workspace',
  'settings.title': 'Marketing settings',
} satisfies Record<MarketingKey, string>

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    'awbotdsh-marketing': MarketingKey
  }
}
