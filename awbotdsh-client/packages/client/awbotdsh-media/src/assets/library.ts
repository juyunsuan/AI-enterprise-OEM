import { mkdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { projectDir, readJson, writeJson } from '../store.js'
import type { ProjectState } from '../types.js'

export type AssetKind = 'uploads' | 'references' | 'portraits' | 'scenes' | 'frames' | 'videos' | 'audios' | 'finals'

export interface AssetEntry {
  id: string
  name: string
  relative: string
  kind: AssetKind
  folderId: string | null
  createdAt: string
  externalUrl?: string
  externalKey?: string
  externalChannel?: string
}

export interface AssetFolder {
  id: string
  name: string
  createdAt: string
}

export interface AssetLibrary {
  entries: AssetEntry[]
  folders: AssetFolder[]
}

function libraryDir(workspaceDir: string, projectId: string): string {
  return join(projectDir(workspaceDir, projectId), 'assets')
}

function libraryFile(workspaceDir: string, projectId: string): string {
  return join(libraryDir(workspaceDir, projectId), 'library.json')
}

/** 磁盘 JSON 可能携带任意结构，只保留读取路径需要的字段齐备的行。 */
function isAssetEntry(value: unknown): value is AssetEntry {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && typeof (value as Partial<AssetEntry>).relative === 'string'
}

function isAssetFolder(value: unknown): value is AssetFolder {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && typeof (value as Partial<AssetFolder>).name === 'string'
}

async function readLibrary(workspaceDir: string, projectId: string): Promise<AssetLibrary> {
  try {
    const raw: unknown = await readJson(libraryFile(workspaceDir, projectId))
    const fields = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
    return {
      entries: Array.isArray(fields.entries) ? fields.entries.filter(isAssetEntry) : [],
      folders: Array.isArray(fields.folders) ? fields.folders.filter(isAssetFolder) : [],
    }
  } catch {
    return { entries: [], folders: [] }
  }
}

async function writeLibrary(workspaceDir: string, projectId: string, library: AssetLibrary): Promise<void> {
  await mkdir(libraryDir(workspaceDir, projectId), { recursive: true })
  await writeJson(libraryFile(workspaceDir, projectId), library)
}

export async function listLibrary(workspaceDir: string, projectId: string): Promise<AssetLibrary> {
  return readLibrary(workspaceDir, projectId)
}

export interface UpsertEntryInput {
  name: string
  relative: string
  kind: AssetKind
  folderId?: string | null
  externalUrl?: string
  externalKey?: string
  externalChannel?: string
}

export async function upsertEntry(
  workspaceDir: string,
  projectId: string,
  input: UpsertEntryInput,
): Promise<AssetEntry> {
  const library = await readLibrary(workspaceDir, projectId)
  const existing = library.entries.find(entry => entry.relative === input.relative)
  const entry: AssetEntry = {
    id: existing?.id || randomUUID(),
    name: input.name || existing?.name || input.relative,
    relative: input.relative,
    kind: input.kind,
    folderId: input.folderId === undefined ? existing?.folderId ?? null : input.folderId,
    createdAt: existing?.createdAt || new Date().toISOString(),
  }
  const externalUrl = input.externalUrl ?? existing?.externalUrl
  const externalKey = input.externalKey ?? existing?.externalKey
  const externalChannel = input.externalChannel ?? existing?.externalChannel
  if (externalUrl) entry.externalUrl = externalUrl
  if (externalKey) entry.externalKey = externalKey
  if (externalChannel) entry.externalChannel = externalChannel
  library.entries = [entry, ...library.entries.filter(item => item.relative !== input.relative)]
  await writeLibrary(workspaceDir, projectId, library)
  return entry
}

export async function attachExternal(
  workspaceDir: string,
  projectId: string,
  relative: string,
  external: { url: string; key: string; channel: string },
): Promise<AssetEntry | null> {
  const library = await readLibrary(workspaceDir, projectId)
  const entry = library.entries.find(item => item.relative === relative)
  if (!entry) return null
  entry.externalUrl = external.url
  entry.externalKey = external.key
  entry.externalChannel = external.channel
  await writeLibrary(workspaceDir, projectId, library)
  return entry
}

export async function removeEntry(workspaceDir: string, projectId: string, id: string): Promise<boolean> {
  const library = await readLibrary(workspaceDir, projectId)
  const next = library.entries.filter(entry => entry.id !== id)
  if (next.length === library.entries.length) return false
  library.entries = next
  await writeLibrary(workspaceDir, projectId, library)
  return true
}

export async function createFolder(workspaceDir: string, projectId: string, name: string): Promise<AssetFolder> {
  const clean = name.trim().slice(0, 80)
  if (!clean) throw new Error('请填写文件夹名称')
  const library = await readLibrary(workspaceDir, projectId)
  if (library.folders.some(folder => folder.name === clean)) throw new Error('同名文件夹已存在')
  const folder: AssetFolder = { id: randomUUID(), name: clean, createdAt: new Date().toISOString() }
  library.folders.push(folder)
  await writeLibrary(workspaceDir, projectId, library)
  return folder
}

export async function deleteFolder(workspaceDir: string, projectId: string, id: string): Promise<{ removed: number }> {
  const library = await readLibrary(workspaceDir, projectId)
  const exists = library.folders.some(folder => folder.id === id)
  if (!exists) throw new Error('文件夹不存在')
  library.folders = library.folders.filter(folder => folder.id !== id)
  const affected = library.entries.filter(entry => entry.folderId === id).length
  library.entries = library.entries.map(entry => entry.folderId === id ? { ...entry, folderId: null } : entry)
  await writeLibrary(workspaceDir, projectId, library)
  return { removed: affected }
}

function pushMainline(
  entries: AssetEntry[],
  existing: Map<string, AssetEntry>,
  input: { name: string; relative: string | undefined; kind: AssetKind },
): void {
  if (!input.relative) return
  const prior = existing.get(input.relative)
  const entry: AssetEntry = {
    id: prior?.id || randomUUID(),
    name: input.name,
    relative: input.relative,
    kind: input.kind,
    folderId: prior?.folderId ?? null,
    createdAt: prior?.createdAt || new Date().toISOString(),
  }
  if (prior?.externalUrl) entry.externalUrl = prior.externalUrl
  if (prior?.externalKey) entry.externalKey = prior.externalKey
  if (prior?.externalChannel) entry.externalChannel = prior.externalChannel
  existing.set(input.relative, entry)
  entries.push(entry)
}

/** 把主线人物/场景/分镜/视频/音频/成片同步进资产库，按相对路径幂等。 */
export async function syncMainline(workspaceDir: string, project: ProjectState): Promise<AssetLibrary> {
  const library = await readLibrary(workspaceDir, project.id)
  const existing = new Map(library.entries.filter(entry => entry.kind !== 'uploads' && entry.kind !== 'references').map(entry => [entry.relative, entry]))
  const entries: AssetEntry[] = []
  for (const character of project.characters) pushMainline(entries, existing, { name: character.name, relative: character.portraitFile, kind: 'portraits' })
  for (const scene of project.scenes) pushMainline(entries, existing, { name: scene.name, relative: scene.imageFile, kind: 'scenes' })
  for (const episode of project.episodes) {
    for (const beat of episode.beats) {
      pushMainline(entries, existing, { name: `E${episode.index} · ${beat.title}`, relative: beat.frameFile, kind: 'frames' })
      pushMainline(entries, existing, { name: `E${episode.index} · ${beat.title}`, relative: beat.videoFile, kind: 'videos' })
      pushMainline(entries, existing, { name: `E${episode.index} · ${beat.title}`, relative: beat.audioFile, kind: 'audios' })
    }
    pushMainline(entries, existing, { name: `E${episode.index} · 成片`, relative: episode.finalFile, kind: 'finals' })
  }
  const preserved = library.entries.filter(entry => entry.kind === 'uploads' || entry.kind === 'references')
  library.entries = [...preserved, ...entries]
  await writeLibrary(workspaceDir, project.id, library)
  return library
}
