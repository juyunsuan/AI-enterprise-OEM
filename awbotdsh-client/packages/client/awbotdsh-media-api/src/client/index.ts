/**
 * 新媒体接口能力（Client 半）：在设置区挂「接口能力」面板。
 * 面板只读本插件自己的 `/api/media-api/*` 路由，不接触任何凭据明文。
 */
import { createElement as h } from 'react'
import { IconApiOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: pulls the settings slot map (settings.section, settings.section.icon).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { en, NS, zh } from './locales.ts'
import { MediaApiPanel } from './panel.tsx'

export const inject = ['slots', 'locale']

/** 设置区入口 id，与 Host 侧的 `/api/media-api` 路由同名便于排障。 */
const SLOT_ID = 'awbotdsh-media-api'

/**
 * 注册「接口能力」设置面板与侧栏图标。
 * @param ctx - Client context providing slots and locale.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'awbotdsh-media-api: dictionaries')
  const t = ctx.locale.bind(NS)
  ctx.slots.inject('settings.section', () =>
    ctx.slots.register({
      name: 'settings.section', id: SLOT_ID, order: 3, label: () => t('nav.title'), locale: NS,
    }, MediaApiPanel)
  )
  ctx.slots.inject('settings.section.icon', () =>
    ctx.slots.register({ name: 'settings.section.icon', id: SLOT_ID }, ({ size }: { size?: number }) => h(IconApiOutlineRegular, { size }))
  )
}
