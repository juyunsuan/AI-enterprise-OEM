/** 「设置 → 接口能力」面板：默认通道、总开关、成本说明、最近调用与平台目录入口。 */
import { useEffect, useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { NS } from './locales.ts'

interface ChannelRow {
  channel: 'points' | 'awcoin'
  label: string
  available: boolean
  reason: string
  baseUrl: string
  keyConfigured: boolean
  masked: string
  credentialRef: string
  balance: number | null
  balanceSource: string
}

interface CallRow {
  at: string
  tool: string
  platform: string
  operation: string
  channel: string
  status: 'success' | 'failed'
  item_count: number
  empty_result: boolean
  paged: boolean
  request_id: string
  attempts: number
  note: string
}

interface StatusView {
  enabled: boolean
  billing: 'points' | 'awcoin'
  showCost: boolean
  catalogUrl: string
  channels: ChannelRow[]
  calls: CallRow[]
}

type PanelProps = PropsLocale<typeof NS>

async function call(action: string, payload: Record<string, unknown> = {}): Promise<StatusView> {
  const query = action === 'status' && payload.fresh === true ? '?fresh=1' : ''
  const response = await fetch(`/api/platform/media-api/${action}${query}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = await response.json().catch(() => null) as StatusView & { error?: string } | null
  if (!data || data.error) throw new Error(data?.error || '请求失败')
  return data
}

const card = {
  padding: '12px',
  borderRadius: 'var(--dsw-radius-md,10px)',
  border: '1px solid var(--dsw-alias-border-l3,#e5e7eb)',
  background: 'var(--dsw-alias-bg-layer-2,#fff)',
}
const label = { fontSize: 12, color: 'var(--dsw-alias-label-tertiary,#6b7280)' }
const value = { fontSize: 14, marginTop: 4, overflowWrap: 'anywhere' as const }
const button = {
  border: '1px solid var(--dsw-alias-border-l2,#d1d5db)', background: 'var(--dsw-alias-bg-layer-3,#fff)',
  color: 'inherit', borderRadius: 8, padding: '6px 12px', font: 'inherit', fontSize: 13, cursor: 'pointer',
}
const row = { display: 'flex', gap: 8, alignItems: 'center' as const, flexWrap: 'wrap' as const }

function money(balance: number | null): string {
  return balance === null ? '' : balance.toFixed(2)
}

export function MediaApiPanel(props: PanelProps) {
  const t = props.t
  const [status, setStatus] = useState<StatusView | null>(null)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)

  const load = async (fresh = false): Promise<void> => {
    try {
      setStatus(await call('status', fresh ? { fresh: true } : {}))
    } catch (error) {
      setFailed(true)
      setMessage(error instanceof Error ? error.message : String(error))
    }
  }
  useEffect(() => {
    void load()
  }, [])

  const mutate = async (action: string, payload: Record<string, unknown>, okText: string): Promise<void> => {
    setBusy(action)
    setFailed(false)
    setMessage('')
    try {
      await call(action, payload)
      await load()
      setMessage(okText)
    } catch (error) {
      setFailed(true)
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy('')
    }
  }

  const points = status?.channels.find(channel => channel.channel === 'points')
  const awcoin = status?.channels.find(channel => channel.channel === 'awcoin')
  const describe = (channel?: ChannelRow): string => channel === undefined
    ? ''
    : channel.available
      ? `${t('panel.available')}${channel.balance === null ? '' : ` · ${money(channel.balance)}`}${channel.masked ? ` · ${channel.masked}` : ''}`
      : channel.reason || t('panel.unavailable')

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 16, borderRadius: 'var(--dsw-radius-lg,12px)', border: '1px solid var(--dsw-alias-border-l3,#e5e7eb)', background: 'var(--dsw-alias-bg-layer-1,#fff)' }}>
      <div>
        <strong style={{ fontSize: 16 }}>{t('panel.title')}</strong>
        <p style={{ ...label, marginTop: 6, lineHeight: 1.6 }}>{t('panel.desc')}</p>
      </div>

      <div style={row}>
        <label style={{ ...label, display: 'flex', gap: 6, alignItems: 'center' }}>
          <input
            type="checkbox"
            checked={status?.enabled !== false}
            disabled={busy !== ''}
            onChange={(event) => void mutate('settings', { key: 'enabled', value: event.target.checked }, t('panel.saved'))}
          />
          {t('panel.enabled')}
        </label>
        <label style={{ ...label, display: 'flex', gap: 6, alignItems: 'center' }}>
          <input
            type="checkbox"
            checked={status?.showCost !== false}
            disabled={busy !== ''}
            onChange={(event) => void mutate('settings', { key: 'showCost', value: event.target.checked }, t('panel.saved'))}
          />
          {t('panel.showCost')}
        </label>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
        {(['points', 'awcoin'] as const).map(key => {
          const channel = key === 'points' ? points : awcoin
          const selected = (status?.billing ?? 'points') === key
          return (
            <div key={key} style={{ ...card, ...(selected ? { borderColor: 'var(--dsw-alias-button-primary-fill,#111827)' } : {}) }}>
              <label style={{ ...row, cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="media-api-billing"
                  checked={selected}
                  disabled={busy !== ''}
                  onChange={() => void mutate('settings', { key: 'billing', value: key }, t('panel.saved'))}
                />
                <strong style={{ fontSize: 14 }}>{key === 'points' ? t('panel.pointsLabel') : t('panel.awcoinLabel')}</strong>
              </label>
              <div style={{ ...label, marginTop: 6, lineHeight: 1.6 }}>
                {key === 'points' ? t('panel.pointsDesc') : t('panel.awcoinDesc')}
              </div>
              <div style={value}>{describe(channel)}</div>
              <div style={{ ...label, marginTop: 4 }}>
                {t('panel.balance')}: {channel?.balance === null || channel?.balance === undefined ? t('panel.balanceUnavailable') : money(channel.balance)}
                {' · '}{t('panel.key')}: {channel?.keyConfigured ? (channel.masked || t('panel.available')) : t('panel.notConfigured')}
              </div>
              {!channel?.available && channel?.reason
                ? <div style={{ ...label, marginTop: 4, color: selected ? 'var(--dsw-alias-state-error-primary,#b91c1c)' : 'var(--dsw-alias-label-secondary,#6b7280)' }}>{channel.reason}</div>
                : null}
            </div>
          )
        })}
      </div>

      <div style={row}>
        <button
          type="button"
          style={button}
          disabled={busy !== ''}
          onClick={() => void mutate('status', { fresh: true }, t('panel.refreshed'))}
        >{busy === 'status' ? t('panel.refreshing') : t('panel.refresh')}</button>
        {status?.catalogUrl
          ? <a style={{ ...button, textDecoration: 'none', display: 'inline-block' }} href={status.catalogUrl} target="_blank" rel="noreferrer">{t('panel.catalog')}</a>
          : <span style={label}>{t('panel.catalogMissing')}</span>}
      </div>

      <div>
        <div style={{ ...label, marginBottom: 6 }}>{t('panel.calls')}</div>
        {status && status.calls.length > 0
          ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {status.calls.map((item, index) => (
                <div key={`${item.at}-${String(index)}`} style={{ ...row, fontSize: 12, gap: 10 }}>
                  <span style={{ color: 'var(--dsw-alias-label-tertiary,#6b7280)' }}>{new Date(item.at).toLocaleString()}</span>
                  <span>{`${item.platform}/${item.operation}`}</span>
                  <span>{item.channel === 'points' ? t('panel.pointsLabel') : t('panel.awcoinLabel')}</span>
                  <span>{`${t('panel.callItems')}: ${String(item.item_count)}`}</span>
                  {item.empty_result ? <span>{t('panel.callEmpty')}</span> : null}
                  {item.paged ? <span>{t('panel.callPaged')}</span> : null}
                  <span style={{ color: item.status === 'success' ? 'var(--dsw-alias-state-success-primary,#047857)' : 'var(--dsw-alias-state-error-primary,#b91c1c)' }}>
                    {item.status === 'success' ? t('panel.callSuccess') : t('panel.callFailed')}
                  </span>
                  {item.note ? <span style={{ ...label, flex: 1, minWidth: 0 }}>{item.note}</span> : null}
                </div>
              ))}
            </div>
          )
          : <div style={label}>{t('panel.noCalls')}</div>}
      </div>

      <div style={{ fontSize: 12, lineHeight: 1.6, color: failed ? 'var(--dsw-alias-state-error-primary,#b91c1c)' : 'var(--dsw-alias-label-tertiary,#6b7280)' }}>
        {message || t('panel.hint')}
      </div>
    </div>
  )
}
