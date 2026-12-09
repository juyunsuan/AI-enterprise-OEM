import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { createElement, useCallback, useEffect, useRef, useState } from 'react'
import * as ComfyUI from './comfyui/client.js'
import { DirectoryRow, pickDirectory, readWorkspaceDir, writeWorkspaceDir, type DirectoryRowInjected } from './directory-row.js'
import { en, NS, zh } from './locales.js'
import { ToolboxPage } from './toolbox/ToolboxPage.js'
import styles from './index.module.css'

export const inject = ['slots', 'locale', 'uiWorkspace']

const SLOT_ID = 'awbotdsh-media'
const LOCALE_MESSAGE = 'awbotdsh-media:locale'
const THEME_MESSAGE = 'awbotdsh:theme'
const READY_MESSAGE = 'awbotdsh-media:ready'
const OPEN_TOOLS_MESSAGE = 'awbotdsh-media:open-tools'
const OPEN_COMFYUI_MESSAGE = 'awbotdsh-media:open-comfyui'

interface PanelInjected {
  // Arrow-typed members so components can destructure and forward them without losing `this`.
  connectFrame: (frame: HTMLIFrameElement, openTools: (projectId: string, category: 'video' | 'image') => void, openComfyUI: () => void) => () => void
  getLocale: () => string
}

type PanelProps = PropsLocale<typeof NS> & PanelInjected

/** UUID v4 from `crypto.getRandomValues`, which browsers also expose on insecure origins. */
function randomId(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function connectFrame(
  ctx: Context,
  frame: HTMLIFrameElement,
  openTools: (projectId: string, category: 'video' | 'image') => void,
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
      const category = 'category' in event.data && event.data.category === 'image' ? 'image' : 'video'
      openTools(event.data.projectId, category)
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
  openTools: (projectId: string, category: 'video' | 'image') => void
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
  const [toolsCategory, setToolsCategory] = useState<'video' | 'image'>('video')
  const [comfySessionId] = useState(() => {
    const key = 'drama.comfyui.session'
    try {
      const saved = window.localStorage.getItem(key)
      if (saved) return saved
      const id = 'drama-' + randomId()
      window.localStorage.setItem(key, id)
      return id
    } catch {
      return 'drama-' + randomId()
    }
  })
  const openTools = useCallback((projectId: string, category: 'video' | 'image') => {
    setToolsProjectId(projectId)
    setToolsCategory(category)
    setMode('tools')
  }, [])
  const openComfyUI = useCallback(() =>{  setMode('comfyui') }, [])
  const back = useCallback(() =>{  setMode('workbench') }, [])
  return createElement('div', { className: styles.workbench },
    createElement('div', { className: styles.frameHost, style: { display: mode === 'workbench' ? 'flex' : 'none' } },
      createElement(Frame, { src: '/drama', title: t('workbench.title'), connect: connectFrame, openTools, openComfyUI }),
    ),
    mode === 'tools'
      ? createElement(ToolboxPage, {
        t,
        locale: getLocale(),
        initialProjectId: toolsProjectId,
        category: toolsCategory,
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
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'awbotdsh-media: dictionaries')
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
    label: () => t('sidebar.title'),
    locale: NS,
  }, Icon))
  ctx.slots.inject('settings.app.application', () => ctx.slots.register({
    name: 'settings.app.application',
    id: SLOT_ID,
    order: 1,
    label: () => t('title'),
    locale: NS,
    inject: panelInject,
  }, Settings))
  // 目录设置：创作的项目目录行，读写本插件自己的 workspaceDir。
  ctx.slots.inject('settings.app.directories', () => ctx.slots.register({
    name: 'settings.app.directories',
    id: SLOT_ID,
    order: 1,
    locale: NS,
    inject: (): DirectoryRowInjected => ({
      read: () => readWorkspaceDir().then(value => value.directory, () => ''),
      write: (path: string) => writeWorkspaceDir(path),
      pick: () => pickDirectory(ctx),
    }),
  }, DirectoryRow))
}
