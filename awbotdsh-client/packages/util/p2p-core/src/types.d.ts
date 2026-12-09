/** Immutable piece manifest for one file or dataset revision. */
export interface PieceManifest {
    /** Stable revision label chosen by the caller. */
    version: string;
    /** Total plaintext size in bytes; 0 is a valid empty file. */
    size: number;
    /** Fixed piece size in bytes, except the final piece. */
    pieceSize: number;
    /** Lower-case hex sha256 for each piece, in order. */
    pieces: readonly string[];
    /** Merkle root over `pieces`; empty for an empty file. */
    root: string;
}
/** One fetch result from a peer, origin or relay. */
export interface PiecePayload {
    body: Uint8Array;
    /** Advisory header value; the scheduler trusts only the manifest hash. */
    sha256?: string;
}
/** A transport-specific source of pieces. */
export interface PieceSource {
    /** Stable label used for bad-source tracking and progress. */
    label: string;
    fetch(index: number): Promise<PiecePayload>;
}
/** Destination for downloaded pieces. */
export interface PieceSink {
    /** Prepare a temporary destination, keeping only pieces marked in `bitmap`. */
    prepare(manifest: PieceManifest, bitmap: Uint8Array): Promise<void>;
    /** Write one verified piece at its final offset. */
    write(index: number, body: Uint8Array): Promise<void>;
    /** Verify the complete file and publish it atomically. */
    commit(): Promise<{
        path: string;
        sha256: string;
    }>;
    /** Discard the temporary destination. */
    abort(): Promise<void>;
}
export interface TransferProgress {
    completedPieces: number;
    totalPieces: number;
    receivedBytes: number;
    activeSource: string;
}
export interface TransferResult {
    ok: boolean;
    completed: number;
    total: number;
    failedPieces: readonly number[];
    bitmap: Uint8Array;
    receivedBytes: number;
    aborted: boolean;
    error: string;
}
export interface SchedulerOptions {
    manifest: PieceManifest;
    sources: readonly PieceSource[];
    sink: PieceSink;
    /** Maximum parallel piece fetches; defaults to 4. */
    concurrency?: number;
    /** Consecutive failures after which a source is skipped for this run. */
    badSourceThreshold?: number;
    /** Pieces already verified by a previous run. */
    initialBitmap?: Uint8Array;
    signal?: AbortSignal;
    onProgress?: (progress: TransferProgress) => void;
    onSourceFailure?: (label: string, error: unknown) => void;
}
export type TokenVerdict = 'valid' | 'expired' | 'revoked' | 'missing' | 'malformed' | 'bad_signature';
export interface CapabilityClaims {
    sub: string;
    scope: readonly string[];
    iat: number;
    exp: number;
    jti: string;
    verified?: string;
    share_id?: string;
    version?: number;
    max_downloads?: number;
}
export interface CapabilityState {
    verdict: TokenVerdict;
    claims: CapabilityClaims | null;
    secondsLeft: number;
}
export type CreditTier = 'L0' | 'L1' | 'L2' | 'L3';
export interface CreditPolicy {
    /** Served/downloaded ratio required for L2. */
    l2Ratio: number;
    /** Cumulative served bytes that also qualifies for L2. */
    l2MinServedBytes: number;
    /** Inactivity after which contribution is considered stale. */
    decayMs: number;
}
export interface CreditEntry {
    peerId: string;
    servedBytes: number;
    downloadedBytes: number;
    lastSeedAt: number;
    lastUpdatedAt: number;
}
export interface CreditSnapshot {
    peerId: string;
    servedBytes: number;
    downloadedBytes: number;
    ratio: number;
    tier: CreditTier;
    stale: boolean;
}
export interface ContributionFacts {
    sharing: boolean;
    heartbeatFresh: boolean;
    integrityOk: boolean;
    revoked?: boolean;
    relayEnabled?: boolean;
}
//# sourceMappingURL=types.d.ts.map