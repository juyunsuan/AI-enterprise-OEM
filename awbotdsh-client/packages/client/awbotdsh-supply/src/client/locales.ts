export const NS = 'awbotdsh-supply'

export const zh = {
  'title': '供需服务',
  'workbench.title': '供需服务工作台',
} satisfies Record<string, string>

export type SupplyKey = keyof typeof zh

export const en = {
  'title': 'Supply & Demand',
  'workbench.title': 'Supply and demand workspace',
} satisfies Record<SupplyKey, string>

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    'awbotdsh-supply': SupplyKey
  }
}
