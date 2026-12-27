import type { Host } from './types.js'
import { records, strOf } from './narrow.js'

type Pending = Record<string, { title: string; updatedAt: string; missing?: boolean }>
export function readableSessionTitle(value: unknown, id: string) {
  if (typeof value !== 'string' || !value.trim()) return ''
  const title = value.trim()
  return title === id || /^session-[a-f0-9-]{20,}$/i.test(title) ? '' : title.slice(0, 300)
}

/** Refresh display metadata without rewriting old pending files or session content. */
export class PendingTitles {
  private cache = new Map<string, { title: string; at: number; missing: boolean }>()
  forget(id: string) { this.cache.delete(id) }
  async one(host: Host, id: string, fallback = ''): Promise<{ title: string; missing: boolean }> {
    const cached = this.cache.get(id)
    if (cached && Date.now() - cached.at < 15000) return { title: cached.title, missing: cached.missing }
    let title = ''
    let missing = false
    try { title = readableSessionTitle((await host.snapshot(id)).title, id) } catch { missing = true /* 会话已被删除或不在本机：仍可见以便忽略 */ }
    title ||= readableSessionTitle(fallback, id) || '会话标题暂不可用'
    this.cache.set(id, { title, at: Date.now(), missing })
    return { title, missing }
  }
  async resolve(host: Host, pending: Pending): Promise<Pending> {
    const ids = Object.keys(pending)
    if (!ids.length) return {}
    const rows = records(await host.listSessions())
    const titles = new Map<string, string>(rows.map((row) => {
      const id = strOf(row.id)
      return [id, readableSessionTitle(row.title, id)] as [string, string]
    }))
    const result: Pending = {}
    let index = 0
    await Promise.all(Array.from({ length: Math.min(4, ids.length) }, async () => {
      while (index < ids.length) {
        const id = ids[index++]
        const entry = pending[id] as Pending[string] | undefined
        const listed = titles.get(id)
        const resolved = listed ? { title: listed, missing: false } : await this.one(host, id, entry ? entry.title : '')
        if (entry) result[id] = { ...entry, title: resolved.title, missing: resolved.missing }
      }
    }))
    for (const id of this.cache.keys()) if (!(id in pending)) this.cache.delete(id)
    return Object.fromEntries(ids.map(id => [id, result[id]]))
  }
}
