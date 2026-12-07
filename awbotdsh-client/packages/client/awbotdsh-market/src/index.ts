/**
 * AWBotDSH 默认插件市场 / 技能广场（Host 半）。
 *
 * 数据源：
 *   - 技能：SkillHub 公开 API（默认 https://api.skillhub.cn），安装到 $DSH_HOME/skills。
 *   - 插件：随包 catalog.json + SkillHub 插件目录；安装走 dsh CLI（仅允许目录内固定 spec）。
 *
 * 安全：技能只写 skills 目录、拒绝路径穿越与高危内容；插件 spec 必须与目录项完全一致，
 * 不接受客户端拼接任意包名。
 */
import { execFile } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { inflateRawSync } from 'node:zlib'
import { defineTool } from '@deepseek-ai/dsh-tools'
import Schema from '@deepseek-ai/schemastery'
import { mergeCatalogs, readRemoteCatalog } from './remote-catalog.js'

const tool: any = defineTool

export const name = 'awbotdsh-market'
export const inject = ['tools']

export const Config = Schema.object({
  apiBase: Schema.string().default('https://api.skillhub.cn').description('SkillHub API'),
  webBase: Schema.string().default('https://skillhub.cn').description('SkillHub 站点'),
  skillsDir: Schema.string().description('技能安装目录，默认 $DSH_HOME/skills'),
  profile: Schema.string().default('desktop').description('插件安装目标 profile'),
  timeoutMs: Schema.number().default(20000).description('上游请求超时（毫秒）'),
  userAgent: Schema.string().default('AWBotDSH-Market/0.1').description('请求 UA'),
  catalogUrl: Schema.string().default('https://github.com/liujh0729-jpg/AI-enterprise-OEM/releases/latest/download/plugins-index.json').description('远程插件目录（plugins-index.json 或 catalog.json）'),
  catalogCacheMinutes: Schema.number().default(30).description('远程目录缓存分钟数'),
  catalogAllowedSpecs: Schema.string().default('https://github.com/liujh0729-jpg/AI-enterprise-OEM/releases/download/').description('允许的远程插件 spec 前缀，逗号分隔'),
})

type Cfg = {
  apiBase: string
  webBase: string
  skillsDir: string | undefined
  profile: string
  timeoutMs: number
  userAgent: string
  catalogUrl: string
  catalogCacheMinutes: number
  catalogAllowedSpecs: string
}

type MarketPlugin = {
  name: string
  spec: string
  version: string
  description: string
  homepage?: string
  tags?: string[]
  builtin?: boolean
}

const BUNDLED_CATALOG = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../catalog.json', import.meta.url), 'utf8')) as {
      plugins: MarketPlugin[]
    }
  } catch {
    return { plugins: [] as MarketPlugin[] }
  }
})()

interface CatalogStatus {
  url: string
  fetchedAt: number | null
  stale: boolean
  error: string | null
  remote: number
  total: number
}

async function marketCatalog(cfg: Cfg, refresh = false): Promise<{ plugins: Array<MarketPlugin & { source?: 'bundled' | 'remote' }>; status: CatalogStatus }> {
  const prefixes = String(cfg.catalogAllowedSpecs || '')
    .split(/[,\n]/u)
    .map(value => value.trim())
    .filter(Boolean)
  const remote = await readRemoteCatalog({
    url: cfg.catalogUrl,
    cacheFile: join(dshHome(), 'awbotdsh-market', 'catalog-cache.json'),
    ttlMs: Math.max(1, Number(cfg.catalogCacheMinutes) || 30) * 60_000,
    allowedSpecPrefixes: prefixes,
    userAgent: cfg.userAgent,
    timeoutMs: Math.max(5_000, Math.min(cfg.timeoutMs, 60_000)),
  }, refresh)
  const merged = mergeCatalogs(BUNDLED_CATALOG.plugins, remote.plugins) as Array<MarketPlugin & { source?: 'bundled' | 'remote' }>
  return {
    plugins: merged,
    status: {
      url: remote.url,
      fetchedAt: remote.fetchedAt,
      stale: remote.stale,
      error: remote.error,
      remote: remote.plugins.length,
      total: merged.length,
    },
  }
}

const ENV = process.env as Record<string, string | undefined>

const SECURITY_RULES: Array<[string, RegExp]> = [
  ['递归删除', /\brm\s+(?:-[a-z]*r[a-z]*f|--recursive\s+--force)\b/i],
  ['下载即执行', /\b(?:curl|wget)\b[^\n]{0,160}\|\s*(?:ba|z|da)?sh\b/i],
  ['反弹 shell', /\b(?:nc|ncat|netcat|socat)\b[^\n]{0,80}\s(?:-e|exec[:=])|\/dev\/tcp\//i],
  ['云元数据地址', /\b169\.254\.\d{1,3}\.\d{1,3}\b/],
  ['硬编码密钥', /\bAKIA[0-9A-Z]{16}\b|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['磁盘破坏', /\b(?:mkfs|wipefs|fdisk)\b|\bdd\s+if=/i],
]

function dshHome(): string {
  return ENV.DSH_HOME || join(homedir(), '.dsh')
}

function skillRoot(cfg: Cfg): string {
  return cfg.skillsDir || join(dshHome(), 'skills')
}

function profileDir(cfg: Cfg): string {
  return join(dshHome(), 'profiles', cfg.profile)
}

function httpBase(cfg: Cfg): string {
  return String(cfg.apiBase || '').replace(/\/+$/, '')
}

async function fetchJson(cfg: Cfg, url: string): Promise<any> {
  const res = await fetch(url, {
    headers: { accept: 'application/json', 'user-agent': cfg.userAgent },
    signal: AbortSignal.timeout(cfg.timeoutMs),
  })
  if (!res.ok) throw new Error(`上游返回 HTTP ${res.status}`)
  return res.json()
}

async function fetchBytes(cfg: Cfg, url: string): Promise<Buffer> {
  const res = await fetch(url, {
    headers: { accept: '*/*', 'user-agent': cfg.userAgent },
    signal: AbortSignal.timeout(Math.max(cfg.timeoutMs, 60000)),
  })
  if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}

function parseSlug(raw: unknown): string {
  const text = String(raw || '').trim().replace(/^@/, '')
  const slug = text.includes('/') ? text.split('/').filter(Boolean).pop() || '' : text
  if (!/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(slug)) throw new Error('无效技能 slug')
  return slug.toLowerCase()
}

function safeRel(raw: unknown): string {
  const path = String(raw || '').replace(/\\/g, '/')
  if (!path || path.startsWith('/') || /^[A-Za-z]:/.test(path)) throw new Error('技能包路径不安全')
  const parts = path.split('/')
  if (parts.some((part) => !part || part === '.' || part === '..')) throw new Error('技能包路径不安全')
  return path
}

/** 最小 zip 读取：中央目录优先，兼容 store/deflate；拒绝 ZIP64 与越界。 */
function unzip(buf: Buffer): Record<string, Buffer> {
  const LOCAL = 0x04034b50
  const CENTRAL = 0x02014b50
  const EOCD = 0x06054b50
  const out: Record<string, Buffer> = {}
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i -= 1) {
    if (buf.readUInt32LE(i) === EOCD) {
      eocd = i
      break
    }
  }
  const inflate = (data: Buffer, method: number, name: string) => {
    if (method === 0) return Buffer.from(data)
    if (method !== 8) throw new Error(`不支持的压缩方法：${name}`)
    return inflateRawSync(data)
  }
  if (eocd >= 0) {
    const count = buf.readUInt16LE(eocd + 10)
    let offset = buf.readUInt32LE(eocd + 16)
    for (let i = 0; i < count; i += 1) {
      if (buf.readUInt32LE(offset) !== CENTRAL) throw new Error('不是有效的 zip 包')
      const method = buf.readUInt16LE(offset + 10)
      const compSize = buf.readUInt32LE(offset + 20)
      const nameLen = buf.readUInt16LE(offset + 28)
      const extraLen = buf.readUInt16LE(offset + 30)
      const commentLen = buf.readUInt16LE(offset + 32)
      const localOff = buf.readUInt32LE(offset + 42)
      const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString('utf8')
      offset += 46 + nameLen + extraLen + commentLen
      if (!name || name.endsWith('/')) continue
      if (buf.readUInt32LE(localOff) !== LOCAL) throw new Error(`zip 条目损坏：${name}`)
      const ln = buf.readUInt16LE(localOff + 26)
      const le = buf.readUInt16LE(localOff + 28)
      const start = localOff + 30 + ln + le
      out[name] = inflate(buf.subarray(start, start + compSize), method, name)
    }
    return out
  }
  let offset = 0
  while (offset + 30 <= buf.length) {
    const sig = buf.readUInt32LE(offset)
    if (sig === CENTRAL || sig === EOCD) break
    if (sig !== LOCAL) throw new Error('不是有效的 zip 包')
    const flags = buf.readUInt16LE(offset + 6)
    const method = buf.readUInt16LE(offset + 8)
    const compSize = buf.readUInt32LE(offset + 18)
    const nameLen = buf.readUInt16LE(offset + 26)
    const extraLen = buf.readUInt16LE(offset + 28)
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8')
    if (flags & 0x8) throw new Error('zip 缺少中央目录')
    const start = offset + 30 + nameLen + extraLen
    if (start + compSize > buf.length) throw new Error('zip 已截断')
    if (name && !name.endsWith('/')) out[name] = inflate(buf.subarray(start, start + compSize), method, name)
    offset = start + compSize
  }
  return out
}

function normalizeZip(files: Record<string, Buffer>): Record<string, Buffer> {
  const names = Object.keys(files)
  if (!names.length) return {}
  const first = String(names[0]).split('/')[0]
  const shared = names.every((name) => name.split('/')[0] === first)
  const prefix = shared && names.every((name) => name.includes('/')) ? `${first}/` : ''
  const out: Record<string, Buffer> = {}
  for (const [name, body] of Object.entries(files)) {
    const rel = prefix && name.startsWith(prefix) ? name.slice(prefix.length) : name
    if (!rel || rel.endsWith('/')) continue
    out[safeRel(rel)] = body
  }
  return out
}

function scanSkill(content: string): void {
  for (const [label, re] of SECURITY_RULES) {
    if (re.test(content)) throw new Error(`技能未通过安全检查：命中「${label}」`)
  }
}

function installedSlugs(cfg: Cfg): Set<string> {
  const root = skillRoot(cfg)
  if (!existsSync(root)) return new Set()
  return new Set(
    readdirSync(root, { withFileTypes: true })
      .filter((entry: any) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry: any) => entry.name)
  )
}

/**
 * DSH 只接受小写字母/数字/连字符的技能名；SkillHub 包常用中文标题做 name，
 * 会导致技能被文件系统 provider 静默忽略。安装时把 name 归一到 slug。
 */
function withSkillSlug(text: string, slug: string): string {
  const name = slug.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'skill'
  const front = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!front) {
    return `---\nname: ${name}\ndescription: ${JSON.stringify(text.slice(0, 200))}\n---\n${text}`
  }
  const body = (front[1] || '').replace(/^\s*name\s*:.*$/im, `name: ${name}`)
  const next = /^\s*name\s*:/im.test(body) ? body : `name: ${name}\n${body}`
  return text.replace(front[0], `---\n${next}\n---`)
}

function parseSkillMeta(text: string): { name: string; description: string } {
  let name = ''
  let description = ''
  const front = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (front) {
    for (const line of (front[1] || '').split(/\r?\n/)) {
      const pair = line.match(/^\s*(name|description|whenToUse|when-to-use)\s*:\s*(.*)\s*$/i)
      if (!pair) continue
      const key = String(pair[1]).toLowerCase()
      const value = (pair[2] || '').trim().replace(/^(['"])(.*)\1$/, '$2')
      if (key === 'name') name = value
      if (key === 'description') description = value
    }
  }
  if (!name) name = (text.match(/^#\s+(.+)$/m) || [])[1] || ''
  return { name: name.slice(0, 80), description: description.slice(0, 300) }
}

function listInstalledSkills(cfg: Cfg): Array<Record<string, unknown>> {
  const root = skillRoot(cfg)
  if (!existsSync(root)) return []
  const out: Array<Record<string, unknown>> = []
  for (const entry of readdirSync(root, { withFileTypes: true }) as any[]) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const file = join(root, entry.name, 'SKILL.md')
    if (!existsSync(file)) continue
    const stat = statSync(file)
    const meta = parseSkillMeta(readFileSync(file, 'utf8'))
    let title = ''
    try {
      title = String(JSON.parse(readFileSync(join(root, entry.name, '.awbotdsh.json'), 'utf8')).name || '')
    } catch {
      title = ''
    }
    out.push({
      slug: entry.name,
      name: title || meta.name || entry.name,
      description: meta.description,
      path: join(root, entry.name),
      bytes: stat.size,
      updatedAt: stat.mtime.toISOString(),
    })
  }
  return out
}

async function searchSkills(cfg: Cfg, query: string, limit = 24) {
  const params = new URLSearchParams()
  if (query) params.set('keyword', query)
  params.set('sortBy', query ? 'score' : 'downloads')
  params.set('order', 'desc')
  params.set('page', '1')
  params.set('pageSize', String(Math.max(1, Math.min(80, limit))))
  const body = await fetchJson(cfg, `${httpBase(cfg)}/api/skills?${params.toString()}`)
  if (body.code !== 0 || !body.data) throw new Error(body.message || 'SkillHub 返回错误')
  const installed = installedSlugs(cfg)
  const data = body.data || {}
  const items = (Array.isArray(data.skills) ? data.skills : [])
    .map((raw: any) => ({
      slug: String(raw.slug || raw.namespace?.publicSlug || ''),
      name: String(raw.name || raw.slug || ''),
      description: String(raw.description_zh || raw.description || '').slice(0, 300),
      category: String(raw.category || ''),
      version: String(raw.version || ''),
      downloads: Number(raw.downloads) || 0,
      installed: installed.has(String(raw.slug || '')),
      pageUrl: `${String(cfg.webBase || '').replace(/\/+$/, '')}/skills/${encodeURIComponent(String(raw.slug || ''))}`,
    }))
    .filter((item: any) => item.slug)
  return { items, total: Number(data.total) || items.length }
}

/** Import a local skill: a ZIP package or a single SKILL.md/Markdown file. */
async function importSkill(cfg: Cfg, rawSlug: unknown, data: unknown, filename?: unknown): Promise<any> {
  const slug = parseSlug(rawSlug)
  const buf = Buffer.from(String(data || ''), 'base64')
  if (!buf.length) throw new Error('没有收到技能文件内容')
  if (buf.length > 20 * 1024 * 1024) throw new Error('技能包不能超过 20MB')
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b
  let files: Record<string, Buffer> = isZip ? normalizeZip(unzip(buf)) : { 'SKILL.md': buf }
  let skillKey = files['SKILL.md'] !== undefined
    ? 'SKILL.md'
    : Object.keys(files).filter((key) => key.endsWith('/SKILL.md')).sort((a, b) => a.split('/').length - b.split('/').length)[0]
  if (!skillKey) throw new Error('技能包缺少 SKILL.md')
  const prefix = skillKey.slice(0, -'SKILL.md'.length)
  if (prefix) {
    const stripped: Record<string, Buffer> = {}
    for (const [key, body] of Object.entries(files)) {
      if (key.startsWith(prefix)) stripped[key.slice(prefix.length)] = body
    }
    files = stripped
  }
  const original = files['SKILL.md']!.toString('utf8')
  scanSkill(original)
  const meta = parseSkillMeta(original)
  files['SKILL.md'] = Buffer.from(withSkillSlug(original, slug), 'utf8')
  const root = resolve(skillRoot(cfg))
  mkdirSync(root, { recursive: true })
  const staging = join(root, `.staging-${slug}-${(process as any).pid}-${Date.now()}`)
  const target = resolve(root, slug)
  if (!target.startsWith(root + sep)) throw new Error('拒绝路径穿越')
  try {
    for (const [rel, body] of Object.entries(files)) {
      const dest = join(staging, rel)
      mkdirSync(dirname(dest), { recursive: true })
      writeFileSync(dest, body)
    }
    writeFileSync(join(staging, '.awbotdsh.json'), JSON.stringify({ slug, name: meta.name || slug }, null, 2))
    rmSync(target, { recursive: true, force: true })
    renameSync(staging, target)
  } catch (error) {
    rmSync(staging, { recursive: true, force: true })
    throw error
  }
  return { imported: true, slug, name: meta.name || slug, path: target, files: Object.keys(files).length, filename: String(filename || '') }
}

async function installSkill(cfg: Cfg, rawSlug: unknown, version?: unknown) {
  const slug = parseSlug(rawSlug)
  const ver = String(version || '').trim()
  if (ver && !/^[0-9a-z][0-9a-z._+-]{0,31}$/i.test(ver)) throw new Error('无效版本号')
  const url = `${httpBase(cfg)}/api/v1/download?slug=${encodeURIComponent(slug)}${ver ? `&version=${encodeURIComponent(ver)}` : ''}&source=dsh`
  const buf = await fetchBytes(cfg, url)
  if (buf.subarray(0, 2).toString() !== 'PK') throw new Error('下载内容不是 zip 包')
  const files = normalizeZip(unzip(buf))
  if (!files['SKILL.md']) throw new Error('技能包缺少 SKILL.md')
  const text = files['SKILL.md'].toString('utf8')
  scanSkill(text)
  files['SKILL.md'] = Buffer.from(withSkillSlug(text, slug), 'utf8')
  const root = resolve(skillRoot(cfg))
  mkdirSync(root, { recursive: true })
  const staging = join(root, `.staging-${slug}-${(process as any).pid}-${Date.now()}`)
  const target = resolve(root, slug)
  if (!target.startsWith(root + sep)) throw new Error('拒绝路径穿越')
  try {
    for (const [rel, body] of Object.entries(files)) {
      const dest = join(staging, rel)
      mkdirSync(dirname(dest), { recursive: true })
      writeFileSync(dest, body)
    }
    rmSync(target, { recursive: true, force: true })
    renameSync(staging, target)
  } catch (err) {
    rmSync(staging, { recursive: true, force: true })
    throw err
  }
  const meta = parseSkillMeta(text)
  try {
    writeFileSync(join(target, '.awbotdsh.json'), JSON.stringify({ slug, name: meta.name || slug }, null, 2))
  } catch {
    /* 标题元信息写失败不影响技能本身 */
  }
  return { slug, name: meta.name || slug, version: ver, path: target, files: Object.keys(files).length }
}

async function uninstallSkill(cfg: Cfg, rawSlug: unknown, source?: unknown, host?: any) {
  const slug = parseSlug(rawSlug)
  const kind = String(source || '').trim()
  if (kind === 'bundled') {
    const skill = await host?.get?.('skills')?.get?.(slug)
    const locator = String(skill?.path || '')
    if (!locator) { hideSkill(slug); return { removed: true, hidden: true } }
    const dir = resolve(locator, '..')
    if (dir.split(/[/]/).pop() !== slug) throw new Error('内置技能路径校验失败，已拒绝删除')
    rmSync(dir, { recursive: true, force: true })
    return { removed: true }
  }
  const root = resolve(kind === 'user-agents' ? join(process.env.DSH_AGENTS_HOME || join(homedir(), '.agents'), 'skills') : skillRoot(cfg))
  const target = resolve(root, slug)
  if (!target.startsWith(root + sep)) throw new Error('拒绝路径穿越')
  if (!existsSync(target)) return { removed: false }
  rmSync(target, { recursive: true, force: true })
  return { removed: true }
}

function hiddenSkillsFile(): string { return join(dshHome(), 'awbotdsh-kb', 'skills-hidden.json') }
function readHiddenSkills(): Set<string> {
  try {
    const raw = JSON.parse(readFileSync(hiddenSkillsFile(), 'utf8'))
    return new Set(Array.isArray(raw?.slugs) ? raw.slugs.map(String) : [])
  } catch {
    return new Set()
  }
}
function hideSkill(slug: string): void {
  const hidden = readHiddenSkills()
  hidden.add(slug)
  mkdirSync(dirname(hiddenSkillsFile()), { recursive: true })
  writeFileSync(hiddenSkillsFile(), JSON.stringify({ slugs: [...hidden] }, null, 2))
}

function listAgentSkills(): Array<Record<string, unknown>> {
  const root = join(process.env.DSH_AGENTS_HOME || join(homedir(), '.agents'), 'skills')
  if (!existsSync(root)) return []
  const out: Array<Record<string, unknown>> = []
  for (const entry of readdirSync(root, { withFileTypes: true }) as any[]) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const file = join(root, entry.name, 'SKILL.md')
    if (!existsSync(file)) continue
    const meta = parseSkillMeta(readFileSync(file, 'utf8'))
    out.push({
      slug: entry.name,
      name: entry.name,
      description: meta.description,
      source: 'user-agents',
      path: join(root, entry.name),
      updatedAt: statSync(file).mtime.toISOString(),
      managed: false,
      removable: true,
    })
  }
  return out
}

function readInstalledPlugins(cfg: Cfg): Record<string, string> {
  try {
    const raw = JSON.parse(readFileSync(join(profileDir(cfg), 'package.json'), 'utf8'))
    const deps = raw && typeof raw.dependencies === 'object' && raw.dependencies ? raw.dependencies : {}
    return Object.fromEntries(Object.entries(deps).filter(([, spec]) => typeof spec === 'string')) as Record<
      string,
      string
    >
  } catch {
    return {}
  }
}

function pluginCards(
  catalog: ReadonlyArray<MarketPlugin & { source?: 'bundled' | 'remote' }>,
  installed: Record<string, string>,
  availability: Map<string, string> = new Map(),
): Array<MarketPlugin & { installed: boolean }> {
  return catalog.map((item) => {
    const state = availability.get(item.name)
    return {
      ...item,
      installed: state === undefined ? Boolean(installed[item.name]) : state !== 'missing',
    }
  })
}

/** 以插件管理器的真实清单判断“已安装”，避免目录里未落地的占位项被当成可打开。 */
async function bundleAvailability(ctx: any): Promise<Map<string, string>> {
  try {
    const manager = ctx?.get?.('pluginManager')
    const list = await manager?.listBundles?.()
    return new Map(
      (Array.isArray(list) ? list : []).map((bundle: any) => [String(bundle.name), String(bundle.availability)]),
    )
  } catch {
    return new Map()
  }
}

async function searchRemotePlugins(cfg: Cfg, query: string): Promise<Array<Record<string, unknown>>> {
  const params = new URLSearchParams()
  if (query) params.set('q', query)
  params.set('scope', 'verified')
  params.set('sort', 'stars')
  params.set('page', '1')
  params.set('page_size', '24')
  try {
    const body = await fetchJson(cfg, `${httpBase(cfg)}/api/v1/plugins?${params.toString()}`)
    return (Array.isArray(body.items) ? body.items : [])
      .map((raw: any) => ({
        name: String(raw.name || ''),
        owner: String(raw.owner || ''),
        fullName: String(raw.fullName || `${raw.owner || ''}/${raw.name || ''}`),
        description: String(raw.description || '').slice(0, 300),
        stars: Number(raw.stars) || 0,
        repositoryUrl: String(raw.repositoryUrl || ''),
        installable: false,
        source: 'skillhub',
      }))
      .filter((item: any) => item.name && item.owner)
  } catch {
    return []
  }
}

function dshCommand(spec: string, profile: string): { bin: string; args: string[]; cwd?: string } {
  const override = String(ENV.AWBOTDSH_DSH_BIN || '').trim()
  if (override) return { bin: override, args: ['plugin', '--profile', profile, 'add', spec] }
  const runtime = join((process as any).resourcesPath || '', 'runtime', 'cli', 'bin', process.platform === 'win32' ? 'dsh.cmd' : 'dsh')
  if ((process as any).resourcesPath && existsSync(runtime)) {
    return { bin: runtime, args: ['plugin', '--profile', profile, 'add', spec] }
  }
  const root = fileURLToPath(new URL('../../../../', import.meta.url))
  const cli = join(root, 'apps', 'cli', 'src', 'bin.ts')
  if (existsSync(cli)) {
    return { bin: process.execPath, args: ['--import', 'tsx/esm', cli, 'plugin', '--profile', profile, 'add', spec], cwd: root }
  }
  throw new Error('找不到 DSH CLI：请从桌面安装包运行，或用 dsh plugin --profile ' + profile + ' add ' + spec + ' 手动安装')
}

function parseNpmSpec(spec: string): { name: string; version: string } | null {
  const match = /^(@[^/]+\/[^@/]+|[^@/]+)(?:@(.+))?$/.exec(String(spec || '').trim())
  if (!match) return null
  return { name: String(match[1]), version: String(match[2] || '').trim() }
}

function extractTar(buf: Buffer, dest: string): void {
  let offset = 0
  while (offset + 512 <= buf.length) {
    const rawName = buf.subarray(offset, offset + 100).toString('utf8').replace(/ .*$/s, '')
    if (!rawName) break
    const sizeText = buf.subarray(offset + 124, offset + 136).toString('utf8').replace(/ .*$/s, '').trim()
    const size = parseInt(sizeText || '0', 8) || 0
    const type = buf[offset + 156]
    const prefix = buf.subarray(offset + 345, offset + 500).toString('utf8').replace(/ .*$/s, '')
    let name = prefix ? prefix + '/' + rawName : rawName
    const dataStart = offset + 512
    offset = dataStart + Math.ceil(size / 512) * 512
    if (type !== 0 && type !== 48) continue
    name = name.replace(/^package\//, '')
    const target = resolve(dest, name)
    if (!target.startsWith(resolve(dest) + sep)) throw new Error('安装包路径越界')
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, buf.subarray(dataStart, dataStart + size))
  }
}

async function installNpm(spec: string, cfg: Cfg): Promise<any> {
  const parsed = parseNpmSpec(spec)
  if (!parsed) throw new Error('无法解析插件包名')
  const metaUrl = 'https://registry.npmmirror.com/' + (parsed.name.startsWith('@') ? parsed.name.replace('/', '%2F') : parsed.name)
  const metaRes = await fetch(metaUrl, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30000) })
  if (!metaRes.ok) throw new Error('读取插件信息失败 HTTP ' + metaRes.status)
  const meta: any = await metaRes.json()
  const version = parsed.version || String(meta['dist-tags']?.latest || '')
  const info = meta.versions?.[version]
  if (!info || !info.dist?.tarball) throw new Error('找不到插件版本 ' + version)
  const tarRes = await fetch(info.dist.tarball, { signal: AbortSignal.timeout(120000) })
  if (!tarRes.ok) throw new Error('下载插件失败 HTTP ' + tarRes.status)
  const tar = gunzipSync(Buffer.from(await tarRes.arrayBuffer()))
  const root = profileDir(cfg)
  const nodeModules = join(root, 'node_modules')
  const dest = join(nodeModules, parsed.name)
  const staging = join(nodeModules, '.staging-' + Date.now())
  await mkdir(staging, { recursive: true })
  try {
    extractTar(tar, staging)
    await rm(dest, { recursive: true, force: true })
    await mkdir(dirname(dest), { recursive: true })
    await rename(staging, dest)
  } catch (error) {
    await rm(staging, { recursive: true, force: true })
    throw error
  }
  const manifestPath = join(root, 'package.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  manifest.dependencies = manifest.dependencies || {}
  manifest.dependencies[parsed.name] = version
  try {
    const installed = JSON.parse(await readFile(join(dest, 'package.json'), 'utf8'))
    if (installed?.dsh?.bundle) {
      manifest.dsh = manifest.dsh || {}
      manifest.dsh.profile = manifest.dsh.profile || {}
      const bundles: string[] = Array.isArray(manifest.dsh.profile.bundles) ? manifest.dsh.profile.bundles : []
      if (!bundles.includes(parsed.name)) bundles.push(parsed.name)
      manifest.dsh.profile.bundles = bundles
    }
  } catch {
    /* 没有 bundle 声明的客户端插件只登记依赖 */
  }
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
  return { installed: true, name: parsed.name, version, restartRequired: true }
}

async function installPlugin(cfg: Cfg, rawName: unknown) {
  const name = String(rawName || '').trim()
  const catalog = (await marketCatalog(cfg)).plugins
  const item = catalog.find((entry) => entry.name === name || entry.spec === name)
  if (!item) throw new Error('插件不在默认市场清单内')
  if (!item.spec) throw new Error('该插件尚未发布，当前仅展示')
  if (readInstalledPlugins(cfg)[item.name]) return { installed: true, name: item.name, restartRequired: false }
  const run = (bin: string, args: string[], cwd?: string): Promise<void> =>
    new Promise<void>((resolveRun, rejectRun) => {
      execFile(
        bin,
        args,
        { cwd: cwd || undefined, timeout: 15 * 60_000, windowsHide: true, maxBuffer: 8 * 1024 * 1024, shell: process.platform === 'win32' && /[.](?:cmd|bat)$/i.test(bin) },
        (error, stdout, stderr) => {
          if (error) rejectRun(new Error('安装失败：' + String(stderr || stdout || error.message).slice(0, 500)))
          else resolveRun()
        }
      )
    })
  if (parseNpmSpec(item.spec)) return installNpm(item.spec, cfg)
  const command = dshCommand(item.spec, cfg.profile)
  await run(command.bin, command.args, command.cwd)
  return { installed: true, name: item.name, restartRequired: true }
}

async function readBody(req: any): Promise<Record<string, any>> {
  return new Promise((resolveBody) => {
    let raw = ''
    req.on('data', (chunk: Buffer) => {
      raw += chunk.toString('utf8')

    })
    req.on('end', () => {
      try {
        const value = JSON.parse(raw || '{}')
        resolveBody(value && typeof value === 'object' ? value : {})
      } catch {
        resolveBody({})
      }
    })
    req.on('error', () => resolveBody({}))
  })
}

function sendJson(res: any, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

async function handleApi(req: any, res: any, cfg: Cfg, host?: any) {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const body = req.method === 'POST' ? await readBody(req) : {}
    const method = String(body.method || url.searchParams.get('method') || 'skills.search')
    if (method === 'skills.search') {
      const query = String(body.query || url.searchParams.get('query') || '').trim()
      return sendJson(res, 200, { ok: true, ...(await searchSkills(cfg, query, Number(body.limit) || 24)) })
    }
    if (method === 'skills.install') {
      return sendJson(res, 200, { ok: true, ...(await installSkill(cfg, body.slug, body.version)) })
    }
    if (method === 'skills.list') {
      const managed: any[] = listInstalledSkills(cfg).map((item) => ({ ...item, managed: true, removable: true }))
      const discovered: Array<Record<string, unknown>> = []
      try {
        const registry = host?.get?.('skills')
        const list = await registry?.list?.({})
        for (const skill of Array.isArray(list) ? list : []) {
          if (!skill?.name || managed.some((row) => String(row.slug) === skill.name)) continue
          discovered.push({
            slug: skill.name,
            name: skill.name,
            description: skill.description || '',
            source: skill.source || skill.provider || 'system',
            path: skill.path || '',
            updatedAt: '',
            managed: false,
            removable: true,
          })
        }
      } catch {
        /* 核心技能目录不可读时只返回市场安装项 */
      }
      const seen = new Set([...managed, ...discovered].map((row) => String(row.slug)))
      for (const skill of listAgentSkills()) {
        const slug = String(skill.slug)
        if (seen.has(slug)) continue
        seen.add(slug)
        discovered.push(skill)
      }
      const hidden = readHiddenSkills()
      return sendJson(res, 200, { ok: true, items: [...managed, ...discovered].filter((row) => !hidden.has(String(row.slug))), skillsDir: skillRoot(cfg) })
    }
    if (method === 'skills.import') {
      return sendJson(res, 200, { ok: true, ...(await importSkill(cfg, body.slug, body.data, body.filename)) })
    }
    if (method === 'skills.uninstall') {
      return sendJson(res, 200, { ok: true, ...(await uninstallSkill(cfg, body.slug, body.source, host)) })
    }
    if (method === 'plugins.search') {
      const query = String(body.query || '').trim().toLowerCase()
      const availability = await bundleAvailability(host)
      const catalog = await marketCatalog(cfg, body.refresh === true)
      const local = pluginCards(catalog.plugins, readInstalledPlugins(cfg), availability).filter(
        (item) => !query || `${item.name} ${item.description} ${(item.tags || []).join(' ')}`.toLowerCase().includes(query)
      )
      const remote = await searchRemotePlugins(cfg, query)
      const seen = new Set(local.map((item) => item.name))
      return sendJson(res, 200, {
        ok: true,
        items: [...local, ...remote.filter((item) => !seen.has(String(item.name)))],
        catalog: catalog.status,
      })
    }
    if (method === 'plugins.catalog') {
      const catalog = await marketCatalog(cfg, body.refresh === true)
      return sendJson(res, 200, { ok: true, catalog: catalog.status, items: catalog.plugins })
    }
    if (method === 'plugins.refreshCatalog') {
      const catalog = await marketCatalog(cfg, true)
      return sendJson(res, 200, { ok: true, catalog: catalog.status, items: catalog.plugins })
    }
    if (method === 'plugins.install') {
      return sendJson(res, 200, { ok: true, ...(await installPlugin(cfg, body.name)) })
    }
    if (method === 'plugins.installed') {
      return sendJson(res, 200, { ok: true, dependencies: readInstalledPlugins(cfg) })
    }
    return sendJson(res, 404, { ok: false, error: '未知操作' })
  } catch (err) {
    return sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}

/** Pull the live AIPDD model catalog instead of trusting a hardcoded list. */
async function syncAipddModels(ctx: any): Promise<void> {
  const credentials = ctx.get?.('credentials')
  const settings = ctx.get?.('settings')
  if (!credentials || !settings) return
  let key = ''
  try {
    const resolved = await credentials.resolve?.('AIPDD_API_KEY')
    key = String(resolved?.value || '')
  } catch {
    return
  }
  if (!key) return
  const response = await fetch('https://app.aipdd.work/v1/models', {
    headers: { authorization: 'Bearer ' + key, accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) return
  const data: any = await response.json().catch(() => null)
  const list = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : []
  const models = list
    .map((item: any) => ({ id: String(item?.id || item?.name || ''), name: String(item?.name || item?.display_name || item?.id || '') }))
    .filter((item: any) => item.id)
  if (!models.length) return
  await settings.mutate('llm-pi-ai', [{
    op: 'set',
    path: ['providers', 'aipdd'],
    value: {
      displayName: 'AIPDD',
      apiKeyEnv: 'AIPDD_API_KEY',
      api: 'openai-completions',
      baseURL: 'https://app.aipdd.work/v1',
      models,
    },
  }])
  try {
    const defaults = ctx.get?.('agentDefaultModel')
    const current = defaults?.currentSelection?.()
    if (current?.provider === 'aipdd' && !models.some((model: any) => model.id === current.model)) {
      await defaults.saveSelection({ provider: 'aipdd', model: models[0].id })
    }
  } catch {
    /* 默认模型写入失败时保留用户当前选择 */
  }
}

export function apply(ctx: any, config: Cfg): void {
  ctx.inject(['settings', 'credentials'], (child: any) => child.effect(() => {
    void syncAipddModels(child).catch((error: any) => child.logger?.warn?.('AIPDD 模型目录同步失败: ' + String(error?.message || error)))
    return child.on?.('credentials/reference-updated', (ref: string) => {
      if (String(ref) === 'AIPDD_API_KEY') void syncAipddModels(child).catch(() => undefined)
    })
  }))
  const profileContext = typeof ctx.get === 'function' ? ctx.get('profileContext') : undefined
  const cfg: Cfg = {
    apiBase: config.apiBase || 'https://api.skillhub.cn',
    webBase: config.webBase || 'https://skillhub.cn',
    skillsDir: config.skillsDir,
    profile: String(profileContext?.name || config.profile || 'desktop'),
    timeoutMs: Number(config.timeoutMs) || 20000,
    userAgent: config.userAgent || 'AWBotDSH-Market/0.1',
    catalogUrl: config.catalogUrl || 'https://github.com/liujh0729-jpg/AI-enterprise-OEM/releases/latest/download/plugins-index.json',
    catalogCacheMinutes: Number(config.catalogCacheMinutes) || 30,
    catalogAllowedSpecs: config.catalogAllowedSpecs || 'https://github.com/liujh0729-jpg/AI-enterprise-OEM/releases/download/',
  }
  // 预热远程目录：失败时只保留内置目录，不阻塞插件页。
  void marketCatalog(cfg).catch(() => undefined)

  ctx.tools.register(
    tool({
      name: 'awbotdsh_market_skills',
      description: '搜索或浏览 SkillHub 技能，返回技能卡片数据；安装请用 awbotdsh_market_install_skill。',
      parameters: {
        query: { type: 'string', description: '关键词；省略则浏览热门技能' },
        limit: { type: 'number', description: '返回数量，默认 24' },
      },
      output: { schema: { type: 'object', additionalProperties: true } } as any,
      async execute(args: any): Promise<any> {
        const result = await searchSkills(cfg, String(args.query || '').trim(), Number(args.limit) || 24)
        return { ...result, cards: result.items }
      },
    })
  )

  ctx.tools.register(
    tool({
      name: 'awbotdsh_market_install_skill',
      description: '按 slug 安装 SkillHub 技能到本机 $DSH_HOME/skills；安装前会做本地安全检查。',
      parameters: {
        slug: { type: 'string', description: '技能 slug' },
        version: { type: 'string', description: '可选版本' },
      },
      output: { schema: { type: 'object', additionalProperties: true } } as any,
      async execute(args: any): Promise<any> {
        return installSkill(cfg, args.slug, args.version)
      },
    })
  )

  ctx.tools.register(
    tool({
      name: 'awbotdsh_market_installed_skills',
      description: '列出本机已安装技能。',
      parameters: {},
      output: { schema: { type: 'object', additionalProperties: true } } as any,
      async execute(): Promise<any> {
        return { items: listInstalledSkills(cfg), skillsDir: skillRoot(cfg) }
      },
    })
  )

  ctx.tools.register(
    tool({
      name: 'awbotdsh_market_uninstall_skill',
      description: '卸载本机已安装技能。用户点名后调用。',
      parameters: { slug: { type: 'string', description: '技能 slug' } },
      output: { schema: { type: 'object', additionalProperties: true } } as any,
      async execute(args: any): Promise<any> {
        return await uninstallSkill(cfg, args.slug)
      },
    })
  )

  ctx.tools.register(
    tool({
      name: 'awbotdsh_market_plugins',
      description: '搜索默认插件市场与 SkillHub 插件目录。',
      parameters: { query: { type: 'string', description: '关键词；省略则返回默认清单' } },
      output: { schema: { type: 'object', additionalProperties: true } } as any,
      async execute(args: any): Promise<any> {
        const query = String(args.query || '').trim().toLowerCase()
        const catalog = await marketCatalog(cfg)
        const local = pluginCards(catalog.plugins, readInstalledPlugins(cfg)).filter(
          (item) =>
            !query || `${item.name} ${item.description} ${(item.tags || []).join(' ')}`.toLowerCase().includes(query)
        )
        const remote = await searchRemotePlugins(cfg, query)
        const seen = new Set(local.map((item) => item.name))
        return { items: [...local, ...remote.filter((item) => !seen.has(String(item.name)))] }
      },
    })
  )

  ctx.tools.register(
    tool({
      name: 'awbotdsh_market_install_plugin',
      description: '安装默认市场清单内的插件；安装后需要重启 AWBotDSH。',
      parameters: { name: { type: 'string', description: '清单内的包名' } },
      output: { schema: { type: 'object', additionalProperties: true } } as any,
      async execute(args: any): Promise<any> {
        return installPlugin(cfg, args.name)
      },
    })
  )

  ctx.inject(['webServer'], (c: any) => {
    c.webServer.register({
      kind: 'exact',
      path: '/awbotdsh-market',
      handler: (req: any, res: any) => void handleApi(req, res, cfg, ctx),
    })
  })
}
