/**
 * 市场远程目录：拉取 plugins-index.json / catalog.json，与随包 catalog 合并并缓存。
 *
 * 信任边界：目录来源由部署配置指定；条目里的 spec 只接受 http(s) 且必须命中允许前缀，
 * 防止远端目录把安装命令指向任意下载地址。缓存放在市场自己的数据目录，读取失败时回退。
 */
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export interface CatalogPlugin {
  name: string
  spec: string
  version: string
  description: string
  homepage?: string
  tags?: string[]
  builtin?: boolean
  sha256?: string
  source?: 'bundled' | 'remote'
}

export interface RemoteCatalogOptions {
  url: string
  cacheFile: string
  ttlMs: number
  allowedSpecPrefixes: readonly string[]
  userAgent: string
  timeoutMs: number
  fetchImpl?: typeof fetch
  now?: () => number
}

export interface RemoteCatalogResult {
  plugins: CatalogPlugin[]
  fetchedAt: number | null
  stale: boolean
  error: string | null
  url: string
}

interface CacheDocument {
  url: string
  fetchedAt: number
  plugins: CatalogPlugin[]
}

const MAX_CATALOG_BYTES = 1024 * 1024
const MAX_PLUGINS = 500

function cleanText(value: unknown, max: number): string {
  return (typeof value === 'string' ? value : '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function nameAllowed(name: string): boolean {
  return /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(name)
}

function versionAllowed(version: string): boolean {
  return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version) || /^\d+\.\d+\.\d+\.\d+$/.test(version)
}

function specAllowed(spec: string, prefixes: readonly string[]): boolean {
  if (!/^https?:\/\//i.test(spec)) return false
  return prefixes.some(prefix => spec.startsWith(prefix))
}

function versionParts(version: string): number[] {
  return version.split('.').map(part => Number.parseInt(part, 10) || 0)
}

function isNewer(candidate: string, current: string): boolean {
  const left = versionParts(candidate)
  const right = versionParts(current)
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] || 0) - (right[index] || 0)
    if (difference !== 0) return difference > 0
  }
  return false
}

/** Normalize either the release index or a full market catalog into market entries. */
export function normalizeRemoteCatalog(raw: unknown, allowedSpecPrefixes: readonly string[]): CatalogPlugin[] {
  const body = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const rows = Array.isArray(body.plugins) ? body.plugins : []
  const entries: CatalogPlugin[] = []
  for (const row of rows.slice(0, MAX_PLUGINS)) {
    if (!row || typeof row !== 'object') continue
    const item = row as Record<string, unknown>
    const name = cleanText(item.name, 200)
    const version = cleanText(item.version, 80)
    const spec = cleanText(item.spec ?? item.tarball, 2000)
    if (!nameAllowed(name) || !versionAllowed(version) || !specAllowed(spec, allowedSpecPrefixes)) continue
    const tags = Array.isArray(item.tags)
      ? item.tags.map(tag => cleanText(tag, 40)).filter(Boolean).slice(0, 10)
      : []
    entries.push({
      name,
      spec,
      version,
      description: cleanText(item.description, 500),
      ...(typeof item.homepage === 'string' && /^https?:\/\//i.test(item.homepage) ? { homepage: cleanText(item.homepage, 500) } : {}),
      ...(tags.length ? { tags } : {}),
      ...(typeof item.builtin === 'boolean' ? { builtin: item.builtin } : {}),
      ...(typeof item.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(item.sha256) ? { sha256: item.sha256.toLowerCase() } : {}),
      source: 'remote',
    })
  }
  return entries
}

/** Merge remote entries over the bundled catalog; bundled metadata wins, newer specs replace older ones. */
export function mergeCatalogs(bundled: readonly CatalogPlugin[], remote: readonly CatalogPlugin[]): CatalogPlugin[] {
  const merged: CatalogPlugin[] = bundled.map(item => ({ ...item, source: 'bundled' }))
  const byName = new Map<string, CatalogPlugin>(merged.map(item => [item.name, item]))
  for (const candidate of remote) {
    const current = byName.get(candidate.name)
    if (!current) {
      const added: CatalogPlugin = { ...candidate, source: 'remote' }
      merged.push(added)
      byName.set(candidate.name, added)
      continue
    }
    if (!isNewer(candidate.version, current.version)) continue
    Object.assign(current, {
      spec: candidate.spec,
      version: candidate.version,
      source: 'remote',
      ...(candidate.sha256 ? { sha256: candidate.sha256 } : {}),
      ...(candidate.homepage && !current.homepage ? { homepage: candidate.homepage } : {}),
    })
  }
  return merged
}

function cacheOf(value: unknown): CacheDocument | null {
  if (!value || typeof value !== 'object') return null
  const doc = value as Record<string, unknown>
  if (typeof doc.url !== 'string' || typeof doc.fetchedAt !== 'number' || !Array.isArray(doc.plugins)) return null
  return { url: doc.url, fetchedAt: doc.fetchedAt, plugins: doc.plugins as CatalogPlugin[] }
}

async function readCache(cacheFile: string): Promise<CacheDocument | null> {
  try {
    return cacheOf(JSON.parse(await readFile(cacheFile, 'utf8')))
  } catch {
    return null
  }
}

async function writeCache(cacheFile: string, document: CacheDocument): Promise<void> {
  await mkdir(dirname(cacheFile), { recursive: true })
  await writeFile(cacheFile, JSON.stringify(document, null, 2) + '\n', { mode: 0o600 })
  await chmod(cacheFile, 0o600).catch(() => undefined)
}

const inflight = new Map<string, Promise<RemoteCatalogResult>>()

/**
 * Read the remote catalog through its cache. A fresh cache is returned without a request; a
 * failed refresh falls back to any cached copy, and an absent cache yields an empty list.
 * @param options Source URL, cache path, TTL, trusted spec prefixes and request settings.
 * @param refresh Ignore the TTL and ask the source again.
 * @returns Remote entries with cache freshness and failure detail.
 */
export function readRemoteCatalog(options: RemoteCatalogOptions, refresh = false): Promise<RemoteCatalogResult> {
  const key = options.cacheFile
  const running = inflight.get(key)
  if (running) return running
  const task = loadRemoteCatalog(options, refresh).finally(() => inflight.delete(key))
  inflight.set(key, task)
  return task
}

async function loadRemoteCatalog(options: RemoteCatalogOptions, refresh: boolean): Promise<RemoteCatalogResult> {
  const now = options.now ?? (() => Date.now())
  const cache = await readCache(options.cacheFile)
  const cached = cache && cache.url === options.url
    ? { ...cache, plugins: normalizeRemoteCatalog({ plugins: cache.plugins }, options.allowedSpecPrefixes) }
    : null
  if (!refresh && cached && now() - cached.fetchedAt < options.ttlMs) {
    return { plugins: cached.plugins, fetchedAt: cached.fetchedAt, stale: false, error: null, url: options.url }
  }
  try {
    const response = await (options.fetchImpl ?? fetch)(options.url, {
      headers: { accept: 'application/json', 'user-agent': options.userAgent },
      signal: AbortSignal.timeout(options.timeoutMs),
      redirect: 'follow',
    })
    if (!response.ok) throw new Error(`目录请求失败 HTTP ${response.status}`)
    const length = Number(response.headers.get('content-length') || 0)
    if (length > MAX_CATALOG_BYTES) throw new Error('目录响应过大')
    const text = await response.text()
    if (Buffer.byteLength(text) > MAX_CATALOG_BYTES) throw new Error('目录响应过大')
    const plugins = normalizeRemoteCatalog(JSON.parse(text), options.allowedSpecPrefixes)
    const fetchedAt = now()
    await writeCache(options.cacheFile, { url: options.url, fetchedAt, plugins })
    return { plugins, fetchedAt, stale: false, error: null, url: options.url }
  } catch (error) {
    return {
      plugins: cached?.plugins ?? [],
      fetchedAt: cached?.fetchedAt ?? null,
      stale: cached !== null,
      error: error instanceof Error ? error.message : String(error),
      url: options.url,
    }
  }
}
