import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { createElement, useEffect, useRef } from 'react'
import { en, NS, zh } from './locales.ts'
import styles from './index.module.css'

export const inject = ['slots', 'locale']

const SLOT_ID = 'awbotdsh-supply'
const LOCALE_MESSAGE = 'awbotdsh-supply:locale'
const THEME_MESSAGE = 'awbotdsh:theme'
const READY_MESSAGE = 'awbotdsh-supply:ready'

interface PanelInjected {
  connectFrame(frame: HTMLIFrameElement): () => void
}

type PanelProps = PropsLocale<typeof NS> & PanelInjected

function connectFrame (ctx: Context, frame: HTMLIFrameElement): () => void {
  const sendLocale = (): void => {
    frame.contentWindow?.postMessage({
      type: LOCALE_MESSAGE,
      locale: ctx.locale.getLocale().active,
    }, window.location.origin)
  }
  const sendTheme = (): void => {
    frame.contentWindow?.postMessage({
      type: THEME_MESSAGE,
      appearance: typeof document !== 'undefined' && document.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light',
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

function Frame ({ src, title, connect }: { src: string; title: string; connect: PanelInjected['connectFrame'] }) {
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    const element = frame.current
    return element ? connect(element) : undefined
  }, [connect])
  return createElement('iframe', {
    ref: frame,
    src,
    title,
    className: styles.frame,
  })
}

function Workbench (props: PanelProps) {
  return createElement('div', { className: styles.workbench },
    createElement(Frame, {
      src: '/supply',
      title: props.t('workbench.title'),
      connect: (element: HTMLIFrameElement) => props.connectFrame(element),
    }))
}

function Icon ({ size = 18 }: { size?: number }) {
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
  createElement('path', { d: 'M3.5 7.5h11l-2.5-2.5M20.5 16.5h-11l2.5 2.5' }),
  createElement('circle', { cx: 18, cy: 7.5, r: 2.6 }),
  createElement('circle', { cx: 6, cy: 16.5, r: 2.6 }))
}

export function apply (ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'awbotdsh-supply: dictionaries')
  const t = ctx.locale.bind(NS)
  const frameConnector = (frame: HTMLIFrameElement): (() => void) => connectFrame(ctx, frame)
  const panelInject = (): PanelInjected => ({ connectFrame: frameConnector })

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: SLOT_ID,
    locale: NS,
    inject: panelInject,
  }, Workbench))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: SLOT_ID,
    order: 48,
    label: () => t('title'),
    locale: NS,
  }, Icon))
}
