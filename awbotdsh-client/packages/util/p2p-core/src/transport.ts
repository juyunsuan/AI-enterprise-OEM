import type { PiecePayload, PieceSource } from './types.ts'

export interface FetchPieceSourceOptions {
  label: string
  urlFor: (index: number) => string
  token?: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

/** HTTP(S) piece source with an optional bearer token and a hard timeout. */
export function fetchPieceSource(options: FetchPieceSourceOptions): PieceSource {
  const doFetch = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? 15_000
  return {
    label: options.label,
    async fetch(index: number): Promise<PiecePayload> {
      const headers: Record<string, string> = {}
      if (options.token) headers.authorization = `Bearer ${options.token}`
      const response = await doFetch(options.urlFor(index), {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!response.ok) throw new Error(`piece HTTP ${response.status}`)
      const body = new Uint8Array(await response.arrayBuffer())
      return { body, sha256: (response.headers.get('x-piece-sha256') ?? '').toLowerCase() }
    },
  }
}

export interface HttpPieceSourceOptions {
  baseUrl: string
  pathFor: (index: number) => string
  token?: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
  label?: string
}

/** Convenience wrapper for a base URL plus a per-index path. */
export function httpPieceSource(options: HttpPieceSourceOptions): PieceSource {
  const base = options.baseUrl.replace(/\/+$/, '')
  return fetchPieceSource({
    label: options.label ?? `http:${base}`,
    urlFor: index => `${base}${options.pathFor(index)}`,
    ...(options.token ? { token: options.token } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  })
}
