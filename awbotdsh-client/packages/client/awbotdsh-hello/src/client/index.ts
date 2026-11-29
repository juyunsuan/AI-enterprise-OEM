/** AWBotDSH hello plugin: proves slot injection into the shipped settings page. */
import { createElement } from 'react'
import type { Context } from '@deepseek-ai/cordis'
// Type-only: pulls the SlotRegistry service merge (ctx.slots).
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: pulls the settings slot map (settings.section).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'

export const inject = ['slots']

function HelloSection(): ReturnType<typeof createElement> {
  return createElement(
    'div',
    { style: { padding: '16px', fontSize: '14px' } },
    'AWBotDSH 已接入：平台账号、浏览器工作台与 RPA 将在这里配置。',
  )
}

export function apply(ctx: Context): void {
  ctx.slots.inject('settings.section', () =>
    ctx.slots.register(
      {
        name: 'settings.section',
        id: 'awbotbuddy',
        order: 90,
        label: () => 'AWBotDSH',
      },
      HelloSection,
    ),
  )
}
