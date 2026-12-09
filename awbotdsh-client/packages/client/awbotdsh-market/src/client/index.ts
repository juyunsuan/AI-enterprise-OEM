/**
 * AWBotDSH 默认插件市场 / 技能广场（Client 半）。
 *
 * 侧栏底部入口 + 全屏浮层：技能页搜索/安装/卸载 SkillHub 技能；
 * 插件页展示默认清单与 SkillHub 插件目录，清单内插件可一键安装。
 */
import { createElement as h, useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { Button, IconChevronDownOutlineRegular, IconPlusOutlineRegular, IconSkillOutlineRegular, SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

export const inject = ['slots']

const CSS = `
.adm-nav{display:flex;align-items:center;gap:8px;width:100%;border:0;background:transparent;color:var(--dsw-alias-label-secondary,inherit);font:inherit;padding:8px 10px;border-radius:8px;cursor:pointer;text-align:left}
.adm-nav:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06))}
.adm-nav-ico{font-size:15px;line-height:1}
.adm-tabs{width:fit-content;min-width:240px;gap:0}.adm-menu{position:absolute;top:40px;right:0;width:320px;max-width:calc(100vw - 48px);padding:4px;border:1px solid var(--dsw-alias-border-l2,#e5e7eb);border-radius:12px;background:var(--dsw-alias-bg-layer-2,#fff);box-shadow:0 12px 32px rgba(15,23,42,.18);z-index:60}.adm-menu-item{display:flex;flex-direction:column;gap:2px;width:100%;height:72px;padding:6px 12px;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}.adm-menu-item:hover{background:var(--dsw-alias-interactive-bg-hover,#f2f3f5)}.adm-menu-title{font-size:13px;font-weight:600}.adm-menu-desc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#6b7280)}
.adm-tab{border:0;background:transparent;font:inherit;font-size:13px;padding:6px 12px;border-radius:999px;cursor:pointer;color:var(--dsw-alias-label-tertiary,#6b7280)}
.adm-tab.on{background:var(--dsw-alias-interactive-bg-hover,#eef2ff);color:var(--dsw-alias-label-primary,inherit);font-weight:600}
.adm-search{display:flex;gap:8px;padding:12px 18px;border-bottom:1px solid var(--dsw-alias-border-l3,#e5e7eb)}
.adm-input{flex:1;min-width:0;border:1px solid var(--dsw-alias-border-l2,#d1d5db);border-radius:8px;padding:8px 10px;font:inherit;background:var(--dsw-alias-bg-layer-3,#fff);color:inherit}
.adm-btn{border:1px solid var(--dsw-alias-border-l2,#d1d5db);background:var(--dsw-alias-bg-layer-3,#fff);border-radius:8px;padding:7px 12px;font:inherit;font-size:13px;cursor:pointer;color:inherit;white-space:nowrap}
.adm-btn.primary{background:var(--dsw-alias-button-primary-fill,#111827);color:var(--dsw-alias-label-primary-inverted,#fff);border-color:transparent}
.adm-btn:disabled{opacity:.55;cursor:default}
.adm-body{flex:1;min-height:0;overflow:auto;padding:14px 18px 22px}
.adm-grid{display:grid;grid-template-columns:1fr;gap:8px}
@media (max-width:720px){.adm-grid{grid-template-columns:1fr}}
.adm-card{border:1px solid var(--dsw-alias-border-l3,#e5e7eb);border-radius:var(--dsw-radius-md,10px);padding:12px 14px;display:flex;flex-direction:column;gap:6px;background:var(--dsw-alias-bg-layer-2,#fff);min-width:0}
.adm-row{display:flex;align-items:center;gap:8px;min-width:0}
.adm-name{font-size:14px;font-weight:600;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.adm-badge{font-size:11px;padding:1px 7px;border-radius:999px;background:var(--dsw-alias-state-success-tertiary,#ecfdf5);color:var(--dsw-alias-state-success-primary,#047857);flex:none}
.adm-badge.plain{background:var(--dsw-alias-bg-module-platform,#f3f4f6);color:var(--dsw-alias-label-tertiary,#6b7280)}
.adm-desc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#6b7280);display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden;min-height:0}
.adm-foot{display:flex;align-items:center;gap:8px;justify-content:flex-end;margin-top:2px}
.adm-note{font-size:12px;color:var(--dsw-alias-label-caption,#9ca3af);flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.adm-status{padding:8px 18px;border-top:1px solid var(--dsw-alias-border-l3,#e5e7eb);font-size:12px;color:var(--dsw-alias-label-tertiary,#6b7280);min-height:34px;display:flex;align-items:center;gap:8px}
.adm-empty{padding:40px 0;text-align:center;color:var(--dsw-alias-label-caption,#9ca3af);font-size:13px}
.adm-btn.danger{color:var(--dsw-alias-state-error-primary,#b91c1c);border-color:var(--dsw-alias-state-error-primary,#b91c1c)}
.bs-tabs{display:flex;gap:6px;flex-wrap:wrap}
.bs-tab{border:0;background:transparent;font:inherit;font-size:13px;padding:6px 12px;border-radius:999px;cursor:pointer;color:var(--dsw-alias-label-tertiary,#6b7280)}
.bs-tab.on{background:var(--dsw-alias-interactive-bg-hover,#eef2ff);color:var(--dsw-alias-label-primary,inherit);font-weight:600}
`

/** 与 Web 端技能中心一致：默认推荐关键词。 */
const DEFAULT_SKILL_KEYWORD = 'AIPDD'
let clientCtx: Context | undefined

/** One market row: the endpoint returns heterogeneous JSON, so every field is optional and loosely typed at this boundary. */
interface Card {
  slug?: string
  name?: string
  owner?: string
  spec?: string
  version?: string
  description?: string
  category?: string
  source?: string
  updatedAt?: string
  downloads?: number
  stars?: number
  installed?: boolean
  builtin?: boolean
  managed?: boolean
  removable?: boolean
  [field: string]: unknown
}

/** Response body of the market HTTP endpoint: `ok` gates the payload, `error` is user-facing text. */
interface MarketResponse {
  ok?: boolean
  error?: string
  // oxlint-disable-next-line typescript/no-explicit-any -- the endpoint returns heterogeneous JSON rendered directly as cards
  [key: string]: any
}

async function api(method: string, payload: Record<string, unknown> = {}): Promise<MarketResponse> {
  const res = await fetch('/awbotdsh-market?method=' + encodeURIComponent(method), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method, ...payload }),
  })
  const data = (await res.json().catch(() => ({ ok: false, error: '返回不是 JSON' }))) as MarketResponse
  if (data.ok !== true) { const message: string = data.error ?? '请求失败'; throw new Error(message) }
  return data
}

function SkillCard(props: { item: Card; busy: boolean; onInstall: () => void }): ReturnType<typeof h> {
  const { item, busy } = props
  return h(
    'div',
    { className: 'adm-card' },
    h(
      'div',
      { className: 'adm-row' },
      h('span', { className: 'adm-name', title: String(item.name) }, String(item.name ?? item.slug)),
      item.installed ? h('span', { className: 'adm-badge' }, '已安装') : null,
      item.category ? h('span', { className: 'adm-badge plain' }, item.category) : null,
    ),
    h('div', { className: 'adm-desc' }, item.description ?? ''),
    h(
      'div',
      { className: 'adm-foot' },
      h('span', { className: 'adm-note' }, `↓ ${item.downloads || 0} · ${item.slug}`),
      item.installed
        ? null
        : h('button', { className: 'adm-btn primary', disabled: busy, onClick: props.onInstall }, busy ? '安装中…' : '安装'),
    ),
  )
}

function PluginCard(props: { item: Card; busy: boolean; onInstall: () => void; onOpen: () => void }): ReturnType<typeof h> {
  const { item, busy } = props
  const canInstall = Boolean(item.spec) && !item.installed
  return h(
    'div',
    { className: 'adm-card' },
    h(
      'div',
      { className: 'adm-row' },
      h('span', { className: 'adm-name', title: String(item.name) }, String(item.name)),
      item.builtin ? h('span', { className: 'adm-badge' }, '内置') : null,
      item.installed && !item.builtin ? h('span', { className: 'adm-badge' }, '已安装') : null,
      item.source === 'remote' ? h('span', { className: 'adm-badge plain' }, '远程目录') : null,
      item.source === 'skillhub' ? h('span', { className: 'adm-badge plain' }, 'SkillHub') : null,
    ),
    h('div', { className: 'adm-desc' }, item.description ?? ''),
    h(
      'div',
      { className: 'adm-foot' },
      h('span', { className: 'adm-note' }, item.version ? `v${item.version}` : ''),
      item.source === 'skillhub'
        ? h('span', { className: 'adm-note' }, `↑ ${String(item.stars || 0)}`)
        : null,
      item.installed
        ? h('button', { className: 'adm-btn', onClick: props.onOpen }, '打开')
        : canInstall
          ? h('button', { className: 'adm-btn primary', disabled: busy, onClick: props.onInstall }, busy ? '安装中…' : '安装')
          : null,
    ),
  )
}

function SkillsPanel(): ReturnType<typeof h> {
  const [query, setQuery] = useState(DEFAULT_SKILL_KEYWORD)
  const [items, setItems] = useState<Card[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState('')
  const [status, setStatus] = useState('')

  const load = async (next: string = query): Promise<void> => {
    setLoading(true)
    setStatus('')
    try {
      const keyword = next.trim() || DEFAULT_SKILL_KEYWORD
      const data = await api('skills.search', { query: keyword, limit: 24 })
      const list = Array.isArray(data.items) ? data.items : []
      setItems(list)
      setStatus(list.length ? '' : '没有匹配结果')
    } catch (err) {
      setItems([])
      setStatus(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load(DEFAULT_SKILL_KEYWORD)
  }, [])

  const install = async (item: Card): Promise<void> => {
    setBusy(String(item.slug))
    setStatus(`正在安装 ${String(item.slug)}…`)
    try {
      const data = await api('skills.install', { slug: item.slug, version: item.version || undefined })
      setStatus(`已安装：${String(data.name ?? item.slug)}`)
      await load(query)
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy('')
    }
  }

  return h(
    'div',
    { style: { padding: '4px 2px', display: 'flex', flexDirection: 'column', gap: 10 } },
    h('style', null, CSS),
    h(
      'div',
      { className: 'adm-search', style: { padding: 0, border: 0 } },
      h('input', {
        className: 'adm-input',
        value: query,
        placeholder: '搜索技能，如 AIPDD、PDF、周报',
        onChange: (event: React.ChangeEvent<HTMLInputElement>) =>{  setQuery(event.target.value) },
        onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => { if (event.key === 'Enter') void load(query) },
      }),
      h('button', { className: 'adm-btn', onClick: () => void load(query) }, '搜索'),
      h('button', { className: 'adm-btn', onClick: () => { setQuery(DEFAULT_SKILL_KEYWORD); void load(DEFAULT_SKILL_KEYWORD) } }, '重置'),
    ),
    loading
      ? h('div', { className: 'adm-empty' }, '加载中…')
      : items.length === 0
        ? h('div', { className: 'adm-empty' }, status || '没有内容')
        : h(
          'div',
          { className: 'adm-grid' },
          ...items.map(item => h(SkillCard, { key: item.slug, item, busy: busy === item.slug, onInstall: () => void install(item) })),
        ),
    h('div', { className: 'adm-status', style: { borderTop: 0, padding: '0 2px' } }, status || '技能安装到 $DSH_HOME/skills'),
  )
}

function InstalledSkills(): ReturnType<typeof h> {
  const [items, setItems] = useState<Card[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [status, setStatus] = useState('')

  const load = async (): Promise<void> => {
    setLoading(true)
    try {
      const data = await api('skills.list')
      setItems(Array.isArray(data.items) ? data.items : [])
      setStatus('')
    } catch (err) {
      setItems([])
      setStatus(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const remove = async (item: Card): Promise<void> => {
    const label = item.name ?? item.slug ?? ''
    if (!window.confirm(`确定卸载「${label}」？技能文件会从本机删除。`)) return
    setBusy(item.slug ?? '')
    setStatus('')
    try {
      await api('skills.uninstall', { slug: item.slug, source: item.source })
      setStatus(`已卸载：${label}`)
      await load()
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy('')
    }
  }

  if (loading) return h('div', { className: 'adm-empty' }, '加载中…')
  if (items.length === 0) {
    return h('div', { className: 'adm-empty' }, status || '还没有安装技能，去「技能广场」挑一个')
  }
  return h(
    'div',
    { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
    h(
      'div',
      { className: 'adm-grid' },
      ...items.map(item => h(
        'div',
        { className: 'adm-card', key: item.slug },
        h('div', { className: 'adm-row' },
          h('span', { className: 'adm-name', title: item.name || item.slug }, item.name || item.slug),
          h('span', { className: 'adm-badge plain' }, item.managed === false ? (item.source || '系统') : item.slug),
        ),
        h('div', { className: 'adm-desc' }, item.description || ''),
        h('div', { className: 'adm-foot' },
          h('span', { className: 'adm-note' }, item.updatedAt ? `更新于 ${item.updatedAt.slice(0, 10)}` : ''),
          item.removable === false ? null : h('button', {
            className: 'adm-btn danger',
            disabled: busy === item.slug,
            onClick: () => void remove(item),
          }, busy === item.slug ? '卸载中…' : '卸载'),
        ),
      )),
    ),
    status ? h('div', { className: 'adm-status', style: { borderTop: 0, padding: '0 2px' } }, status) : null,
  )
}

function SkillsPage(): ReturnType<typeof h> {
  const [tab, setTab] = useState<'market' | 'installed'>('market')
  const [uploading, setUploading] = useState(false)
  const [message, setMessage] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const close = (event: MouseEvent) => {
      if (!(event.target instanceof Node) || !menuRef.current?.contains(event.target)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () =>{  document.removeEventListener('mousedown', close) }
  }, [menuOpen])

  const createSkill = (): void => {
    setMenuOpen(false)
    const prompt = '进入技能创造模式：请先问我 3 个关键问题，了解我希望这个技能解决什么问题、在什么场景触发、需要哪些工具或输出格式；然后在本机 $DSH_HOME/skills 下新建技能目录并写入 SKILL.md。name 必须是 [a-z0-9-] 形式，description 要写清触发场景；不要覆盖已有技能。'
    const workspace = clientCtx?.get('uiWorkspace') as { startSession?(id: undefined, options: { prompt: string; whenDraftExists: 'append' }): void } | undefined
    if (workspace?.startSession) workspace.startSession(undefined, { prompt, whenDraftExists: 'append' })
    else { void navigator.clipboard.writeText(prompt); setMessage('已复制创作提示词，可粘贴到会话中') }
  }

  const importSkill = async (file: File): Promise<void> => {
    setUploading(true)
    setMessage('')
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
          resolve(typeof reader.result === 'string' ? reader.result.split(',')[1] ?? '' : '')
        }
        reader.onerror = () =>{  reject(new Error('读取技能文件失败')) }
        reader.readAsDataURL(file)
      })
      const slug = file.name.replace(/\.(zip|md|markdown)$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || (`skill-${Date.now()}`)
      const result = await api('skills.import', { slug, data, filename: file.name })
      setMessage(`已添加：${String(result.name ?? slug)}`)
      setTab('installed')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setUploading(false)
    }
  }

  const header = h(
    'div',
    { style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 } },
    h('div', null,
      h('h1', { style: { margin: 0, fontSize: 20, fontWeight: 500, lineHeight: '28px' } }, '技能'),
      h('p', { style: { margin: '4px 0 0', fontSize: 13, lineHeight: '20px', color: 'var(--dsw-alias-label-secondary,#6b7280)' } },
        '搜索并安装 SkillHub 技能，安装后可在会话中调用。'),
    ),
    h('div', { ref: menuRef, style: { display: 'flex', alignItems: 'center', paddingTop: 4, position: 'relative' } },
      h('input', {
        ref: fileRef,
        type: 'file',
        accept: '.zip,.md,.markdown,application/zip,text/markdown',
        style: { display: 'none' },
        onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void importSkill(file)
        },
      }),
      h('div', { style: { display: 'inline-flex' } },
        h(Button, {
          variant: 'primary',
          size: 'sm',
          icon: h(IconPlusOutlineRegular, { size: 13 }),
          style: { height: 32, padding: '0 12px', borderRadius: '8px 0 0 8px', fontSize: 13, lineHeight: '20px', borderRight: 0 },
          disabled: uploading,
          onClick: () => fileRef.current?.click(),
        }, uploading ? '导入中…' : '添加技能'),
        h(Button, {
          variant: 'primary',
          size: 'sm',
          'aria-label': '选择添加技能方式',
          style: { width: 32, padding: 0, height: 32, borderRadius: '0 8px 8px 0', borderLeft: '0.5px solid rgba(255,255,255,.3)' },
          onClick: () =>{  setMenuOpen(value => !value) },
        }, h(IconChevronDownOutlineRegular, { size: 14 })),
      ),
      menuOpen ? h('div', { className: 'adm-menu' },
        h('button', { type: 'button', className: 'adm-menu-item', onClick: createSkill },
          h('span', { className: 'adm-menu-title' }, '让 Agent 创造技能'),
          h('span', { className: 'adm-menu-desc' }, '进入创造模式，制作属于你的技能'),
        ),
      ) : null,
    ),
  )

  return h(
    'div',
    { style: { height: '100%', overflow: 'auto', padding: '0 clamp(24px,4vw,48px)', color: 'var(--dsw-alias-label-primary,inherit)' } },
    h('style', null, CSS),
    h(
      'div',
      { style: { maxWidth: 960, width: '100%', margin: '0 auto', paddingTop: 28, paddingBottom: 40, display: 'flex', flexDirection: 'column', gap: 16 } },
      header,
      message ? h('div', { style: { fontSize: 12, color: message.startsWith('已添加') ? 'var(--dsw-alias-state-success-primary,#047857)' : 'var(--dsw-alias-state-error-primary,#b91c1c)' } }, message) : null,
      h(SegmentedTabs, {
        size: 'sm',
        className: 'adm-tabs',
        label: '技能页签',
        value: tab,
        onChange: (next: string) =>{  setTab(next === 'installed' ? 'installed' : 'market') },
        items: [
          { value: 'market', label: '技能广场', id: 'skills-market-tab', panelId: 'skills-market-panel' },
          { value: 'installed', label: '已安装', id: 'skills-installed-tab', panelId: 'skills-installed-panel' },
        ],
      }),
      h('div', { style: { marginTop: 16 } }, tab === 'market' ? h(SkillsPanel) : h(InstalledSkills)),
    ),
  )
}
function SkillsIcon({ size = 18 }: { size?: number }): ReturnType<typeof h> {
  return h(IconSkillOutlineRegular, { size })
}

function MarketPanel({ openPackage }: { openPackage?: (name: string) => void }): ReturnType<typeof h> {
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<Card[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState('')
  const [status, setStatus] = useState('')

  const load = async (nextQuery: string = query): Promise<void> => {
    setLoading(true)
    setStatus('')
    try {
      const data = await api('plugins.search', { query: nextQuery })
      const list = Array.isArray(data.items) ? data.items : []
      setItems(list)
      setStatus(list.length ? '' : '没有匹配结果')
    } catch (err) {
      setItems([])
      setStatus(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load('')
  }, [])

  const installPlugin = async (item: Card): Promise<void> => {
    setBusy(String(item.name))
    setStatus(`正在安装 ${String(item.name)}…`)
    try {
      const data = await api('plugins.install', { name: item.name })
      setStatus(data.restartRequired ? '已安装，重启 AWBotDSH 后生效' : '本来就已安装')
      await load(query)
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy('')
    }
  }

  return h(
    'div',
    { style: { padding: '4px 2px', display: 'flex', flexDirection: 'column', gap: 10 } },
    h('style', null, CSS),
    h(
      'div',
      { className: 'adm-search', style: { padding: 0, border: 0 } },
      h('input', {
        className: 'adm-input',
        value: query,
        placeholder: '搜索插件，如 MCP、浏览器',
        onChange: (event: React.ChangeEvent<HTMLInputElement>) =>{  setQuery(event.target.value) },
        onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => { if (event.key === 'Enter') void load(query) },
      }),
      h('button', { className: 'adm-btn', onClick: () => void load(query) }, '搜索'),
      h('button', { className: 'adm-btn', onClick: () => {
        void (async () => {
          let note = ''
          try {
            const data = await api('plugins.refreshCatalog')
            const catalog = (data.catalog ?? {}) as { error?: string; remote?: number }
            note = catalog.error
              ? `目录刷新失败：${catalog.error}`
              : `目录已刷新（远程 ${catalog.remote ?? 0} 项）`
          } catch (error) {
            note = error instanceof Error ? error.message : String(error)
          }
          await load(query)
          setStatus(note)
        })()
      } }, '刷新目录'),
      h('button', { className: 'adm-btn', onClick: () => { setQuery(''); void load('') } }, '重置'),
    ),
    loading
      ? h('div', { className: 'adm-empty' }, '加载中…')
      : items.length === 0
        ? h('div', { className: 'adm-empty' }, status || '没有内容')
        : h(
          'div',
          { className: 'adm-grid' },
          ...items.map(item => h(PluginCard, {
            key: String(item.name) + String(item.owner),
            item,
            busy: busy === item.name,
            onInstall: () => void installPlugin(item),
            onOpen: () => openPackage?.(item.name ?? ''),
          })),
        ),
    h('div', { className: 'adm-status', style: { borderTop: 0, padding: '0 2px' } }, status || '插件安装到当前 profile'),
  )
}

export function apply(ctx: Context): void {
  clientCtx = ctx
  // SkillHub 自带的侧栏底部「插件广场」与我们的插件页页签重复，隐藏其入口。
  const style = document.createElement('style')
  style.dataset.awbotdsh = 'hide-skillhub-plaza'
  style.textContent = '.sh-plaza-wrap,.sh-plaza-trigger,.dwmc-scrim{display:none!important}'
  document.head.appendChild(style)
  ctx.effect(() => () =>{  style.remove() })
  ctx.slots.inject('main', () =>
    ctx.slots.register({ name: 'main', key: 'awbotdsh-skills' }, SkillsPage),
  )
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register({ name: 'sidebar.panellist', id: 'awbotdsh-skills', order: 5, label: '技能' }, SkillsIcon),
  )
  // The plugin-manager owns the `plugins.tab` slot declaration; this package does not reference it.
  ;(ctx.slots as { inject(key: string, callback: () => unknown): void }).inject('plugins.tab', () =>
    ctx.slots.register({ name: 'plugins.tab', id: 'awbotdsh-market', order: 0, label: '插件广场' } as never, MarketPanel),
  )
}
