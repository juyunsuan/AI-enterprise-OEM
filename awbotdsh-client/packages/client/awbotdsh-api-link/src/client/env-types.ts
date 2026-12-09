export type EnvStatus = 'ok' | 'warn' | 'missing' | 'info'

export type EnvGroup = 'runtime' | 'drama' | 'render' | 'vectcut' | 'credentials' | 'network'

export interface EnvCheckItem {
  id: string
  group: EnvGroup
  status: EnvStatus
  required: boolean
  version?: string
  path?: string
  detail: { zh: string; en: string }
  hint?: { zh: string; en: string }
  installable?: 'node' | 'ffmpeg' | 'uv' | 'python' | 'hyperframes' | 'yt-dlp' | 'ollama'
  upgradeable?: 'node' | 'ffmpeg' | 'uv' | 'python' | 'ollama'
  updateUrl?: string
  repair?: 'ipv6-enable'
}

/** 本机 Ollama 状态；`connected` 是本页接入模型选择后记录的模型名。 */
export interface OllamaState {
  installed: boolean
  version: string
  path: string
  running: boolean
  baseUrl: string
  models: string[]
  connected: string[]
}

export interface EnvReport {
  checkedAt: string
  overall: 'ok' | 'warn' | 'missing'
  items: EnvCheckItem[]
  summary: { ok: number; warn: number; missing: number; info: number }
}

export type PortRole = 'hyperframes' | 'chrome-cdp' | 'other'

export interface PortUsage {
  port: number
  address: string
  pid: number | null
  process: string
  /** 端口用途；已知取值见 PortRole，实际来自本机探测数据，可能是其它字符串。 */
  role: string
}

export interface PortRuntimeState {
  kind: 'backend' | 'renderer'
  port: number
  url: string
  pid: number | null
  updatedAt: string
}

export interface PreferredPort {
  id: 'hyperframes' | 'chrome-cdp'
  port: number
  inUse: boolean
  process?: string
  role?: string
}

export interface PortReport {
  checkedAt: string
  ports: PortUsage[]
  preferred: PreferredPort[]
  runtime: PortRuntimeState[]
}
