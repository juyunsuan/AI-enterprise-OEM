import type { SchedulerOptions, TransferResult } from './types.ts';
/**
 * Fetches a manifest piece-by-piece from any number of sources. Correctness is
 * decided only by the manifest hash; a source that lies is marked bad and the
 * scheduler moves on. Verified pieces stay in the sink so a retry can resume.
 */
export declare class PieceScheduler {
    run(options: SchedulerOptions): Promise<TransferResult>;
    private fetchOne;
}
//# sourceMappingURL=piece-scheduler.d.ts.map