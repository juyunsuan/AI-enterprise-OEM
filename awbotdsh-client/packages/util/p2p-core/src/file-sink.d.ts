import type { PieceManifest, PieceSink } from './types.ts';
/**
 * Writes verified pieces into `<target>.part`, keeping the resume prefix marked
 * by the bitmap, then atomically renames the complete file into place.
 */
export declare class FilePieceSink implements PieceSink {
    private readonly targetPath;
    private readonly expectedSha256;
    private readonly tempPath;
    private pieceSize;
    constructor(targetPath: string, expectedSha256?: string);
    prepare(manifest: PieceManifest, bitmap: Uint8Array): Promise<void>;
    write(index: number, body: Uint8Array): Promise<void>;
    commit(): Promise<{
        path: string;
        sha256: string;
    }>;
    abort(): Promise<void>;
}
/** In-memory sink for tests and small transfers; useful before a file path exists. */
export declare class MemoryPieceSink implements PieceSink {
    private readonly initial?;
    private pieceSize;
    bytes: Uint8Array<ArrayBuffer>;
    constructor(initial?: Uint8Array | undefined);
    prepare(manifest: PieceManifest): Promise<void>;
    write(index: number, body: Uint8Array): Promise<void>;
    commit(): Promise<{
        path: string;
        sha256: string;
    }>;
    abort(): Promise<void>;
}
//# sourceMappingURL=file-sink.d.ts.map