export type EnvStatus = 'ok' | 'warn' | 'missing' | 'info'

export type EnvGroup = 'runtime' | 'drama' | 'render' | 'vectcut' | 'credentials' | 'network'

export interface BilingualText {
  zh: string
  en: string
}

export interface EnvCheckItem {
  id: string
  group: EnvGroup
  status: EnvStatus
  required: boolean
  version?: string
  path?: string
  detail: BilingualText
  hint?: BilingualText
  /** Install action shown as a button in the settings page. */
  installable?: 'node' | 'ffmpeg' | 'uv' | 'python' | 'hyperframes' | 'yt-dlp' | 'ollama'
  /** Upgrade action for an already working item; the user chooses when to apply it. */
  upgradeable?: 'node' | 'ffmpeg' | 'uv' | 'python' | 'ollama'
  /** Release page for a client/plugin update; the user chooses whether to open it. */
  updateUrl?: string
  /** Repair action shown as a button in the settings page. */
  repair?: 'ipv6-enable'
}

export interface Ipv6InterfaceReport {
  name: string
  address: string
  cidr: string
  scopeid?: number
  internal: boolean
  global: boolean
}

export interface Ipv6Step {
  id: string
  title: BilingualText
  detail: BilingualText
  command?: string
  requiresAdmin?: boolean
}

export interface Ipv6Check {
  checkedAt: string
  platform: NodeJS.Platform
  stackEnabled: boolean | null
  disabledComponents: string
  interfaces: Ipv6InterfaceReport[]
  globalAddresses: string[]
  preferredAddress: string | null
  defaultRoute: boolean | null
  dns: { ok: boolean | null; addresses: string[]; error: string }
  outbound: { ok: boolean | null; address: string; error: string }
  overall: EnvStatus
  summary: BilingualText
  steps: Ipv6Step[]
  canAutoEnable: boolean
}

export interface Ipv6EnableOutcome {
  ok: boolean
  platform: NodeJS.Platform
  elevated: boolean
  canceled: boolean
  applied: boolean
  message: BilingualText
  steps: Ipv6Step[]
}

export type Ipv6GateReason = 'ready' | 'stack-disabled' | 'no-global-address' | 'no-default-route' | 'unknown'

/** Readiness contract shared with plugins that need IPv6 before doing network business. */
export interface Ipv6Gate {
  ready: boolean
  reason: Ipv6GateReason
  message: BilingualText
  steps: Ipv6Step[]
  checkedAt: string
  preferredAddress: string | null
  globalAddresses: string[]
  canAutoEnable: boolean
}

export interface EnvReport {
  checkedAt: string
  overall: 'ok' | 'warn' | 'missing'
  items: EnvCheckItem[]
  summary: { ok: number; warn: number; missing: number; info: number }
}

export interface DramaRuntimeSettings {
  ffmpegPath: string
  chromeCdpUrl: string
  chromePath: string
  backendAutoStart: boolean
}
