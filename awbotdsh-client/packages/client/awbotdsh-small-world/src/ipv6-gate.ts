/** Route-facing error for a public operation that needs IPv6 first. */
export interface Ipv6GateError extends Error {
  code: 'IPV6_REQUIRED'
  steps: unknown
}

/**
 * Structural view of the link plugin's IPv6 gate, shared through the `awbotdshEnv` service.
 */
export interface SmallWorldIpv6Gate {
  ready: boolean
  reason: string
  message: { zh: string; en: string }
  steps: Array<{ id: string; title?: { zh?: string; en?: string }; detail?: { zh?: string; en?: string } }>
  checkedAt: string
  preferredAddress?: string | null
}

/**
 * Build the error raised when public access or live streaming is attempted without IPv6.
 * @param gate - Gate from `awbotdshEnv.ipv6Gate`, or null when the link service is unavailable.
 * @returns The route-facing error, or null when the operation may proceed.
 */
export function ipv6GateFailure(gate: SmallWorldIpv6Gate | null): Ipv6GateError | null {
  if (!gate || gate.ready) return null
  const error = new Error(gate.message.zh) as Ipv6GateError
  error.code = 'IPV6_REQUIRED'
  error.steps = gate.steps
  return error
}
