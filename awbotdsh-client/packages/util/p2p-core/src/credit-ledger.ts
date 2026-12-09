import type { ContributionFacts, CreditEntry, CreditPolicy, CreditSnapshot, CreditTier } from './types.ts'

export const DEFAULT_CREDIT_POLICY: CreditPolicy = {
  l2Ratio: 1,
  l2MinServedBytes: 10 * 1024 * 1024 * 1024,
  decayMs: 7 * 24 * 3600_000,
}

export function ratioOf(servedBytes: number, downloadedBytes: number): number {
  return servedBytes / Math.max(downloadedBytes, 1)
}

function policyOf(overrides?: Partial<CreditPolicy>): CreditPolicy {
  return { ...DEFAULT_CREDIT_POLICY, ...overrides }
}

/**
 * L0 is "not open": no sharing, stale heartbeat, failed integrity or revoked.
 * L1 is open but ordinary. L2 adds volume/ratio. L3 additionally allows relay.
 */
export function evaluateCreditTier(
  entry: Pick<CreditEntry, 'servedBytes' | 'downloadedBytes'>,
  facts: ContributionFacts,
  overrides?: Partial<CreditPolicy>,
): CreditTier {
  if (facts.revoked === true || !facts.integrityOk || !facts.heartbeatFresh || !facts.sharing) return 'L0'
  const policy = policyOf(overrides)
  const ratio = ratioOf(entry.servedBytes, entry.downloadedBytes)
  const stable = ratio >= policy.l2Ratio || entry.servedBytes >= policy.l2MinServedBytes
  if (!stable) return 'L1'
  return facts.relayEnabled === true ? 'L3' : 'L2'
}

/** Per-peer reciprocity counters. Persistence belongs to the caller. */
export class CreditLedger {
  private readonly entries = new Map<string, CreditEntry>()
  private readonly policy: CreditPolicy
  private readonly clock: () => number

  constructor(policy?: Partial<CreditPolicy>, clock: () => number = Date.now) {
    this.policy = policyOf(policy)
    this.clock = clock
  }

  private entryOf(peerId: string): CreditEntry {
    const existing = this.entries.get(peerId)
    if (existing) return existing
    const now = this.clock()
    const created: CreditEntry = { peerId, servedBytes: 0, downloadedBytes: 0, lastSeedAt: 0, lastUpdatedAt: now }
    this.entries.set(peerId, created)
    return created
  }

  recordServed(peerId: string, bytes: number): CreditEntry {
    return this.mutate(peerId, (entry) => {
      entry.servedBytes += Math.max(0, Math.floor(bytes))
      entry.lastSeedAt = this.clock()
    })
  }

  recordDownloaded(peerId: string, bytes: number): CreditEntry {
    return this.mutate(peerId, (entry) => {
      entry.downloadedBytes += Math.max(0, Math.floor(bytes))
    })
  }

  markSeeded(peerId: string): CreditEntry {
    return this.mutate(peerId, (entry) => {
      entry.lastSeedAt = this.clock()
    })
  }

  get(peerId: string): CreditEntry | null {
    return this.entries.get(peerId) ?? null
  }

  tier(peerId: string, facts: ContributionFacts): CreditTier {
    return evaluateCreditTier(this.entryOf(peerId), facts, this.policy)
  }

  snapshot(peerId: string, facts: ContributionFacts): CreditSnapshot {
    const entry = this.entryOf(peerId)
    return {
      ...entry,
      ratio: ratioOf(entry.servedBytes, entry.downloadedBytes),
      tier: evaluateCreditTier(entry, facts, this.policy),
      stale: entry.lastSeedAt === 0 || this.clock() - entry.lastSeedAt > this.policy.decayMs,
    }
  }

  all(): CreditEntry[] {
    return [...this.entries.values()]
  }

  private mutate(peerId: string, change: (entry: CreditEntry) => void): CreditEntry {
    const entry = this.entryOf(peerId)
    change(entry)
    entry.lastUpdatedAt = this.clock()
    return entry
  }
}
