/**
 * 「目录设置」卡片：把各工具的存储目录收在一处总览与修改。
 *
 * 卡片只提供入口与容器，具体每一行由拥有该目录的工具自己注册并读写，
 * 所以这里是集约入口而不是集约存储：新增工具只需注册一行，不会出现第二份值。
 */
import { createElement as h, type ReactNode } from 'react'
import type { PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { NS } from './locales.ts'

/** 卡片属性：应用设置区的运行时面、目录行渲染面与 locale 面。 */
export type DirectoriesCardProps = PropsRuntime<'settings.app.application'>
  & PropsRenderSlots<'settings.app.directories'>
  & PropsLocale<typeof NS>

/**
 * 渲染目录设置卡片：标题、说明与各工具注册的目录行。
 * @param props - 运行时面、目录行渲染面与 locale 面。
 * @returns 卡片内容。
 */
export function DirectoriesCard({ t, renderSlot }: DirectoriesCardProps): ReactNode {
  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 920 } },
    h('div', null,
      h('h2', { style: { margin: 0, fontSize: 17, fontWeight: 600, letterSpacing: '-.01em' } }, t('directories.title')),
      h('p', { style: { margin: '6px 0 0', fontSize: 12, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary,#6b7280)' } }, t('directories.hint'))),
    h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
      renderSlot('settings.app.directories', {})))
}
