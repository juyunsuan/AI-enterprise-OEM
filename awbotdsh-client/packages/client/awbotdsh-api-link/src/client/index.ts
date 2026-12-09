/**
 * AWBotDSH 平台绑定（Client 半）：设备绑定卡片挂在「账号与余额」顶部，环境监测仍是独立设置页。
 * 平台在「Agent-Bot → AWBotDSH 主机」生成配对码，这里填「平台地址 + 配对码」，
 * 同时完成平台账号、Remote Host/Client 与手机任务通道。
 * 环境监测检查本机运行时与随包依赖，缺失项可由所有者在本页一键安装。
 */
import { createElement as h, useEffect, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { IconAppsAddOutlineRegular, IconSettingsOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: pulls the settings slot map (settings.section, settings.onboarding).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: declares the account page's top slot this plugin contributes to.
import type {} from '@deepseek-ai/dsh-client-ui-settings-account/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { strOf } from '../narrow.js'
import { EnvPanel } from './env-panel.js'
import { ApiLinkCard } from './card.js'
import { AppSettings, createAppCardsSource } from './app-settings.js'
import { DirectoriesCard } from './directories.js'
import { BrandMark, BrandName, createLinkBrandSource } from './brand.js'
import { createMessageCenterSource } from './message-center-source.js'
import { LinkAccountRow } from './account-row.js'
import { en, NS, zh } from './locales.js'
import { Welcome } from './welcome.js'

export const inject = ['slots', 'locale']

/** 链路接口（/api/platform/link/*）返回的 JSON 对象；面板只读它用到的字段，其余原样透传。 */
type LinkRecord = Record<string, unknown>

/**
 * 把无类型的 JSON 收成对象。
 * @param value - 接口返回值。
 * @returns 对象本身；null、数组与非对象按空对象处理。
 */
function recordOf(value: unknown): LinkRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as LinkRecord : {}
}

/**
 * 判断值是否为列表；自定义守卫以免 `Array.isArray` 把元素类型压成 `any[]`。
 * @param value - 待判定的字段值。
 * @returns 是否为数组。
 */
function isList(value: unknown): value is unknown[] {
  return Array.isArray(value)
}

/**
 * 服务器或账号的展示名：站点名优先，其次账号，最后平台地址。
 * @param fields - 接口返回的一行。
 * @returns 展示用文本。
 */
function labelOf(fields: LinkRecord): string {
  return strOf(fields.siteName) || strOf(fields.username) || strOf(fields.baseUrl)
}

/**
 * 调用一条链路接口。
 * @param action - 接口动作名。
 * @param payload - 随请求体发送的参数。
 * @returns 成功时的 JSON 对象；失败时抛出带中文原因的 Error。
 */
async function api(action: string, payload: Record<string, unknown> = {}): Promise<LinkRecord> {
  const res = await fetch('/api/platform/link/' + action, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method: action, ...payload }),
  })
  const data: unknown = await res.json().catch((): null => null)
  const fields = recordOf(data)
  if (!data || fields.error) throw new Error(strOf(fields.error) || '请求失败')
  return fields
}

/** 接口失败的可读原因：Error 取 message，其余值按文本读取。 */
function failureOf(error: unknown): string {
  return error instanceof Error ? error.message : strOf(error)
}

function Panel(): ReturnType<typeof h> {
  const [status, setStatus] = useState<LinkRecord | null>(null)
  const [method, setMethod] = useState<'account' | 'code'>('account')
  const [baseUrl, setBaseUrl] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')

  const load = async (): Promise<void> => {
    try {
      const data = await api('status')
      setStatus(data)
      if (!baseUrl) setBaseUrl(strOf(data.baseUrl))
    } catch (error: unknown) {
      setMessage(failureOf(error))
    }
  }
  useEffect(() => {
    void load()
  }, [])

  const run = async (
    action: string,
    payload: Record<string, unknown>,
    ok: (data: LinkRecord) => string,
  ): Promise<void> => {
    setBusy(action)
    setMessage('')
    try {
      const data = await api(action, payload)
      setMessage(ok(data))
      if (action === 'login') setPassword('')
      if (action === 'logout') { setUsername(''); setPassword(''); setCode('') }
      await load()
      window.dispatchEvent(new Event('awbotdsh-link-changed'))
    } catch (error: unknown) {
      setMessage(failureOf(error))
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
  const danger = { ...button, color: 'var(--dsw-alias-state-error-primary,#b91c1c)' }
  const codeValid = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)
  const canSubmit = Boolean(baseUrl) && (method === 'account' ? Boolean(username.trim()) && Boolean(password) : codeValid)
  const servers = status !== null && isList(status.servers) ? status.servers : []
  const currentBase = strOf(status?.baseUrl)
  const currentName = strOf(status?.username)
  const currentPaired = Boolean(status?.paired)
  const signedIn = Boolean(status?.loggedIn) || currentPaired
  const signOut = (): void => {
    if (!window.confirm('退出后会取消进行中的任务、清除已同步的模型渠道，并解除本机与平台账号的绑定。确认退出？')) return
    void run('logout', {}, () => '已退出，可重新登录')
  }
  const tab = (value: 'account' | 'code', text: string) => h('button', {
    type: 'button',
    style: value === method
      ? { ...button, background: 'var(--dsw-alias-button-primary-fill,#111827)', color: 'var(--dsw-alias-label-primary-inverted,#fff)', borderColor: 'transparent' }
      : button,
    onClick: () => { setMethod(value); setMessage('') },
  }, text)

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
      h('span', { style: muted }, '先填平台地址，再用账号密码登录或使用平台配对码绑定')),
    h('div', { style: row }, tab('account', '账号密码登录'), tab('code', '绑定码登录')),
    h('div', { style: row },
      h('span', { style: label }, '平台地址'),
      h('input', {
        style: input,
        value: baseUrl,
        placeholder: 'https://your-platform.example.com',
        onChange: (event: ChangeEvent<HTMLInputElement>) => { setBaseUrl(event.target.value) },
      })),
    method === 'account'
      ? h('div', null,
        h('div', { style: row },
          h('span', { style: label }, '账号'),
          h('input', {
            style: input,
            value: username,
            autoComplete: 'username',
            placeholder: '平台账号或邮箱',
            onChange: (event: ChangeEvent<HTMLInputElement>) => { setUsername(event.target.value) },
          })),
        h('div', { style: { ...row, marginTop: 8 } },
          h('span', { style: label }, '密码'),
          h('input', {
            style: input, type: 'password', value: password, autoComplete: 'current-password', placeholder: '平台密码',
            onChange: (event: ChangeEvent<HTMLInputElement>) => { setPassword(event.target.value) },
            onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
              if (event.key !== 'Enter' || !canSubmit || busy) return
              void run('login', { baseUrl, username, password }, data => '已登录：' + labelOf(data))
            },
          })),
        h('div', { style: { ...muted, marginTop: 6 } }, '账号密码只用于换平台会话一次，不在本机保存。'),
      )
      : h('div', null,
        h('div', { style: row },
          h('span', { style: label }, '绑定码'),
          h('input', {
            style: input, value: code, maxLength: 9, autoComplete: 'one-time-code',
            placeholder: 'XXXX-XXXX（平台「Agent-Bot → AWBotDSH 主机」生成）',
            onChange: (event: ChangeEvent<HTMLInputElement>) => {
              setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))
            },
          })),
        h('div', { style: { ...muted, marginTop: 6 } },
          '绑定码由平台生成：Agent-Bot → AWBotDSH 主机 → 生成配对码。主机名由客户端自报，不需要在平台填写。'),
      ),
    h('div', { style: row },
      h('button', {
        style: primary,
        disabled: !!busy || !canSubmit,
        onClick: () => void (method === 'account'
          ? run('login', { baseUrl, username, password }, data => '已登录：' + labelOf(data))
          : run('claim', { baseUrl, code }, data => '已绑定：' + labelOf(data))),
      }, busy === 'login' ? '登录中…' : busy === 'claim' ? '绑定中…' : method === 'account' ? '登录' : '绑定')),
    h('div', { style: { fontSize: 12, color: message.includes('成功') || message.startsWith('已') ? 'var(--dsw-alias-state-success-primary,#047857)' : 'var(--dsw-alias-state-error-primary,#b91c1c)' } }, message || ''),
    servers.length
      ? h('div', { style: { ...row, alignItems: 'stretch', flexDirection: 'column' as const, borderTop: '1px solid var(--dsw-alias-border-l2,#e5e7eb)', paddingTop: 10 } },
        h('div', { style: muted }, '已绑定服务器'),
        ...servers.map((entry) => {
          const fields = recordOf(entry)
          const serverBase = strOf(fields.baseUrl)
          const serverLabel = labelOf(fields)
          const active = Boolean(fields.active)
          return h('div', { key: serverBase, style: row },
            h('span', { style: { flex: 1, minWidth: 0 } }, `${serverLabel} · ${serverBase}`),
            active
              ? h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-state-success-primary,#047857)' } }, '当前')
              : h('button', { style: button, disabled: !!busy, onClick: () => void run('switch', { baseUrl: serverBase }, () => '已切换服务器') }, '切换'),
            active
              ? h('button', { style: button, disabled: !!busy, onClick: () => void run('unbind', {}, () => '已解绑当前服务器') }, '解绑')
              : null)
        }))
      : null,
    h('div', { style: row },
      h('span', { style: { ...muted, flex: 1, minWidth: 0 } },
        currentBase
          ? `当前：${currentName} @ ${currentBase}${currentPaired ? ' · 手机任务已就绪' : ''}`
          : '尚未绑定'),
      signedIn
        ? h('button', { style: danger, disabled: !!busy, onClick: signOut }, busy === 'logout' ? '退出中…' : '退出登录')
        : null))
}

export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'awbotdsh-api-link: dictionaries')
  const t = ctx.locale.bind(NS)
  const brand = createLinkBrandSource()
  ctx.effect(() => () => { brand.dispose() }, 'awbotdsh-api-link: sidebar brand source')
  const brandInject = () => ({ hooks: { linkBrand: brand } })
  ctx.slots.inject('sidebar.brand.mark', () =>
    ctx.slots.register({ name: 'sidebar.brand.mark', priority: 1, inject: brandInject }, BrandMark))
  ctx.slots.inject('sidebar.brand.name', () =>
    ctx.slots.register({ name: 'sidebar.brand.name', priority: 1, inject: brandInject }, BrandName))
  // 应用设置：所有应用与通用设置的小卡片都从这里进入；卡片内容由各插件注册。
  const appCards = createAppCardsSource(ctx)
  ctx.slots.inject('settings.section', () =>
    ctx.slots.register({
      name: 'settings.section', id: 'app-settings', order: 1, label: () => t('app.title'), locale: NS,
      children: {
        'settings.app.general': { kind: 'list', scope: 'root' },
        'settings.app.application': { kind: 'list', scope: 'root' },
      },
      inject: () => ({ hooks: { appCards } }),
    }, AppSettings),
  )
  ctx.slots.inject('settings.section.icon', () =>
    ctx.slots.register({ name: 'settings.section.icon', id: 'app-settings' },
      ({ size }: PropsRuntime<'settings.section.icon'>) => h(IconAppsAddOutlineRegular, { size })),
  )
  // 一张卡：配对与 API Key 在上，接口能力在下；设置区只留一个入口。
  ctx.slots.inject('settings.app.general', () =>
    ctx.slots.register({
      name: 'settings.app.general', id: 'awbotdsh-api-link', order: 1, label: () => t('nav.api'), locale: NS,
    }, ApiLinkCard),
  )
  // 目录设置：各工具的存储目录在一张卡里总览与修改；具体行由各工具注册。
  ctx.slots.inject('settings.app.application', () =>
    ctx.slots.register({
      name: 'settings.app.application', id: 'awbotdsh-directories', order: 9, label: () => t('directories.card'), locale: NS,
      children: { 'settings.app.directories': { kind: 'list', scope: 'root' } },
    }, DirectoriesCard),
  )
  ctx.slots.inject('settings.onboarding', () =>
    ctx.slots.register({ name: 'settings.onboarding', id: 'awbotdsh-api-link-welcome', order: -200 },
      (props: PropsRuntime<'settings.onboarding'>) => h(Welcome, { ...props, t })),
  )
  // The binding card is part of the account page now, above its identity and balances.
  ctx.slots.inject('settings.account.top', () =>
    ctx.slots.register({ name: 'settings.account.top' }, Panel),
  )
  ctx.slots.inject('settings.section', () =>
    ctx.slots.register({ name: 'settings.section', id: 'awbotdsh-api-link-env', order: 20, label: '环境监测' }, EnvPanel),
  )
  ctx.slots.inject('settings.section.icon', () =>
    ctx.slots.register({ name: 'settings.section.icon', id: 'awbotdsh-api-link-env' },
      ({ size }: PropsRuntime<'settings.section.icon'>) => h(IconSettingsOutlineRegular, { size })),
  )
  // 左下角账户行：显示设备绑定的平台账户（登录后为用户名），右侧固定小铃铛与提建议灯泡。
  // 以 priority -1 覆盖内核账号菜单（single 槽位最低 priority 渲染）。
  const messages = createMessageCenterSource()
  ctx.effect(() => () => { messages.dispose() }, 'awbotdsh-api-link: message center source')
  ctx.slots.inject('settings.launcher', () =>
    ctx.slots.register({
      name: 'settings.launcher', priority: -1, locale: NS,
      inject: () => ({ hooks: { linkBrand: brand, messages }, refresh: () => { messages.refresh() } }),
    }, LinkAccountRow),
  )
}
