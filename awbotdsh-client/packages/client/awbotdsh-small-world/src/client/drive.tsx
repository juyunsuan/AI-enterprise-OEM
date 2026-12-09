import { createElement as h, useCallback, useEffect, useState, type ChangeEvent } from 'react'
import { Button, SegmentedControl, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import styles from './index.module.css'

const API = '/api/awbotdsh/small-world'
const MAX_IMPORT_BYTES = 20 * 1024 * 1024

export type DriveItem = {
  id: string
  file_id: string
  name: string
  mime: string
  size: number
  version: number
  media_kind: string
  title?: string | null
  description?: string | null
  creator?: string | null
  album?: string | null
  category?: string | null
  year?: number | null
  duration_ms?: number | null
  season?: number | null
  episode?: number | null
  tags: string[]
  genres: string[]
}

type DriveSearch = { total: number; items: DriveItem[] }
type Translator = (key: string) => string
type DriveStatus = { baseUrl?: string | null; open?: boolean }

async function driveRequest(action: string, input: Record<string, unknown> = {}): Promise<unknown> {
  const response = await fetch(API, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, ...input }),
  })
  const data = await response.json().catch(() => ({})) as { error?: string; result?: unknown }
  if (!response.ok) throw new Error(data.error || 'request failed')
  return data.result
}

function formatBytes(size: number): string {
  if (!Number.isFinite(size) || size <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.min(units.length - 1, Math.floor(Math.log(size) / Math.log(1024)))
  return `${(size / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`
}

function select(value: string, onChange: (value: string) => void, options: Array<[string, string]>, label: string) {
  return h('select', {
    value,
    'aria-label': label,
    onChange: (event: ChangeEvent<HTMLSelectElement>) =>{  onChange(event.currentTarget.value) },
  }, options.map(([optionValue, optionLabel]) => h('option', { key: optionValue, value: optionValue }, optionLabel)))
}

/**
 * Search-and-filter surface over the local digital drive. Uploads go through
 * the bridge, which writes a temporary file and lets DriveStore keep the only
 * content-addressed copy.
 */
export function DrivePanel({ t, status }: { t: Translator; status?: DriveStatus | undefined }) {
  const [tab, setTab] = useState<'search' | 'p2p'>('search')
  const [query, setQuery] = useState('')
  const [mediaKind, setMediaKind] = useState('')
  const [link, setLink] = useState('')
  const [data, setData] = useState<DriveSearch>({ total: 0, items: [] })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    setBusy(true)
    setError('')
    try {
      const search = await driveRequest('small-world:drive', {
        driveAction: 'search',
        query,
        mediaKind: mediaKind || undefined,
        limit: 80,
      })
      setData((search as DriveSearch | undefined) || { total: 0, items: [] })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }, [query, mediaKind])

  useEffect(() => {
    const timer = setTimeout(() => { void load() }, 180)
    return () =>{  clearTimeout(timer) }
  }, [load])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() =>{  setNotice('') }, 3000)
    return () =>{  clearTimeout(timer) }
  }, [notice])

  const clear = () => {
    setQuery('')
    setMediaKind('')
  }

  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    if (file.size > MAX_IMPORT_BYTES) {
      setError(t('driveTooLarge'))
      return
    }
    setBusy(true)
    setError('')
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      let binary = ''
      for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...Array.from(bytes.subarray(offset, offset + 0x8000)))
      }
      await driveRequest('small-world:drive', {
        driveAction: 'import-base64',
        name: file.name,
        mime: file.type || 'application/octet-stream',
        base64: btoa(binary),
        metadata: { title: file.name },
      })
      setNotice(t('driveImported'))
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const download = (item: DriveItem) => {
    const base = status?.baseUrl?.replace(/\/+$/, '')
    if (!status?.open || !base) {
      setError(t('driveOpenFirst'))
      return
    }
    window.open(`${base}/api/files/${encodeURIComponent(item.file_id)}?download=1`, '_blank', 'noopener')
  }

  const share = async (item: DriveItem) => {
    const base = status?.baseUrl?.replace(/\/+$/, '')
    if (!status?.open || !base) {
      setError(t('driveOpenFirst'))
      return
    }
    setBusy(true)
    setError('')
    try {
      const result = await driveRequest('small-world:drive', {
        driveAction: 'share',
        itemId: item.id,
        allowP2P: true,
      }) as { token?: string } | undefined
      if (!result?.token) throw new Error('share token missing')
      const link = `${base}/s/${encodeURIComponent(result.token)}`
      try {
        await navigator.clipboard.writeText(link)
        setNotice(t('driveShareReady'))
      } catch {
        window.prompt(t('driveShareReady'), link)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const pull = async () => {
    const value = link.trim()
    if (!value) return
    setBusy(true)
    setError('')
    try {
      const result = await driveRequest('small-world:drive', { driveAction: 'download-remote', shareUrl: value, seed: true }) as { ok?: boolean; peers?: number; error?: string } | undefined
      if (!result?.ok) throw new Error(result?.error || 'download failed')
      setLink('')
      setNotice(t(result.peers ? 'drivePulledPeer' : 'drivePulledOwner'))
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const edit = async (item: DriveItem) => {    const title = window.prompt(t('driveTitlePrompt'), item.title || item.name)
    if (title === null) return
    const nextCategory = window.prompt(t('driveCategoryPrompt'), item.category || '')
    if (nextCategory === null) return
    const nextGenres = window.prompt(t('driveGenresPrompt'), item.genres.join(','))
    if (nextGenres === null) return
    setBusy(true)
    setError('')
    try {
      await driveRequest('small-world:drive', {
        driveAction: 'update-metadata',
        itemId: item.id,
        title,
        category: nextCategory,
        genres: nextGenres.split(',').map(value => value.trim()).filter(Boolean),
      })
      setNotice(t('driveUpdated'))
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const mediaOptions: Array<[string, string]> = [
    ['', t('driveAllKinds')],
    ['audio', t('driveKindAudio')],
    ['video', t('driveKindVideo')],
    ['image', t('driveKindImage')],
    ['document', t('driveKindDocument')],
    ['archive', t('driveKindArchive')],
    ['other', t('driveKindOther')],
  ]

  const statusLine = h('div', { className: styles.driveStatus },
    h(Tag, { tone: 'neutral' }, `${t('driveTotal')} ${data.total}`),
    busy && h('span', { className: styles.hint }, t('loading')),
    error && h('span', { className: styles.hint }, error),
    notice && h('span', { className: styles.hint }, notice))

  const results = data.items.length
    ? h('div', { className: styles.contentList }, data.items.map(item => h('article', { key: item.id, className: styles.contentItem },
      h('strong', null, item.title || item.name),
      h('p', null, [item.creator, item.category, item.year ? String(item.year) : '', item.media_kind].filter(Boolean).join(' · ')),
      [...item.genres, ...item.tags].length > 0 && h('p', { className: styles.hint }, [...item.genres, ...item.tags].map(value => `#${value}`).join(' ')),
      h('p', { className: styles.hint }, `${formatBytes(item.size)} · v${item.version}${item.season ? ` · S${item.season}E${item.episode ?? 1}` : ''}`),
      h('div', { className: styles.actions },
        h(Button, { variant: 'outline', size: 'sm', disabled: busy, onClick: () =>{  download(item) } }, t('driveDownload')),
        h(Button, { variant: 'outline', size: 'sm', disabled: busy, onClick: () => void share(item) }, t('driveShare')),
        h(Button, { variant: 'ghost', size: 'sm', disabled: busy, onClick: () => void edit(item) }, t('driveEdit')),
      ),
    )))
    : h('div', { className: styles.emptyState },
      h('span', { className: styles.emptyMark, 'aria-hidden': true }, '—'),
      h('p', null, t('driveEmpty')))

  return h('div', { className: styles.drivePanel },
    h('div', { className: styles.driveTabs },
      h(SegmentedControl<'search' | 'p2p'>, {
        id: 'small-world-drive-tab',
        value: tab,
        label: t('assets'),
        onChange: setTab,
        options: [
          { value: 'search' as const, label: t('driveSearchTab') },
          { value: 'p2p' as const, label: t('driveP2pTab') },
        ],
      })),
    tab === 'search'
      ? h('div', { className: styles.driveSearchTab },
        h('div', { className: styles.driveSearchHero },
          h('div', { className: styles.driveSearchBox },
            h('input', {
              value: query,
              onChange: (event: ChangeEvent<HTMLInputElement>) => { setQuery(event.currentTarget.value) },
              onKeyDown: (event) => { if (event.key === 'Enter') void load() },
              placeholder: t('driveSearchPlaceholder'),
              'aria-label': t('driveSearchPlaceholder'),
            }),
            select(mediaKind, setMediaKind, mediaOptions, t('driveAllKinds')),
            h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => { void load() } }, t('driveSearch'))),
          h('div', { className: styles.driveSearchMeta },
            h(Button, { variant: 'ghost', size: 'sm', onClick: clear }, t('driveClear')),
            h('label', { className: styles.driveImport },
              h('input', { type: 'file', style: { display: 'none' }, onChange: (event: ChangeEvent<HTMLInputElement>) => void importFile(event) }),
              t('driveImport')))),
        statusLine,
        results)
      : h('div', { className: styles.driveP2pTab },
        h('h3', null, t('driveP2pTab')),
        h('p', { className: styles.hint }, t('driveP2pHint')),
        h('div', { className: styles.driveFetch },
          h('input', {
            value: link,
            onChange: (event: ChangeEvent<HTMLInputElement>) => { setLink(event.currentTarget.value) },
            placeholder: t('driveLinkPlaceholder'),
            'aria-label': t('driveLinkPlaceholder'),
          }),
          h(Button, { variant: 'outline', size: 'sm', disabled: busy || !link.trim(), onClick: () => { void pull() } }, t('drivePull'))),
        h('div', { className: styles.driveStatus },
          busy && h('span', { className: styles.hint }, t('loading')),
          error && h('span', { className: styles.hint }, error),
          notice && h('span', { className: styles.hint }, notice))),
  )
}
