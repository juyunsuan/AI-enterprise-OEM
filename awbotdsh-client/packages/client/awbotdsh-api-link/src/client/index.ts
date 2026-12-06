/**
 * AWBotDSH 平台绑定（Client 半）：设备绑定卡片挂在「账号与余额」顶部，环境监测仍是独立设置页。
 * 一次输入「服务器地址 + 绑定码」，同时完成平台账号、Remote Host/Client 与手机任务通道。
 * 环境监测检查本机运行时与随包依赖，缺失项可由所有者在本页一键安装。
 */
import { createElement as h, useEffect, useState } from 'react'
import { IconApiOutlineRegular, IconSettingsOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: pulls the settings slot map (settings.section, settings.onboarding).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: declares the account page's top slot this plugin contributes to.
import type {} from '@deepseek-ai/dsh-client-ui-settings-account/client'
import { EnvPanel } from './env-panel.js'
import { ApiLinkCard } from './card.js'
import { en, NS, zh } from './locales.js'
import { Welcome } from './welcome.js'

export const inject = ['slots', 'locale']

async function api(action: string, payload: Record<string, unknown> = {}): Promise<any> {
  const res = await fetch('/api/platform/link/' + action, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method: action, ...payload }),
  })
  const data = await res.json().catch(() => null)
  if (!data || data.error) throw new Error((data && data.error) || '请求失败')
  return data
}

function Panel(): ReturnType<typeof h> {
  const [status, setStatus] = useState<any>(null)
  const [baseUrl, setBaseUrl] = useState('')
  const [code, setCode] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [advanced, setAdvanced] = useState(false)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')

  const load = async (): Promise<void> => {
    try {
      const data = await api('status')
      setStatus(data)
      if (!baseUrl) setBaseUrl(data.baseUrl || '')
    } catch (error: any) {
      setMessage(error.message)
    }
  }
  useEffect(() => {
    void load()
  }, [])

  const run = async (action: string, payload: Record<string, unknown>, ok: (data: any) => string): Promise<void> => {
    setBusy(action)
    setMessage('')
    try {
      const data = await api(action, payload)
      setMessage(ok(data))
      await load()
    } catch (error: any) {
      setMessage(error.message)
    } finally {
      setBusy('')
    }
  }

  const row = { display: 'flex', gap: 8, alignItems: 'center' as const, flexWrap: 'wrap' as const }
  const input = {
    flex: 1, minWidth: 0, borderRadius: 8, padding: '7px 10px', font: 'inherit', fontSize: 13,
    border: '1px solid var(--dsw-alias-border-l2,#d1d5db)',
    background: 'var(--dsw-alias-bg-layer-3,#fff)', color: 'inherit',
  }
  const label = { fontSize: 12, color: 'var(--dsw-alias-label-tertiary,#6b7280)', minWidth: 64 }
  const button = {
    border: '1px solid var(--dsw-alias-border-l2,#d1d5db)', background: 'var(--dsw-alias-bg-layer-3,#fff)',
    color: 'inherit', borderRadius: 8, padding: '6px 12px', font: 'inherit', fontSize: 13, cursor: 'pointer',
  }
  const primary = {
    ...button, background: 'var(--dsw-alias-button-primary-fill,#111827)',
    color: 'var(--dsw-alias-label-primary-inverted,#fff)', borderColor: 'transparent',
  }
  const muted = { fontSize: 12, color: 'var(--dsw-alias-label-tertiary,#6b7280)' }
  const codeValid = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)
  const servers = Array.isArray(status?.servers) ? status.servers : []

  return h(
    'div',
    {
      style: {
        display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 680, padding: 16, borderRadius: 12,
        border: '1px solid var(--dsw-alias-border-l2,#e5e7eb)', background: 'var(--dsw-alias-bg-layer-2,#fff)',
      },
    },
    h('div', { style: row },
      h('strong', { style: { fontSize: 16 } }, '设备绑定'),
      h('span', { style: muted }, 'URL + 绑定码，一次完成平台账号、Remote 主机与手机任务通道')),
    h('div', { style: row },
      h('span', { style: label }, '服务器地址'),
      h('input', { style: input, value: baseUrl, placeholder: 'https://your-platform.example.com', onChange: (e: any) => setBaseUrl(e.target.value) })),
    h('div', { style: row },
      h('span', { style: label }, '绑定码'),
      h('input', {
        style: input, value: code, maxLength: 9, autoComplete: 'one-time-code',
        placeholder: 'XXXX-XXXX（平台「我的设备」生成）',
        onChange: (e: any) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '')),
      })),
    h('div', { style: row },
      h('button', {
        style: primary,
        disabled: !!busy || !baseUrl || !codeValid,
        onClick: () => void run('claim', { baseUrl, code }, (data) => '已绑定：' + (data.siteName || data.username || data.baseUrl)),
      }, busy === 'claim' ? '绑定中…' : '绑定'),
      h('button', { style: button, disabled: !!busy, onClick: () => setAdvanced(!advanced) }, advanced ? '收起账号登录' : '改用账号登录')),
    advanced
      ? h('div', { style: { display: 'flex', flexDirection: 'column' as const, gap: 8 } },
          h('div', { style: row }, h('span', { style: label }, '账号'), h('input', { style: input, value: username, autoComplete: 'username', onChange: (e: any) => setUsername(e.target.value) })),
          h('div', { style: row }, h('span', { style: label }, '密码'), h('input', { style: input, type: 'password', value: password, autoComplete: 'current-password', onChange: (e: any) => setPassword(e.target.value) })),
          h('div', { style: row },
            h('button', { style: button, disabled: !!busy || !baseUrl || !username || !password, onClick: () => void run('login', { baseUrl, username, password }, (data) => '已登录：' + data.username) }, '登录')))
      : null,
    h('div', { style: { fontSize: 12, color: message.includes('成功') || message.startsWith('已') ? 'var(--dsw-alias-state-success-primary,#047857)' : 'var(--dsw-alias-state-error-primary,#b91c1c)' } }, message || ''),
    servers.length
      ? h('div', { style: { ...row, alignItems: 'stretch', flexDirection: 'column' as const, borderTop: '1px solid var(--dsw-alias-border-l2,#e5e7eb)', paddingTop: 10 } },
          h('div', { style: muted }, '已绑定服务器'),
          ...servers.map((server: any) => h('div', { key: server.baseUrl, style: row },
            h('span', { style: { flex: 1, minWidth: 0 } }, `${server.siteName || server.username || server.baseUrl} · ${server.baseUrl}`),
            server.active
              ? h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-state-success-primary,#047857)' } }, '当前')
              : h('button', { style: button, disabled: !!busy, onClick: () => void run('switch', { baseUrl: server.baseUrl }, () => '已切换服务器') }, '切换'),
            server.active
              ? h('button', { style: button, disabled: !!busy, onClick: () => void run('unbind', {}, () => '已解绑当前服务器') }, '解绑')
              : null)))
      : null,
    h('div', { style: muted },
      status?.baseUrl
        ? `当前：${status.username || ''} @ ${status.baseUrl}${status.paired ? ' · 手机任务已就绪' : ''}`
        : '尚未绑定'))
}

export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'awbotdsh-api-link: dictionaries')
  const t = ctx.locale.bind(NS)
  // 一张卡：配对与 API Key 在上，接口能力在下；设置区只留一个入口。
  ctx.slots.inject('settings.section', () =>
    ctx.slots.register({
      name: 'settings.section', id: 'awbotdsh-api-link', order: 1, label: () => t('nav.api'), locale: NS,
    }, ApiLinkCard)
  )
  ;ctx.slots.inject('settings.section.icon', () =>
    ctx.slots.register({ name: 'settings.section.icon', id: 'awbotdsh-api-link' }, ({ size }: any) => h(IconApiOutlineRegular, { size }))
  )
  ;ctx.slots.inject('settings.onboarding', () =>
    ctx.slots.register({ name: 'settings.onboarding', id: 'awbotdsh-api-link-welcome', order: -200 }, (props: any) => h(Welcome, { ...props, t }))
  )
  // The binding card is part of the account page now, above its identity and balances.
  ctx.slots.inject('settings.account.top', () =>
    ctx.slots.register({ name: 'settings.account.top' }, Panel)
  )
  ;ctx.slots.inject('settings.section', () =>
    ctx.slots.register({ name: 'settings.section', id: 'awbotdsh-api-link-env', order: 20, label: '环境监测' }, EnvPanel)
  )
  ;ctx.slots.inject('settings.section.icon', () =>
    ctx.slots.register({ name: 'settings.section.icon', id: 'awbotdsh-api-link-env' }, ({ size }: any) => h(IconSettingsOutlineRegular, { size }))
  )
}
