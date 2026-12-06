import { createElement as h, useCallback, useEffect, useRef, useState, type CSSProperties, type ChangeEvent, type FocusEvent, type FormEvent, type ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { Button, IconLoadingOutlineMedium, Input, SegmentedControl, SegmentedTabs, Tag, type SegmentedTab } from '@deepseek-ai/dsh-client-ui-primitives'
import { en, NS, zh } from './locales.js'
import { projectPalette, themeStyle, useDarkMode, type ThemePackage, type ThemeState } from './themes.js'
import styles from './index.module.css'
import { SocialPanel } from './social.js'
import { DrivePanel } from './drive.js'
import { normalizeHome, type Home } from './home.js'
import { DriveGlyph, LiveGlyph, MailGlyph, SocialGlyph, WorldGlyph } from './nav-icons.js'

const API = '/api/awbotdsh/small-world'
const VISIBILITY = [['PUBLIC', 'public'], ['FOLLOWERS', 'followers'], ['FRIENDS', 'friends']] as const

type Status = {
  open?: boolean
  state?: string
  paired?: boolean
  ipv6?: string
  port?: number
  baseUrl?: string | null
  dataDir?: string
  capabilities?: { media?: boolean; structuredRepair?: boolean; electron?: boolean }
  lastHeartbeat?: number | null
  lastError?: string
}

type Ipv6Gate = {
  ready: boolean
  reason?: string
  message?: { zh?: string; en?: string }
  steps?: Array<{ id: string; title?: { zh?: string; en?: string }; detail?: { zh?: string; en?: string } }>
  checkedAt?: string
  preferredAddress?: string | null
}

type LiveInfo = { active?: boolean; sessionId?: string | null; title?: string; viewers?: number; topology?: string; message?: string }
type ActionResult = { result?: unknown }
type MainTab = 'social' | 'world' | 'mailbox' | 'drive' | 'live'

async function request(action?: string, input: Record<string, unknown> = {}): Promise<{ status?: Status; result?: unknown }> {
  const response = await fetch(API, action
    ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ...input }) }
    : { cache: 'no-store' })
  const data = await response.json().catch(() => ({})) as { error?: string; status?: Status } & ActionResult
  if (!response.ok) throw new Error(data.error || 'request failed')
  return data
}

function Icon({ size = 18 }: { size?: number }) {
  return h(WorldGlyph, { size })
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return h('label', { className: styles.field }, h('span', null, label), children)
}

function Result({ value, title, empty }: { value: unknown; title: string; empty: string }) {
  if (value === undefined) return null
  const rows = value !== null && typeof value === 'object' && !Array.isArray(value)
    ? Object.entries(value)
    : undefined
  return h('section', { className: styles.card },
    h('div', { className: styles.cardHead }, h('h2', null, title)),
    rows
      ? h('dl', { className: styles.resultRows }, rows.map(([key, item]) =>
        h('div', { key }, h('dt', null, key), h('dd', { className: styles.wrap },
          item !== null && typeof item === 'object' ? JSON.stringify(item) : String(item)))))
      : h('pre', { className: styles.result }, value === null ? empty : JSON.stringify(value, null, 2)))
}

function Empty({ children }: { children: ReactNode }) {
  return h('div', { className: styles.emptyState }, h('span', { className: styles.emptyMark, 'aria-hidden': true }, '—'), h('p', null, children))
}

type Translator = PropsLocale<typeof NS>['t']

function WorldView({ home, status, t, onOpenVisitor }: {
  home: Home
  status?: Status | undefined
  t: Translator
  onOpenVisitor: () => void
}) {
  const visibility = VISIBILITY.find(([value]) => value === home.visibility)?.[1]
  const sections = [
    { key: 'blog', label: t('blog'), count: home.contents.length, empty: t('emptyBlog') },
    { key: 'gallery', label: t('gallery'), count: home.gallery.length, empty: t('emptyGallery') },
    { key: 'channels', label: t('channels'), count: home.channels.length, empty: t('emptyChannels') },
    { key: 'live', label: t('live'), count: home.live.active ? 1 : 0, empty: home.live.active ? t('liveActive') : (home.live.message || t('liveHint')) },
    { key: 'chat', label: t('chat'), count: home.chats.length, empty: t('emptyChat') },
  ]
  const counts = [
    home.contents.length, home.gallery.length,
    home.channels.length, home.live.active ? 1 : 0, home.chats.length,
  ]
  return <div className={styles.world}>
    <section className={styles.worldHero}>
      <div className={styles.heroCopy}>
        <span className={styles.heroMark}><Icon size={28} /></span>
        <div>
          <h2>{home.name}</h2>
          <p>{t('subtitle')}</p>
          <div className={styles.actions}>
            <Tag tone={status?.open ? 'success' : 'neutral'}>{status?.open ? t('opened') : t('closed')}</Tag>
            {visibility && <Tag tone="neutral">{t(visibility)}</Tag>}
          </div>
        </div>
      </div>
      <div className={styles.heroActions}>
        <p>{status?.open ? t('visitorReady') : t('closedHint')}</p>
        <Button variant="primary" size="sm" disabled={!status?.open || !status.baseUrl} onClick={onOpenVisitor}>{t('openVisitor')}</Button>
      </div>
    </section>
    <section className={styles.overview} aria-label={t('contentOverview')}>
      {sections.map((section, index) => h('div', { key: section.key, className: styles.stat },
        h('span', null, section.label), h('strong', null, String(counts[index] ?? 0).padStart(2, '0'))))}
    </section>
    <div className={styles.worldGrid}>
      {sections.map(section => h('section', { key: section.key, className: styles.worldCard },
        h('div', { className: styles.cardHead },
          h('div', null, h('h2', null, section.label)),
          h(Tag, { tone: 'neutral' }, String(section.count))),
        section.key === 'blog' && (home.contents.length
          ? <div className={styles.contentList}>{home.contents.map(item =>
            <article className={styles.contentItem} key={item.id}>
              <strong>{item.title}</strong>
              {item.body && <p>{item.body}</p>}
            </article>)}</div>
          : <Empty>{section.empty}</Empty>),
        section.key === 'gallery' && (home.gallery.length
          ? <div className={styles.mediaGrid}>{home.gallery.map(item =>
            <article className={styles.mediaItem} key={item.id}>
              <span className={styles.mediaCover} data-kind={item.kind} aria-hidden="true" />
              <strong>{item.title}</strong>
              <p>{item.kind === 'video' ? t('video') : t('galleryItem')}</p>
            </article>)}</div>
          : <Empty>{section.empty}</Empty>),
        section.key === 'channels' && (home.channels.length
          ? <div className={styles.channelList}>{home.channels.map(channel =>
            <article key={channel.id}><span className={styles.channelMark}>{channel.name.slice(0, 1).toUpperCase()}</span><strong>{channel.name}</strong><p>{channel.custom ? t('customChannel') : t('channel')}</p></article>)}</div>
          : <Empty>{section.empty}</Empty>),
        section.key === 'live' && <div className={styles.liveState}>
          <span className={styles.liveDot} data-active={home.live.active ? 'true' : 'false'} />
          <div><p>{section.empty}</p><p className={styles.hint}>{t('readOnly')}</p></div>
        </div>,
        section.key === 'chat' && (home.chats.length
          ? <div className={styles.contentList}>{home.chats.map(thread =>
            <article className={styles.contentItem} key={thread.id}>
              <strong>{thread.kind === 'group' ? t('groupChat') : t('directChat')}</strong>
              <p>{`${thread.message_count} ${t('messages')}`}</p>
            </article>)}</div>
          : <Empty>{section.empty}</Empty>)))}
    </div>
  </div>
}

type LiveCapture = { stream: MediaStream; notice: 'audio-only' | 'video-only' | null }

// Camera start failures are frequently transient (device still held by the
// previous capture) or constraint-specific, so walk down to the simplest
// feasible capture before reporting an error.
async function captureLiveMedia(): Promise<LiveCapture> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('MEDIA_UNSUPPORTED')
  const attempts: MediaStreamConstraints[] = [
    { audio: true, video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 25 } } },
    { audio: true, video: true },
    { video: true },
    { audio: true },
  ]
  let firstError: unknown
  for (let index = 0; index < attempts.length; index += 1) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(attempts[index])
      const hasVideo = stream.getVideoTracks().length > 0
      const hasAudio = stream.getAudioTracks().length > 0
      return { stream, notice: hasVideo ? (hasAudio ? null : 'video-only') : 'audio-only' }
    } catch (cause) {
      firstError ??= cause
      if (index < attempts.length - 1) await new Promise((resolve) => setTimeout(resolve, 250))
    }
  }
  throw firstError
}

function liveFailureText(cause: unknown, t: Translator): string {
  if (cause instanceof Error && cause.message === 'MEDIA_UNSUPPORTED') return t('liveMediaUnsupported')
  const name = typeof DOMException !== 'undefined' && cause instanceof DOMException ? cause.name : ''
  const message = cause instanceof Error ? cause.message : String(cause)
  if (name === 'NotAllowedError' || name === 'SecurityError' || /permission denied|permission dismissed/i.test(message)) return t('livePermissionDenied')
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || /requested device not found/i.test(message)) return t('liveDeviceNotFound')
  if (name === 'NotReadableError' || /could not start (video|audio) source|notreadableerror|device in use/i.test(message)) return t('liveSourceBusy')
  if (name === 'OverconstrainedError' || /overconstrainederror/i.test(message)) return t('liveConstraints')
  return `${t('failed')}：${message}`
}

function LivePanel({ t, onChanged }: { t: Translator; onChanged: () => Promise<void> }) {
  const [title, setTitle] = useState('')
  const [active, setActive] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [state, setState] = useState('')
  const [mediaNotice, setMediaNotice] = useState('')
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const peers = useRef(new Map<string, RTCPeerConnection>())
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  const access = useRef<{ token: string; port: number } | null>(null)
  const session = useRef('')
  const pendingIce = useRef(new Map<string, RTCIceCandidateInit[]>())
  const polling = useRef(false)

  const release = useCallback(() => {
    if (timer.current) clearInterval(timer.current)
    timer.current = null
    stream.current?.getTracks().forEach((track) => { track.stop() })
    stream.current = null
    for (const connection of peers.current.values()) connection.close()
    peers.current.clear()
    pendingIce.current.clear()
    if (video.current) video.current.srcObject = null
    setMediaNotice('')
    setActive(false)
  }, [])

  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current)
    stream.current?.getTracks().forEach((track) => { track.stop() })
    for (const connection of peers.current.values()) connection.close()
    const id = session.current
    if (id) void request('small-world:live-stop', { sessionId: id }).catch(() => {})
  }, [])

  const stop = useCallback(async () => {
    const id = session.current
    release()
    setBusy(true)
    try { if (id) await request('small-world:live-stop', { sessionId: id }) }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { session.current = ''; setBusy(false); await onChanged() }
  }, [onChanged, release])

  const start = useCallback(async () => {
    setError(''); setBusy(true)
    let captured: MediaStream | null = null
    try {
      const capture = await captureLiveMedia()
      const media = capture.stream
      captured = media
      stream.current = media
      setMediaNotice(capture.notice === 'audio-only' ? t('liveAudioOnly') : capture.notice === 'video-only' ? t('liveVideoOnly') : '')
      if (video.current) video.current.srcObject = media
      const started = await request('small-world:live-start', { title })
      session.current = (started.result as LiveInfo | undefined)?.sessionId || ''
      const accessResult = await request('small-world:live-access')
      access.current = (accessResult.result as { token: string; port: number } | undefined) || null
      const credentials = access.current
      if (!credentials || !session.current) throw new Error('直播控制连接失败')
      const send = async (peerId: string, kind: string, payload: Record<string, unknown> = {}) => {
        const response = await fetch(`http://127.0.0.1:${credentials.port}/api/control/live/signal`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-awbot-session-token': credentials.token },
          body: JSON.stringify({ sessionId: session.current, peerId, kind, ...payload }),
        })
        if (!response.ok) throw new Error('直播信令发送失败')
      }
      setActive(true)
      setState(t('liveConnecting'))
      timer.current = setInterval(async () => {
        if (polling.current || !session.current || !access.current) return
        polling.current = true
        try {
          const current = access.current
          const response = await fetch(
            `http://127.0.0.1:${current.port}/api/control/live/signals?sessionId=${encodeURIComponent(session.current)}`,
            { headers: { 'x-awbot-session-token': current.token }, cache: 'no-store' },
          )
          if (!response.ok) throw new Error('直播连接已中断')
          const data = await response.json() as {
            messages: Array<{
              sender: string
              kind: string
              description?: RTCSessionDescriptionInit
              candidate?: RTCIceCandidateInit
            }>
          }
          for (const message of data.messages) {
            let pc = peers.current.get(message.sender)
            if (message.kind === 'offer' && message.description) {
              if (!pc) {
                pc = new RTCPeerConnection({ iceServers: [] })
                peers.current.set(message.sender, pc)
                pendingIce.current.set(message.sender, [])
                for (const track of media.getTracks()) pc.addTrack(track, media)
                pc.onicecandidate = ({ candidate }) => {
                  if (candidate) void send(message.sender, 'ice', { candidate }).catch(() => {})
                }
                pc.onconnectionstatechange = () => {
                  if (pc?.connectionState === 'connected') setState(t('liveConnected'))
                  if (pc?.connectionState === 'failed') { pc.close(); peers.current.delete(message.sender); pendingIce.current.delete(message.sender) }
                }
              }
              await pc.setRemoteDescription(message.description)
              for (const candidate of pendingIce.current.get(message.sender)?.splice(0) || []) await pc.addIceCandidate(candidate)
              await pc.setLocalDescription(await pc.createAnswer())
              await send(message.sender, 'answer', { description: pc.localDescription })
            } else if (message.kind === 'ice' && message.candidate && pc) {
              if (pc.remoteDescription) await pc.addIceCandidate(message.candidate)
              else pendingIce.current.get(message.sender)?.push(message.candidate)
            } else if (message.kind === 'leave' && pc) {
              pc.close(); peers.current.delete(message.sender); pendingIce.current.delete(message.sender)
            }
          }
        } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
        finally { polling.current = false }
      }, 1200)
    } catch (cause) {
      const id = session.current
      if (id) void request('small-world:live-stop', { sessionId: id }).catch(() => {})
      session.current = ''
      captured?.getTracks().forEach((track) => { track.stop() })
      release()
      setError(liveFailureText(cause, t))
    } finally { setBusy(false) }
  }, [title, release, t])

  return h('section', { className: styles.card },
    h('div', { className: styles.cardHead }, h('div', null, h('h2', null, t('live')), h('p', null, t('liveHint'))),
      h('button', { type: 'button', className: styles.readMore, onClick: active ? stop : start, disabled: busy }, busy ? t('loading') : active ? t('stopLive') : t('startLive'))),
    h('div', { className: styles.liveStudio },
      h('video', { ref: video, muted: true, autoPlay: true, playsInline: true, 'aria-label': t('livePreview') }),
      h('div', { className: styles.form },
        h(Field, { label: t('liveTitle'), children: h(Input, { value: title, onChange: (event: ChangeEvent<HTMLInputElement>) => { setTitle(event.target.value) }, disabled: active, placeholder: t('liveTitlePlaceholder') }) }),
        h('p', { className: styles.hint }, t('p2pHint')),
        mediaNotice && h('p', { className: styles.hint, role: 'status' }, mediaNotice),
        state && h('p', { className: styles.hint, role: 'status' }, state),
        error && h('p', { className: styles.error, role: 'alert' }, error))),
  )
}

type MailAccount = {
  id: string
  name: string
  email: string
  protocol: string
  enabled: boolean
  status: string
  imapHost: string | null
  imapPort: number | null
  smtpHost: string | null
  smtpPort: number | null
  encryption: string
  lastErrorCode: string | null
  processed24h?: number
}
type MailRecord = {
  id: string
  subject: string
  fromAddress: string
  action: string
  status: string
  summary?: string | null
  errorCode?: string | null
  receivedAt: string
}
type MailDraft = { id: string; subject: string; body: string; toAddress: string; status: string }
type MailAutomation = { id: string; autoRead: boolean; unreadOnly: boolean; actions: string[]; intervalMinutes: number }
type MailPage = { list: MailRecord[]; total: number; page: number; pageSize: number; hasMore: boolean }
type MailBinding = { id: string; twinId: string; twin?: { name: string } | null }

function MailboxPanel({ t }: { t: Translator }) {
  const [accounts, setAccounts] = useState<MailAccount[]>([])
  const [selected, setSelected] = useState('')
  const [records, setRecords] = useState<MailPage>({ list: [], total: 0, page: 1, pageSize: 10, hasMore: false })
  const [drafts, setDrafts] = useState<MailDraft[]>([])
  const [bindings, setBindings] = useState<MailBinding[]>([])
  const [automation, setAutomation] = useState<MailAutomation | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [form, setForm] = useState<Record<string, string>>({ name: '', email: '', secret: '', imapHost: '', imapPort: '993', smtpHost: '', smtpPort: '465', encryption: 'SSL', protocol: 'IMAP' })
  const [draftEdit, setDraftEdit] = useState<MailDraft | null>(null)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const mail = useCallback(async (mailAction: string, input: Record<string, unknown> = {}) => {
    const data = await request('small-world:mailbox', { mailAction, ...input })
    return data.result
  }, [])

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const rows = await mail('accounts') as MailAccount[]
      setAccounts(rows)
      const id = rows.some(row => row.id === selected) ? selected : rows[0]?.id || ''
      setSelected(id)
      if (id) {
        const [recordPage, draftRows, bindingRows, automationRows] = await Promise.all([
          mail('records', { accountId: id, page: '1', pageSize: '10' }) as Promise<MailPage>,
          mail('drafts', { accountId: id }) as Promise<MailDraft[]>,
          mail('bindings', { id }) as Promise<MailBinding[]>,
          mail('automation', { id }) as Promise<MailAutomation[]>,
        ])
        setRecords(recordPage); setDrafts(draftRows); setBindings(bindingRows); setAutomation(automationRows[0] || null)
      } else {
        setRecords({ list: [], total: 0, page: 1, pageSize: 10, hasMore: false }); setDrafts([]); setBindings([]); setAutomation(null)
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setLoading(false) }
  }, [mail, selected])

  useEffect(() => { void load() }, [load])

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true); setError(''); setNotice('')
    try { await action(); setNotice(t('mailSuccess')); await load() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(false) }
  }

  const set = (key: string, value: string) => { setForm(current => ({ ...current, [key]: value })) }
  const account = accounts.find(row => row.id === selected)

  const accountList = accounts.map(row => h('button', {
    key: row.id,
    type: 'button',
    className: styles.mailAccount,
    'aria-pressed': row.id === selected,
    onClick: () => { setSelected(row.id) },
  }, h('strong', null, row.name), h('span', null, row.email), h('span', null, `${row.status} · ${row.processed24h || 0} / 24h`)))

  const draftList = drafts.map(draft => h('article', { key: draft.id, className: styles.contentItem },
    h('strong', null, draft.subject || t('mailNoSubject')),
    h('p', null, `${draft.toAddress} · ${draft.status}`),
    h('p', null, draft.body),
    draft.status === 'DRAFT' && h('div', { className: styles.actions },
      h(Button, { size: 'sm', onClick: () => { setDraftEdit(draft) } }, t('edit')),
      h(Button, { size: 'sm', variant: 'primary', disabled: busy, onClick: () => void run(() => mail('send-draft', { id: draft.id })) }, t('send')),
      h(Button, { size: 'sm', disabled: busy, onClick: () => void run(() => mail('delete-draft', { id: draft.id })) }, t('delete')))))

  let content: ReactNode = h(Empty, null, t('mailNoAccounts'))
  if (loading) content = h('div', { className: styles.loading }, t('loading'))
  else if (accounts.length && account) {
    content = h('div', { className: styles.mailLayout },
      h('aside', { className: styles.mailAccounts, 'aria-label': t('mailAccounts') }, accountList),
      h('div', { className: styles.mailDetail },
        h('div', { className: styles.cardHead }, h('div', null, h('h3', null, account.name), h('p', null, account.email)),
          h('div', { className: styles.actions },
            h(Button, { size: 'sm', disabled: busy, onClick: () => void run(() => mail('test-account', { id: account.id })) }, t('testMail')),
            h(Button, { size: 'sm', variant: 'primary', disabled: busy, onClick: () => void run(() => mail('sync', { id: account.id })) }, t('syncMail')))),
        account.lastErrorCode && h('p', { className: styles.error }, account.lastErrorCode),
        h('div', { className: styles.mailSection },
          h('div', { className: styles.cardHead }, h('h3', null, t('mailAutomation')),
            h(Button, { size: 'sm', disabled: busy, onClick: () => void run(async () => {
              const next = automation ? { ...automation, id: account.id, autoRead: !automation.autoRead } : { autoRead: true, unreadOnly: true, actions: ['DRAFT', 'SUMMARY'], intervalMinutes: 15 }
              await mail('save-automation', { id: account.id, ...next })
            }) }, automation?.autoRead ? t('mailAutoOn') : t('mailAutoOff'))),
          h('p', { className: styles.hint }, t('mailAutoHint')),
          automation && h('div', { className: styles.actions },
            h('label', null, h('input', { type: 'checkbox', checked: automation.unreadOnly, onChange: (event: ChangeEvent<HTMLInputElement>) => void run(() => mail('save-automation', { ...automation, id: account.id, unreadOnly: event.target.checked })) }), ` ${t('unreadOnly')}`),
            h('label', null, h('input', { type: 'checkbox', checked: automation.actions.includes('SUMMARY'), onChange: (event: ChangeEvent<HTMLInputElement>) => void run(() => mail('save-automation', { ...automation, id: account.id, actions: event.target.checked ? ['DRAFT', 'SUMMARY'] : ['DRAFT'] })) }), ` ${t('mailSummary')}`),
            h('label', null, h('input', { type: 'checkbox', checked: automation.actions.includes('DRAFT'), onChange: (event: ChangeEvent<HTMLInputElement>) => void run(() => mail('save-automation', { ...automation, id: account.id, actions: event.target.checked ? ['DRAFT', 'SUMMARY'] : ['SUMMARY'] })) }), ` ${t('mailDraft')}`))),
        h('div', { className: styles.mailSection },
          h('h3', null, t('mailAiBinding')), h('p', { className: styles.hint }, t('mailBindingHint')),
          bindings.length ? bindings.map(binding => h('p', { key: binding.id }, binding.twin?.name || binding.twinId)) : h('p', { className: styles.hint }, t('mailNoBinding')),
          h('div', { className: styles.actions }, h(Input, { 'aria-label': t('twinId'), placeholder: t('twinId'), onBlur: (event: FocusEvent<HTMLInputElement>) => { const twinId = event.target.value.trim(); if (twinId) void run(() => mail('save-binding', { id: account.id, twinId })) } }))),
        h('div', { className: styles.mailSection },
          h('div', { className: styles.cardHead }, h('h3', null, `${t('mailRecords')} · ${records.total}`)),
          records.list.length ? records.list.map(record => h('article', { key: record.id, className: styles.contentItem },
            h('strong', null, record.subject || t('mailNoSubject')), h('p', null, `${record.fromAddress} · ${record.action} · ${record.status}`),
            record.summary && h('p', null, record.summary), record.errorCode && h('p', null, record.errorCode))) : h(Empty, null, t('mailNoRecords'))),
        h('div', { className: styles.mailSection },
          h('h3', null, `${t('mailDrafts')} · ${drafts.length}`),
          draftList.length ? draftList : h(Empty, null, t('mailNoDrafts')))))
  }

  return h('section', { className: styles.mailbox },
    h('div', { className: styles.cardHead }, h('div', null, h('h2', null, t('mailbox')), h('p', null, t('mailboxHint'))),
      h('div', { className: styles.actions },
        h(Button, { size: 'sm', onClick: () => void run(load), disabled: busy || loading }, t('refresh')),
        h(Button, { size: 'sm', variant: 'primary', onClick: () => { setShowCreate(value => !value) } }, showCreate ? t('cancel') : t('addMailAccount')))),
    error && h('p', { className: styles.error, role: 'alert' }, error),
    notice && h('p', { className: styles.hint, role: 'status' }, notice),
    showCreate && h('form', { className: styles.card, onSubmit: (event: FormEvent) => { event.preventDefault(); void run(async () => { await mail('create-account', form); setShowCreate(false); setForm({ name: '', email: '', secret: '', imapHost: '', imapPort: '993', smtpHost: '', smtpPort: '465', encryption: 'SSL', protocol: 'IMAP' }) }) } },
      h('div', { className: styles.mailForm },
        ...([['name', 'mailName'], ['email', 'mailEmail'], ['secret', 'mailSecret'], ['imapHost', 'imapHost'], ['imapPort', 'imapPort'], ['smtpHost', 'smtpHost'], ['smtpPort', 'smtpPort']] as const).map(([key, label]) =>
          h(Field, { key, label: t(label as Parameters<Translator>[0]), children: h(Input, { type: key === 'secret' ? 'password' : key.endsWith('Port') ? 'number' : 'text', value: form[key], onChange: (event: ChangeEvent<HTMLInputElement>) => { set(key, event.target.value) }, required: ['name', 'email', 'secret'].includes(key) }) })),
        h(Field, { label: t('protocol'), children: h('select', { value: form.protocol, onChange: (event: ChangeEvent<HTMLSelectElement>) => { set('protocol', event.target.value) } }, h('option', { value: 'IMAP' }, 'IMAP')) }),
        h(Field, { label: t('encryption'), children: h('select', { value: form.encryption, onChange: (event: ChangeEvent<HTMLSelectElement>) => { set('encryption', event.target.value) } }, ['SSL', 'STARTTLS'].map(value => h('option', { key: value, value }, value))) })),
      h(Button, { type: 'submit', disabled: busy }, t('saveMailAccount'))),
    content,
    draftEdit && h('div', { className: styles.card },
      h('h3', null, t('editDraft')),
      h(Field, { label: t('subject'), children: h(Input, { value: draftEdit.subject, onChange: (event: ChangeEvent<HTMLInputElement>) => { setDraftEdit({ ...draftEdit, subject: event.target.value }) } }) }),
      h(Field, { label: t('body'), children: h('textarea', { className: styles.mailEditor, value: draftEdit.body, onChange: (event: ChangeEvent<HTMLTextAreaElement>) => { setDraftEdit({ ...draftEdit, body: event.target.value }) } }) }),
      h('div', { className: styles.actions },
        h(Button, { disabled: busy, onClick: () => void run(async () => {
          await mail('update-draft', { id: draftEdit.id, subject: draftEdit.subject, body: draftEdit.body })
          setDraftEdit(null)
        }) }, t('save')),
        h(Button, { onClick: () => { setDraftEdit(null) } }, t('cancel')))))
}

const THEME_COPY: Record<string, { zh: string; en: string; dzh: string; den: string }> = {
  indigo: { zh: '统一深色', en: 'Unified Dark', dzh: '与音视频一致的深色蓝色工作台', den: 'Dark blue workspace matching Audio / video' },
  ocean: { zh: '海蓝深色', en: 'Deep Sea', dzh: '统一深色界面上的海蓝强调色', den: 'Ocean accent on the unified dark surface' },
  forest: { zh: '松林深色', en: 'Forest Dark', dzh: '统一深色界面上的青绿强调色', den: 'Teal accent on the unified dark surface' },
  sunset: { zh: '暖橙深色', en: 'Sunset Dark', dzh: '统一深色界面上的暖橙强调色', den: 'Warm orange accent on the unified dark surface' },
  rose: { zh: '玫瑰深色', en: 'Rose Dark', dzh: '统一深色界面上的玫瑰强调色', den: 'Rose accent on the unified dark surface' },
  graphite: { zh: '石墨深色', en: 'Graphite Dark', dzh: '统一深色界面上的中性灰强调色', den: 'Neutral accent on the unified dark surface' },
}

function themeName(theme: ThemePackage, english: boolean): string {
  const copy = THEME_COPY[theme.id]
  return english ? copy?.en ?? theme.name.en : copy?.zh ?? theme.name.zh
}

function themeDescription(theme: ThemePackage, english: boolean): string {
  const copy = THEME_COPY[theme.id]
  return english ? copy?.den ?? theme.description.en : copy?.dzh ?? theme.description.zh
}

function ThemeCard({ theme, active, busy, english, t, onApply }: {
  theme: ThemePackage
  active: boolean
  busy: boolean
  english: boolean
  t: Translator
  onApply: () => void
}) {
  const palette = projectPalette(theme)
  const preview = {
    '--preview-background': palette.background,
    '--preview-surface': palette.surface,
    '--preview-muted': palette.mutedSurface,
    '--preview-foreground': palette.foreground,
    '--preview-border': palette.border,
    '--preview-primary': palette.primary,
    '--preview-soft': palette.primarySoft,
  } as CSSProperties
  return h('button', {
    type: 'button',
    className: styles.themeCard,
    'aria-pressed': active,
    'aria-label': `${t('applyTheme')}: ${themeName(theme, english)}`,
    disabled: busy,
    onClick: onApply,
  },
  h('span', { className: styles.themePreview, style: preview, 'aria-hidden': true },
    h('span', { className: styles.previewSidebar }),
    h('span', { className: styles.previewBody },
      h('span', { className: styles.previewTitle }),
      h('span', { className: styles.previewLine }),
      h('span', { className: styles.previewCards },
        h('span', null, h('span', { className: styles.previewDot }), h('span', { className: styles.previewLine })),
        h('span', null, h('span', { className: styles.previewDot }), h('span', { className: styles.previewLine }))),
      h('span', { className: styles.previewButton }))),
  h('span', { className: styles.themeCardTitle },
    h('strong', null, themeName(theme, english)),
    active && h('span', { className: styles.themeCurrent }, t('currentTheme'))),
  h('span', { className: styles.themeDescription }, themeDescription(theme, english)),
  h('span', { className: styles.themeMeta }, `${t('themeAuthor')} · ${theme.author}`))
}

function SmallWorldSettings(props: PropsLocale<typeof NS>) {
  const { t } = props
  const [section, setSection] = useState<'manage' | 'appearance'>('manage')
  const [status, setStatus] = useState<Status>()
  const [home, setHome] = useState<Home>()
  const [appearance, setAppearance] = useState<ThemeState>()
  const [themeNotice, setThemeNotice] = useState('')
  const dark = useDarkMode()
  const english = typeof document !== 'undefined' && document.documentElement.lang.toLowerCase().startsWith('en')
  const [result, setResult] = useState<unknown>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState('')
  const [name, setName] = useState('AWBotDSH')
  const [backupPath, setBackupPath] = useState('')
  const [backupPassword, setBackupPassword] = useState('')
  const [restorePassword, setRestorePassword] = useState('')
  const [restorePath, setRestorePath] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [exportPath, setExportPath] = useState('')
  const [ipv6Gate, setIpv6Gate] = useState<Ipv6Gate | null>(null)
  const [repairing, setRepairing] = useState(false)

  const loadStatus = async () => {
    const data = await request()
    setStatus(data.status)
  }

  const loadHome = async () => {
    const data = await request('small-world:home')
    setHome(normalizeHome(data.result))
  }

  const loadThemes = async () => {
    const data = await request('small-world:themes')
    setAppearance(data.result as ThemeState)
  }

  const loadIpv6 = async () => {
    try {
      const response = await fetch('/api/link/env/ipv6-gate', { cache: 'no-store' })
      setIpv6Gate(response.ok ? await response.json() as Ipv6Gate : null)
    } catch {
      setIpv6Gate(null)
    }
  }

  const refresh = useCallback(async () => {
    setBusy(true)
    setError('')
    try {
      await Promise.all([loadStatus(), loadHome(), loadThemes(), loadIpv6()])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally { setBusy(false) }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const enableIpv6 = async () => {
    if (!window.confirm(t('ipv6EnableConfirm'))) return
    setRepairing(true)
    setError('')
    try {
      const response = await fetch('/api/link/env/ipv6-enable', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      const data = await response.json().catch(() => null) as { error?: string } | null
      if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`)
      await Promise.all([loadIpv6(), loadStatus()])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally { setRepairing(false) }
  }

  const runTheme = async (action: string, input: Record<string, unknown> = {}) => {
    setBusy(true)
    setError('')
    setThemeNotice('')
    try {
      const data = await request(action, input)
      setAppearance(data.result as ThemeState)
      setThemeNotice(t('themeApplied'))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally { setBusy(false) }
  }

  const downloadTemplate = async () => {
    setBusy(true)
    setError('')
    try {
      const data = await request('small-world:theme-template')
      const blob = new Blob([`${JSON.stringify(data.result, null, 2)}\n`], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'small-world-theme-template.json'
      document.body.append(link)
      link.click()
      link.remove()
      setTimeout(() => { URL.revokeObjectURL(url) }, 10000)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally { setBusy(false) }
  }

  const uploadTheme = async (file: File | undefined) => {
    if (!file) return
    if (file.size > 65536) {
      setError(t('themeTooLarge'))
      return
    }
    try {
      await runTheme('small-world:theme-import', { content: await file.text() })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const run = async (action: string, input: Record<string, unknown> = {}) => {
    setBusy(true)
    setError('')
    try {
      const data = await request(action, input)
      setResult(data.result)
      await Promise.all([loadStatus(), loadHome()])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally { setBusy(false) }
  }

  const action = (label: string, id: string, variant: 'primary' | 'outline' | 'ghost' = 'outline') =>
    h(Button, { variant, size: 'sm', disabled: busy, onClick: () => void run(id) }, label)

  const ipv6Steps = (ipv6Gate?.steps ?? [])
    .map(step => english ? step.title?.en : step.title?.zh)
    .filter((value): value is string => Boolean(value))
  const ipv6Card = ipv6Gate ? (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2>{t('ipv6Title')}</h2>
        <Tag tone={ipv6Gate.ready ? 'success' : 'neutral'}>{ipv6Gate.ready ? t('ipv6ReadyTag') : t('ipv6BlockedTag')}</Tag>
      </div>
      <p className={styles.hint}>
        {ipv6Gate.ready
          ? t('ipv6Ready') + (ipv6Gate.preferredAddress ? ` · ${ipv6Gate.preferredAddress}` : '')
          : (english ? ipv6Gate.message?.en : ipv6Gate.message?.zh) || t('ipv6Required')}
      </p>
      {!ipv6Gate.ready && ipv6Steps.length > 0 ? (
        <ul className={styles.hint}>{ipv6Steps.slice(0, 5).map((step, index) => <li key={`${index}-${step}`}>{step}</li>)}</ul>
      ) : null}
      {!ipv6Gate.ready ? (
        <div className={styles.actions}>
          <Button variant="primary" size="sm" disabled={busy || repairing} onClick={() => void enableIpv6()}>{repairing ? t('ipv6Enabling') : t('ipv6Enable')}</Button>
          <Button variant="outline" size="sm" disabled={busy || repairing} onClick={() => void loadIpv6()}>{t('ipv6Recheck')}</Button>
        </div>
      ) : null}
    </section>
  ) : null

  return <div className={styles.settingsPanel} style={themeStyle(appearance?.theme, dark)} aria-busy={busy}>
    {busy && <div className={styles.progress} role="status"><IconLoadingOutlineMedium size={14} />{t('loading')}</div>}
    {error && <div className={styles.error} role="alert">{`${t('failed')}：${error}`}</div>}
    <div className={styles.settingsTabs}>
      <SegmentedControl
        id="small-world-settings-tab"
        value={section}
        label={t('title')}
        options={[
          { value: 'manage', label: t('settingsRuntime') },
          { value: 'appearance', label: t('appearance') },
        ]}
        onChange={setSection}
      />
    </div>
    {section === 'appearance'
      ? <div role="tabpanel" id="small-world-settings-tab-appearance-panel" aria-labelledby="small-world-settings-tab-appearance" className={styles.appearance}>
        <div className={styles.card}>
          <div className={styles.cardHead}><h2>{t('presetThemes')}</h2>{appearance && <Tag tone="neutral">{themeName(appearance.theme, english)}</Tag>}</div>
          <p className={styles.hint}>{t('appearanceHint')}</p>
          {themeNotice && <p className={styles.themeNotice} role="status">{themeNotice}</p>}
          {appearance
            ? <div className={styles.themeGrid}>{appearance.themes.map(theme => h(ThemeCard, {
              key: theme.id,
              theme,
              active: appearance.activeId === theme.id,
              busy,
              english,
              t,
              onApply: () => void runTheme('small-world:theme-set', { id: theme.id }),
            }))}</div>
            : <div className={styles.loading}><IconLoadingOutlineMedium size={18} />{t('loading')}</div>}
        </div>
        <div className={styles.card}>
          <h2>{t('uploadTheme')}</h2>
          <p className={styles.hint}>{t('themeUploadHint')}</p>
          <div className={styles.themeUpload}>
            <Field label={t('uploadTheme')}>
              <input
                id="small-world-theme-file"
                className={styles.fileInput}
                type="file"
                accept=".json,application/json"
                disabled={busy}
                onChange={(event) => {
                  const input = event.currentTarget
                  const file = input.files?.[0]
                  void uploadTheme(file).finally(() => { input.value = '' })
                }}
              />
            </Field>
            <div className={styles.actions}>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void downloadTemplate()}>{t('downloadTemplate')}</Button>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => void runTheme('small-world:theme-set', { id: 'indigo' })}>{t('resetTheme')}</Button>
            </div>
          </div>
          <p className={styles.hint}>{t('templateHint')}</p>
        </div>
      </div>
      : <main role="tabpanel" id="small-world-settings-tab-manage-panel" aria-labelledby="small-world-settings-tab-manage" className={styles.grid}>
        {ipv6Card}
        <section className={styles.card}>
          <div className={styles.cardHead}>
            <h2>{t('status')}</h2>
            {status && <Tag tone={status.open ? 'success' : 'neutral'}>{status.open ? t('opened') : t('closed')}</Tag>}
          </div>
          <dl className={styles.facts}>
            <div><dt>{t('paired')}</dt><dd>{status?.paired ? t('paired') : t('unpaired')}</dd></div>
            <div><dt>{t('address')}</dt><dd className={styles.wrap}>{status?.baseUrl || '—'}</dd></div>
            <div><dt>{t('dataDir')}</dt><dd className={styles.wrap}>{status?.dataDir || '—'}</dd></div>
            {status?.lastError && <div><dt>{t('failed')}</dt><dd>{status.lastError}</dd></div>}
          </dl>
          <div className={styles.actions}>
            {action(t('diagnose'), 'small-world:ipv6')}
            {action(t('open'), 'small-world:open', 'primary')}
            {action(t('close'), 'small-world:close')}
          </div>
        </section>
        <section className={styles.card}>
          <div className={styles.cardHead}>
            <h2>{t('camera')}</h2>
            <Tag tone={status?.capabilities?.media ? 'success' : 'neutral'}>{status?.capabilities?.media ? t('supported') : t('unsupported')}</Tag>
          </div>
          <p className={styles.hint}>{t('cameraHint')}</p>
        </section>
        <section className={styles.card}>
          <h2>{t('capabilities')}</h2>
          <div className={styles.capabilities}>
            <div><span>{t('repair')}</span><Tag tone={status?.capabilities?.structuredRepair ? 'success' : 'neutral'}>{status?.capabilities?.structuredRepair ? t('supported') : t('unsupported')}</Tag></div>
          </div>
          <p className={styles.hint}>{t('pairHint')}</p>
          <div className={styles.form}>
            <Field label={t('code')}><Input value={code} inputMode="numeric" maxLength={6} placeholder="000000" onChange={(event) => { setCode(event.target.value) }} /></Field>
            <Field label={t('name')}><Input value={name} maxLength={80} onChange={(event) => { setName(event.target.value) }} /></Field>
            <Button variant="primary" size="sm" disabled={busy || !/^\d{6}$/.test(code)} onClick={() => void run('small-world:pair', { code, name })}>{t('submitPair')}</Button>
          </div>
          <div className={styles.formRow}>
            <Field label={t('visibilityLabel')}>
              <div className={styles.visibility}>
                {VISIBILITY.map(([value, label]) => h(Button, {
                  key: value,
                  variant: home?.visibility === value ? 'primary' : 'outline',
                  size: 'sm',
                  'aria-pressed': home?.visibility === value,
                  disabled: busy,
                  onClick: () => void run('small-world:visibility', { visibility: value }),
                }, t(label)))}
              </div>
            </Field>
          </div>
        </section>
        <section className={styles.card}>
          <h2>{t('backup')}</h2><p className={styles.hint}>{t('backupHint')}</p>
          <div className={styles.form}>
            <Field label={t('destination')}><Input value={backupPath} onChange={(event) => { setBackupPath(event.target.value) }} placeholder={t('backupPlaceholder')} /></Field>
            <Field label={t('backupPassword')}><Input type="password" value={backupPassword} autoComplete="new-password" onChange={(event) => { setBackupPassword(event.target.value) }} /></Field>
            <Button variant="primary" size="sm" disabled={busy || !backupPath || backupPassword.length < 10} onClick={() => void run('small-world:backup', { destination: backupPath, password: backupPassword })}>{t('createBackup')}</Button>
          </div>
        </section>
        <section className={styles.card}>
          <h2>{t('restore')}</h2><p className={styles.hint}>{t('restoreHint')}</p>
          <div className={styles.form}>
            <Field label={t('filename')}><Input value={restorePath} onChange={(event) => { setRestorePath(event.target.value) }} /></Field>
            <Field label={t('restorePassword')}><Input type="password" value={restorePassword} autoComplete="current-password" onChange={(event) => { setRestorePassword(event.target.value) }} /></Field>
            <Field label={t('confirmation')}><Input value={confirmation} onChange={(event) => { setConfirmation(event.target.value) }} placeholder={t('restorePlaceholder')} /></Field>
            <div className={styles.actions}>
              <Button variant="outline" size="sm" disabled={busy || !restorePath || restorePassword.length < 10} onClick={() => void run('small-world:restore-inspect', { filename: restorePath, password: restorePassword })}>{t('inspectRestore')}</Button>
              <Button variant="outline" size="sm" disabled={busy || !restorePath || restorePassword.length < 10 || !confirmation} onClick={() => void run('small-world:restore', { filename: restorePath, password: restorePassword, confirmation })}>{t('restore')}</Button>
            </div>
          </div>
        </section>
        <section className={styles.card}>
          <h2>{t('source')}</h2>
          <div className={styles.form}>
            <Field label={t('exportPath')}><Input value={exportPath} onChange={(event) => { setExportPath(event.target.value) }} /></Field>
            <div className={styles.actions}>
              {action(t('sourceState'), 'small-world:source-state')}
              <Button variant="outline" size="sm" disabled={busy || !exportPath} onClick={() => void run('small-world:source-export', { destination: exportPath })}>{t('exportSource')}</Button>
            </div>
          </div>
        </section>
      </main>}
    <Result value={result} title={t('resultTitle')} empty={t('empty')} />
  </div>
}

function SmallWorld(props: PropsLocale<typeof NS>) {
  const { t } = props
  const [tab, setTab] = useState<MainTab>('social')
  const [status, setStatus] = useState<Status>()
  const [home, setHome] = useState<Home>()
  const [appearance, setAppearance] = useState<ThemeState>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const dark = useDarkMode()

  const loadStatus = async () => {
    const data = await request()
    setStatus(data.status)
  }

  const loadHome = async () => {
    const data = await request('small-world:home')
    setHome(normalizeHome(data.result))
  }

  const loadThemes = async () => {
    const data = await request('small-world:themes')
    setAppearance(data.result as ThemeState)
  }

  const refresh = useCallback(async () => {
    setBusy(true)
    setError('')
    try {
      await Promise.all([loadStatus(), loadHome(), loadThemes()])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally { setBusy(false) }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const run = async (action: string) => {
    setBusy(true)
    setError('')
    try {
      await request(action)
      await Promise.all([loadStatus(), loadHome()])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally { setBusy(false) }
  }

  const openVisitor = () => {
    if (!status?.open || !status.baseUrl) return
    try {
      const url = new URL(status.baseUrl)
      if (url.protocol !== 'http:') throw new Error('invalid visitor URL')
      window.open(url.href, '_blank', 'noopener,noreferrer')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const tabItems: readonly [SegmentedTab<MainTab>, ...SegmentedTab<MainTab>[]] = [
    { value: 'social', id: 'small-world-tab-social', panelId: 'small-world-tab-social-panel', label: <span className={styles.tabLabel}><SocialGlyph /><span className={styles.tabText}>{t('socialTitle')}</span></span> },
    { value: 'world', id: 'small-world-tab-world', panelId: 'small-world-tab-world-panel', label: <span className={styles.tabLabel}><WorldGlyph /><span className={styles.tabText}>{t('world')}</span></span> },
    { value: 'mailbox', id: 'small-world-tab-mailbox', panelId: 'small-world-tab-mailbox-panel', label: <span className={styles.tabLabel}><MailGlyph /><span className={styles.tabText}>{t('mailbox')}</span></span> },
    { value: 'drive', id: 'small-world-tab-drive', panelId: 'small-world-tab-drive-panel', label: <span className={styles.tabLabel}><DriveGlyph /><span className={styles.tabText}>{t('assets')}</span></span> },
    { value: 'live', id: 'small-world-tab-live', panelId: 'small-world-tab-live-panel', label: <span className={styles.tabLabel}><LiveGlyph /><span className={styles.tabText}>{t('live')}</span></span> },
  ]

  return <div className={styles.page} style={themeStyle(appearance?.theme, dark)} aria-busy={busy}>
    <header className={styles.header}>
      <div className={styles.heading}>
        <span className={styles.mark}><Icon size={24} /></span>
        <div><h1>{t('title')}</h1><p>{t('subtitle')}</p></div>
      </div>
      <div className={styles.actions}>
        {status && <Tag tone={status.open ? 'success' : 'neutral'}>{status.open ? t('opened') : t('closed')}</Tag>}
        <Button size="sm" disabled={busy} onClick={() => void refresh()}>{t('refresh')}</Button>
        {status?.open
          ? h(Button, { variant: 'outline', size: 'sm', disabled: busy, onClick: () => void run('small-world:close') }, t('close'))
          : h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void run('small-world:open') }, t('open'))}
        <Button variant="outline" size="sm" disabled={busy || !status?.open || !status.baseUrl} onClick={openVisitor}>{t('browseWorld')}</Button>
      </div>
    </header>
    {busy && <div className={styles.progress} role="status"><IconLoadingOutlineMedium size={14} />{t('loading')}</div>}
    {error && <div className={styles.error} role="alert">{`${t('failed')}：${error}`}</div>}
    {!status && !busy && !error && <div className={styles.loading} role="status"><IconLoadingOutlineMedium size={18} />{t('loading')}</div>}
    <div className={styles.warning} role="note">{t('warningShort')}</div>
    <div className={styles.tabs}>
      <SegmentedTabs items={tabItems} value={tab} onChange={setTab} label={t('title')} />
    </div>
    {tab === 'social'
      ? <section role="tabpanel" id="small-world-tab-social-panel" aria-labelledby="small-world-tab-social" aria-busy={busy}><SocialPanel request={request} t={t} /></section>
      : tab === 'world'
        ? <div role="tabpanel" id="small-world-tab-world-panel" aria-labelledby="small-world-tab-world" aria-busy={busy}>
          {home
            ? h(WorldView, { home, status, t, onOpenVisitor: openVisitor })
            : <div className={styles.loading}><IconLoadingOutlineMedium size={18} />{t('loadingHome')}</div>}
        </div>
        : tab === 'mailbox'
          ? <section role="tabpanel" id="small-world-tab-mailbox-panel" aria-labelledby="small-world-tab-mailbox" aria-busy={busy}><MailboxPanel t={t} /></section>
          : tab === 'drive'
            ? <section role="tabpanel" id="small-world-tab-drive-panel" aria-labelledby="small-world-tab-drive" aria-busy={busy}><DrivePanel t={t as unknown as (key: string) => string} status={status} /></section>
            : <section role="tabpanel" id="small-world-tab-live-panel" aria-labelledby="small-world-tab-live" aria-busy={busy}><LivePanel t={t} onChanged={async () => { await Promise.all([loadStatus(), loadHome()]) }} /></section>}
  </div>
}

export const inject = ['slots', 'locale']

export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'small-world: dictionaries')
  const t = ctx.locale.bind(NS)
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'small-world', locale: NS }, SmallWorld))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'small-world', order: 43, locale: NS, label: () => t('title') }, Icon))
  ctx.slots.inject('settings.section', () => ctx.slots.register({ name: 'settings.section', id: 'small-world', order: 37, locale: NS, label: () => t('title') }, SmallWorldSettings))
  ctx.slots.inject('settings.section.icon', () => ctx.slots.register({ name: 'settings.section.icon', id: 'small-world' }, Icon))
}
