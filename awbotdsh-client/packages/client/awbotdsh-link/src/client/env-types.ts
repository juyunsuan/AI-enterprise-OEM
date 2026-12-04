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
  installable?: 'node' | 'ffmpeg' | 'uv' | 'python' | 'hyperframes' | 'drama-backend'
  upgradeable?: 'node' | 'ffmpeg' | 'uv' | 'python'
  updateUrl?: string
  repair?: 'ipv6-enable'
}

export interface EnvReport {
  checkedAt: string
  overall: 'ok' | 'warn' | 'missing'
  items: EnvCheckItem[]
  summary: { ok: number; warn: number; missing: number; info: number }
}

export type PortRole = 'drama-backend' | 'hyperframes' | 'chrome-cdp' | 'other'

export interface PortUsage {
  port: number
  address: string
  pid: number | null
  process: string
  role: PortRole | string
}

export interface PortRuntimeState {
  kind: 'backend' | 'renderer'
  port: number
  url: string
  pid: number | null
  updatedAt: string
}

export interface PreferredPort {
  id: 'drama-backend' | 'hyperframes' | 'chrome-cdp'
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
