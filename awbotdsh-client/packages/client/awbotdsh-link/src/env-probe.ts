import { execFile } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { homedir, platform as currentPlatform } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DramaRuntimeSettings } from './env-types.js'

export interface CommandResult {
  ok: boolean
  code: number
  stdout: string
  stderr: string
  error: string
}

export interface CommandOptions {
  cwd?: string
  timeoutMs?: number
}

export type CommandRunner = (command: string, args: readonly string[], options?: CommandOptions) => Promise<CommandResult>

export type HealthProbe = (url: string, timeoutMs?: number) => Promise<boolean>

export type CredentialProbe = (ref: string) => Promise<boolean>

const COMMAND_ENV_NAMES = new Set([
  'PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'HOME', 'USERPROFILE',
  'APPDATA', 'LOCALAPPDATA', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ',
])

function commandEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && COMMAND_ENV_NAMES.has(name.toUpperCase())) env[name] = value
  }
  return env
}

export const runCommand: CommandRunner = (command, args, options = {}) => new Promise((resolve) => {
  execFile(command, [...args], {
    ...(options.cwd ? { cwd: options.cwd } : {}),
    timeout: options.timeoutMs ?? 5000,
    windowsHide: true,
    maxBuffer: 1024 * 1024,
    env: commandEnvironment(),
  }, (error, stdout, stderr) => {
    const code = typeof (error as { code?: unknown } | null)?.code === 'number'
      ? Number((error as { code: number }).code)
      : error === null ? 0 : 1
    resolve({
      ok: error === null,
      code,
      stdout: String(stdout ?? ''),
      stderr: String(stderr ?? ''),
      error: error === null ? '' : String((error as Error).message || error),
    })
  })
})

export const probeHealth: HealthProbe = async (url, timeoutMs = 1500) => {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' })
    return response.ok
  } catch {
    return false
  }
}

export async function existsFile(path: string): Promise<boolean> {
  return stat(path).then((info) => info.isFile()).catch(() => false)
}

export async function existsDir(path: string): Promise<boolean> {
  return stat(path).then((info) => info.isDirectory()).catch(() => false)
}

export const PLUGIN_BACKEND_URL = 'http://127.0.0.1:18780'
export const PLUGIN_RENDERER_URL = 'http://127.0.0.1:9847'

export function defaultDramaSettings(): DramaRuntimeSettings {
  return {
    ffmpegPath: '',
    chromeCdpUrl: '',
    chromePath: '',
    backendAutoStart: true,
  }
}

export async function readDramaRuntimeSettings(dshHome: string): Promise<DramaRuntimeSettings> {
  const fallback = defaultDramaSettings()
  try {
    const raw = JSON.parse(await readFile(join(dshHome, 'awbotdsh-drama', 'settings.json'), 'utf8')) as Record<string, unknown>
    const text = (value: unknown, base: string): string => typeof value === 'string' && value.trim() ? value.trim() : base
    return {
      ffmpegPath: text(raw.ffmpegPath, fallback.ffmpegPath),
      chromeCdpUrl: text(raw.chromeCdpUrl, fallback.chromeCdpUrl).replace(/\/+$/, ''),
      chromePath: text(raw.chromePath, fallback.chromePath),
      backendAutoStart: raw.backendAutoStart !== false,
    }
  } catch {
    return fallback
  }
}

export function bundledDramaBackendCandidates(environment: NodeJS.ProcessEnv = process.env): string[] {
  const resources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath || ''
  const unpacked = resources ? join(resources, 'app.asar.unpacked') : ''
  const moduleDir = dirname(fileURLToPath(import.meta.url))
  return [
    environment.AWBOTDSH_DRAMA_BACKEND_DIR || '',
    unpacked ? join(unpacked, 'dsh', 'node_modules', '@aipdd', 'dsh-awbotdsh-drama', 'backend') : '',
    unpacked ? join(unpacked, 'node_modules', '@aipdd', 'dsh-awbotdsh-drama', 'backend') : '',
    join(moduleDir, '..', '..', 'dsh-awbotdsh-drama', 'backend'),
    join(moduleDir, '..', '..', 'awbotdsh-drama', 'backend'),
  ].filter(Boolean)
}

export async function findDramaRepo(environment: NodeJS.ProcessEnv = process.env): Promise<string> {
  const candidates = bundledDramaBackendCandidates(environment)
  const seen = new Set<string>()
  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate)) continue
    seen.add(candidate)
    if (await existsDir(join(candidate, 'src', 'novelvideo'))) return candidate
  }
  return ''
}

export function chromeCandidates(home: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string[] {
  if (platform === 'win32') {
    return [
      env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA,
    ].filter((value): value is string => Boolean(value)).map(base => join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'))
  }
  if (platform === 'darwin') {
    return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', join(home, 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome')]
  }
  const dirs = String(env.PATH || '').split(delimiter).filter(Boolean)
  return dirs.flatMap(dir => ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].map(name => join(dir, name)))
}

export async function findChrome(home: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): Promise<string> {
  for (const candidate of chromeCandidates(home, platform, env)) {
    if (await existsFile(candidate)) return candidate
  }
  const resources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  const roots = [
    resources ? join(resources, 'kernels') : '',
    join(dshHome(), 'awbotdsh-browser', 'kernels'),
  ].filter(Boolean)
  for (const root of roots) {
    if (!existsSync(root)) continue
    try {
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        for (const name of ['chrome.exe', 'chrome']) {
          const path = join(root, entry.name, name)
          if (existsSync(path)) return path
        }
      }
    } catch {
      // 忽略不可读的内核目录
    }
  }
  return ''
}

export function editorCandidates(home: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): Array<{ name: string; dir: string }> {
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || join(home, 'AppData', 'Local')
    return [
      { name: '剪映专业版', dir: join(local, 'JianyingPro', 'User Data', 'Projects', 'com.lveditor.draft') },
      { name: 'CapCut', dir: join(local, 'CapCut', 'User Data', 'Projects', 'com.lveditor.draft') },
    ]
  }
  if (platform === 'darwin') {
    return [
      { name: '剪映专业版', dir: join(home, 'Library', 'Containers', 'com.lemon.lvpro', 'Data', 'Documents', 'JianyingPro', 'User Data', 'Projects', 'com.lveditor.draft') },
      { name: 'CapCut', dir: join(home, 'Movies', 'CapCut', 'User Data', 'Projects', 'com.lveditor.draft') },
    ]
  }
  return []
}

export async function findEditors(home: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): Promise<string[]> {
  const found: string[] = []
  for (const candidate of editorCandidates(home, platform, env)) {
    if (await existsDir(candidate.dir)) found.push(candidate.name)
  }
  return found
}

export function currentHome(): string {
  return homedir()
}

export function currentPlatformName(): NodeJS.Platform {
  return currentPlatform()
}

export function dshHome(): string {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

export function toolsDir(): string {
  return join(dshHome(), 'awbotdsh-link', 'tools')
}

export function prependInstalledTools(): void {
  const dirs = [
    join(toolsDir(), 'node'),
    join(toolsDir(), 'ffmpeg'),
    join(toolsDir(), 'uv'),
  ].filter(path => existsSync(path))
  if (dirs.length === 0) return
  const key = Object.keys(process.env).find(name => name.toUpperCase() === 'PATH') || 'PATH'
  const current = String(process.env[key] || '')
  process.env[key] = [...dirs, current].filter(Boolean).join(delimiter)
}
