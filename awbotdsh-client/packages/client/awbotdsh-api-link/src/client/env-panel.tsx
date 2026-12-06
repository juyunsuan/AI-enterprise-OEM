import { useEffect, useState, type CSSProperties, type ReactElement } from 'react'
import type { EnvCheckItem, EnvReport, EnvStatus, PortReport } from './env-types.js'

const ITEM_LABELS: Record<string, string> = {
  node: 'Node.js',
  python: 'Python',
  uv: 'uv',
  ffmpeg: 'FFmpeg',
  ffprobe: 'FFprobe',
  'yt-dlp': 'yt-dlp',
  'drama-repo': 'Drama 后端目录',
  'drama-venv': 'Drama 后端 Python 环境',
  'drama-mcp': 'Agent 工具入口',
  'chrome-cdp': 'Chrome / CDP',
  'chromium-render': 'Chromium 渲染内核',
  'faceswap-engine': '换脸直播引擎',
  hyperframes: 'HyperFrames 渲染服务',
  'hyperframes-service': 'HyperFrames producer',
  vectcut: 'VectCut 本地引擎',
  'vectcut-editor': '剪映 / CapCut',
  'key-aipdd': 'AIPDD 媒体凭据',
  'key-volc': '火山 MediaKit',
  'key-drama': '短剧 API Key',
  'client-runtime': '客户端运行壳',
  disk: '磁盘空间',
  memory: '内存',
  'client-update': '客户端 / 插件更新',
  'ipv6-stack': 'IPv6 协议栈',
  'ipv6-address': 'IPv6 全局地址',
  'ipv6-route': 'IPv6 默认路由',
  'ipv6-dns': 'AAAA 解析',
  'ipv6-outbound': 'IPv6 出口',
}

const GROUPS: Array<{ id: EnvCheckItem['group']; label: string }> = [
  { id: 'runtime', label: '基础运行时' },
  { id: 'drama', label: '短剧后端' },
  { id: 'render', label: '浏览器与渲染' },
  { id: 'vectcut', label: 'VectCut' },
  { id: 'credentials', label: '凭据' },
  { id: 'network', label: '网络 / IPv6' },
]

const STATUS_LABEL: Record<EnvStatus, string> = { ok: '正常', warn: '注意', missing: '缺失', info: '信息' }

const OVERALL_LABEL: Record<EnvReport['overall'], string> = {
  ok: '核心环境就绪',
  warn: '有需要处理的项',
  missing: '缺少必要环境',
}

const STATUS_COLOR: Record<EnvStatus, string> = {
  ok: '#16a34a',
  warn: '#d97706',
  missing: '#dc2626',
  info: '#6b7280',
}

const rootStyle: CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: 14, padding: 16, maxWidth: 920,
  border: '1px solid var(--dsw-alias-border-l2,#e5e7eb)', borderRadius: 12,
  background: 'var(--dsw-alias-bg-layer-2,#fff)', color: 'inherit',
}
const headerStyle: CSSProperties = { display: 'flex', gap: 16, justifyContent: 'space-between', alignItems: 'flex-start' }
const titleStyle: CSSProperties = { margin: 0, fontSize: 18, fontWeight: 600 }
const captionStyle: CSSProperties = { margin: '6px 0 0', fontSize: 12, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary,#6b7280)' }
const buttonStyle: CSSProperties = {
  flex: 'none', border: '1px solid var(--dsw-alias-border-l2,#d1d5db)', background: 'var(--dsw-alias-bg-layer-3,#fff)',
  color: 'inherit', borderRadius: 8, padding: '7px 13px', font: 'inherit', fontSize: 13, cursor: 'pointer',
}
const summaryStyle: CSSProperties = { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }
const chipStyle: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 6, borderRadius: 999, padding: '4px 10px',
  border: '1px solid var(--dsw-alias-border-l2,#e5e7eb)', fontSize: 12,
}
const groupStyle: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 8 }
const groupTitleStyle: CSSProperties = { margin: '8px 0 0', fontSize: 13, fontWeight: 600, color: 'var(--dsw-alias-label-secondary,#4b5563)' }
const rowStyle: CSSProperties = {
  display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 12px', borderRadius: 10,
  border: '1px solid var(--dsw-alias-border-l2,#e5e7eb)', background: 'var(--dsw-alias-bg-layer-3,#f9fafb)',
}
const mainStyle: CSSProperties = { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }
const nameLineStyle: CSSProperties = { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13, fontWeight: 600 }
const detailStyle: CSSProperties = { fontSize: 12, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary,#4b5563)' }
const monoStyle: CSSProperties = {
  fontSize: 11, lineHeight: 1.5, color: 'var(--dsw-alias-label-tertiary,#6b7280)',
  wordBreak: 'break-all', fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace',
}
const hintStyle: CSSProperties = { fontSize: 12, lineHeight: 1.6, color: 'var(--dsw-alias-label-tertiary,#6b7280)' }
const tagStyle: CSSProperties = {
  fontSize: 10, fontWeight: 500, borderRadius: 4, padding: '1px 5px',
  background: 'var(--dsw-alias-bg-layer-1,#eef2f7)', color: 'var(--dsw-alias-label-tertiary,#6b7280)',
}
const statusStyle = (color: string): CSSProperties => ({ flex: 'none', marginTop: 5, width: 8, height: 8, borderRadius: 999, background: color })
const statusTextStyle = (color: string): CSSProperties => ({ flex: 'none', fontSize: 12, color })
const tabsStyle: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 6, padding: 4, borderRadius: 10, background: 'var(--dsw-alias-bg-layer-1,#eef2f7)' }
const tabStyle = (active: boolean): CSSProperties => ({
  border: '1px solid transparent', borderRadius: 8, padding: '7px 14px', font: 'inherit', fontSize: 13, cursor: 'pointer',
  background: active ? 'var(--dsw-alias-bg-layer-2,#fff)' : 'transparent',
  color: 'inherit', fontWeight: active ? 600 : 400,
  boxShadow: active ? '0 1px 2px rgba(0,0,0,.08)' : 'none',
})
const portCardStyle: CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: 4, padding: '10px 12px', borderRadius: 10,
  border: '1px solid var(--dsw-alias-border-l2,#e5e7eb)', background: 'var(--dsw-alias-bg-layer-3,#f9fafb)',
}
const portGridStyle: CSSProperties = { display: 'grid', gridTemplateColumns: '72px minmax(120px,1fr) minmax(120px,1fr) 72px minmax(110px,.8fr)', gap: 8, alignItems: 'center' }
const portHeadStyle: CSSProperties = { ...portGridStyle, padding: '7px 12px', fontSize: 11, fontWeight: 600, color: 'var(--dsw-alias-label-tertiary,#6b7280)' }
const portRowStyle: CSSProperties = { ...portGridStyle, padding: '9px 12px', borderRadius: 8, background: 'var(--dsw-alias-bg-layer-3,#f9fafb)', fontSize: 12 }

function roleLabel(role: string): string {
  if (role === 'hyperframes') return 'HyperFrames'
  if (role === 'chrome-cdp') return 'Chrome CDP'
  return '其他程序'
}

function PortsPanel(): ReactElement {
  const [report, setReport] = useState<PortReport | null>(null)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading')
  const [error, setError] = useState('')

  const load = (): void => {
    setPhase('loading')
    setError('')
    void fetch('/api/platform/link/env/ports', { cache: 'no-store' }).then(async (response) => {
      const data = await response.json().catch(() => null) as (PortReport & { error?: string }) | null
      if (!response.ok || !data) throw new Error(data?.error || `HTTP ${response.status}`)
      setReport(data)
      setPhase('ready')
    }).catch((reason: unknown) => {
      setError(`端口扫描失败：${reason instanceof Error ? reason.message : String(reason)}`)
      setPhase('error')
    })
  }

  useEffect(load, [])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', gap: 16, justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <p style={captionStyle}>查看本机正在监听的端口与占用程序；插件端口被占用时会自动改用后续可用端口。</p>
        <button type="button" style={buttonStyle} disabled={phase === 'loading'} onClick={load}>
          {phase === 'loading' ? '扫描中…' : '刷新端口'}
        </button>
      </div>
      {error ? <div style={{ ...detailStyle, color: STATUS_COLOR.missing }}>{error}</div> : null}
      {phase === 'loading' && !report ? <div style={detailStyle}>正在扫描本机端口…</div> : null}
      {report ? (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 8 }}>
            {report.preferred.map((entry) => (
              <div key={entry.id} style={portCardStyle}>
                <span style={{ fontSize: 12, fontWeight: 600 }}>{roleLabel(entry.id)}</span>
                <span style={monoStyle}>{entry.port} · {entry.inUse ? '占用中' : '可用'}</span>
                {entry.inUse ? <span style={hintStyle}>{entry.process || '其他程序'}</span> : null}
              </div>
            ))}
            {report.runtime.map((state) => (
              <div key={state.kind} style={portCardStyle}>
                <span style={{ fontSize: 12, fontWeight: 600 }}>当前端口 · {state.kind === 'backend' ? 'Drama 后端' : 'HyperFrames'}</span>
                <span style={monoStyle}>{state.port}</span>
                <span style={hintStyle}>{state.url}</span>
              </div>
            ))}
          </div>
          <div style={hintStyle}>端口被占用时会自动切换；实际端口见上方 Runtime。</div>
          <div style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary,#6b7280)' }}>扫描时间：{new Date(report.checkedAt).toLocaleString()}</div>
          {report.ports.length === 0 ? <div style={detailStyle}>没有检测到监听端口</div> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 460, overflow: 'auto' }}>
              <div style={portHeadStyle}>
                <span>端口</span><span>地址</span><span>程序</span><span>PID</span><span>用途</span>
              </div>
              {report.ports.map((row) => (
                <div key={`${row.address}:${row.port}:${row.pid ?? 0}`} style={portRowStyle}>
                  <span style={monoStyle}>{row.port}</span>
                  <span style={monoStyle}>{row.address}</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{row.process || '—'}</span>
                  <span style={monoStyle}>{row.pid ?? '—'}</span>
                  <span>{roleLabel(row.role)}</span>
                </div>
              ))}
            </div>
          )}
        </>
      ) : null}
    </div>
  )
}

async function readReport(force: boolean): Promise<EnvReport> {
  const response = await fetch('/api/platform/link/env/' + (force ? 'scan' : 'state'), {
    method: force ? 'POST' : 'GET',
    cache: 'no-store',
  })
  const data = await response.json().catch(() => null) as (EnvReport & { error?: string }) | null
  if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`)
  if (!data || !Array.isArray(data.items) || typeof data.overall !== 'string') throw new Error('环境检测结果格式无效')
  return data
}

function detailOf(item: EnvCheckItem): string {
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh') ? item.detail.zh : item.detail.en
}

function hintOf(item: EnvCheckItem): string {
  if (!item.hint) return ''
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh') ? item.hint.zh : item.hint.en
}

export function EnvPanel(): ReactElement {
  const [report, setReport] = useState<EnvReport | null>(null)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'scanning' | 'error'>('loading')
  const [installing, setInstalling] = useState('')
  const [installMode, setInstallMode] = useState<'install' | 'upgrade'>('install')
  const [repairing, setRepairing] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [tab, setTab] = useState<'env' | 'ports'>('env')

  useEffect(() => {
    let alive = true
    const run = (force: boolean): void => {
      setPhase(force ? 'scanning' : 'loading')
      setError('')
      void readReport(force).then((next) => {
        if (!alive) return
        setReport(next)
        setPhase('ready')
      }).catch((reason: unknown) => {
        if (!alive) return
        setError(`检测失败：${reason instanceof Error ? reason.message : String(reason)}`)
        setPhase('error')
      })
    }
    run(false)
    return () => { alive = false }
  }, [])

  const scan = (): void => {
    setPhase('scanning')
    setError('')
    setMessage('')
    void readReport(true).then((next) => {
      setReport(next)
      setPhase('ready')
    }).catch((reason: unknown) => {
      setError(`检测失败：${reason instanceof Error ? reason.message : String(reason)}`)
      setPhase('error')
    })
  }

  const install = (item: EnvCheckItem, upgrade = false): void => {
    const id = upgrade ? item.upgradeable : item.installable
    if (!id) return
    setInstalling(id)
    setInstallMode(upgrade ? 'upgrade' : 'install')
    setError('')
    setMessage('')
    void fetch('/api/platform/link/env/install', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id }),
    }).then(async response => {
      const data = await response.json().catch(() => null) as { report?: EnvReport; error?: string } | null
      if (!response.ok || !data?.report) throw new Error(data?.error || `HTTP ${response.status}`)
      setReport(data.report)
      setPhase('ready')
      setMessage(upgrade ? `${item.id} 已升级` : `${item.id} 安装完成`)
    }).catch((reason: unknown) => {
      const reason2 = reason instanceof Error ? reason.message : String(reason)
      setError(upgrade ? `升级失败：${reason2}` : `安装失败：${reason2}`)
    }).finally(() => {
      setInstalling('')
    })
  }

  const busy = phase === 'loading' || phase === 'scanning' || installing !== '' || repairing

  const repairIpv6 = (): void => {
    if (!window.confirm('将修改本机 IPv6 网络配置；Windows 可能弹出 UAC 提权窗口。确认继续？')) return
    setRepairing(true)
    setError('')
    setMessage('')
    void fetch('/api/platform/link/env/ipv6-enable', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }).then(async (response) => {
      const data = await response.json().catch(() => null) as {
        result?: { canceled?: boolean; message?: { zh?: string; en?: string } }
        report?: EnvReport
        error?: string
      } | null
      if (!response.ok || !data) throw new Error(data?.error || `HTTP ${response.status}`)
      if (data.report) setReport(data.report)
      setPhase('ready')
      setMessage(data.result?.message?.zh || (data.result?.canceled ? '用户取消了 UAC 提权' : '已执行开通，请重新检测'))
    }).catch((reason: unknown) => {
      setError(`开通失败：${reason instanceof Error ? reason.message : String(reason)}`)
    }).finally(() => {
      setRepairing(false)
    })
  }
  const overallColor = report ? STATUS_COLOR[report.overall === 'ok' ? 'ok' : report.overall === 'warn' ? 'warn' : 'missing'] : STATUS_COLOR.info
  return (
    <div style={rootStyle} data-awbotdsh-link-env>
      <div style={headerStyle}>
        <div>
          <h2 style={titleStyle}>环境监测</h2>
          <p style={captionStyle}>检查 Python、uv、FFmpeg、Node、Chrome/CDP、HyperFrames、Drama 后端、VectCut、IPv6 与凭据；缺失项可由本页一键安装或开通，升级项由你选择，不读取或返回密钥值。</p>
        </div>
        <button type="button" style={{ ...buttonStyle, visibility: tab === 'env' ? 'visible' : 'hidden' }} disabled={busy} onClick={scan}>
          {busy ? '检测中…' : '重新检测'}
        </button>
      </div>
      <div style={tabsStyle} role="tablist" aria-label="环境监测">
        <button type="button" role="tab" aria-selected={tab === 'env'} style={tabStyle(tab === 'env')} onClick={() => setTab('env')}>
          环境检查
        </button>
        <button type="button" role="tab" aria-selected={tab === 'ports'} style={tabStyle(tab === 'ports')} onClick={() => setTab('ports')}>
          端口管理
        </button>
      </div>
      {tab === 'ports' ? <PortsPanel /> : <>
      {error ? <div style={{ ...detailStyle, color: STATUS_COLOR.missing }}>{error}</div> : null}
      {message ? <div style={{ ...detailStyle, color: STATUS_COLOR.ok }}>{message}</div> : null}
      {!report && !error ? <div style={detailStyle}>正在检查本机环境…</div> : null}
      {report ? (
        <>
          <div style={summaryStyle}>
            <span style={{ ...chipStyle, color: overallColor, borderColor: overallColor }}>
              <span style={statusStyle(overallColor)} />
              {OVERALL_LABEL[report.overall]}
            </span>
            <span style={chipStyle}>
              正常 {report.summary.ok} · 注意 {report.summary.warn} · 缺失 {report.summary.missing} · 信息 {report.summary.info}
            </span>
            <span style={detailStyle}>检测时间：{new Date(report.checkedAt).toLocaleString()}</span>
          </div>
          {GROUPS.map((group) => {
            const rows = report.items.filter((item) => item.group === group.id)
            if (rows.length === 0) return null
            return (
              <section key={group.id} style={groupStyle} data-env-group={group.id}>
                <h3 style={groupTitleStyle}>{group.label}</h3>
                {rows.map((item) => {
                  const color = STATUS_COLOR[item.status]
                  return (
                    <div key={item.id} style={rowStyle} data-env-item={item.id} data-env-status={item.status}>
                      <span style={statusStyle(color)} aria-hidden="true" />
                      <div style={mainStyle}>
                        <div style={nameLineStyle}>
                          <span>{ITEM_LABELS[item.id] || item.id}</span>
                          <span style={tagStyle}>{item.required ? '必需' : '可选'}</span>
                          {item.version ? <span style={monoStyle}>{item.version}</span> : null}
                        </div>
                        <div style={detailStyle}>{detailOf(item)}</div>
                        {item.path ? <div style={monoStyle}>{item.path}</div> : null}
                        {hintOf(item) ? <div style={hintStyle}>{hintOf(item)}</div> : null}
                      </div>
                      <span style={statusTextStyle(color)}>{STATUS_LABEL[item.status]}</span>
                      {item.repair === 'ipv6-enable' && item.status !== 'ok' ? (
                        <button type="button" style={buttonStyle} disabled={busy} onClick={repairIpv6}>
                          {repairing ? '开通中…' : '开通 IPv6'}
                        </button>
                      ) : null}
                      {item.updateUrl ? (
                        <button type="button" style={buttonStyle} onClick={() => window.open(item.updateUrl, '_blank', 'noopener')}>
                          查看更新
                        </button>
                      ) : null}
                      {item.installable && item.status !== 'ok' ? (
                        <button type="button" style={buttonStyle} disabled={busy} onClick={() => install(item, false)}>
                          {installing === item.installable ? '安装中…' : '一键安装'}
                        </button>
                      ) : item.upgradeable && item.status === 'ok' ? (
                        <button type="button" style={buttonStyle} disabled={busy} onClick={() => install(item, true)}>
                          {installing === item.upgradeable ? (installMode === 'upgrade' ? '升级中…' : '安装中…') : '升级'}
                        </button>
                      ) : null}
                    </div>
                  )
                })}
              </section>
            )
          })}
        </>
      ) : null}
      </>}
    </div>
  )
}
