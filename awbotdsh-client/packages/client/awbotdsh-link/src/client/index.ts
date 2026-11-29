/**
 * AWBotDSH 平台账号（Client 半）：设置 → 设备绑定。
 * 登录 → 申请 6 位连接码 → 平台网页认领 → 轮询取主机令牌。
 */
import { createElement as h, useEffect, useState } from 'react'
import { IconLinkOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: pulls the settings slot map (settings.section).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'

export const inject = ['slots']

async function api(action: string, payload: Record<string, unknown> = {}): Promise<any> {
  const res = await fetch('/api/link/' + action, {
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
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')
  const [qr, setQr] = useState('')
  const [phones, setPhones] = useState<any[]>([])
  const [texts, setTexts] = useState<Record<string, string>>({})

  const load = async (): Promise<void> => {
    try {
      const data = await api('status')
      setStatus(data)
      setBaseUrl(data.baseUrl || '')
      setUsername(data.username || '')
    } catch (error: any) {
      setMessage(error.message)
    }
  }
  const loadPhones = async (): Promise<void> => {
    try {
      const data = await api('phones')
      setPhones(Array.isArray(data.items) ? data.items : [])
    } catch (error: any) {
      setMessage(error.message)
    }
  }
  useEffect(() => {
    void load()
  }, [])
  useEffect(() => {
    if (status?.paired) void loadPhones()
  }, [status?.paired])

  const run = async (action: string, payload: Record<string, unknown>, ok: (data: any) => string): Promise<void> => {
    setBusy(action)
    setMessage('')
    try {
      const data = await api(action, payload)
      setMessage(ok(data))
      if (action === 'qr') setQr(data.image || '')
      if (action !== 'pair') await load()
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
      h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary,#6b7280)' } }, '连接 AWBot 平台后可接收任务与授权')),
    h('div', { style: row }, h('span', { style: label }, '平台地址'), h('input', { style: input, value: baseUrl, placeholder: 'https://your-platform.example.com', onChange: (e: any) => setBaseUrl(e.target.value) })),
    h('div', { style: row }, h('span', { style: label }, '账号'), h('input', { style: input, value: username, autoComplete: 'username', onChange: (e: any) => setUsername(e.target.value) })),
    h('div', { style: row }, h('span', { style: label }, '密码'), h('input', { style: input, type: 'password', value: password, autoComplete: 'current-password', onChange: (e: any) => setPassword(e.target.value) })),
    h(
      'div',
      { style: row },
      h('button', { style: primary, disabled: !!busy || !baseUrl || !username || !password, onClick: () => void run('login', { baseUrl, username, password }, (data) => '已登录：' + data.username) }, '登录'),
      h('button', { style: button, disabled: !!busy || !status?.loggedIn, onClick: () => void run('pair', {}, (data) => '连接码 ' + data.code + '，请到平台「Bot 主机」页认领') }, '申请连接码'),
      status?.paired ? h('button', { style: button, disabled: !!busy, onClick: () => void run('logout', {}, () => '已解除配对') }, '解除配对') : null
    ),
    h(
      'div',
      { style: row },
      h('input', { style: input, value: code, maxLength: 6, placeholder: '输入平台显示的 6 位连接码', onChange: (e: any) => setCode(e.target.value.replace(/\D/g, '')) }),
      h('button', { style: button, disabled: !!busy || !status?.loggedIn || code.length !== 6, onClick: () => void run('poll', { code }, (data) => (data.paired ? '配对成功：' + (data.hostName || data.hostId) : '平台还没有认领这个码')) }, '查询认领结果')
    ),
    h('div', { style: { fontSize: 12, color: message.includes('成功') || message.startsWith('已') ? 'var(--dsw-alias-state-success-primary,#047857)' : 'var(--dsw-alias-state-error-primary,#b91c1c)' } }, message || ''),
    status?.paired ? h('div', { style: { ...row, alignItems: 'flex-start', flexDirection: 'column' as const, borderTop: '1px solid var(--dsw-alias-border-l2,#e5e7eb)', paddingTop: 10 } },
      h('div', { style: row },
        h('button', { style: button, disabled: !!busy, onClick: () => void run('qr', {}, () => '二维码已生成，手机 AWBot 扫码即可绑定') }, '生成配对二维码'),
        h('button', { style: button, disabled: !!busy, onClick: () => void loadPhones() }, '刷新手机')
      ),
      qr ? h('img', { src: qr, alt: '手机配对二维码', style: { width: 180, height: 180, borderRadius: 8, border: '1px solid var(--dsw-alias-border-l2,#e5e7eb)' } }) : null,
      h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary,#6b7280)' } }, '手机 AWBot 扫码后，本机即可向手机下发任务。'),
      ...phones.map((phone) => h('div', { key: phone.id, style: { ...row, width: '100%' } },
        h('span', { style: { ...label, minWidth: 100 } }, phone.name || ('手机 #' + phone.id)),
        h('input', { style: input, placeholder: '输入要发给手机的指令', value: texts[phone.id] || '', onChange: (e: any) => setTexts({ ...texts, [phone.id]: e.target.value }) }),
        h('button', { style: primary, disabled: !!busy || !(texts[phone.id] || '').trim(), onClick: () => void api('phone-send', { hostId: phone.id, text: texts[phone.id] }).then(() => setMessage('已下发到手机：' + (phone.name || phone.id))).catch((error: any) => setMessage(error.message)) }, '发送')
      )),
      phones.length ? null : h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary,#6b7280)' } }, '还没有手机设备：请用 AWBot APP 扫描上方二维码')
    ) : null,
    h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary,#6b7280)' } },
      status?.paired
        ? '已配对主机：' + (status.hostName || '#' + status.hostId) + '（任务执行桥接接入后自动启用心跳）'
        : status?.loggedIn
          ? '已登录，尚未配对'
          : '未登录'
    )
  )
}

export function apply(ctx: Context): void {
  ctx.slots.inject('settings.section', () =>
    ctx.slots.register({ name: 'settings.section', id: 'awbotdsh-link', order: -10, label: '设备绑定' }, Panel)
  )
  ;ctx.slots.inject('settings.section.icon', () =>
    ctx.slots.register({ name: 'settings.section.icon', id: 'awbotdsh-link' }, ({ size }: any) => h(IconLinkOutlineRegular, { size }))
  )
}