export const NS = 'awbotdsh-drama'

export const zh = {
  'title': '视频/短剧',
  'workbench.title': '视频/短剧工作台',
  'settings.title': '视频/短剧设置',
} satisfies Record<string, string>

export type DramaKey = keyof typeof zh

export const en = {
  'title': 'Video / drama',
  'workbench.title': 'Video / drama workspace',
  'settings.title': 'Video / drama settings',
} satisfies Record<DramaKey, string>


declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'awbotdsh-drama': DramaKey
  }
}
