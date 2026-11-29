import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { DramaSettings } from './types.js'

export function dshHome(): string {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

export function pluginRoot(): string {
  return join(dshHome(), 'awbotdsh-drama')
}

export function settingsFile(): string {
  return join(pluginRoot(), 'settings.json')
}

export function defaultSettings(): DramaSettings {
  return {
    workspaceDir: join(pluginRoot(), 'projects'),
    textSelection: null,
    aspectRatio: '9:16',
    targetEpisodes: 12,
    targetBeats: 18,
    embedUrl: '',
    imageModel: '',
    videoModel: '',
    ttsModel: '',
    ttsVoice: 'alloy',
    mediaConcurrency: 2,
    tosEnabled: false,
    tosRegion: 'cn-beijing',
    tosBucket: '',
    tosEndpoint: '',
    tosPrefix: 'drama/',
    tosPublicBaseUrl: '',
    tosUseForVideoFrame: true,
    backendEnabled: false,
    backendRepo: '',
    backendUrl: 'http://127.0.0.1:8780',
    backendAutoStart: true,
    backendProjectPrefix: 'dsh_',
    backendFrontendDist: '',
  }
}

function cleanText(value: unknown, max: number): string {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function cleanCount(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}

function cleanRatio(value: unknown): string {
  const text = String(value || '').trim()
  return ['9:16', '16:9', '1:1', '4:3', '3:4', '4:5', '21:9'].includes(text) ? text : '9:16'
}

export function normalizeSettings(raw: unknown, base: DramaSettings = defaultSettings()): DramaSettings {
  const input = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const selection = input.textSelection && typeof input.textSelection === 'object'
    ? input.textSelection as Record<string, unknown>
    : null
  const provider = cleanText(selection?.provider, 200)
  const model = cleanText(selection?.model, 200)
  const workspace = String(input.workspaceDir || base.workspaceDir).trim()
  return {
    workspaceDir: workspace || base.workspaceDir,
    textSelection: provider && model ? { provider, model } : null,
    aspectRatio: cleanRatio(input.aspectRatio ?? base.aspectRatio),
    targetEpisodes: cleanCount(input.targetEpisodes, 1, 200, base.targetEpisodes),
    targetBeats: cleanCount(input.targetBeats, 4, 80, base.targetBeats),
    embedUrl: cleanText(input.embedUrl ?? base.embedUrl, 500),
    imageModel: cleanText(input.imageModel ?? base.imageModel, 200),
    videoModel: cleanText(input.videoModel ?? base.videoModel, 200),
    ttsModel: cleanText(input.ttsModel ?? base.ttsModel, 200),
    ttsVoice: cleanText(input.ttsVoice ?? base.ttsVoice, 100) || 'alloy',
    mediaConcurrency: cleanCount(input.mediaConcurrency, 1, 8, base.mediaConcurrency),
    tosEnabled: input.tosEnabled === true,
    tosRegion: cleanText(input.tosRegion ?? base.tosRegion, 80) || 'cn-beijing',
    tosBucket: cleanText(input.tosBucket ?? base.tosBucket, 200),
    tosEndpoint: cleanText(input.tosEndpoint ?? base.tosEndpoint, 500),
    tosPrefix: cleanText(input.tosPrefix ?? base.tosPrefix, 200) || 'drama/',
    tosPublicBaseUrl: cleanText(input.tosPublicBaseUrl ?? base.tosPublicBaseUrl, 500),
    tosUseForVideoFrame: input.tosUseForVideoFrame !== false,
    backendEnabled: input.backendEnabled === true,
    backendRepo: cleanText(input.backendRepo ?? base.backendRepo, 1000),
    backendUrl: (cleanText(input.backendUrl ?? base.backendUrl, 500) || 'http://127.0.0.1:8780').replace(/\/+$/, ''),
    backendAutoStart: input.backendAutoStart !== false,
    backendProjectPrefix: cleanText(input.backendProjectPrefix ?? base.backendProjectPrefix, 40) || 'dsh_',
    backendFrontendDist: cleanText(input.backendFrontendDist ?? base.backendFrontendDist, 1000),
  }
}

export async function loadSettings(): Promise<DramaSettings> {
  try {
    const raw = JSON.parse(await readFile(settingsFile(), 'utf8'))
    return normalizeSettings(raw)
  } catch {
    return defaultSettings()
  }
}

export async function saveSettings(next: DramaSettings): Promise<DramaSettings> {
  const clean = normalizeSettings(next)
  await mkdir(dirname(settingsFile()), { recursive: true })
  await writeFile(settingsFile(), JSON.stringify(clean, null, 2) + '\n', { mode: 0o600 })
  return clean
}
