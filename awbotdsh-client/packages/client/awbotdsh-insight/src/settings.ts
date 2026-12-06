import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { COLLECTION_LIMITS } from './constants.ts'
import type { InsightSettings, TextSelection } from './types.ts'

/** DSH 数据目录；与宿主其它插件保持同一约定。 */
export function dshHome(): string {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

/** 本插件的数据根目录。 */
export function pluginRoot(): string {
  return join(dshHome(), 'awbotdsh-insight')
}

export function settingsFile(): string {
  return join(pluginRoot(), 'settings.json')
}

export function storeFile(): string {
  return join(pluginRoot(), 'store.json')
}

export function reportsDir(): string {
  return join(pluginRoot(), 'reports')
}

export function defaultSettings(): InsightSettings {
  return {
    appearance: 'follow',
    parserSelection: null,
    collectionEnabled: true,
    autoCollectEnabled: true,
    maxItemsPerRun: 10,
    mediaApiEnabled: false,
  }
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function selectionOf(value: unknown): TextSelection | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const provider = text(row.provider, 200)
  const model = text(row.model, 200)
  return provider && model ? { provider, model } : null
}

/** 设置只做结构性校验；模型是否存在由宿主网关在调用时判定。 */
export function normalizeSettings(raw: unknown, base: InsightSettings = defaultSettings()): InsightSettings {
  const input = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const max = Number(input.maxItemsPerRun)
  return {
    appearance: input.appearance === 'light' || input.appearance === 'dark' || input.appearance === 'follow' ? input.appearance : (base.appearance ?? 'follow'),
    parserSelection: input.parserSelection === undefined ? base.parserSelection : selectionOf(input.parserSelection),
    collectionEnabled: input.collectionEnabled === undefined ? base.collectionEnabled : input.collectionEnabled === true,
    autoCollectEnabled: input.autoCollectEnabled === undefined ? base.autoCollectEnabled : input.autoCollectEnabled === true,
    maxItemsPerRun: Number.isFinite(max)
      ? Math.min(COLLECTION_LIMITS.maxItemsPerRunLimit, Math.max(1, Math.floor(max)))
      : base.maxItemsPerRun,
    mediaApiEnabled: input.mediaApiEnabled === undefined ? base.mediaApiEnabled : input.mediaApiEnabled === true,
  }
}

export async function loadSettings(): Promise<InsightSettings> {
  try {
    return normalizeSettings(JSON.parse(await readFile(settingsFile(), 'utf8')))
  } catch {
    return defaultSettings()
  }
}

/** 原子写入设置；文件权限仅当前用户可读。 */
export async function saveSettings(next: InsightSettings): Promise<InsightSettings> {
  const clean = normalizeSettings(next)
  await mkdir(dirname(settingsFile()), { recursive: true })
  const temp = `${settingsFile()}.tmp-${process.pid}-${Date.now()}`
  await writeFile(temp, JSON.stringify(clean, null, 2) + '\n', { mode: 0o600 })
  try {
    await rename(temp, settingsFile())
  } catch {
    await rm(settingsFile(), { force: true })
    await rename(temp, settingsFile())
  }
  return clean
}
