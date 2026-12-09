import type { PieceManifest } from './types.ts';
export interface FileManifestOptions {
    version?: string;
    pieceSize?: number;
}
/**
 * Streams a file into a piece manifest so multi-gigabyte assets never load
 * fully into memory. The final short piece is hashed as-is.
 */
export declare function buildFileManifest(path: string, options?: FileManifestOptions): Promise<PieceManifest>;
//# sourceMappingURL=manifest-file.d.ts.map