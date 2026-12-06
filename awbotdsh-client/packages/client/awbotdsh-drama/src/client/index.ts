import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { createElement, useCallback, useEffect, useRef, useState } from 'react'
import * as ComfyUI from './comfyui/client.js'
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

interface PanelInjected {
  connectFrame(frame: HTMLIFrameElement, openTools: (projectId: string) => void, openComfyUI: () => void): () => void
  getLocale(): string
}

type PanelProps = PropsLocale<typeof NS> & PanelInjected

function connectFrame(
  ctx: Context,
  frame: HTMLIFrameElement,
  openTools: (projectId: string) => void,
  openComfyUI: () => void,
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
    if ('type' in event.data && event.data.type === OPEN_COMFYUI_MESSAGE) openComfyUI()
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

function Frame({ src, title, connect, openTools, openComfyUI }: {
  src: string
  title: string
  connect: PanelInjected['connectFrame']
  openTools: (projectId: string) => void
  openComfyUI: () => void
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    const element = frame.current
    return element ? connect(element, openTools, openComfyUI) : undefined
  }, [connect, openTools, openComfyUI])
  return createElement('iframe', {
    ref: frame,
    src,
    title,
    className: styles.frame,
  })
}

function Settings({ t, connectFrame }: PanelProps) {
  const noop = useCallback(() => undefined, [])
  const noComfy = useCallback(() => undefined, [])
  return createElement('div', { className: styles.settings },
    createElement(Frame, { src: '/drama/settings', title: t('settings.title'), connect: connectFrame, openTools: noop, openComfyUI: noComfy }))
}

function Workbench({ t, connectFrame, getLocale }: PanelProps) {
  const [mode, setMode] = useState<'workbench' | 'tools' | 'comfyui'>('workbench')
  const [toolsProjectId, setToolsProjectId] = useState('')
  const [comfySessionId] = useState(() => {
    const key = 'drama.comfyui.session'
    try {
      const saved = window.localStorage.getItem(key)
      if (saved) return saved
      const id = 'drama-' + crypto.randomUUID()
      window.localStorage.setItem(key, id)
      return id
    } catch {
      return 'drama-' + crypto.randomUUID()
    }
  })
  const openTools = useCallback((projectId: string) => {
    setToolsProjectId(projectId)
    setMode('tools')
  }, [])
  const openComfyUI = useCallback(() => setMode('comfyui'), [])
  const back = useCallback(() => setMode('workbench'), [])
  return createElement('div', { className: styles.workbench },
    createElement('div', { className: styles.frameHost, style: { display: mode === 'workbench' ? 'flex' : 'none' } },
      createElement(Frame, { src: '/drama', title: t('workbench.title'), connect: connectFrame, openTools, openComfyUI }),
    ),
    mode === 'tools'
      ? createElement(ToolboxPage, {
        t,
        locale: getLocale(),
        initialProjectId: toolsProjectId,
        onBack: back,
      })
      : null,
    mode === 'comfyui'
      ? createElement('div', { className: styles.comfyuiMode },
        createElement('div', { className: styles.comfyuiBar },
          createElement('button', { type: 'button', className: styles.comfyuiBack, onClick: back }, '← ' + t('workbench.back')),
          createElement('strong', null, 'ComfyUI')),
        createElement('div', { className: styles.comfyuiBody },
          createElement(ComfyUI.ComfyUIPanel, { sessionId: comfySessionId })))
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
  ComfyUI.installLocale(ctx)
  ctx.plugin({ name: 'drama-comfyui', inject: ComfyUI.inject, apply: ComfyUI.apply })
  const panelInject = (): PanelInjected => ({
    connectFrame: (frame, openTools, openComfy) => connectFrame(ctx, frame, openTools, openComfy),
    getLocale: () => ctx.locale.getLocale().active,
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
