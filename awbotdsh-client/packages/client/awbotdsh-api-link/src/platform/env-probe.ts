import { execFile } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { homedir, platform as currentPlatform } from 'node:os'
import { delimiter, join } from 'node:path'
import type { DramaRuntimeSettings } from './env-types.js'
import { strOf } from '../narrow.js'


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

/** execFile 回调的异常：类型面的 Error 接口没有声明 toString，运行时走的是 Error.prototype.toString。 */
type CommandFailure = Error & { toString(): string }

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
    const rawCode = (error as { code?: unknown } | null)?.code
    const failure = error === null ? null : error as CommandFailure
    const code = typeof rawCode === 'number' ? rawCode : failure === null ? 0 : 1
    resolve({
      ok: failure === null,
      code,
      stdout: strOf(stdout),
      stderr: strOf(stderr),
      error: failure === null ? '' : failure.message || String(failure),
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
  return stat(path).then(info => info.isFile()).catch(() => false)
}

export async function existsDir(path: string): Promise<boolean> {
  return stat(path).then(info => info.isDirectory()).catch(() => false)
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
    const raw = JSON.parse(await readFile(join(dshHome, 'awbotdsh-media', 'settings.json'), 'utf8')) as Record<string, unknown>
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

export function chromeCandidates(home: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string[] {
  if (platform === 'win32') {
    return [
      env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA,
    ].filter((value): value is string => Boolean(value)).map(base => join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'))
  }
  if (platform === 'darwin') {
    return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', join(home, 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome')]
  }
  const dirs = strOf(env.PATH).split(delimiter).filter(Boolean)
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
  const below = (directory: string, depth: number): string => {
    if (depth < 0) return ''
    let entries: import('node:fs').Dirent[]
    try {
      entries = readdirSync(directory, { withFileTypes: true })
    } catch {
      return ''
    }
    for (const entry of entries) {
      if (entry.isFile() && ['chrome.exe', 'chrome', 'headless_shell.exe'].includes(entry.name.toLowerCase())) {
        return join(directory, entry.name)
      }
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const found = below(join(directory, entry.name), depth - 1)
      if (found) return found
    }
    return ''
  }
  for (const root of roots) {
    if (!existsSync(root)) continue
    const found = below(root, 4)
    if (found) return found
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
    join(toolsDir(), 'yt-dlp'),
  ].filter(path => existsSync(path))
  if (dirs.length === 0) return
  const key = Object.keys(process.env).find(name => name.toUpperCase() === 'PATH') || 'PATH'
  const current = strOf(process.env[key])
  process.env[key] = [...dirs, current].filter(Boolean).join(delimiter)
}
