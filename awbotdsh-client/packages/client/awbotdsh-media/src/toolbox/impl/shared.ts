/** One panel upload as received by an executor. */
export interface UploadedInput {
  readonly relative: string
  readonly name: string
  readonly url: string
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

/** Normalize an upload field value to the files the panel uploaded. */
export function uploads(value: unknown): UploadedInput[] {
  const rows = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]
  return rows.flatMap((row) => {
    const item = record(row)
    if (item === null) return []
    const relative = typeof item.relative === 'string' ? item.relative : ''
    if (!relative) return []
    return [{
      relative,
      name: typeof item.name === 'string' && item.name ? item.name : relative.split('/').pop() || 'upload',
      url: typeof item.url === 'string' ? item.url : '',
    }]
  })
}

/** Read a text field, trimmed. */
export function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** Read a positive integer with bounds. */
export function count(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}

/** Read one of an allowed set of strings. */
export function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  const raw = typeof value === 'string' ? value.trim() : ''
  return (allowed as readonly string[]).includes(raw) ? raw as T : fallback
}

/** Whether a switch field is on; `undefined` follows the default. */
export function flag(value: unknown, fallback = false): boolean {
  return value === undefined || value === null ? fallback : value === true
}
