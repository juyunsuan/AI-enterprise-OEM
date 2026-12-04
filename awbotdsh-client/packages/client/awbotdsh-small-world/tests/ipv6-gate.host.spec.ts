import { describe, expect, it } from 'vitest'
import { ipv6GateFailure, type SmallWorldIpv6Gate } from '../src/ipv6-gate.ts'

function gate(ready: boolean): SmallWorldIpv6Gate {
  return {
    ready,
    reason: ready ? 'ready' : 'stack-disabled',
    message: { zh: '开放访问与直播需要先开通 IPv6。', en: 'Public access and live streaming require IPv6.' },
    steps: [{ id: 'windows-registry', title: { zh: '开启系统 IPv6 组件', en: 'Enable the Windows IPv6 stack' } }],
    checkedAt: '2026-12-03T00:00:00.000Z',
    preferredAddress: ready ? '2409:8a6c::1' : null,
  }
}

describe('small-world IPv6 gate', () => {
  it('allows public actions when the gate is ready or the link service is absent', () => {
    expect(ipv6GateFailure(null)).toBeNull()
    expect(ipv6GateFailure(gate(true))).toBeNull()
  })

  it('returns IPV6_REQUIRED with the gate message and repair steps', () => {
    const error = ipv6GateFailure(gate(false))
    expect(error).not.toBeNull()
    expect(error?.code).toBe('IPV6_REQUIRED')
    expect(error?.message).toContain('IPv6')
    expect(error?.steps).toHaveLength(1)
  })
})
