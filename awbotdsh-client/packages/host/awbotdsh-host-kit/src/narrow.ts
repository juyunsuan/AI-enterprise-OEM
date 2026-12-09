/**
 * Narrowing helpers for values that arrive without a type: JSON bodies, host
 * services read through `ctx.get`, and tool arguments. Each helper returns an
 * empty default instead of throwing, so callers keep the forgiving behaviour of
 * the untyped code they replace while TypeScript sees `unknown`.
 */

/** One JSON object with unknown members. */
export interface JsonObject {
  [key: string]: unknown
}

/** Any JSON value, the leaf type a parsed document can hold. */
export type JsonValue = null | boolean | number | string | JsonValue[] | JsonObject

/**
 * Narrow a value to a non-array object.
 * @param value - the value to inspect.
 * @returns the object itself, or an empty object for arrays, primitives and nullish values.
 */
export function record (value: unknown): JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as JsonObject : {}
}

/**
 * Narrow a value to an array of unknown members.
 * @param value - the value to inspect.
 * @returns the array itself, or an empty array for any other value.
 */
export function list (value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

/**
 * Narrow a value to an array of objects, dropping non-object members.
 * @param value - the value to inspect.
 * @returns the surviving objects, in source order.
 */
export function records (value: unknown): JsonObject[] {
  return list(value).filter((item): item is JsonObject => typeof item === 'object' && item !== null && !Array.isArray(item))
}

/**
 * Render a scalar as the text a panel or prompt expects.
 * @param value - the value to read.
 * @param fallback - the result for nullish, object and array values.
 * @returns strings unchanged, finite numbers and booleans stringified, otherwise `fallback`.
 */
export function text (value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'boolean') return String(value)
  return fallback
}

/**
 * Read a number, accepting the numeric strings JSON payloads and form fields often carry.
 * @param value - the value to read.
 * @param fallback - the result when the value is not a finite number.
 * @returns the number, or `fallback`.
 */
export function num (value: unknown, fallback = 0): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : fallback
  }
  return fallback
}

/**
 * Read a boolean, accepting the `'1'` / `'true'` strings form fields carry.
 * @param value - the value to read.
 * @returns whether the value states a truthy flag.
 */
export function flag (value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true'
}

/**
 * Pick a member only when it holds text.
 * @param value - the object to read.
 * @param key - the member name.
 * @returns the member as text, or an empty string when absent or non-scalar.
 */
export function field (value: unknown, key: string): string {
  return text(record(value)[key])
}

/**
 * Read one object member as an object.
 * @param value - the object to read.
 * @param key - the member name.
 * @returns the member as an object, or an empty object.
 */
export function member (value: unknown, key: string): JsonObject {
  return record(record(value)[key])
}

/**
 * Read one object member as an array.
 * @param value - the object to read.
 * @param key - the member name.
 * @returns the member as a list, or an empty list.
 */
export function items (value: unknown, key: string): unknown[] {
  return list(record(value)[key])
}

/**
 * Parse a response body as JSON, treating an unreadable body as no data.
 * @param response - the fetched response.
 * @returns the parsed value, or `undefined` when the body is empty or not JSON.
 */
export async function jsonOf (response: Response): Promise<JsonValue | undefined> {
  const raw = await response.text()
  if (!raw) return undefined
  try {
    return JSON.parse(raw) as JsonValue
  } catch {
    return undefined
  }
}

/**
 * Parse a response body as a JSON object, treating any other shape as no data.
 * @param response - the fetched response.
 * @returns the parsed object, or an empty object.
 */
export async function jsonRecord (response: Response): Promise<JsonObject> {
  return record(await jsonOf(response))
}
