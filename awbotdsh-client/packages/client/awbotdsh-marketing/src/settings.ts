import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { GEO_PLATFORMS } from './constants.ts'
import { asText } from './geo.ts'
import type { MarketingSettings, TextSelection, WechatMpConfig } from './types.ts'

/** DSH 数据目录；与宿主其它插件保持同一约定。 */
export function dshHome(): string {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

/** 本插件的数据根目录。 */
export function pluginRoot(): string {
  return join(dshHome(), 'awbotdsh-marketing')
}

export function settingsFile(): string {
  return join(pluginRoot(), 'settings.json')
}

export function storeFile(): string {
  return join(pluginRoot(), 'store.json')
}

export function defaultSettings(): MarketingSettings {
  return { appearance: 'follow', parserSelection: null, modelBindings: {}, wechat: { appId: '', author: '', thumbMediaId: '' } }
}

function cleanText(value: unknown, max: number): string {
  return asText(value).replace(/\s+/g, ' ').trim().slice(0, max)
}

function selectionOf(value: unknown): TextSelection | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const provider = cleanText(row.provider, 200)
  const model = cleanText(row.model, 200)
  return provider && model ? { provider, model } : null
}

function wechatOf(value: unknown, base: WechatMpConfig): WechatMpConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return base
  const row = value as Record<string, unknown>
  return {
    appId: row.appId === undefined ? base.appId : cleanText(row.appId, 64),
    author: row.author === undefined ? base.author : cleanText(row.author, 120),
    thumbMediaId: row.thumbMediaId === undefined ? base.thumbMediaId : cleanText(row.thumbMediaId, 200),
  }
}

/** 设置只做结构性校验；模型是否存在由宿主网关在调用时判定。 */
export function normalizeSettings(raw: unknown, base: MarketingSettings = defaultSettings()): MarketingSettings {
  const input = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const bindings: Record<string, TextSelection> = {}
  const rawBindings = input.modelBindings && typeof input.modelBindings === 'object'
    ? input.modelBindings as Record<string, unknown>
    : {}
  for (const platform of GEO_PLATFORMS) {
    const picked = selectionOf(rawBindings[platform])
    if (picked) bindings[platform] = picked
  }
  return {
    appearance: input.appearance === 'light' || input.appearance === 'dark' || input.appearance === 'follow' ? input.appearance : (base.appearance ?? 'follow'),
    parserSelection: input.parserSelection === undefined ? base.parserSelection : selectionOf(input.parserSelection),
    modelBindings: bindings,
    wechat: wechatOf(input.wechat, base.wechat),
  }
}

export async function loadSettings(): Promise<MarketingSettings> {
  try {
    return normalizeSettings(JSON.parse(await readFile(settingsFile(), 'utf8')))
  } catch {
    return defaultSettings()
  }
}

/** 原子写入设置；文件权限仅当前用户可读。 */
export async function saveSettings(next: MarketingSettings): Promise<MarketingSettings> {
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
