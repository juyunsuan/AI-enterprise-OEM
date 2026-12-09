import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mergeCatalogs, normalizeRemoteCatalog, readRemoteCatalog, type CatalogPlugin } from '../src/remote-catalog.ts'

const BASE = 'https://github.com/acme/oem/releases/download/'
const PREFIX: readonly string[] = [BASE]
const index = (items: unknown[]) => new Response(JSON.stringify({ schemaVersion: 1, plugins: items }), { status: 200 })

let dir = ''

beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'market-catalog-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }); vi.restoreAllMocks() })

function options(overrides: Partial<Parameters<typeof readRemoteCatalog>[0]> = {}) {
  return {
    url: 'https://github.com/acme/oem/releases/latest/download/plugins-index.json',
    cacheFile: join(dir, 'cache.json'),
    ttlMs: 60_000,
    allowedSpecPrefixes: PREFIX,
    userAgent: 'test',
    timeoutMs: 5_000,
    now: () => 1_000_000,
    ...overrides,
  }
}

describe('remote market catalog', () => {
  it('normalizes release index and full catalog entries, dropping untrusted specs', () => {
    const entries = normalizeRemoteCatalog({
      plugins: [
        { name: '@acme/one', version: '1.2.3', tarball: BASE + 'one-1.2.3.tgz', sha256: 'a'.repeat(64) },
        { name: '@acme/two', version: '2.0.0', spec: BASE + 'two-2.0.0.tgz', description: ' Two ', tags: ['x'] },
        { name: '@acme/bad', version: '1.0.0', spec: 'https://evil.example/bad.tgz' },
        { name: 'bad name', version: '1.0.0', spec: BASE + 'bad.tgz' },
        { name: '@acme/old', version: 'v1', spec: BASE + 'old.tgz' },
      ],
    }, PREFIX)
    expect(entries.map(entry => entry.name)).toEqual(['@acme/one', '@acme/two'])
    expect(entries[1]).toMatchObject({ description: 'Two', tags: ['x'], source: 'remote' })
    expect(entries[0]?.sha256).toBe('a'.repeat(64))
  })

  it('merges newer remote versions and adds unknown plugins without losing bundled metadata', () => {
    const bundled: CatalogPlugin[] = [
      { name: '@acme/one', version: '1.0.0', spec: BASE + 'one-1.0.0.tgz', description: 'Bundled copy', tags: ['内置'] },
      { name: '@acme/stale', version: '2.0.0', spec: BASE + 'stale-2.0.0.tgz', description: 'Keep me' },
    ]
    const remote = normalizeRemoteCatalog({ plugins: [
      { name: '@acme/one', version: '1.1.0', tarball: BASE + 'one-1.1.0.tgz' },
      { name: '@acme/stale', version: '1.0.0', tarball: BASE + 'stale-1.0.0.tgz' },
      { name: '@acme/new', version: '0.1.0', tarball: BASE + 'new-0.1.0.tgz' },
    ] }, PREFIX)
    const merged = mergeCatalogs(bundled, remote)
    expect(merged.find(entry => entry.name === '@acme/one')).toMatchObject({
      version: '1.1.0', spec: BASE + 'one-1.1.0.tgz', description: 'Bundled copy', tags: ['内置'], source: 'remote',
    })
    expect(merged.find(entry => entry.name === '@acme/stale')).toMatchObject({ version: '2.0.0', description: 'Keep me' })
    expect(merged.find(entry => entry.name === '@acme/new')).toMatchObject({ version: '0.1.0', source: 'remote' })
  })

  it('serves the cached copy inside the TTL and refetches after a manual refresh', async () => {
    const fetchImpl = vi.fn(async () => index([{ name: '@acme/one', version: '1.0.0', tarball: BASE + 'one.tgz' }]))
    const first = await readRemoteCatalog(options({ fetchImpl }))
    expect(first.plugins).toHaveLength(1)
    expect(first.stale).toBe(false)
    const cached = JSON.parse(await readFile(join(dir, 'cache.json'), 'utf8')) as { plugins: Array<{ name: string }> }
    expect(cached.plugins[0]?.name).toBe('@acme/one')
    const second = await readRemoteCatalog(options({ fetchImpl }))
    expect(second.plugins).toHaveLength(1)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    await readRemoteCatalog(options({ fetchImpl }), true)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('falls back to the stale cache when the source fails', async () => {
    const ok = vi.fn(async () => index([{ name: '@acme/one', version: '1.0.0', tarball: BASE + 'one.tgz' }]))
    await readRemoteCatalog(options({ fetchImpl: ok }))
    const failing = vi.fn(async () => new Response('nope', { status: 503 }))
    const result = await readRemoteCatalog(options({ fetchImpl: failing, now: () => 2_000_000 }))
    expect(result.plugins).toHaveLength(1)
    expect(result.stale).toBe(true)
    expect(result.error).toContain('503')
  })

  it('shares one request across concurrent reads', async () => {
    const fetchImpl = vi.fn(async () => {
      await new Promise(resolve => setTimeout(resolve, 20))
      return index([{ name: '@acme/one', version: '1.0.0', tarball: BASE + 'one.tgz' }])
    })
    const [left, right] = await Promise.all([
      readRemoteCatalog(options({ fetchImpl })),
      readRemoteCatalog(options({ fetchImpl })),
    ])
    expect(left.plugins).toHaveLength(1)
    expect(right.plugins).toHaveLength(1)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})
