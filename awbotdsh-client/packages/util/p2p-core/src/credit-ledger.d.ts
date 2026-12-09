import type { ContributionFacts, CreditEntry, CreditPolicy, CreditSnapshot, CreditTier } from './types.ts';
export declare const DEFAULT_CREDIT_POLICY: CreditPolicy;
export declare function ratioOf(servedBytes: number, downloadedBytes: number): number;
/**
 * L0 is "not open": no sharing, stale heartbeat, failed integrity or revoked.
 * L1 is open but ordinary. L2 adds volume/ratio. L3 additionally allows relay.
 */
export declare function evaluateCreditTier(entry: Pick<CreditEntry, 'servedBytes' | 'downloadedBytes'>, facts: ContributionFacts, overrides?: Partial<CreditPolicy>): CreditTier;
/** Per-peer reciprocity counters. Persistence belongs to the caller. */
export declare class CreditLedger {
    private readonly entries;
    private readonly policy;
    private readonly clock;
    constructor(policy?: Partial<CreditPolicy>, clock?: () => number);
    private entryOf;
    recordServed(peerId: string, bytes: number): CreditEntry;
    recordDownloaded(peerId: string, bytes: number): CreditEntry;
    markSeeded(peerId: string): CreditEntry;
    get(peerId: string): CreditEntry | null;
    tier(peerId: string, facts: ContributionFacts): CreditTier;
    snapshot(peerId: string, facts: ContributionFacts): CreditSnapshot;
    all(): CreditEntry[];
    private mutate;
}
//# sourceMappingURL=credit-ledger.d.ts.map