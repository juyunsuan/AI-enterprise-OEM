import type { PieceManifest } from './types.ts';
export declare const DEFAULT_PIECE_SIZE: number;
export interface BuildManifestOptions {
    version?: string;
    pieceSize?: number;
}
/** Expected byte length of one piece; the final piece may be shorter. */
export declare function pieceLength(manifest: PieceManifest, index: number): number;
/** Build an immutable manifest over the complete file bytes. */
export declare function buildPieceManifest(data: Uint8Array, options?: BuildManifestOptions): PieceManifest;
/** Structural and hash validation; returns every problem instead of the first. */
export declare function validateManifest(manifest: PieceManifest): string[];
/** True when one downloaded body matches the manifest hash and expected length. */
export declare function verifyPiece(manifest: PieceManifest, index: number, body: Uint8Array): boolean;
export declare function bitmapOf(pieceCount: number): Uint8Array;
export declare function hasBit(bitmap: Uint8Array, index: number): boolean;
export declare function setBit(bitmap: Uint8Array, index: number): void;
export declare function countSetBits(bitmap: Uint8Array, pieceCount: number): number;
/** Highest verified piece index, or -1 when nothing was verified. */
export declare function lastSetBit(bitmap: Uint8Array, pieceCount: number): number;
export declare function missingPieces(bitmap: Uint8Array, pieceCount: number): number[];
//# sourceMappingURL=manifest.d.ts.map