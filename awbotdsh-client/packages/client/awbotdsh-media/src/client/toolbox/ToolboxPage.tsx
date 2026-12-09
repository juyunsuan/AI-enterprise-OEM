import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react'
import type { DramaKey } from '../locales.js'
import styles from './toolbox.module.css'

/** Hidden workspace the host creates on first use; keep in sync with src/toolbox/spec.ts. */
const TOOLS_WORKSPACE_ID = '__tools__'

interface LocalizedText {
  zh: string
  en: string
}

interface ToolField {
  key: string
  type: 'text' | 'textarea' | 'number' | 'select' | 'switch' | 'model' | 'upload' | 'box'
  label: LocalizedText
  hint?: LocalizedText
  placeholder?: LocalizedText
  options?: Array<{ value: string; label: LocalizedText }>
  accept?: 'image' | 'video' | 'audio' | 'video-or-image'
  required?: boolean
  multiple?: boolean
  maxFiles?: number
  modelKind?: 'text' | 'image' | 'video' | 'audio' | 'music' | 'vision' | 'asr'
  min?: number
  max?: number
  step?: number
  defaultValue?: unknown
  when?: { key: string; equals?: unknown; in?: readonly unknown[] }
  section?: LocalizedText
}

interface CatalogTool {
  kind: string
  titleKey: string
  descKey: string
  group?: string
  category?: 'image'
  available: boolean
  fields: ToolField[]
}

interface CatalogGroup {
  id: string
  titleKey: string
  descKey: string
  typeLabelKey: string
  defaultKind: string
}

type CatalogNav =
  | { type: 'tool'; kind: string; titleKey: string }
  | { type: 'group'; id: string; titleKey: string; members: string[] }

interface Catalog {
  tools: CatalogTool[]
  groups: Record<string, CatalogGroup>
  nav: CatalogNav[]
}

interface ModelOption {
  id: string
  name: string
}

interface ModelCatalog {
  text: ModelOption[]
  image: ModelOption[]
  video: ModelOption[]
  audio: ModelOption[]
  music: ModelOption[]
  asr: ModelOption[]
  vision: ModelOption[]
  defaultText: { provider: string; model: string } | null
  defaults?: Partial<Record<'text' | 'image' | 'video' | 'audio' | 'music' | 'asr' | 'vision', string>>
  error?: string
}

interface ToolTask {
  id: string
  projectId: string
  kind: string
  taskType: string
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
  createdAt: string
  updatedAt: string
  input: Record<string, unknown>
  progress: { done: number; total: number; label: string }
  result?: unknown
  error?: string
  log: string[]
}

interface ProjectRow {
  id: string
  title: string
}

interface UploadedFile {
  relative: string
  url: string
  name: string
  bytes: number
}

/** Props the native toolbox page receives from the plugin workbench. */
export interface ToolboxPageProps {
  t: (key: DramaKey) => string
  locale: string
  initialProjectId: string
  category?: 'video' | 'image'
  onBack: () => void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** JSON 字段可能是任意值；只把字符串与数字当作文本，其余一律视为空，避免 `[object Object]`。 */
function asText(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

async function readJson<T>(response: Response): Promise<T> {
  const text = await response.text()
  if (!response.ok) {
    let detail = text.trim().slice(0, 400)
    try {
      const parsed: unknown = JSON.parse(text)
      if (isRecord(parsed) && typeof parsed.error === 'string') detail = parsed.error
    } catch {
      // 保留原始文本
    }
    throw new Error(detail || `HTTP ${response.status}`)
  }
  if (!text.trim()) return {} as T
  return JSON.parse(text) as T
}

async function getJson<T>(path: string): Promise<T> {
  return readJson<T>(await fetch(path, { credentials: 'same-origin' }))
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  return readJson<T>(await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }))
}

function localized(value: LocalizedText | undefined, locale: string): string {
  if (value === undefined) return ''
  return locale.toLowerCase().startsWith('zh') ? value.zh : value.en
}

function acceptAttr(accept: ToolField['accept']): string {
  if (accept === 'image') return 'image/*'
  if (accept === 'video') return 'video/*'
  if (accept === 'audio') return 'audio/*'
  if (accept === 'video-or-image') return 'video/*,image/*'
  return ''
}

function mediaUrl(projectId: string, item: unknown): string {
  if (!isRecord(item)) return ''
  if (typeof item.url === 'string' && item.url) return item.url
  if (typeof item.relative === 'string' && item.relative) {
    return `/drama-media/${encodeURIComponent(projectId)}/${item.relative.split('\\').join('/')}`
  }
  return ''
}

function collectMedia(value: unknown, output: string[], seen: Set<unknown>): void {
  if (output.length >= 24 || value === null || value === undefined) return
  if (typeof value === 'string') {
    if (/\.(mp4|mov|webm|mp3|wav|m4a|png|jpe?g|webp|gif|txt|html|json)(\?|$)/i.test(value) && !output.includes(value)) output.push(value)
    return
  }
  if (typeof value !== 'object') return
  if (seen.has(value)) return
  seen.add(value)
  if (Array.isArray(value)) {
    for (const item of value) collectMedia(item, output, seen)
    return
  }
  for (const item of Object.values(value as Record<string, unknown>)) collectMedia(item, output, seen)
}

function TaskStatusLabel({ status, t }: { status: ToolTask['status']; t: (key: DramaKey) => string }): ReactElement {
  const key: DramaKey = status === 'running' ? 'toolbox.running' : status === 'queued' ? 'toolbox.queued' : status === 'done' ? 'toolbox.done' : status === 'cancelled' ? 'toolbox.cancelled' : 'toolbox.failed'
  return <span className={`${styles.status} ${styles[`status_${status}`] ?? ''}`}>{t(key)}</span>
}

function ResultView({ task, t, projectId }: { task: ToolTask; t: (key: DramaKey) => string; projectId: string }): ReactElement | null {
  if (task.result === undefined) return null
  const result = task.result
  const media: string[] = []
  collectMedia(result, media, new Set<unknown>())
  const sections = isRecord(result) && Array.isArray(result.sections) ? result.sections : []
  const titles = isRecord(result) && Array.isArray(result.titles) ? result.titles : []
  const script = isRecord(result) && typeof result.script === 'string' ? result.script : ''
  return (
    <div className={styles.result}>
      <div className={styles.resultTitle}>{t('toolbox.result')}</div>
      {titles.length > 0 && (
        <div className={styles.tags}>
          {titles.map((item, index) => {
            if (!isRecord(item) || typeof item.title !== 'string') return null
            return <span key={`${item.title}-${index}`} className={styles.tag}>{item.title}</span>
          })}
        </div>
      )}
      {sections.map((item, index) => {
        if (!isRecord(item) || typeof item.title !== 'string' || typeof item.body !== 'string') return null
        return (
          <details key={`${item.title}-${index}`} className={styles.section} open={index === 2}>
            <summary>{item.title}</summary>
            <pre>{item.body}</pre>
          </details>
        )
      })}
      {sections.length === 0 && script && <pre className={styles.pre}>{script}</pre>}
      {media.length > 0 && (
        <div className={styles.mediaGrid}>
          {media.map((src) => {
            const url = src.startsWith('/') || /^https?:/i.test(src) ? src : mediaUrl(projectId, { relative: src })
            if (/\.(mp4|webm|mov)(\?|$)/i.test(url)) return <video key={url} className={styles.media} src={url} controls />
            if (/\.(png|jpe?g|webp|gif)(\?|$)/i.test(url)) return <img key={url} className={styles.media} src={url} alt="" />
            if (/\.(mp3|wav|m4a)(\?|$)/i.test(url)) return <audio key={url} className={styles.media} src={url} controls />
            return <a key={url} className={styles.link} href={url} target="_blank" rel="noreferrer">{url.split('/').pop() || url}</a>
          })}
        </div>
      )}
      {sections.length === 0 && media.length === 0 && <pre className={styles.pre}>{JSON.stringify(result, null, 2)}</pre>}
    </div>
  )
}

/**
 * Native project tools page. It reads the executor catalog and model catalogs from
 * the plugin host, submits tasks, uploads media and follows task progress.
 */
export function ToolboxPage({ t, locale, initialProjectId, category = 'video', onBack }: ToolboxPageProps): ReactElement {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [models, setModels] = useState<ModelCatalog | null>(null)
  const [projects, setProjects] = useState<ProjectRow[]>([])
  const [projectId, setProjectId] = useState(initialProjectId)
  const [tasks, setTasks] = useState<ToolTask[]>([])
  const [activeKind, setActiveKind] = useState(category === 'image' ? 'image-generate' : 'oral-script')
  const [lastMemberByGroup, setLastMemberByGroup] = useState<Record<string, string>>({})
  const [values, setValues] = useState<Record<string, Record<string, unknown>>>({})
  const [uploading, setUploading] = useState<Record<string, boolean>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)

  const load = useCallback(async () => {
    setError('')
    try {
      const [catalogData, modelsData, state] = await Promise.all([
        getJson<Catalog>('/api/drama/tools/catalog'),
        getJson<ModelCatalog>('/api/drama/tools/models'),
        getJson<Record<string, unknown>>('/api/drama'),
      ])
      setCatalog(catalogData)
      setModels(modelsData)
      const rows = Array.isArray(state.projects) ? state.projects : []
      const list = rows.flatMap((row) => {
        if (!isRecord(row) || typeof row.id !== 'string') return []
        return [{ id: row.id, title: typeof row.title === 'string' ? row.title : row.id }]
      })
      setProjects(list)
      setProjectId(current => current || initialProjectId || list[0]?.id || TOOLS_WORKSPACE_ID)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    }
  }, [initialProjectId])

  useEffect(() => { void load() }, [load, refreshKey])

  useEffect(() => {
    setActiveKind(category === 'image' ? 'image-generate' : 'oral-script')
  }, [category])

  useEffect(() => {
    if (!projectId) {
      setTasks([])
      return
    }
    let alive = true
    const tick = async (): Promise<void> => {
      try {
        const data = await getJson<{ tasks: ToolTask[] }>(`/api/drama/tools/tasks?projectId=${encodeURIComponent(projectId)}`)
        if (alive) setTasks(Array.isArray(data.tasks) ? data.tasks : [])
      } catch {
        // 轮询失败不打断表单编辑
      }
    }
    void tick()
    const timer = setInterval(tick, 2000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [projectId])

  const tools = useMemo(() => (catalog?.tools ?? []).filter(tool =>
    category === 'image' ? tool.category === 'image' : tool.category !== 'image'), [catalog, category])
  const nav = (catalog?.nav ?? []).filter(entry => entry.type === 'tool'
    ? tools.some(tool => tool.kind === entry.kind)
    : entry.members.some(kind => tools.some(tool => tool.kind === kind)))
  const active = useMemo(() => tools.find(tool => tool.kind === activeKind) ?? tools[0], [tools, activeKind])
  const activeGroup = active?.group ? catalog?.groups[active.group] : undefined
  const groupMembers = active?.group
    ? tools.filter(tool => tool.group === active.group)
    : []
  const effective = useCallback((field: ToolField): unknown => {
    const current = values[activeKind] ?? {}
    if (Object.hasOwn(current, field.key)) return current[field.key]
    if (field.type === 'model') return modelDefault(field)
    return field.defaultValue
  }, [values, activeKind, models])

  const stageField = active?.fields.find(field => field.key === 'stage' && field.type === 'select')
  const stageOptions = stageField?.options ?? []
  const stageValue = stageField === undefined ? '' : asText(effective(stageField))
  const stageIndex = stageOptions.findIndex(option => option.value === stageValue)
  const stageTask = [...tasks]
    .filter(task => task.kind === activeKind && task.status === 'done' && isRecord(task.input) && asText(task.input.stage) === stageValue)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0]

  // Carry the previous stage's editable output forward without overwriting user edits.
  useEffect(() => {
    if (!stageTask || !isRecord(stageTask.result)) return
    const result = stageTask.result
    const patch: Record<string, unknown> = {}
    if (typeof result.plan_json === 'string' && result.plan_json) patch.plan_json = result.plan_json
    if (typeof result.text === 'string' && result.text) patch.script = result.text
    if (Object.keys(patch).length === 0) return
    setValues((current) => {
      const existing = current[activeKind] ?? {}
      const changed = Object.keys(patch).some(key => existing[key] === undefined || existing[key] === '')
      return changed ? { ...current, [activeKind]: { ...patch, ...existing } } : current
    })
  }, [stageTask?.id, activeKind])

  const setField = (key: string, value: unknown): void => {
    setValues(current => ({
      ...current,
      [activeKind]: { ...(current[activeKind] ?? {}), [key]: value },
    }))
  }

  const visibleFields = useMemo(() => {
    if (active === undefined) return []
    return active.fields.filter((field) => {
      if (field.when === undefined) return true
      const value = effective(field)
      if (Object.hasOwn(field.when, 'equals')) return value === field.when.equals
      return Array.isArray(field.when.in) && field.when.in.includes(value)
    })
  }, [active, effective])

  const pickNav = (entry: CatalogNav): void => {
    const kind = entry.type === 'tool' ? entry.kind : (lastMemberByGroup[entry.id] ?? catalog?.groups[entry.id]?.defaultKind ?? entry.members[0])
    if (kind !== undefined) setActiveKind(kind)
  }

  const pickMember = (kind: string): void => {
    if (active?.group) setLastMemberByGroup(current => ({ ...current, [active.group as string]: kind }))
    setActiveKind(kind)
  }

  const upload = async (field: ToolField, files: FileList | null): Promise<void> => {
    if (files === null || files.length === 0 || !projectId) return
    setUploading(current => ({ ...current, [field.key]: true }))
    setError('')
    try {
      const uploaded: UploadedFile[] = []
      for (const file of Array.from(files).slice(0, field.maxFiles ?? (field.multiple ? 60 : 1))) {
        const response = await fetch(`/api/drama/tools/upload?projectId=${encodeURIComponent(projectId)}`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'content-type': 'application/octet-stream',
            'x-file-name': encodeURIComponent(file.name),
          },
          body: file,
        })
        uploaded.push(await readJson<UploadedFile>(response))
      }
      const previous = field.multiple && Array.isArray(effective(field)) ? effective(field) as UploadedFile[] : []
      setField(field.key, [...previous, ...uploaded])
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setUploading(current => ({ ...current, [field.key]: false }))
    }
  }

  const removeUpload = (field: ToolField, index: number): void => {
    const current = Array.isArray(effective(field)) ? effective(field) as UploadedFile[] : []
    setField(field.key, current.filter((_, position) => position !== index))
  }

  const reset = (): void => {
    setValues(current => ({ ...current, [activeKind]: {} }))
  }

  const submit = async (): Promise<void> => {
    if (active === undefined) return
    if (!projectId) {
      setError(t('toolbox.noProject'))
      return
    }
    for (const field of visibleFields) {
      if (field.type !== 'model' || field.required === false) continue
      const value = effective(field)
      if (typeof value !== 'string' || value === '') {
        setError(`${localized(field.label, locale)}：${t('toolbox.modelRequired')}`)
        return
      }
    }
    setBusy(true)
    setError('')
    try {
      const input: Record<string, unknown> = {}
      for (const field of active.fields) {
        const value = effective(field)
        if (value === undefined || value === null || value === '') continue
        if (Array.isArray(value) && value.length === 0) continue
        input[field.key] = value
      }
      await postJson<{ task: ToolTask }>('/api/drama/tools/submit', { projectId, kind: active.kind, input })
      const data = await getJson<{ tasks: ToolTask[] }>(`/api/drama/tools/tasks?projectId=${encodeURIComponent(projectId)}`)
      setTasks(Array.isArray(data.tasks) ? data.tasks : [])
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  const cancel = async (id: string): Promise<void> => {
    try {
      await postJson<{ task: ToolTask }>('/api/drama/tools/cancel', { id })
      const data = await getJson<{ tasks: ToolTask[] }>(`/api/drama/tools/tasks?projectId=${encodeURIComponent(projectId)}`)
      setTasks(Array.isArray(data.tasks) ? data.tasks : [])
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    }
  }

  function optionsFor (kind: ToolField['modelKind']): ModelOption[] {
    if (models === null || kind === undefined) return []
    if (kind === 'text') return models.text
    return models[kind]
  }

  /** The configured default is shown as the opening selection, not applied silently. */
  function modelDefault (field: ToolField): string {
    if (field.modelKind === undefined || models === null) return ''
    const configured = models.defaults?.[field.modelKind]
    const options = optionsFor(field.modelKind)
    if (configured && (options.some(option => option.id === configured) || options.length === 0)) return configured
    return options[0]?.id ?? ''
  }

  const visibleTasks = tasks.filter(task => task.kind === activeKind)

  return (
    <div className={styles.root}>
      <header className={styles.header}>
        <button type="button" className={styles.ghost} onClick={onBack}>← {t('toolbox.back')}</button>
        <strong className={styles.title}>{t(category === 'image' ? 'toolbox.imageTitle' : 'toolbox.videoTitle')}</strong>
        <label className={styles.project}>
          <span>{t('toolbox.project')}</span>
          <select value={projectId} onChange={(event) =>{  setProjectId(event.target.value) }}>
            <option value="">{t('toolbox.selectProject')}</option>
            {projectId === TOOLS_WORKSPACE_ID || projects.length === 0
              ? <option value={TOOLS_WORKSPACE_ID}>{t('toolbox.toolsWorkspace')}</option>
              : null}
            {projects.map(project => <option key={project.id} value={project.id}>{project.title} · {project.id}</option>)}
          </select>
        </label>
        <button type="button" className={styles.ghost} onClick={() =>{  setRefreshKey(value => value + 1) }}>{t('toolbox.refresh')}</button>
      </header>

      {error && <div className={styles.error}>{error}</div>}
      {models?.error && <div className={styles.warn}>{models.error}</div>}

      <div className={styles.body}>
        <nav className={styles.nav}>
          {nav.map((entry) => {
            const kind = entry.type === 'tool' ? entry.kind : lastMemberByGroup[entry.id] ?? catalog?.groups[entry.id]?.defaultKind
            const isActive = entry.type === 'tool' ? activeKind === entry.kind : active?.group === entry.id
            return (
              <button
                key={entry.type === 'tool' ? entry.kind : entry.id}
                type="button"
                className={`${styles.navItem} ${isActive ? styles.navActive : ''}`}
                onClick={() =>{  pickNav(entry) }}
                title={t(entry.titleKey as DramaKey)}
              >
                {t(entry.titleKey as DramaKey)}
                {entry.type === 'group' && <span className={styles.navSub}>{kind ? t(tools.find(tool => tool.kind === kind)?.titleKey as DramaKey) : ''}</span>}
              </button>
            )
          })}
        </nav>

        <main className={styles.main}>
          {!projectId && <div className={styles.empty}>{t('toolbox.noProject')}</div>}
          {active && (
            <section className={styles.card}>
              <div className={styles.cardHead}>
                <div>
                  <h2>{t(active.titleKey as DramaKey)}</h2>
                  <p>{t(active.descKey as DramaKey)}</p>
                </div>
                {!active.available && <span className={styles.badge}>{t('toolbox.unavailable')}</span>}
              </div>

              {stageOptions.length > 0 && (
                <div className={styles.steps}>
                  {stageOptions.map((option, index) => (
                    <span
                      key={option.value}
                      className={`${styles.step} ${option.value === stageValue ? styles.stepActive : ''} ${index < stageIndex ? styles.stepDone : ''}`}
                    >
                      {index + 1}. {localized(option.label, locale)}
                    </span>
                  ))}
                </div>
              )}
              {stageTask !== undefined && (
                <div className={styles.stageHint}>
                  <span>{t('toolbox.stageCarried')}</span>
                  {stageIndex >= 0 && stageIndex < stageOptions.length - 1 && (
                    <button
                      type="button"
                      className={styles.stageNext}
                      onClick={() =>{  setField('stage', stageOptions[stageIndex + 1]?.value ?? '') }}
                    >
                      {t('toolbox.nextStage')}：{localized(stageOptions[stageIndex + 1]?.label, locale)}
                    </button>
                  )}
                </div>
              )}

              {activeGroup && groupMembers.length > 1 && (
                <div className={styles.members}>
                  <span>{t(activeGroup.typeLabelKey as DramaKey)}</span>
                  {groupMembers.map(member => (
                    <button
                      key={member.kind}
                      type="button"
                      className={`${styles.member} ${member.kind === active.kind ? styles.memberActive : ''}`}
                      onClick={() =>{  pickMember(member.kind) }}
                    >
                      {t(member.titleKey as DramaKey)}
                    </button>
                  ))}
                </div>
              )}

              <div className={styles.form}>
                {visibleFields.map((field, index) => {
                  const section = field.section !== undefined && (index === 0 || visibleFields[index - 1]?.section?.zh !== field.section.zh)
                    ? <div key={`section-${field.key}`} className={styles.sectionTitle}>{localized(field.section, locale)}</div>
                    : null
                  const value = effective(field)
                  const label = (
                    <label className={styles.label} htmlFor={`toolbox-${field.key}`}>
                      {localized(field.label, locale)}
                      {field.hint && <span className={styles.hint}>{localized(field.hint, locale)}</span>}
                    </label>
                  )
                  let control: ReactElement
                  if (field.type === 'textarea') {
                    control = <textarea id={`toolbox-${field.key}`} rows={4} value={typeof value === 'string' ? value : ''} placeholder={localized(field.placeholder, locale)} onChange={(event) =>{  setField(field.key, event.target.value) }} />
                  } else if (field.type === 'select') {
                    control = (
                      <select id={`toolbox-${field.key}`} value={typeof value === 'string' ? value : ''} onChange={(event) =>{  setField(field.key, event.target.value) }}>
                        {field.options?.map(option => (
                          <option key={option.value} value={option.value}>{localized(option.label, locale)}</option>
                        ))}
                      </select>
                    )
                  } else if (field.type === 'switch') {
                    control = <input id={`toolbox-${field.key}`} type="checkbox" checked={value === true} onChange={(event) =>{  setField(field.key, event.target.checked) }} />
                  } else if (field.type === 'number') {
                    control = <input id={`toolbox-${field.key}`} type="number" min={field.min} max={field.max} step={field.step} value={typeof value === 'number' ? value : ''} onChange={(event) =>{  setField(field.key, event.target.value === '' ? undefined : Number(event.target.value)) }} />
                  } else if (field.type === 'model') {
                    const defaultValue = modelDefault(field)
                    const options = optionsFor(field.modelKind)
                    const merged = defaultValue && !options.some(option => option.id === defaultValue)
                      ? [{ id: defaultValue, name: defaultValue }, ...options]
                      : options
                    const selected = typeof value === 'string' && value !== '' ? value : defaultValue
                    control = (
                      <select id={`toolbox-${field.key}`} value={selected} onChange={(event) =>{  setField(field.key, event.target.value) }}>
                        <option value="" disabled>{t('toolbox.modelRequired')}</option>
                        {merged.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
                      </select>
                    )
                  } else if (field.type === 'upload') {
                    const files = Array.isArray(value) ? value as UploadedFile[] : []
                    control = (
                      <div className={styles.upload}>
                        <label className={styles.uploadButton}>
                          {uploading[field.key] ? t('toolbox.uploading') : t('toolbox.chooseFile')}
                          <input type="file" accept={acceptAttr(field.accept)} multiple={field.multiple} onChange={(event) => { void upload(field, event.target.files); event.target.value = '' }} />
                        </label>
                        <div className={styles.files}>
                          {files.map((file, fileIndex) => (
                            <span key={`${file.relative}-${fileIndex}`} className={styles.file}>
                              <a href={file.url} target="_blank" rel="noreferrer">{file.name || file.relative}</a>
                              <button type="button" onClick={() =>{  removeUpload(field, fileIndex) }}>{t('toolbox.remove')}</button>
                            </span>
                          ))}
                        </div>
                      </div>
                    )
                  } else if (field.type === 'box') {
                    control = <input id={`toolbox-${field.key}`} type="text" value={typeof value === 'string' ? value : ''} placeholder="x,y,width,height (0-1)" onChange={(event) =>{  setField(field.key, event.target.value) }} />
                  } else {
                    control = <input id={`toolbox-${field.key}`} type="text" value={typeof value === 'string' ? value : ''} placeholder={localized(field.placeholder, locale)} onChange={(event) =>{  setField(field.key, event.target.value) }} />
                  }
                  return (
                    <div key={field.key} className={styles.field}>
                      {section}
                      {label}
                      {control}
                    </div>
                  )
                })}
              </div>

              <div className={styles.actions}>
                <button type="button" className={styles.primary} disabled={busy || !active.available || !projectId} onClick={() => { void submit() }}>
                  {busy ? '…' : t('toolbox.submit')}
                </button>
                <button type="button" className={styles.ghost} onClick={reset}>{t('toolbox.reset')}</button>
              </div>
            </section>
          )}

          <section className={styles.card}>
            <div className={styles.cardHead}><h2>{t('toolbox.tasks')}</h2></div>
            {visibleTasks.length === 0 && <div className={styles.empty}>{t('toolbox.noTasks')}</div>}
            {visibleTasks.map((task) => {
              const total = Math.max(1, task.progress.total)
              const percent = Math.min(100, Math.round(task.progress.done * 100 / total))
              return (
                <article key={task.id} className={styles.task}>
                  <div className={styles.taskHead}>
                    <TaskStatusLabel status={task.status} t={t} />
                    <span className={styles.taskMeta}>{new Date(task.createdAt).toLocaleString()} · {task.progress.label}</span>
                    {(task.status === 'running' || task.status === 'queued') && (
                      <button type="button" className={styles.ghost} onClick={() => { void cancel(task.id) }}>{t('toolbox.cancel')}</button>
                    )}
                  </div>
                  <div className={styles.progress}><span style={{ width: `${percent}%` }} /></div>
                  {task.error && <div className={styles.taskError}>{task.error}</div>}
                  <ResultView task={task} t={t} projectId={projectId} />
                </article>
              )
            })}
          </section>
        </main>
      </div>
    </div>
  )
}
