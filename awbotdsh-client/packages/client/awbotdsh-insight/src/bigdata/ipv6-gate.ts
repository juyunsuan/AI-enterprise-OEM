import { P2PError } from './errors.ts'

/**
 * Structural view of the link plugin's IPv6 gate. Features share this value through the
 * `awbotdshEnv` Cordis service and never import the link package at runtime.
 */
export interface Ipv6GateLike {
  ready: boolean
  reason: string
  message: { zh: string; en: string }
  steps: unknown[]
  checkedAt: string
  preferredAddress: string | null
}

/**
 * Map a blocked IPv6 gate to the shared bigdata error.
 * @param gate - Gate from `awbotdshEnv.ipv6Gate`, or null when the link service is unavailable.
 * @returns The actionable error, or null when the network business may proceed.
 */
export function ipv6GateError(gate: Ipv6GateLike | null): P2PError | null {
  if (!gate || gate.ready) return null
  return new P2PError('P2P_IPV6_REQUIRED', gate.message.zh)
}
