import { platformBaseUrl } from './key.ts'
import {
  SupplyKeyInvalidError,
  SupplyPlatformError,
  SupplyUnavailableError,
  errorMessage,
} from './errors.ts'

const MAX_BODY_BYTES = 2_000_000
const TIMEOUT_MS = 30_000

function timeoutSignal (parent: AbortSignal | undefined, timeoutMs: number): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort(new Error('timeout')) }, timeoutMs)
  if (!parent) return { signal: controller.signal, dispose: () => { clearTimeout(timer) } }
  if (typeof AbortSignal.any === 'function') {
    return { signal: AbortSignal.any([parent, controller.signal]), dispose: () => { clearTimeout(timer) } }
  }
  const abort = (): void => { controller.abort(parent.reason) }
  if (parent.aborted) abort()
  else parent.addEventListener('abort', abort, { once: true })
  return {
    signal: controller.signal,
    dispose: () => { clearTimeout(timer); parent.removeEventListener('abort', abort) },
  }
}

function asRecord (value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

/** 公开市场读取：同一个 AIPDD Key，固定主机、不跟随跳转、响应大小有上限。 */
async function getJson (apiKey: string, path: string, signal?: AbortSignal): Promise<unknown> {
  const controller = timeoutSignal(signal, TIMEOUT_MS)
  try {
    const response = await fetch(`${platformBaseUrl()}${path}`, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
      redirect: 'manual',
    })
    if (response.status >= 300 && response.status < 400) {
      throw new SupplyPlatformError('AIworkin 返回跳转，已拒绝跟随')
    }
    if (response.status === 401 || response.status === 403) throw new SupplyKeyInvalidError()
    const raw = await response.text()
    if (raw.length > MAX_BODY_BYTES) throw new SupplyPlatformError('AIworkin 返回内容超过大小上限')
    if (!response.ok) {
      throw new SupplyPlatformError(`AIworkin 返回 HTTP ${response.status}${raw ? `：${raw.slice(0, 200)}` : ''}`)
    }
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      throw new SupplyPlatformError('AIworkin 返回的不是合法 JSON')
    }
    const envelope = asRecord(body)
    if (!envelope) throw new SupplyPlatformError('AIworkin 返回了无法识别的报文')
    const code = Number(envelope.code)
    if (Number.isFinite(code) && code !== 0 && code !== 200) {
      const message = typeof envelope.message === 'string' ? envelope.message : ''
      throw new SupplyPlatformError(`AIworkin 返回失败（code=${code}）${message ? `：${message.slice(0, 300)}` : ''}`)
    }
    return envelope.data
  } catch (error) {
    if (error instanceof SupplyKeyInvalidError || error instanceof SupplyPlatformError) throw error
    if (controller.signal.aborted) throw new SupplyUnavailableError('AIworkin 请求超时')
    throw new SupplyUnavailableError(`AIworkin 平台不可达：${errorMessage(error)}`)
  } finally {
    controller.dispose()
  }
}

export async function marketListings (
  apiKey: string,
  query: {
    direction: string
    keyword?: string
    province?: string
    city?: string
    category?: string
    page?: number
    pageSize?: number
  },
  signal?: AbortSignal,
): Promise<unknown> {
  const search = new URLSearchParams({
    direction: query.direction,
    page: String(query.page ?? 1),
    pageSize: String(query.pageSize ?? 12),
  })
  for (const key of ['keyword', 'province', 'city', 'category'] as const) {
    const value = query[key]
    if (value) search.set(key, value)
  }
  return getJson(apiKey, `/market/listings?${search.toString()}`, signal)
}

export async function marketDetail (apiKey: string, listingId: string, signal?: AbortSignal): Promise<unknown> {
  return getJson(apiKey, `/market/listings/${encodeURIComponent(listingId)}`, signal)
}
