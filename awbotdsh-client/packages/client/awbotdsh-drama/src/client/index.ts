import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { createElement, useCallback, useEffect, useRef, useState } from 'react'
import { en, NS, zh } from './locales.js'
import { ToolboxPage } from './toolbox/ToolboxPage.js'
import styles from './index.module.css'

export const inject = ['slots', 'locale']

const SLOT_ID = 'awbotdsh-drama'
const LOCALE_MESSAGE = 'awbotdsh-drama:locale'
const THEME_MESSAGE = 'awbotdsh:theme'
const READY_MESSAGE = 'awbotdsh-drama:ready'
const OPEN_TOOLS_MESSAGE = 'awbotdsh-drama:open-tools'
const OPEN_COMFYUI_MESSAGE = 'awbotdsh-drama:open-comfyui'
const OPEN_COMFYUI_RESULT = 'awbotdsh-drama:open-comfyui-result'

interface ComfyPanelResult {
  ok: boolean
  error?: string
}

interface PanelInjected {
  connectFrame(frame: HTMLIFrameElement, openTools: (projectId: string) => void, openComfyPanel: () => ComfyPanelResult): () => void
  getLocale(): string
  openComfyPanel(): ComfyPanelResult
}

type PanelProps = PropsLocale<typeof NS> & PanelInjected

function connectFrame(
  ctx: Context,
  frame: HTMLIFrameElement,
  openTools: (projectId: string) => void,
  openComfyPanel: () => ComfyPanelResult,
): () => void {
  const sendLocale = (): void => {
    frame.contentWindow?.postMessage({
      type: LOCALE_MESSAGE,
      locale: ctx.locale.getLocale().active,
    }, window.location.origin)
  }
  const hostTheme = (): 'light' | 'dark' => (
    typeof document !== 'undefined' && document.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light'
  )
  const sendTheme = (): void => {
    frame.contentWindow?.postMessage({
      type: THEME_MESSAGE,
      appearance: hostTheme(),
      source: 'client',
    }, window.location.origin)
  }
  const themeObserver = typeof MutationObserver === 'undefined' || typeof document === 'undefined'
    ? null
    : new MutationObserver(sendTheme)
  themeObserver?.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
  const receive = (event: MessageEvent<unknown>): void => {
    if (event.source !== frame.contentWindow || event.origin !== window.location.origin) return
    if (typeof event.data !== 'object' || event.data === null) return
    if ('type' in event.data && event.data.type === READY_MESSAGE) { sendLocale(); sendTheme() }
    if ('type' in event.data && event.data.type === OPEN_TOOLS_MESSAGE && 'projectId' in event.data && typeof event.data.projectId === 'string') {
      openTools(event.data.projectId)
    }
    if ('type' in event.data && event.data.type === OPEN_COMFYUI_MESSAGE) {
      frame.contentWindow?.postMessage({ type: OPEN_COMFYUI_RESULT, ...openComfyPanel() }, window.location.origin)
    }
  }
  window.addEventListener('message', receive)
  frame.addEventListener('load', sendLocale)
  frame.addEventListener('load', sendTheme)
  const unsubscribe = ctx.locale.subscribe(sendLocale)
  sendLocale()
  return () => {
    window.removeEventListener('message', receive)
    frame.removeEventListener('load', sendLocale)
    frame.removeEventListener('load', sendTheme)
    themeObserver?.disconnect()
    unsubscribe()
  }
}

function Frame({ src, title, connect, openTools, openComfyPanel }: {
  src: string
  title: string
  connect: PanelInjected['connectFrame']
  openTools: (projectId: string) => void
  openComfyPanel: () => ComfyPanelResult
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    const element = frame.current
    return element ? connect(element, openTools, openComfyPanel) : undefined
  }, [connect, openTools, openComfyPanel])
  return createElement('iframe', {
    ref: frame,
    src,
    title,
    className: styles.frame,
  })
}

function Settings({ t, connectFrame }: PanelProps) {
  const noop = useCallback(() => undefined, [])
  const noComfy = useCallback((): ComfyPanelResult => ({ ok: false, error: 'settings' }), [])
  return createElement('div', { className: styles.settings },
    createElement(Frame, { src: '/drama/settings', title: t('settings.title'), connect: connectFrame, openTools: noop, openComfyPanel: noComfy }))
}

function Workbench({ t, connectFrame, getLocale, openComfyPanel }: PanelProps) {
  const [mode, setMode] = useState<'workbench' | 'tools'>('workbench')
  const [toolsProjectId, setToolsProjectId] = useState('')
  const openTools = useCallback((projectId: string) => {
    setToolsProjectId(projectId)
    setMode('tools')
  }, [])
  const back = useCallback(() => setMode('workbench'), [])
  return createElement('div', { className: styles.workbench },
    createElement('div', { className: styles.frameHost, style: { display: mode === 'workbench' ? 'flex' : 'none' } },
      createElement(Frame, { src: '/drama', title: t('workbench.title'), connect: connectFrame, openTools, openComfyPanel }),
    ),
    mode === 'tools'
      ? createElement(ToolboxPage, {
        t,
        locale: getLocale(),
        initialProjectId: toolsProjectId,
        onBack: back,
      })
      : null,
  )
}

function Icon({ size = 18 }: { size?: number }) {
  return createElement('svg', {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.7,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
  },
  createElement('rect', { x: 3, y: 4, width: 18, height: 16, rx: 2.5 }),
  createElement('path', { d: 'M3 9h18' }),
  createElement('path', { d: 'M10 12.5l4.5 2.6-4.5 2.6z' }))
}

export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'awbotdsh-drama: dictionaries')
  const t = ctx.locale.bind(NS)
  const openComfyPanel = (): ComfyPanelResult => {
    const sidebar = ctx.get('sidebarRight')
    if (sidebar === undefined) return { ok: false, error: 'right sidebar unavailable' }
    try {
      sidebar.openTab('dsh-comfyui-web')
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
  const panelInject = (): PanelInjected => ({
    connectFrame: (frame, openTools, openComfy) => connectFrame(ctx, frame, openTools, openComfy),
    getLocale: () => ctx.locale.getLocale().active,
    openComfyPanel,
  })

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: SLOT_ID,
    locale: NS,
    inject: panelInject,
  }, Workbench))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: SLOT_ID,
    order: 44,
    label: () => t('title'),
    locale: NS,
  }, Icon))
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: SLOT_ID,
    order: 34,
    label: () => t('title'),
    locale: NS,
    inject: panelInject,
  }, Settings))
  ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
    name: 'settings.section.icon',
    id: SLOT_ID,
  }, Icon))
}