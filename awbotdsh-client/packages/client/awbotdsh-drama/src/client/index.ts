import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { createElement, useCallback, useEffect, useRef, useState } from 'react'
import { en, NS, zh } from './locales.js'
import { ToolboxPage } from './toolbox/ToolboxPage.js'
import styles from './index.module.css'

export const inject = ['slots', 'locale']

const SLOT_ID = 'awbotdsh-drama'
const LOCALE_MESSAGE = 'awbotdsh-drama:locale'
const READY_MESSAGE = 'awbotdsh-drama:ready'
const OPEN_TOOLS_MESSAGE = 'awbotdsh-drama:open-tools'

interface PanelInjected {
  connectFrame(frame: HTMLIFrameElement, openTools: (projectId: string) => void): () => void
  getLocale(): string
}

type PanelProps = PropsLocale<typeof NS> & PanelInjected

function connectFrame(ctx: Context, frame: HTMLIFrameElement, openTools: (projectId: string) => void): () => void {
  const sendLocale = (): void => {
    frame.contentWindow?.postMessage({
      type: LOCALE_MESSAGE,
      locale: ctx.locale.getLocale().active,
    }, window.location.origin)
  }
  const receive = (event: MessageEvent<unknown>): void => {
    if (event.source !== frame.contentWindow || event.origin !== window.location.origin) return
    if (typeof event.data !== 'object' || event.data === null) return
    if ('type' in event.data && event.data.type === READY_MESSAGE) sendLocale()
    if ('type' in event.data && event.data.type === OPEN_TOOLS_MESSAGE && 'projectId' in event.data && typeof event.data.projectId === 'string') {
      openTools(event.data.projectId)
    }
  }
  window.addEventListener('message', receive)
  frame.addEventListener('load', sendLocale)
  const unsubscribe = ctx.locale.subscribe(sendLocale)
  sendLocale()
  return () => {
    window.removeEventListener('message', receive)
    frame.removeEventListener('load', sendLocale)
    unsubscribe()
  }
}

function Frame({ src, title, connect, openTools }: {
  src: string
  title: string
  connect: PanelInjected['connectFrame']
  openTools: (projectId: string) => void
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    const element = frame.current
    return element ? connect(element, openTools) : undefined
  }, [connect, openTools])
  return createElement('iframe', {
    ref: frame,
    src,
    title,
    className: styles.frame,
  })
}

function Settings({ t, connectFrame }: PanelProps) {
  const noop = useCallback(() => undefined, [])
  return createElement('div', { className: styles.settings },
    createElement(Frame, { src: '/drama/settings', title: t('settings.title'), connect: connectFrame, openTools: noop }))
}

function Workbench({ t, connectFrame, getLocale }: PanelProps) {
  const [mode, setMode] = useState<'workbench' | 'tools'>('workbench')
  const [toolsProjectId, setToolsProjectId] = useState('')
  const openTools = useCallback((projectId: string) => {
    setToolsProjectId(projectId)
    setMode('tools')
  }, [])
  const back = useCallback(() => setMode('workbench'), [])
  return createElement('div', { className: styles.workbench },
    createElement('div', { className: styles.frameHost, style: { display: mode === 'workbench' ? 'flex' : 'none' } },
      createElement(Frame, { src: '/drama', title: t('workbench.title'), connect: connectFrame, openTools }),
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
  const panelInject = (): PanelInjected => ({
    connectFrame: (frame, openTools) => connectFrame(ctx, frame, openTools),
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