import type { PieceSource } from './types.ts';
export interface FetchPieceSourceOptions {
    label: string;
    urlFor: (index: number) => string;
    token?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
}
/** HTTP(S) piece source with an optional bearer token and a hard timeout. */
export declare function fetchPieceSource(options: FetchPieceSourceOptions): PieceSource;
export interface HttpPieceSourceOptions {
    baseUrl: string;
    pathFor: (index: number) => string;
    token?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    label?: string;
}
/** Convenience wrapper for a base URL plus a per-index path. */
export declare function httpPieceSource(options: HttpPieceSourceOptions): PieceSource;
//# sourceMappingURL=transport.d.ts.map